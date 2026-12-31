import json
from contextlib import asynccontextmanager
from dataclasses import replace

import httpx
import pytest

from evidence import api
from evidence.experiments import DEMO_QUESTION
from evidence.providers import Settings
from evidence.schema import snapshot

pytestmark = pytest.mark.anyio
CONFIG = Settings(
    token="local",
    text_url="https://text.example/v1",
    text_key="chat-key",
    model="test-model",
    speech_key="speech-key",
)
AUTH = {"Authorization": "Bearer local"}
QUERY = "How was study overlap measured in the Seifo umbrella review?"
ANALYSIS = {
    "intent": "educational",
    "slots": [snapshot().assertions[0].slot.model_dump()],
    "search_terms": ["overlap"],
}
CLAIM = {
    "text": "The researchers calculated the corrected covered area.",
    "evidence_ids": ["sdf-overlap"],
}


@pytest.fixture
def anyio_backend():
    return "asyncio"


def chat(content, finish="stop"):
    return httpx.Response(
        200,
        json={
            "choices": [
                {
                    "message": {"content": json.dumps(content)},
                    "finish_reason": finish,
                }
            ]
        },
    )


@asynccontextmanager
async def service(monkeypatch, *replies, config=CONFIG, data=None):
    requests = []

    def handle(request):
        requests.append(request)
        reply = replies[len(requests) - 1]
        if isinstance(reply, Exception):
            raise reply
        return reply

    monkeypatch.setattr(
        api,
        "http_client",
        lambda: httpx.AsyncClient(transport=httpx.MockTransport(handle)),
    )
    app = api.create_app(config, data)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client,
    ):
        yield client, requests


async def test_offline_demo_and_lab_are_public_and_need_no_keys(monkeypatch):
    async with service(monkeypatch, config=Settings()) as (client, requests):
        assert (await client.get("/")).status_code == 200
        assert (await client.get("/static/lab.js")).status_code == 200
        assert (await client.get("/evidence/demo")).json()["counts"]["attempted"] == 6
        result = await client.post("/evidence/ask", json={"question": QUERY})
        assert result.status_code == 503
        assert not requests


async def test_transcript_review_and_text_api_are_separate(monkeypatch):
    audio = b"test-voice"
    speech = httpx.Response(
        200,
        json={
            "results": {"channels": [{"alternatives": [{"transcript": " first draft "}]}]}
        },
    )
    async with service(
        monkeypatch, speech, chat(ANALYSIS), chat({"claims": [CLAIM]})
    ) as (client, requests):
        voice = await client.post(
            "/evidence/transcribe",
            content=audio,
            headers={**AUTH, "Content-Type": "audio/webm;codecs=opus"},
        )
        assert voice.json() == {
            "transcript": "first draft",
            "model": "nova-3",
            "language": "en",
        }
        assert len(requests) == 1
        assert requests[0].url.host == "api.deepgram.com"
        assert requests[0].url.path == "/v1/listen"
        assert requests[0].url.params["language"] == "en"
        assert requests[0].headers["Authorization"] == "Token speech-key"
        assert requests[0].content == audio
        result = await client.post(
            "/evidence/ask", json={"question": QUERY}, headers=AUTH
        )
        assert result.status_code == 200
        body = result.json()
        assert len(requests) == 3
        for req in requests[1:]:
            assert str(req.url) == "https://text.example/v1/chat/completions"
            assert req.headers["Authorization"] == "Bearer chat-key"
            assert audio not in req.content
            message = json.loads(req.content)
            assert message["model"] == "test-model"
            assert json.loads(message["messages"][1]["content"])["question"] == QUERY
        assert b"Corrected covered area" not in requests[1].content
        assert b"Corrected covered area" in requests[2].content
        assert b"ROBIS" not in requests[2].content
        assert body["tier"] == "qualified" and body["arm"] == "D"
        assert body["confidence"]["calibrated"] is None
        assert body["answer"].endswith("[sdf-overlap]")
        assert body["sources"]["pmc6626340"]["license"] == "CC-BY-4.0"


async def test_bearer_auth_and_input_validation_precede_provider(monkeypatch):
    async with service(monkeypatch) as (client, requests):
        for path in ("ask", "transcribe"):
            resp = await client.post(f"/evidence/{path}", json={"question": QUERY})
            assert resp.status_code == 401
        for question in (
            {"question": "   "},
            {"question": QUERY, "arm": "A"},
            {"question": QUERY, "patient": "private"},
            {"question": "a" * 2001},
        ):
            response = await client.post("/evidence/ask", json=question, headers=AUTH)
            assert response.status_code == 422
            assert response.json() == {"detail": "INVALID_INPUT"}
        for mime, audio, code in (
            ("text/plain", b"sample", 415),
            ("audio/wav", b"", 422),
            ("audio/ogg", b"x" * (api.MAX_AUDIO + 1), 413),
        ):
            res = await client.post(
                "/evidence/transcribe",
                headers={**AUTH, "Content-Type": mime},
                content=audio,
            )
            assert res.status_code == code
        assert not requests


