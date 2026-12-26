import pytest
from pydantic import ValidationError

from evidence.nli import compile_pairs
from evidence.pipeline import ServiceError, compare, pair_matrix, policy, select
from evidence.schema import Direction, Snapshot, snapshot

YES = Direction(entailment=0.95, neutral=0.04, contradiction=0.01)
NO = Direction(entailment=0.02, neutral=0.05, contradiction=0.93)


def model_case(reverse=NO):
    data = snapshot(demo=True)
    a, b, c = data.assertions
    b = b.model_copy(update={"polarity": a.polarity})
    spans = {a.id: (0, 10), b.id: (4, 15)}
    calls = []

    class Model:
        def score(self, premise, hypothesis):
            calls.append((premise, hypothesis))
            return NO if len(calls) == 1 else reverse

    edges = (b, c, a)
    scores = compile_pairs(edges, spans, Model())
    assert calls == [
        (a.passage[:10], b.passage[4:15]),
        (b.passage[4:15], a.passage[:10]),
    ]
    return Snapshot(
        **{
            **data.model_dump(exclude={"assertions", "inferences", "nli_model"}),
            "assertions": edges,
            "nli_model": "test",
            "inferences": scores,
        }
    )


@pytest.mark.parametrize(
    ("direction", "expected"),
    [(YES, "NEEDS_REVIEW"), (NO, "UNRESOLVED_CRITICAL_CONFLICT")],
)
def test_only_bidirectional_agreement_affects_label(direction, expected):
    data = model_case(direction)
    b, c, a = data.assertions
    candidates, pairs = select(data, {b.id: 0.3, a.id: 1.0}, "D")
    (pair,) = pairs
    assert pair.inference == data.inferences[0]
    assert (pair.label == "contradictory") == (direction == NO)
    chosen = tuple(c for c in candidates if c.disposition == "selected")
    _, tier, reason = policy((a.slot,), chosen, pairs, data)
    assert (tier, reason) == ("abstain", expected)
    assert compare(a, c, pair.inference).reason == "different_scope"
    assert (
        compare(
            a, b, pair.inference.model_copy(update={"forward": YES, "reverse": YES})
        ).label
        == "consistent"
    )
    with pytest.raises(ServiceError, match="PAIR_ID_MISMATCH"):
        compare(b, a, pair.inference)


def test_incomplete_or_invalid_pairs_rejected():
    data = model_case()
    b, _c, a = data.assertions
    bad = data.model_copy(update={"inferences": ()})
    with pytest.raises(ValidationError, match="coverage"):
        Snapshot.model_validate_json(bad.model_dump_json())
    with pytest.raises(ServiceError, match="PAIR_SCORE_MISSING"):
        pair_matrix(bad, (a, b))
    with pytest.raises(ValueError, match="offsets"):
        compile_pairs((a, b), {a.id: (0, 500)}, None)
    with pytest.raises(ValidationError, match="probabilities"):
        Direction(entailment=0.4, neutral=0.4, contradiction=0.4)
    with pytest.raises(ValidationError, match="outside"):
        Snapshot.model_validate_json(
            data.model_copy(
                update={
                    "inferences": (
                        data.inferences[0].model_copy(update={"left_span": (-1, 3)}),
                    )
                }
            ).model_dump_json()
        )
