import asyncio

import pytest
from pydantic import ValidationError

from evidence.experiments import DEMO_QUESTION, FixtureAPI, compare
from evidence.pipeline import (
    ARMS,
    ServiceError,
    normalize,
    run,
    selection_score,
    validate_claims,
)
from evidence.pipeline import compare as compare_pair
from evidence.schema import Claim, Draft, Snapshot, snapshot


def fixture():
    data = snapshot(demo=True)
    api = FixtureAPI()
    analysis = asyncio.run(api.analyze(DEMO_QUESTION, data.vocabulary()))
    return data, api, analysis


def test_persian_preserves_negation_dentition_and_digits():
    assert normalize("دندان شيري ۱۶") == "دندان شیری 16"
    assert normalize("كودک ١٢") == "کودک 12"
    assert normalize("نمی‌شود") == "نمی شود"
    assert normalize("نمی‌شود") != normalize("می‌شود")
    assert normalize("شیری") != normalize("دائمی")


def test_proposal_example_scores():
    assert selection_score(0.90, 0.50, 1, 1) == pytest.approx(0.455)
    assert selection_score(0.80, 0, 0.85, 1) == pytest.approx(0.2575)


def test_six_configurations_share_context_and_preserve_conflict():
    data, api, _ = fixture()
    report = asyncio.run(compare(DEMO_QUESTION, data, api))
    rows = {r["arm"]: r for r in report["results"]}
    assert tuple(rows) == ARMS
    assert rows["L"]["context_ids"] == []
    assert "e3" in rows["T"]["context_ids"]
    # e3 is a text result for another age group. It has no annotation here.
    assert rows["A"]["context_ids"] == ["e1", "e3", "e2"]
    assert rows["B"]["context_ids"] == ["e1", "e3"]
    assert "slot" not in rows["A"]["candidates"][1]["evidence"]
    assert rows["C"]["context_hash"] == rows["A"]["context_hash"]
    assert rows["D"]["context_hash"] == rows["B"]["context_hash"]
    assert rows["D"]["confidence"]["raw"] == pytest.approx(0.498, abs=1e-3)
    for arm in "CD":
        assert rows[arm]["tier"] == "abstain"
        assert rows[arm]["reason"] == "UNRESOLVED_CRITICAL_CONFLICT"
        assert not rows[arm]["generated"]
        assert rows[arm]["confidence"]["coverage"] == 0
    assert report["counts"] == {
        "attempted": 6,
        "failed": 0,
        "answered": 4,
        "abstained": 2,
    }


def test_different_scope_is_unknown_before_polarity():
    a, b, child = snapshot(demo=True).assertions
    assert compare_pair(a, b).label == "contradictory"
    assert compare_pair(a, child).reason == "different_scope"
    for field, value in (("dentition", "permanent"), ("qualifier", "later")):
        changed = b.model_copy(
            update={"slot": b.slot.model_copy(update={field: value})}
        )
        assert compare_pair(a, changed).label == "unknown"
    weak = b.model_copy(update={"modality": "conditional"})
    assert compare_pair(a, weak).reason == "requires_review"


def test_graph_finds_opposing_edge_even_without_text_overlap():
    data, api, analysis = fixture()
    first, second, child = data.assertions
    second = second.model_copy(update={"passage": "Against the intervention."})
    data = data.model_copy(update={"assertions": (first, second, child)})
    text = asyncio.run(run(DEMO_QUESTION, analysis, data, api, "T"))
    full = asyncio.run(run(DEMO_QUESTION, analysis, data, api))
    assert "e2" not in text.context_ids
    assert full.pairs[0].label == "contradictory"
    assert full.tier == "abstain"


def test_two_sources_from_same_family_cannot_corroborate():
    data, api, analysis = fixture()
    first, second, _ = data.assertions
    second = second.model_copy(
        update={"polarity": "positive", "passage": first.passage}
    )
    data = data.model_copy(update={"assertions": (first, second)})
    independent = asyncio.run(run(DEMO_QUESTION, analysis, data, api))
    assert independent.tier == "direct"
    assert independent.confidence.consistency == 1
    assert independent.candidates[0].corroboration == 0.5
    data = data.model_copy(
        update={"sources": {**data.sources, "demo-2": data.sources["demo-1"]}}
    )
    duplicate = asyncio.run(run(DEMO_QUESTION, analysis, data, api))
    assert duplicate.confidence.consistency == 0
    assert duplicate.candidates[0].corroboration == 0
    assert duplicate.tier == "qualified"


