"""Opt in with scripts/research.sh test. Never use the clinic credentials."""

import asyncio
import json
import os

import httpx
import pytest

from evidence.api import create_app
from evidence.experiments import compare
from evidence.pipeline import ServiceError
from evidence.providers import Settings
from evidence.schema import Analysis, Claim, Draft

pytestmark = pytest.mark.skipif(
    os.getenv("EVIDENCE_INTEGRATION") != "1", reason="dedicated databases required"
)
Q = "What is the number of risk factors in the Cariogram?"


@pytest.fixture(scope="module")
def index():
    from evidence.index import ResearchIndex

    active = ResearchIndex()
    yield active
    active.close()


def test_database_role_and_vector_shape(index):
    from evidence.index import postgres

    with postgres() as db:
        assert db.execute("""SELECT current_database(),current_user,
        has_table_privilege(current_user,'kb.passages','INSERT'),
        has_table_privilege(current_user,'kb.snapshots','UPDATE'),
        to_regclass('clinical.patients')""").fetchone() == (
            "dental_evidence",
            "evidence_reader",
            False,
            False,
            None,
        )
        assert db.execute(
            """SELECT count(*),min(vector_dims(embedding)),max(vector_dims(embedding)),
        count(distinct source_id) FROM kb.passages WHERE version=%s""",
            (index.corpus.version,),
        ).fetchone() == (853, 384, 384, 19)


def test_search_graph_joins_and_projection_drift(index):
    from evidence.index import verify_graph

    result = index.inspect(Q)
    linked = [r for r in result["results"] if r["linked"]] + result["additional_links"]
    assert len(linked) == 1 and linked[0]["anchor"].startswith("PMC8971510/Sec7/")
    assert linked[0]["id"] in result["linked_ids"]
    assert linked[0] in result["results"]
    assert len(verify_graph(index.driver, index.corpus)) == 56
    broken = index.corpus.model_copy(
        update={"assertions": index.corpus.assertions[:-1]}
    )
    with pytest.raises(ServiceError, match="GRAPH_SNAPSHOT_MISMATCH"):
        verify_graph(index.driver, broken)
    with pytest.raises(ServiceError, match="QUERY_TOO_LONG"):
        index.search("hello " * 600)


def test_real_comparison_uses_one_analysis_and_one_retrieval(index, monkeypatch):
    calls = []
    original = index.retrieve

    def observed(*args):
        calls.append("retrieval")
        return original(*args)

    monkeypatch.setattr(index, "retrieve", observed)

    class Provider:
        model = "integration-fixture"

        async def analyze(self, question, vocabulary):
            calls.append("analysis")
            slot = next(
                a.slot for a in index.corpus.assertions if a.slot.subject == "cariogram"
            )
            return Analysis(
                intent="educational", slots=(slot,), search_terms=("risk factors",)
            )

        async def generate(self, question, context, tier, *, grounded):
            ids = (json.loads(context)[0]["id"],) if grounded else ()
            return Draft(
                claims=(Claim(text="A made-up answer for the test", evidence_ids=ids),)
            )

    report = asyncio.run(compare(Q, index.corpus, Provider(), index=index))
    assert calls == ["analysis", "retrieval"]
    assert report["counts"]["failed"] == 0
    l, t, a, b, c, d = report["results"]
    assert l["context_ids"] == [] and len(t["context_ids"]) == 6
    assert a["context_hash"] == c["context_hash"]
    assert b["context_hash"] == d["context_hash"]
    assert d["tier"] == "qualified"
    # The graph adds its passage to the text results instead of replacing them.
    linked = [c["evidence"]["id"] for c in d["candidates"] if "slot" in c["evidence"]]
    assert linked and set(linked) & set(d["context_ids"])
    assert len(d["context_ids"]) == 6 and len(d["candidates"]) == 30


def test_api_reads_published_corpus_without_provider_keys():
    async def exercise():
        app = create_app(Settings(token="local"), database=True)
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test",
                headers={"Authorization": "Bearer local"},
            ) as client,
        ):
            info = (await client.get("/evidence/corpus")).json()
            assert info["passages"] == 853
            response = await client.post("/evidence/search", json={"question": Q})
            assert response.status_code == 200
            assert response.json()["version"] == info["version"]
            assert any(r["linked"] for r in response.json()["results"])
            assert info["scored_pairs"] == 5
            chart = await client.post(
                "/evidence/search", json={"question": "Cariogram chart"}
            )
            assert len(chart.json()["pairs"]) == 3
            assert all(
                p["inference"]["left"] == p["left"] for p in chart.json()["pairs"]
            )
            assert (
                await client.post("/evidence/ask", json={"question": Q})
            ).status_code == 503

    asyncio.run(exercise())


def test_classifier_replays_stored_statement_spans(index):
    from evidence.nli import MODEL, Classifier
    from evidence.pipeline import pair_matrix

    model = Classifier()
    assert index.corpus.nli_model == MODEL
    assertions = {a.id: a for a in index.corpus.assertions}
    for p in index.corpus.inferences:
        a, b = assertions[p.left], assertions[p.right]
        x, y = a.passage[slice(*p.left_span)], b.passage[slice(*p.right_span)]
        assert pair_matrix(index.corpus, (a, b))[0].inference == p
        for left, right, expected in ((x, y, p.forward), (y, x, p.reverse)):
            assert model.score(left, right).model_dump() == pytest.approx(
                expected.model_dump(), abs=0.015
            )
    with pytest.raises(ValueError, match="512 tokens"):
        model.score("many words " * 600, "example")
