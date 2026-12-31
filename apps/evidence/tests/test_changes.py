"""Edits to the collection: pure rules, the editor service and the lab's route to it."""

import asyncio
import threading

import httpx
import pytest

from evidence import api, editor
from evidence.changes import Changes, EditBody, Paper, merge, passage_hash, revise
from evidence.pipeline import ServiceError
from evidence.providers import Settings
from evidence.schema import snapshot

BASE = {
    "papers": {
        "11111": {"doi": "a", "quality": 0.7},
        "22222": {"doi": "b", "quality": 0.7},
    },
    "subjects": {"sdf": ["SDF"]},
    "predicates": {"staining": ["staining"]},
    "edges": [{"paragraph": "11111/S1/p1"}, {"paragraph": "22222/S1/p1"}],
}
SOME = snapshot().assertions[0]
TEXT = "Fluoride can stain. Colour changed."
PASSAGES = {
    SOME.id: ("pmc11111", SOME.passage),
    "p-free": ("pmc22222", TEXT),
}
SCOPE = {"population": "child", "dentition": "primary", "qualifier": "none"}
RELATION = {
    "action": "add_relation",
    "passage_id": "p-free",
    "statement": [0, 19],
    "slot": {"subject": "sdf", "predicate": "staining", **SCOPE},
    "object_id": "stain",
    "polarity": "positive",
    "modality": "descriptive",
}
NEW = Paper(
    doi="c", authors="X (2025)", quality=0.5, allow_provider=False, paragraph_hash="h"
)


def step(changes, edit, paper=None):
    import json

    parsed = EditBody.model_validate_json(json.dumps({"edit": edit})).edit
    return revise(changes, parsed, BASE, (SOME,), PASSAGES, paper)


def test_remove_and_return_a_paper_restores_the_original_collection():
    removed = step(Changes(), {"action": "remove_paper", "source_id": "pmc11111"})
    active = merge(BASE, removed)
    assert list(active["papers"]) == ["22222"]
    assert active["edges"] == [{"paragraph": "22222/S1/p1"}]
    with pytest.raises(ServiceError, match="LAST_PAPER"):
        step(removed, {"action": "remove_paper", "source_id": "pmc22222"})
    back = step(removed, {"action": "add_paper", "number": "11111", "quality": 0.7})
    assert back == Changes() and merge(BASE, back) == BASE


def test_added_paper_takes_its_relations_along_when_removed():
    changes = step(
        Changes(), {"action": "add_paper", "number": "33333", "quality": 0.5}, NEW
    )
    assert merge(BASE, changes)["papers"]["33333"]["doi"] == "c"
    with pytest.raises(ServiceError, match="PAPER_EXISTS"):
        step(changes, {"action": "add_paper", "number": "33333", "quality": 0.5}, NEW)
    changes = step(
        changes, {"action": "set_quality", "source_id": "pmc33333", "quality": 0.9}
    )
    assert changes.papers["33333"].quality == 0.9 and not changes.quality
    PASSAGES["p-new"] = ("pmc33333", TEXT)
    changes = step(changes, {**RELATION, "passage_id": "p-new"})
    assert changes.edges[0].passage_hash == passage_hash(TEXT)
    assert (
        step(changes, {"action": "remove_paper", "source_id": "pmc33333"}) == Changes()
    )


def test_quality_returns_to_the_original_value():
    changes = step(
        Changes(), {"action": "set_quality", "source_id": "pmc11111", "quality": 0.9}
    )
    assert merge(BASE, changes)["papers"]["11111"]["quality"] == 0.9
    assert BASE["papers"]["11111"]["quality"] == 0.7
    assert (
        step(
            changes, {"action": "set_quality", "source_id": "pmc11111", "quality": 0.7}
        )
        == Changes()
    )


def test_relation_rules():
    with pytest.raises(ServiceError, match="RELATION_EXISTS"):
        step(Changes(), {**RELATION, "passage_id": SOME.id})
    with pytest.raises(ServiceError, match="UNKNOWN_PASSAGE"):
        step(Changes(), {**RELATION, "passage_id": "p-none"})
    with pytest.raises(ServiceError, match="INVALID_STATEMENT"):
        step(Changes(), {**RELATION, "statement": [0, 500]})
    unnamed = {**RELATION, "slot": {**RELATION["slot"], "subject": "varnish"}}
    with pytest.raises(ServiceError, match="NAMES_REQUIRED"):
        step(Changes(), unnamed)
    named = step(Changes(), {**unnamed, "subject_names": ["varnish", "وارنیش"]})
    assert merge(BASE, named)["subjects"]["varnish"] == ["varnish", "وارنیش"]
    assert step(Changes(), {"action": "remove_relation", "passage_id": SOME.id}) == (
        Changes(removed_edges=(SOME.id,))
    )
    assert step(named, {"action": "restore"}) == Changes()


@pytest.fixture
def files(monkeypatch):
    monkeypatch.setenv("EVIDENCE_TOKEN", "local")
    monkeypatch.setattr(editor, "load", Changes)
    monkeypatch.setattr(editor, "version", lambda: "v1")


AUTH = {"Authorization": "Bearer local"}
RESTORE = {"edit": {"action": "restore"}}


def test_editor_runs_one_change_at_a_time_and_reports_failure(files):
    release = threading.Event()

    def work(edit):
        release.wait(5)
        raise ServiceError("LICENSE_NOT_ACCEPTED", 422)

    async def exercise():
        app = editor.create_editor(work)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://editor"
        ) as client:
            assert (await client.post("/edit", json=RESTORE)).status_code == 401
            wrong = await client.post("/edit", json={"edit": {}}, headers=AUTH)
            assert wrong.json() == {"detail": "INVALID_INPUT"}
            sent = await client.post("/edit", json=RESTORE, headers=AUTH)
            assert sent.status_code == 202
            again = await client.post("/edit", json=RESTORE, headers=AUTH)
            assert again.json() == {"detail": "EDITOR_BUSY"}
            assert (await client.get("/state")).json()["status"] == "working"
            release.set()
            await app.state.task
            state = (await client.get("/state")).json()
            assert (state["status"], state["error"]) == ("idle", "LICENSE_NOT_ACCEPTED")

    asyncio.run(exercise())


def test_lab_without_a_collection_offers_no_editing():
    async def exercise():
        app = api.create_app(Settings(token="local"))
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://lab"
            ) as client,
        ):
            assert (await client.get("/evidence/edit", headers=AUTH)).json() == {"enabled": False}
            assert (await client.post("/evidence/edit", json=RESTORE)).status_code == 401
            sent = await client.post("/evidence/edit", json=RESTORE, headers=AUTH)
            assert sent.json() == {"detail": "EDITOR_NOT_CONFIGURED"}
            assert (await client.get("/evidence/library", headers=AUTH)).status_code == 503
            weights = (await client.get("/evidence/method", headers=AUTH)).json()["weights"]
            assert weights["conflict"] == 0.4

    asyncio.run(exercise())
