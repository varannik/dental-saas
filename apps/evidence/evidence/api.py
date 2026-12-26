"""Internal read-only research endpoints. Clinic authentication and data stay separate."""

import asyncio
import os
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles

from .calibration import configured_calibration
from .experiments import DEMO_QUESTION, FixtureAPI, compare
from .pipeline import Result, ServiceError
from .providers import Providers, Settings, http_client
from .runtime import ask_question, open_index
from .schema import Question, Snapshot, snapshot

MAX_AUDIO = 8 * 1024 * 1024
AUDIO_TYPES = {"audio/wav", "audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg"}
bearer = HTTPBearer(auto_error=False)


async def authorize(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> None:
    token = request.app.state.settings.token
    if not token:
        raise ServiceError("ACCESS_NOT_CONFIGURED", 503)
    if not credentials or not secrets.compare_digest(
        credentials.credentials.encode(), token.encode()
    ):
        raise ServiceError("UNAUTHORIZED", 401)


def create_app(
    settings: Settings | None = None,
    corpus: Snapshot | None = None,
    *,
    database: bool = False,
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

    app = FastAPI(title="Evidence service", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings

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

    @app.get("/", include_in_schema=False)
    async def home() -> FileResponse:
        return FileResponse(
            web / "index.html",
            headers={
                "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
                "Referrer-Policy": "no-referrer",
            },
        )

    @app.get("/evidence/demo")
    async def demo() -> dict:
        return await compare(DEMO_QUESTION, snapshot(demo=True), FixtureAPI())

    @app.get("/evidence/corpus")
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

    @app.post("/evidence/search")
    async def search(body: Question) -> dict:
        """Local public-paper lookup only. No transcription, analysis or generation API."""
        index = app.state.index
        if not index:
            raise ServiceError("INDEX_NOT_CONFIGURED", 503)
        return await asyncio.to_thread(index.inspect, body.question)

    @app.get("/healthz")
    def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.post("/evidence/transcribe", dependencies=[Depends(authorize)])
    async def transcribe(
        request: Request, language: Literal["fa", "en"] = "fa"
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

    @app.post("/evidence/ask", dependencies=[Depends(authorize)])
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