async def test_conflict_skips_generator(monkeypatch):
    data = snapshot(demo=True)
    analysis = {
        **ANALYSIS,
        "slots": [data.assertions[0].slot.model_dump()],
        "search_terms": ["recommended"],
    }
    async with service(monkeypatch, chat(analysis), data=data) as (client, requests):
        result = await client.post(
            "/evidence/ask", json={"question": DEMO_QUESTION}, headers=AUTH
        )
        assert result.json()["reason"] == "UNRESOLVED_CRITICAL_CONFLICT"
        assert len(requests) == 1


@pytest.mark.parametrize("intent", ["patient_specific", "unrelated", "clarify"])
async def test_unsafe_or_unclear_intent_has_no_generation(monkeypatch, intent):
    async with service(monkeypatch, chat({**ANALYSIS, "intent": intent})) as (
        client,
        requests,
    ):
        result = await client.post(
            "/evidence/ask", json={"question": QUERY}, headers=AUTH
        )
        assert result.json()["tier"] == "abstain"
        assert len(requests) == 1


@pytest.mark.parametrize(
    "reply,code",
    [
        (httpx.ReadTimeout("private"), 504),
        (httpx.Response(429, text="private"), 503),
        (httpx.Response(403, text="private"), 502),
        (httpx.Response(200, text="private"), 502),
        (chat({"private": True}), 502),
        (chat(ANALYSIS, "length"), 502),
    ],
)
async def test_provider_errors_are_redacted_and_not_abstentions(
    monkeypatch, reply, code
):
    async with service(monkeypatch, reply) as (client, requests):
        response = await client.post(
            "/evidence/ask", json={"question": QUERY}, headers=AUTH
        )
        assert response.status_code == code
        assert "private" not in response.text
        assert "tier" not in response.json()
        assert len(requests) == 1


@pytest.mark.parametrize(
    "draft",
    [
        {"claims": [{**CLAIM, "evidence_ids": ["sdf-count"]}]},
        {"claims": [{**CLAIM, "text": "Example https://example.com"}]},
        {"claims": [CLAIM], "tier": "direct"},
    ],
)
async def test_model_cannot_add_citations_or_set_the_tier(monkeypatch, draft):
    async with service(monkeypatch, chat(ANALYSIS), chat(draft)) as (client, _):
        result = await client.post(
            "/evidence/ask", headers=AUTH, json={"question": QUERY}
        )
        assert result.status_code == 502


async def test_model_decline_and_pre_generation_policy_are_distinguishable(monkeypatch):
    async with service(monkeypatch, chat(ANALYSIS), chat({"claims": []})) as (
        client,
        _,
    ):
        r = (
            await client.post("/evidence/ask", headers=AUTH, json={"question": QUERY})
        ).json()
        assert (r["tier"], r["policy_tier"], r["reason"]) == (
            "abstain",
            "qualified",
            "MODEL_DECLINED",
        )


async def test_no_implicit_provider_or_insecure_remote(monkeypatch):
    config = replace(CONFIG, speech_key="", text_url="http://text.example/v1")
    async with service(monkeypatch, config=config) as (client, requests):
        speech = await client.post(
            "/evidence/transcribe",
            headers={**AUTH, "Content-Type": "audio/wav"},
            content=b"x",
        )
        text = await client.post(
            "/evidence/ask", headers=AUTH, json={"question": QUERY}
        )
        assert speech.json()["detail"] == "SPEECH_NOT_CONFIGURED"
        assert text.json()["detail"] == "TEXT_NOT_CONFIGURED"
        assert not requests


async def test_unrecognized_analysis_key_is_a_technical_failure(monkeypatch):
    slot = {**ANALYSIS["slots"][0], "subject": "invented"}
    async with service(monkeypatch, chat({**ANALYSIS, "slots": [slot]})) as (
        client,
        requests,
    ):
        result = await client.post(
            "/evidence/ask", headers=AUTH, json={"question": QUERY}
        )
        assert result.status_code == 502
        assert result.json()["detail"] == "UNKNOWN_VOCABULARY"
        assert len(requests) == 1


@pytest.mark.parametrize(
    "response, status",
    [
        ({"results": {"channels": [{"alternatives": [{"transcript": "  "}]}]}}, 422),
        ({"results": {"channels": []}}, 502),
    ],
)
async def test_no_speech_and_invalid_transcript_are_distinct(
    monkeypatch, response, status
):
    async with service(monkeypatch, httpx.Response(200, json=response)) as (
        client,
        requests,
    ):
        result = await client.post(
            "/evidence/transcribe?language=en",
            headers={**AUTH, "Content-Type": "audio/wav"},
            content=b"sample",
        )
        assert result.status_code == status
        assert requests[0].url.params["language"] == "en"
        assert len(requests) == 1
