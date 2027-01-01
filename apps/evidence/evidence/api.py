"""The dashboard and its research endpoints. Clinic authentication and data stay separate.

People sign in with a personal code, and an admin decides which parts each of them can open.
The service token does the same for programs. Without a token only the offline pages work.
"""

import asyncio
import os
import secrets
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote

import httpx
from fastapi import Depends, FastAPI, Query, Request, Response
from fastapi import Path as PathParam
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .access import (
    LAB,
    OWNER,
    Access,
    Entry,
    NewPerson,
    code_entered,
    described,
    find,
    opens,
    people,
    session,
    signed_in,
)
from .calibration import configured_calibration
from .changes import Edit, EditBody, read_edit
from .experiments import DEMO_QUESTION, FixtureAPI, compare
from .explain import CONSTANTS, explain
from .pipeline import Result, ServiceError
from .providers import Providers, Settings, http_client
from .questions import Decision
from .ratings import (
    AnswerRating,
    Part,
    PassageRating,
    QuestionReview,
    assignment,
    overview,
    questions_for,
)
from .runtime import ask_question, open_index
from .schema import Question, Snapshot, snapshot

MAX_AUDIO = 8 * 1024 * 1024
AUDIO_TYPES = {"audio/wav", "audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg"}
QuestionId = Annotated[str, PathParam(pattern="^q-[0-9a-f]{12}$")]
AnswerCode = Annotated[str, PathParam(pattern=r"^[\w-]{1,80}$")]
PartNumber = Annotated[int, Query(ge=1, le=3)]
COOKIE = "evidence"
POLICY = "default-src 'self'; frame-ancestors 'none'; base-uri 'none'"


def editor_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=15, trust_env=False)


async def visitor(request: Request) -> dict | None:
    """The person behind a request: from the cookie, or the owner for the service token."""
    token = request.app.state.settings.token
    if not token:
        return None
    sent = request.headers.get("authorization", "")
    if sent:
        good = secrets.compare_digest(sent.encode(), f"Bearer {token}".encode())
        return OWNER if good else None
    cookie = request.cookies.get(COOKIE, "")
    return await asyncio.to_thread(signed_in, cookie, token) if cookie else None


def needs(*sections: str, admin: bool = False, code: bool = False, own: bool = False):
    """Lets a request through when the person can open one of these parts.

    code: the person must have entered a personal code, so the token is not enough.
    own: the work is saved and counts, so it must have been given to this person, admin or not.
    """

    async def check(request: Request) -> dict:
        state = request.app.state
        if not state.settings.token:
            # The offline pages stay open. Paid calls, changes and stored papers do not.
            if state.database or admin or not set(sections) & OFFLINE:
                raise ServiceError("ACCESS_NOT_CONFIGURED", 503)
            return OWNER
        person = await visitor(request)
        if not person:
            raise ServiceError("SIGN_IN", 401)
        if admin and person["role"] != "admin":
            raise ServiceError("NO_ACCESS", 403)
        allowed = person["access"] if own else opens(person)
        if sections and not set(sections) & set(allowed):
            raise ServiceError("NO_ACCESS", 403)
        if code and not code_entered(person):
            raise ServiceError("CODE_NEEDED", 403)
        return person

    return Depends(check)


OFFLINE = {"workflow", "calculation", "demo"}
Admin = needs(admin=True)
Reviewer = Annotated[dict, needs("review", code=True, own=True)]
Rater = Annotated[dict, needs("rate", code=True, own=True)]


