import asyncio

import pytest
from pydantic import ValidationError

from evidence.calibration import Calibration, Example, metrics, train
from evidence.experiments import DEMO_QUESTION, FixtureAPI, compare, development_rows
from evidence.pipeline import ServiceError, run
from evidence.schema import snapshot


def labelled():
    return [
        Example(
            split="development",
            family=f"family-{f}",
            question_id=f"q-{f}-{i}",
            baseline=arm,
            context_hash=f"context-{f}-{i}",
            profile="example",
            raw=raw,
            correct=raw > 0.5,
        )
        for f in range(3)
        for i, raw in enumerate((0.3, 0.7))
        for arm in ("A", "B")
    ]


def test_grouped_monotone_calibration_and_serialization():
    artifact, report = train(labelled(), 0.4, 0.8)
    copy = Calibration.model_validate_json(artifact.model_dump_json())
    assert copy.predict(0.2) < copy.predict(0.8)
    assert report["families"] == 3 and report["questions"] == 6
    assert report["leave_one_family_out"]["brier"] < report["raw"]["brier"]
    assert metrics([(0.0, False), (1.0, True)]) == {
        "brier": 0.0,
        "ece": 0.0,
        "bin_counts": [1, 0, 0, 0, 1],
    }


def test_reverse_signal_has_zero_slope():
    rows = [r.model_copy(update={"correct": not r.correct}) for r in labelled()]
    artifact, _ = train(rows, 0.4, 0.8)
    assert artifact.slope == pytest.approx(0.0)
    assert artifact.predict(0.9) == pytest.approx(0.5)


def test_reject_invalid_labels_leakage_and_mixed_runs():
    rows = labelled()
    for changes in ({"split": "test"}, {"correct": None}, {"correct": 1}, {"raw": 1.1}):
        with pytest.raises(ValidationError):
            Example.model_validate(rows[0].model_dump() | changes)
    for bad in [
        rows[:-1],
        rows + rows[:1],
        rows[:4],
        [rows[0].model_copy(update={"profile": "other"}), *rows[1:]],
        [rows[0].model_copy(update={"family": "other"}), *rows[1:]],
        [r.model_copy(update={"correct": True}) for r in rows],
    ]:
        with pytest.raises(ValueError):
            train(bad, 0.4, 0.8)
    with pytest.raises(ValueError):
        train(rows, 0.8, 0.4)


def test_pre_policy_targets_and_conflict_guard_override_calibration():
    data = snapshot(demo=True)
    api = FixtureAPI()
    report = asyncio.run(compare(DEMO_QUESTION, data, api))
    rows = development_rows(report, "pair-one")
    assert [r["baseline"] for r in rows] == ["A", "B"]
    assert all(r["correct"] is None for r in rows)
    assert rows[0]["context_hash"] == report["results"][4]["context_hash"]
    assert rows[1]["context_hash"] == report["results"][5]["context_hash"]
    analysis = asyncio.run(api.analyze(DEMO_QUESTION, {}))
    fit = Calibration(
        version="monotone-logistic-v1",
        profile=rows[0]["profile"],
        training_digest="synthetic",
        slope=0.0,
        intercept=9.0,
        low=0.4,
        high=0.8,
    )
    result = asyncio.run(run(DEMO_QUESTION, analysis, data, api, calibration=fit))
    assert result.confidence.calibrated > 0.99
    assert result.confidence.calibration_id == fit.digest
    assert not result.generated
    with pytest.raises(ServiceError, match="PROFILE_MISMATCH"):
        asyncio.run(
            run(
                DEMO_QUESTION,
                analysis,
                data,
                api,
                calibration=fit.model_copy(update={"profile": "different"}),
            )
        )


def test_calibration_changes_decision_when_supported():
    data = snapshot(demo=True)
    data = data.model_copy(update={"assertions": (data.assertions[0],)})
    api = FixtureAPI()
    analysis = asyncio.run(api.analyze(DEMO_QUESTION, {}))
    result = asyncio.run(run(DEMO_QUESTION, analysis, data, api))
    assert result.tier == "qualified" and result.generated
    fit = Calibration(
        version="monotone-logistic-v1",
        profile=result.profile,
        training_digest="synthetic",
        slope=1.0,
        intercept=-5.0,
        low=0.4,
        high=0.8,
    )
    guarded = asyncio.run(run(DEMO_QUESTION, analysis, data, api, calibration=fit))
    assert guarded.tier == "abstain" and guarded.reason == "LOW_SUPPORT"
