"""Adds and removes papers and relations. Internal: only the lab service can reach it.

It holds the database owner password, which the lab service must never have. A change becomes
active only after the whole collection was built and checked with it.
"""

import asyncio
import logging
import multiprocessing
import os
import secrets
from concurrent.futures import ProcessPoolExecutor
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse

from .changes import AddPaper, Changes, Edit, Paper, load, manifest, merge, read_edit, revise
from .corpus import ROOT, digest, fetch_paper, paper_path, parse_paper, read_record
from .pipeline import ServiceError

log = logging.getLogger("uvicorn.error")
ERRORS = {
    "Missing article": "PAPER_NOT_FOUND",
    "Incomplete article record": "PAPER_INCOMPLETE",
    "Source identity mismatch": "PAPER_NOT_FOUND",
    "Source rights require review": "LICENSE_NOT_ACCEPTED",
    "No eligible evidence": "PAPER_WITHOUT_TEXT",
}


def version() -> str | None:
    path = ROOT / "runtime.env"
    if not path.is_file():
        return None
    for line in path.read_text().splitlines():
        if line.startswith("EVIDENCE_SNAPSHOT="):
            return line.removeprefix("EVIDENCE_SNAPSHOT=")
    return None


def read_paper(edit: AddPaper) -> Paper:
    """Download one record and check its identity, licence and text."""
    path = paper_path(edit.number)
    try:
        fetch_paper(edit.number)
        xml = path.read_bytes()
        doi, authors = read_record(xml)
        _, paragraphs = parse_paper(xml, edit.number, doi)
    except httpx.HTTPError:
        raise ServiceError("PAPER_UNAVAILABLE", 502) from None
    except (ValueError, SyntaxError) as exc:
        # An XML error is a SyntaxError. A rejected record must not stay in the folder.
        path.unlink(missing_ok=True)
        raise ServiceError(ERRORS.get(str(exc), "PAPER_NOT_FOUND"), 422) from None
    return Paper(
        doi=doi,
        authors=authors,
        quality=edit.quality,
        allow_provider=edit.allow_provider,
        paragraph_hash=digest(paragraphs),
    )


def current(snapshot: str) -> tuple[tuple, dict[str, tuple[str, str]]]:
    from .index import postgres
    from .schema import Snapshot

    with postgres(owner=True) as db:
        row = db.execute(
            "SELECT content FROM kb.snapshots WHERE version=%s", (snapshot,)
        ).fetchone()
        passages = db.execute(
            "SELECT id, source_id, passage FROM kb.passages WHERE version=%s",
            (snapshot,),
        ).fetchall()
    if not row:
        raise ServiceError("SNAPSHOT_NOT_FOUND", 503)
    return (
        Snapshot.model_validate_json(row[0]).assertions,
        {i: (source, text) for i, source, text in passages},
    )


def build(changes: str) -> dict:
    from .index import build_index

    return build_index(Changes.model_validate_json(changes))


def apply(edit: Edit) -> None:
    changes, base = load(), manifest()
    active = version()
    if not active:
        raise ServiceError("SNAPSHOT_NOT_FOUND", 503)
    paper = None
    if isinstance(edit, AddPaper) and edit.number not in base["papers"]:
        if edit.number not in merge(base, changes)["papers"]:
            paper = read_paper(edit)
    updated = revise(changes, edit, base, *current(active), paper)
    # A process of its own, so the models leave the memory when it ends.
    context = multiprocessing.get_context("spawn")
    with ProcessPoolExecutor(1, mp_context=context) as pool:
        pool.submit(build, updated.model_dump_json()).result()


def create_editor(work=apply) -> FastAPI:
    app = FastAPI(title="Evidence editor", docs_url=None, redoc_url=None)
    app.state.status = "idle"
    app.state.error = None
    app.state.task = None

    async def authorize(request: Request) -> None:
        token = os.getenv("EVIDENCE_TOKEN", "")
        sent = request.headers.get("authorization", "")
        if not token or not secrets.compare_digest(
            sent.encode(), f"Bearer {token}".encode()
        ):
            raise ServiceError("UNAUTHORIZED", 401)

    @app.exception_handler(ServiceError)
    async def error(request: Request, exc: ServiceError) -> JSONResponse:
        return JSONResponse({"detail": exc.code}, status_code=exc.status)

    async def process(edit: Edit) -> None:
        try:
            await asyncio.to_thread(work, edit)
            app.state.error = None
        except ServiceError as exc:
            app.state.error = exc.code
        except Exception:
            log.exception("The collection could not be rebuilt")
            app.state.error = "REBUILD_FAILED"
        finally:
            app.state.status = "idle"

    @app.get("/healthz")
    def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/state")
    def state() -> dict:
        changes = load()
        return {
            "status": app.state.status,
            "error": app.state.error,
            "version": version(),
            "changed": changes != Changes(),
            "summary": changes.summary(),
        }

    @app.post("/edit", status_code=202, dependencies=[Depends(authorize)])
    async def submit(edit: Annotated[Edit, Depends(read_edit)]) -> dict[str, str]:
        if app.state.status != "idle":
            raise ServiceError("EDITOR_BUSY", 409)
        app.state.status, app.state.error = "working", None
        app.state.task = asyncio.create_task(process(edit))
        return {"status": "working"}

    return app


app = create_editor()