def test_full_system_declines_without_a_relation():
    data, api, analysis = fixture()
    result = asyncio.run(run("another topic", analysis, data, api))
    assert result.confidence.coverage == result.confidence.consistency == 0
    assert result.reason == "MISSING_REQUIRED_EVIDENCE"
    assert not result.generated
    assert result.confidence.calibrated is None


def test_text_results_cannot_push_out_a_required_relation():
    data, api, analysis = fixture()
    first, _, child = data.assertions
    # Seven passages that repeat the question outrank the only linked one.
    copies = tuple(
        child.model_copy(update={"id": f"t{i}", "passage": DEMO_QUESTION})
        for i in range(7)
    )
    linked = first.model_copy(update={"passage": "Advised."})
    data = data.model_copy(update={"assertions": (linked, *copies)})
    rows = by_arm(DEMO_QUESTION, analysis, data, api)
    assert "e1" not in rows["T"].context_ids
    for arm in "ABCD":
        assert "e1" in rows[arm].context_ids and len(rows[arm].context_ids) == 6
    assert rows["D"].confidence.coverage == 1


def by_arm(question, analysis, data, api):
    return {
        arm: asyncio.run(run(question, analysis, data, api, arm)) for arm in ARMS
    }


@pytest.mark.parametrize("intent", ["educational", "clarify"])
def test_only_the_confidence_check_declines_for_lack_of_evidence(intent):
    data, api, analysis = fixture()
    analysis = analysis.model_copy(update={"slots": (), "intent": intent})
    rows = by_arm(DEMO_QUESTION, analysis, data, api)
    assert all(rows[arm].generated for arm in "LTAB")
    for arm in "CD":
        assert not rows[arm].generated and rows[arm].tier == "abstain"
    expected = "CLARIFY" if intent == "clarify" else "MISSING_REQUIRED_EVIDENCE"
    assert rows["C"].reason == rows["D"].reason == expected
    # Without a relation the graph arms read text. The policy is still the only difference.
    assert rows["A"].context_ids == rows["T"].context_ids
    assert rows["A"].context_hash == rows["C"].context_hash
    assert rows["B"].context_hash == rows["D"].context_hash
    assert not any(rows[arm].pairs for arm in "ABCD")


@pytest.mark.parametrize("intent", ["patient_specific", "unrelated"])
def test_safety_refusals_are_the_same_for_all_arms(intent):
    data, api, analysis = fixture()
    analysis = analysis.model_copy(update={"intent": intent})
    for row in by_arm(DEMO_QUESTION, analysis, data, api).values():
        assert (row.tier, row.reason) == ("abstain", "OUT_OF_SCOPE")
        assert not row.generated and not row.candidates


def test_no_passage_transfer_without_approval():
    data, api, analysis = fixture()
    restricted = data.sources["demo-1"].model_copy(update={"allow_provider": False})
    data = data.model_copy(update={"sources": {**data.sources, "demo-1": restricted}})
    with pytest.raises(ServiceError, match="TRANSFER_NOT_APPROVED"):
        asyncio.run(run(DEMO_QUESTION, analysis, data, api, "A"))


@pytest.mark.parametrize("ids", [(), ("e2",), ("e1", "e1")])
def test_citations_must_refer_to_visible_evidence(ids):
    with pytest.raises(ServiceError, match="INVALID_CITATION"):
        validate_claims(
            Draft(claims=(Claim(text="Fictional", evidence_ids=ids),)), "B", ("e1",)
        )


@pytest.mark.parametrize("text", ["فقط فارسی", "Mixed فارسی text", "123"])
def test_answers_are_written_in_english(text):
    with pytest.raises(ServiceError, match="INVALID_ANSWER_LANGUAGE"):
        validate_claims(
            Draft(claims=(Claim(text=text, evidence_ids=("e1",)),)), "B", ("e1",)
        )


def test_snapshot_rejects_duplicate_ids_and_missing_sources():
    data = snapshot().model_dump_json()
    for invalid in (
        data.replace('"sdf-count"', '"sdf-overlap"'),
        data.replace('"pmc6626340"', '"wrong"', 1),
    ):
        with pytest.raises(ValidationError):
            Snapshot.model_validate_json(invalid)


def test_technical_error_cannot_count_as_abstention():
    class FailingAPI(FixtureAPI):
        async def generate(self, *args, **kwargs):
            raise ServiceError("TEST_ERROR")

    result = asyncio.run(compare(DEMO_QUESTION, snapshot(demo=True), FailingAPI()))
    assert result["counts"] == {
        "attempted": 6,
        "failed": 4,
        "answered": 0,
        "abstained": 2,
    }