def create_app(
    settings: Settings | None = None,
    corpus: Snapshot | None = None,
    *,
    database: bool = False,
    delay: float = 1.0,
) -> FastAPI:
    settings = settings or Settings.from_env()
    if database and corpus is not None:
        raise ValueError("Choose one corpus")
    corpus = corpus or snapshot()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.calibration = configured_calibration()
        app.state.index = await asyncio.to_thread(open_index) if database else None
        try:
            async with http_client() as client:
                app.state.providers = Providers(settings, client)
                yield
        finally:
            if app.state.index:
                app.state.index.close()

    app = FastAPI(
        title="Evidence service",
        version="0.1.0",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.settings = settings
    app.state.database = database
    app.state.reopening = asyncio.Lock()
    # The editor has the write access that this service does without.
    editor = os.getenv("EVIDENCE_EDITOR_URL", "").rstrip("/")

    signed = {"Authorization": f"Bearer {settings.token}"}

    def research():
        if not app.state.index:
            raise ServiceError("INDEX_NOT_CONFIGURED", 503)
        return app.state.index

    async def ask_editor(method: str, path: str, **options) -> dict:
        if not editor:
            raise ServiceError("EDITOR_NOT_CONFIGURED", 503)
        try:
            async with editor_client() as client:
                reply = await client.request(method, editor + path, **options)
                body = reply.json()
        except (httpx.HTTPError, ValueError):
            raise ServiceError("EDITOR_UNAVAILABLE", 503) from None
        if reply.status_code >= 400:
            raise ServiceError(body.get("detail", "EDITOR_UNAVAILABLE"), reply.status_code)
        return body

    @app.exception_handler(ServiceError)
    async def error(request: Request, exc: ServiceError) -> JSONResponse:
        return JSONResponse({"detail": exc.code}, status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def invalid_input(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse({"detail": "INVALID_INPUT"}, status_code=422)

    web = Path(__file__).parent / "web"
    app.mount("/static", StaticFiles(directory=web), name="static")

    @app.middleware("http")
    async def guard(request: Request, call_next):
        # Another website must not act for someone who is signed in here.
        origin = request.headers.get("origin")
        if request.method not in ("GET", "HEAD") and origin:
            if origin.partition("://")[2] != request.headers.get("host"):
                return JSONResponse({"detail": "WRONG_ORIGIN"}, status_code=403)
        response = await call_next(request)
        # The browser asks for changes each time, so an update is never half loaded.
        private = request.url.path.startswith("/evidence/")
        response.headers["Cache-Control"] = "no-store" if private else "no-cache"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.get("/", include_in_schema=False)
    async def home() -> FileResponse:
        return FileResponse(
            web / "index.html", headers={"Content-Security-Policy": POLICY}
        )

    @app.get("/rules", include_in_schema=False)
    async def rules() -> FileResponse:
        # One file that also works on its own, so its styles are inside it.
        policy = POLICY + "; style-src 'unsafe-inline'"
        return FileResponse(
            web.parent / "rate/rules.html",
            headers={"Content-Security-Policy": policy},
        )

    # Signing in. The only routes that everyone can call.
    def myself(person: dict | None) -> dict:
        if not settings.token and not database:
            return {"signed_in": True, "name": "", "role": "", "access": sorted(OFFLINE)}
        if not person:
            return {"signed_in": False}
        return {
            "signed_in": True,
            "name": person["name"] or "Owner",
            "role": person["role"],
            "access": opens(person),
            "code_entered": code_entered(person),
        }

    @app.get("/evidence/session")
    async def who(request: Request) -> dict:
        return myself(await visitor(request))

    @app.post("/evidence/session")
    async def enter(body: Entry, response: Response) -> dict:
        if not settings.token:
            raise ServiceError("ACCESS_NOT_CONFIGURED", 503)
        person = await asyncio.to_thread(find, body.code, settings.token)
        if not person:
            await asyncio.sleep(delay)
            raise ServiceError("WRONG_CODE", 401)
        value, seconds = session(person, settings.token)
        response.set_cookie(
            COOKIE,
            value,
            max_age=seconds,
            httponly=True,
            secure=os.getenv("EVIDENCE_PUBLIC_URL", "").startswith("https://"),
            samesite="strict",
        )
        return myself({**person, "entered": time.time()} if person["name"] else person)

    @app.delete("/evidence/session")
    async def leave(response: Response) -> dict:
        response.delete_cookie(COOKIE)
        return {"signed_in": False}

    @app.get("/evidence/demo", dependencies=[needs("demo", "workflow", "calculation")])
    async def demo() -> dict:
        return await compare(DEMO_QUESTION, snapshot(demo=True), FixtureAPI())

    @app.get("/evidence/corpus", dependencies=[needs(*LAB)])
    async def corpus_info() -> dict:
        index = app.state.index
        if not index:
            return {"enabled": False}
        return {
            "enabled": True,
            "version": index.corpus.version,
            "sources": len(index.corpus.sources),
            "passages": index.count,
            "assertions": len(index.corpus.assertions),
            "scored_pairs": len(index.corpus.inferences),
        }

    @app.post("/evidence/search", dependencies=[needs("papers")])
    async def search(body: Question) -> dict:
        """Local public-paper lookup only. No transcription, analysis or generation API."""
        return await asyncio.to_thread(research().inspect, body.question)

    @app.get("/evidence/library", dependencies=[needs(*LAB)])
    async def library() -> dict:
        return await asyncio.to_thread(research().library)

    @app.get("/evidence/library/{source_id}", dependencies=[needs(*LAB)])
    async def paper(source_id: str) -> list[dict]:
        index = research()
        if source_id not in index.corpus.sources:
            raise ServiceError("UNKNOWN_PAPER", 404)
        return await asyncio.to_thread(index.passages, source_id)

    @app.get("/evidence/method", dependencies=[needs("workflow", "calculation", "experiments")])
    def method() -> dict:
        return CONSTANTS

    @app.post("/evidence/explain", dependencies=[needs("calculation")])
    async def calculation(body: Question) -> dict:
        """The scores of all six arms for one question. Local, no answer is written."""
        return await asyncio.to_thread(explain, research(), body.question)

    @app.post("/evidence/probe", dependencies=[needs("experiments")])
    async def search_test() -> dict:
        index = research()
        from .index import probe

        return await asyncio.to_thread(probe, index)

    @app.get("/evidence/edit", dependencies=[needs(*LAB)])
    async def edit_state() -> dict:
        """What the editor is doing. Opens a finished collection before reporting it."""
        if not editor:
            return {"enabled": False}
        state = await ask_editor("GET", "/state")
        async with app.state.reopening:
            index = research()
            if state["version"] and state["version"] != index.corpus.version:
                app.state.index = await asyncio.to_thread(
                    index.reopen, state["version"]
                )
        return {"enabled": True, **state}

    @app.post("/evidence/edit", status_code=202, dependencies=[Admin])
    async def edit(change: Annotated[Edit, Depends(read_edit)]) -> dict:
        return await ask_editor(
            "POST",
            "/edit",
            json=EditBody(edit=change).model_dump(mode="json"),
            headers=signed,
        )

    @app.get("/evidence/questions", dependencies=[needs("questions", code=True)])
    async def question_list() -> dict:
        """The draft test questions with their answers. Not for the blinded reviewers."""
        return await ask_editor("GET", "/questions")

    @app.post("/evidence/questions/{key}", dependencies=[needs("questions", code=True)])
    async def decision(key: QuestionId, change: Decision) -> dict:
        """Marks one question. It changes neither the papers nor the questions."""
        return await ask_editor(
            "POST",
            f"/questions/{key}",
            json=change.model_dump(),
            headers=signed,
        )

    async def searchable() -> list[dict]:
        """The passages that the dentists can search beside the question or answer."""
        index = research()
        passages = []
        for key, source in index.corpus.sources.items():
            authors = source.attribution.split("). ")[0] + ")"
            for part in await asyncio.to_thread(index.passages, key):
                anchor = part["anchor"].split(" ")[0]
                paper, _, place = anchor.partition("/")
                passages.append(
                    {
                        "anchor": anchor,
                        "passage": part["passage"],
                        "where": f"{authors}, {paper}, {place}",
                        "attribution": source.attribution,
                    }
                )
        return passages

    # For dentists: each one sees and changes only their own work.
    async def by(person: dict, method: str, path: str, **body) -> dict:
        """The editor stores the change under the name of the person who is signed in."""
        body["person"] = person["name"]
        return await ask_editor(method, path, json=body, headers=signed)

    @app.get("/evidence/review")
    def review(person: Annotated[dict, needs("review", code=True)]) -> dict:
        return questions_for(person, preview="review" not in person["access"])

    @app.put("/evidence/review/{key}")
    async def reviewed(key: QuestionId, change: QuestionReview, person: Reviewer) -> dict:
        body = change.model_dump(mode="json")
        return await by(person, "PUT", f"/review/{key}", change=body)

    @app.get("/evidence/round")
    def rating_round(
        person: Annotated[dict, needs("rate", code=True)], part: PartNumber = 1
    ) -> dict:
        """An admin who does not rate gets an empty preview, of any part."""
        return assignment(person, None if "rate" in person["access"] else part)

    @app.put("/evidence/answers/{code}")
    async def answer(code: AnswerCode, change: AnswerRating, person: Rater) -> dict:
        body = change.model_dump(mode="json")
        return await by(person, "PUT", f"/answers/{code}", change=body)

    @app.put("/evidence/passages/{code}")
    async def passage(code: AnswerCode, change: PassageRating, person: Rater) -> dict:
        body = change.model_dump(mode="json")
        return await by(person, "PUT", f"/passages/{code}", change=body)

    @app.post("/evidence/finish")
    async def close(body: Part, person: Rater) -> dict:
        return await by(person, "POST", "/finish", part=body.part)

    @app.get("/evidence/guidelines", dependencies=[needs("review", "rate", code=True)])
    async def guidelines() -> list[dict]:
        return await searchable()

    # For admins.
    @app.get("/evidence/ratings", dependencies=[needs(admin=True, code=True)])
    def ratings() -> dict:
        """What each dentist decided. Without the system versions."""
        return overview(people())

    @app.post("/evidence/question-set", dependencies=[needs(admin=True, code=True)])
    async def new_question_set() -> dict:
        """Opens the draft questions for the dentists, without the removed ones."""
        body = {"library": await searchable()}
        return await ask_editor("POST", "/question-set", json=body, headers=signed)

    @app.get("/evidence/users", dependencies=[Admin])
    def users() -> dict:
        return {
            "users": [described(p) for p in people()],
            "address": os.getenv("EVIDENCE_PUBLIC_URL", ""),
        }

    @app.post("/evidence/users", dependencies=[Admin])
    async def new_user(person: NewPerson) -> dict:
        body = person.model_dump(mode="json")
        return await ask_editor("POST", "/users", json=body, headers=signed)

    def user_path(name: str) -> str:
        return "/users/" + quote(name, safe="")

    @app.put("/evidence/users/{name}", dependencies=[Admin])
    async def user_access(name: str, change: Access) -> dict:
        body = change.model_dump(mode="json")
        return await ask_editor("PUT", user_path(name), json=body, headers=signed)

    @app.post("/evidence/users/{name}/code", dependencies=[Admin])
    async def user_code(name: str) -> dict:
        return await ask_editor("POST", user_path(name) + "/code", headers=signed)

    @app.delete("/evidence/users/{name}", dependencies=[Admin])
    async def former_user(name: str) -> dict:
        return await ask_editor("DELETE", user_path(name), headers=signed)

    @app.get("/healthz")
    def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.post("/evidence/transcribe", dependencies=[needs("live")])
    async def transcribe(
        request: Request, language: Literal["en", "fa"] = "en"
    ) -> dict[str, str]:
        """Send raw audio and review the transcript before submitting a research question."""
        mime = request.headers.get("content-type", "").split(";")[0].strip().lower()
        if mime not in AUDIO_TYPES:
            raise ServiceError("UNSUPPORTED_AUDIO", 415)
        audio = bytearray()
        async for part in request.stream():
            if len(audio) + len(part) > MAX_AUDIO:
                raise ServiceError("AUDIO_TOO_LARGE", 413)
            audio.extend(part)
        if not audio:
            raise ServiceError("EMPTY_AUDIO", 422)
        provider: Providers = request.app.state.providers
        text = await provider.transcribe(bytes(audio), mime, language)
        return {
            "transcript": text,
            "language": language,
            "model": settings.speech_model,
        }

    @app.post("/evidence/ask", dependencies=[needs("live")])
    async def ask(request: Request, body: Question) -> Result:
        provider: Providers = request.app.state.providers
        active = app.state.index
        return await ask_question(
            body.question,
            active.corpus if active else corpus,
            provider,
            active,
            app.state.calibration,
        )

    return app


app = create_app(database=bool(os.getenv("EVIDENCE_SNAPSHOT")))
