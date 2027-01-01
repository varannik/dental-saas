"""Keep or remove decisions: saved beside the questions, which are never changed."""

import asyncio
import json

import httpx
import pytest

from evidence import api, editor
from evidence.providers import Settings
from evidence.questions import Decision, decide, questions
from evidence.pipeline import ServiceError
from scripts.review import BANK

AUTH = {"Authorization": "Bearer local"}


@pytest.fixture
def review(tmp_path, monkeypatch):
    (tmp_path / "items.jsonl").write_bytes(BANK.read_bytes())
    monkeypatch.setenv("EVIDENCE_REVIEW_DIR", str(tmp_path))
    monkeypatch.setenv("EVIDENCE_TOKEN", "local")
    return tmp_path


def test_decisions_are_saved_changed_and_taken_back(review):
    before = (review / "items.jsonl").read_bytes()
    rows = questions()["questions"]
    assert len(rows) == 100 and not any(r["decision"] or r["note"] for r in rows)
    first, second = rows[0]["id"], rows[1]["id"]
    decide(first, Decision(decision="remove", note="  too easy "))
    decide(second, Decision(decision="keep"))
    saved = {r["id"]: r for r in questions()["questions"]}
    assert (saved[first]["decision"], saved[first]["note"]) == ("remove", "too easy")
    assert saved[second]["decision"] == "keep"
    stored = json.loads((review / "decisions.json").read_text())
    assert stored[first]["question"] == rows[0]["question"]
    decide(first, Decision(decision=None))
    assert list(json.loads((review / "decisions.json").read_text())) == [second]
    assert (review / "items.jsonl").read_bytes() == before
    with pytest.raises(ServiceError, match="UNKNOWN_QUESTION"):
        decide("q-000000000000", Decision(decision="keep"))


def test_missing_folder_is_reported(monkeypatch):
    monkeypatch.delenv("EVIDENCE_REVIEW_DIR", raising=False)
    with pytest.raises(ServiceError, match="QUESTIONS_NOT_AVAILABLE"):
        questions()


def test_editor_needs_its_token_and_keeps_every_parallel_decision(review):
    async def exercise():
        app = editor.create_editor()
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://editor"
        ) as client:
            rows = (await client.get("/questions")).json()["questions"]
            path = "/questions/" + rows[0]["id"]
            assert (await client.post(path, json={"decision": "keep"})).status_code == 401
            bad = await client.post(path, json={"decision": "maybe"}, headers=AUTH)
            assert bad.status_code == 422
            await asyncio.gather(
                *(
                    client.post(
                        "/questions/" + r["id"], json={"decision": "keep"}, headers=AUTH
                    )
                    for r in rows[:20]
                )
            )
            rows = (await client.get("/questions")).json()["questions"]
            assert sum(r["decision"] == "keep" for r in rows) == 20

    asyncio.run(exercise())


def test_lab_accepts_only_json_and_known_id_forms(monkeypatch):
    # The token alone does not open the questions, see test_ratings.py.
    monkeypatch.setattr(api, "code_entered", lambda person: True)

    async def exercise():
        app = api.create_app(Settings(token="local"))
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://lab"
            ) as client,
        ):
            good, body = "/evidence/questions/q-0123456789ab", '{"decision":"keep"}'
            assert (await client.post(good, content=body)).status_code == 401
            for headers in ({"Content-Type": "text/plain"}, {}):
                sent = await client.post(good, content=body, headers=AUTH | headers)
                assert sent.status_code == 422
            wrong = await client.post("/evidence/questions/other", json={"decision": "keep"}, headers=AUTH)
            assert wrong.status_code == 422
            # Without the full lab there is no editor to save it.
            sent = await client.post(good, json={"decision": "keep"}, headers=AUTH)
            assert sent.json() == {"detail": "EDITOR_NOT_CONFIGURED"}

    asyncio.run(exercise())
