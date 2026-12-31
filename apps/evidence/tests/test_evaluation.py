import asyncio
import csv
import json
import sys
from pathlib import Path
from random import Random

import pytest

from evidence import cli
from evidence.evaluation import EvaluationError, agreement, evaluate, question_id, save
from evidence.experiments import DEMO_QUESTION, FixtureAPI, compare
from evidence.schema import snapshot
from evidence.stats import cohen_h, holm, interval, kappa, swap_test, tail, wilson
from scripts.review import answers, write


def read(path):
    with path.open(encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def rewrite(path, change):
    rows = read(path)
    for row in rows:
        change(row)
    path.unlink()
    write(path, rows)


@pytest.fixture
def study(tmp_path: Path):
    """Twelve exported questions in six families, rated so each expected value is countable.

    Every fixture run has L, T, A and B answering with one claim while C and D withhold.
    The even questions should be withheld. L is always unsupported. A is wrong on q0 to q2.
    """
    data = snapshot(demo=True)
    demo = asyncio.run(compare(DEMO_QUESTION, data, FixtureAPI()))
    folder = tmp_path / "ratings"
    folder.mkdir()
    bank, paths = [], []
    for i in range(12):
        question = f"{DEMO_QUESTION} {i}"
        bank.append({"question": question, "id": question_id(question)})
        path = tmp_path / f"report-{i}.json"
        path.write_text(json.dumps({**demo, "question": question}))
        paths.append(path)
    number = {row["id"]: i for i, row in enumerate(bank)}
    write(
        folder / "coordinator.csv",
        [{"id": q, "family": f"f{i // 2}"} for q, i in number.items()],
    )
    write(
        folder / "references.csv",
        [
            {
                "id": q,
                "keep_revise_exclude": "keep",
                "allowed_action": "direct" if i % 2 else "abstain",
            }
            for q, i in number.items()
        ],
    )
    (folder / "manifest.json").write_text(json.dumps({"snapshot_hash": data.digest}))
    answers(folder, paths, bank, data.digest, Random(44))
    key = {r["id"]: r for r in read(folder / "answer-key.csv")}

    def bad(row):
        arm, i = key[row["id"]]["arm"], number[key[row["id"]]["question_id"]]
        return arm == "L" or (arm == "A" and i < 3)

    def rate_answer(row):
        withheld = key[row["id"]]["arm"] in "CD"
        row["correct"] = "" if withheld else "no" if bad(row) else "Yes "

    def rate_claim(row):
        arm = key[row["id"]]["arm"]
        row["reference_support"] = "wrong" if bad(row) else "supported"
        row["context_support"] = (
            "not_applicable" if arm == "L" else "unsupported" if bad(row) else "supported"
        )

    rewrite(folder / "answers.csv", rate_answer)
    rewrite(folder / "claims.csv", rate_claim)
    return folder, paths


def values(result):
    return {(r["arm"], r["metric"]): r for r in result["metrics"]}


def test_metrics_match_hand_counts(study):
    result = evaluate(*study, seed=7, count=400)
    table = values(result)
    expected = {
        ("L", "hallucination_answers"): 1,
        ("A", "hallucination_answers"): 3 / 12,
        ("A", "hallucination_claims"): 3 / 12,
        ("A", "faithfulness"): 9 / 12,
        ("A", "accuracy"): 9 / 12,
        ("A", "correct_abstention"): 0,
        ("A", "contradiction_rate"): 1,
        ("A", "contradicted_contexts"): 1,
        ("B", "contradicted_contexts"): 0,
        ("D", "hallucination_answers"): 0,
        ("D", "accuracy"): 6 / 12,
        ("D", "correct_abstention"): 1,
        ("D", "over_abstention"): 1,
        ("D", "answer_coverage"): 0,
        # No context, no pairs, or no answer. None of these may turn into a zero.
        ("L", "faithfulness"): None,
        ("L", "contradiction_rate"): None,
        ("B", "contradiction_rate"): None,
        ("D", "faithfulness"): None,
        ("D", "hallucination_claims"): None,
        ("D", "hallucination_given_answer"): None,
        ("D", "accuracy_given_answer"): None,
    }
    assert {k: table[k]["value"] for k in expected} == expected
    row = table["A", "hallucination_answers"]
    assert (row["numerator"], row["denominator"], row["families"]) == (3, 12, 6)
    assert row["ci_low"] <= 0.25 <= row["ci_high"]
    # A perfect score still has an interval, based on six families and not twelve questions.
    row = table["D", "correct_abstention"]
    assert row["ci_method"] == "wilson_families"
    assert row["ci_low"] == pytest.approx(wilson(1, 6)[0]) and row["ci_high"] == 1
    assert result["attempts"]["D"] == {
        "attempted": 12,
        "failed": 0,
        "withheld": 12,
        "answered": 0,
    }
    assert any("system's own pair labels" in w for w in result["warnings"])
    assert any("Only 6" in w for w in result["warnings"])


def test_only_declared_comparisons_are_tested(study):
    result = evaluate(*study, seed=7, count=400)
    rows = {(r["metric"], r["first"], r["second"]): r for r in result["comparisons"]}
    row = rows["hallucination_answers", "D", "L"]
    assert row["hypothesis"] == "H3" and row["difference"] == -1
    # All six families move together: 2 of 64 exchanges are as extreme. Holm triples it.
    assert row["p_value"] == 2 / 64 and row["p_holm"] == 6 / 64
    assert rows["hallucination_answers", "D", "A"]["p_value"] == 0.5
    assert rows["accuracy", "D", "A"]["p_value"] is None
    # Hallucination per answer is the only tested outcome.
    assert result["primary_metric"] == "hallucination_answers"
    assert {
        (r["metric"], r["first"], r["second"])
        for r in result["comparisons"]
        if r["p_value"] is not None or r["hypothesis"]
    } == {("hallucination_answers", "D", x) for x in "LTA"}
    assert rows["accuracy", "D", "A"]["difference"] == pytest.approx(-0.25)
    # B retained one passage per question, so there are no pairs to compare here.
    assert rows["contradiction_rate", "B", "A"]["difference"] is None


def test_confidence_is_scored_on_the_unguarded_answer(study):
    result = evaluate(*study, seed=7, count=50)
    rows = {(r["arm"], r["score"]): r for r in result["calibration"]}
    # C is scored against 9 correct of 12, D against 12 of 12.
    results = json.loads(study[1][0].read_text())["results"]
    raw, full = (results[i]["confidence"]["raw"] for i in (4, 5))
    assert rows["C", "raw"]["ece"] == pytest.approx(0.75 - raw)
    assert rows["D", "raw"]["ece"] == pytest.approx(1 - full)
    assert rows["D", "raw"]["replies"] == 12
    assert rows["D", "calibrated"]["ece"] is None


def test_failures_are_not_abstentions(study):
    folder, paths = study
    report = json.loads(paths[0].read_text())
    code = next(
        r["id"]
        for r in read(folder / "answer-key.csv")
        if r["arm"] == "D" and r["question_id"] == question_id(report["question"])
    )
    report["results"][5] = {"arm": "D", "error": "TIMEOUT"}
    paths[0].write_text(json.dumps(report))
    with pytest.raises(EvaluationError, match="does not match"):
        evaluate(folder, paths, seed=7, count=50)
    rewrite(
        folder / "answer-key.csv",
        lambda r: r["id"] == code and r.update(error="TIMEOUT"),
    )
    rows = [r for r in read(folder / "answers.csv") if r["id"] != code]
    (folder / "answers.csv").unlink()
    write(folder / "answers.csv", rows)
    result = evaluate(folder, paths, seed=7, count=50)
    assert result["attempts"]["D"]["failed"] == 1
    row = values(result)["D", "correct_abstention"]
    assert (row["numerator"], row["denominator"]) == (5, 5)
    pair = next(
        r for r in result["comparisons"] if (r["first"], r["second"]) == ("D", "A")
    )
    assert pair["questions"] == 11


def test_expert_pair_labels_replace_system_labels(study):
    folder, paths = study
    pair = {"left_id": "e2", "right_id": "e1", "label": ""}
    write(folder / "pairs.csv", [pair])
    assert evaluate(folder, paths, 7, 20)["pair_labels"] == "system"
    rewrite(folder / "pairs.csv", lambda r: r.update(label="different_scope"))
    result = evaluate(folder, paths, 7, 20)
    assert result["pair_labels"] == "expert"
    assert values(result)["A", "contradiction_rate"]["value"] == 0
    rewrite(folder / "pairs.csv", lambda r: r.update(left_id="e9"))
    with pytest.raises(EvaluationError, match="needs an expert label"):
        evaluate(folder, paths, 7, 20)


@pytest.mark.parametrize(
    ("name", "column", "value", "message"),
    [
        ("answers", "correct", "maybe", "unknown value"),
        ("answers", "correct", "not_applicable", "gave an answer"),
        ("claims", "reference_support", "", "blank"),
        ("claims", "context_support", "supported", "had no context"),
        ("claims", "text", "Another text", "differs from its report"),
        ("references", "allowed_action", "", "blank"),
        ("references", "keep_revise_exclude", "revise", "needs revision"),
        ("references", "keep_revise_exclude", "exclude", "No question"),
        ("coordinator", "family", "", "missing reference decision or family"),
        ("answer-key", "arm", "A", "does not match"),
    ],
)
def test_incomplete_or_mismatched_sheets_are_refused(
    study, name, column, value, message
):
    folder, paths = study
    rewrite(folder / f"{name}.csv", lambda r: r.update({column: value}))
    with pytest.raises(EvaluationError, match=message):
        evaluate(folder, paths, seed=7, count=20)


def test_mixed_and_repeated_reports_are_refused(study):
    folder, paths = study
    with pytest.raises(EvaluationError, match="reported twice"):
        evaluate(folder, [*paths, paths[0]], seed=7, count=20)
    with pytest.raises(EvaluationError, match="does not match"):
        evaluate(folder, paths[1:], seed=7, count=20)
    report = json.loads(paths[0].read_text())
    report["results"][0]["profile"] = "other"
    paths[0].write_text(json.dumps(report))
    with pytest.raises(EvaluationError, match="mixed"):
        evaluate(folder, paths, seed=7, count=20)


def test_command_writes_reproducible_files_once(study, tmp_path, monkeypatch, capsys):
    folder, paths = study
    monkeypatch.setattr(
        cli, "evaluate", lambda f, r, seed: evaluate(f, r, seed, count=50)
    )
    out = tmp_path / "out"
    argv = ["dental-evidence", "evaluate", str(folder), "--seed", "7"]
    argv += ["--output", str(out), "--reports", *map(str, paths)]
    monkeypatch.setattr(sys, "argv", argv)
    cli.main()
    assert json.loads(capsys.readouterr().out)["questions"] == 12
    saved = json.loads((out / "evaluation.json").read_text())
    assert saved == json.loads(json.dumps(evaluate(folder, paths, 7, 50)))
    assert len(read(out / "metrics.csv")) == len(saved["metrics"])
    with pytest.raises(FileExistsError):
        save(saved, out)
    rewrite(folder / "answers.csv", lambda r: r.update(correct="maybe"))
    with pytest.raises(SystemExit):
        cli.main()
    assert "correct is unknown value 'maybe'" in capsys.readouterr().err


def test_agreement_uses_only_the_overlap(tmp_path):
    first, second = tmp_path / "one.csv", tmp_path / "two.csv"
    marks = ["yes", "yes", "no", "no", "partial"]
    write(first, [{"id": str(i), "correct": m} for i, m in enumerate(marks)])
    other = ["yes", "no", "no", "no", ""]
    write(second, [{"id": str(i), "correct": m} for i, m in enumerate(other)])
    result = agreement(first, second, seed=7, count=200)
    row = result["agreement"][0]
    assert (result["shared_items"], row["items"], row["blank"]) == (5, 4, 1)
    assert row["agreement"] == 0.75 and row["kappa"] == pytest.approx(0.5)


def test_statistics_against_known_values():
    assert kappa([("a", "a")] * 3) is None
    assert kappa([("a", "b"), ("b", "a")]) == -1
    # Published 2x2 example: 20 and 15 agreements, 5 and 10 disagreements.
    table = [("y", "y")] * 20 + [("y", "n")] * 5 + [("n", "y")] * 10 + [("n", "n")] * 15
    assert kappa(table) == pytest.approx(0.4)
    # Observed distance 1/2, chance distance (1 + 2 + 1 + 0) / 4.
    assert kappa([("a", "b"), ("c", "c")], "abc") == pytest.approx(0.5)
    assert holm([0.01, 0.04, 0.03]) == pytest.approx([0.03, 0.06, 0.06])
    assert cohen_h(1, 0) == pytest.approx(3.141592653589793)
    assert wilson(0, 10) == pytest.approx((0, 0.2775328))
    assert interval(lambda d: 0.0, [[0, 1]] * 10) is None
    assert interval(lambda d: 1.0, [[0]] * 10) is None
    # t(7) is 2.3646, scaled by sqrt(8/7). The correction fades with more families.
    assert tail(8) == pytest.approx(0.00574, abs=2e-4)
    assert tail(5000) == pytest.approx(0.025, abs=1e-4)


def test_sampled_test_agrees_with_enumeration():
    first = [(1, 2), (0, 2), (2, 3), (1, 1), (0, 1), (2, 2), (1, 4), (1, 2)]
    second = [(0, 2), (0, 1), (1, 3), (0, 1), (1, 1), (0, 2), (1, 3), (0, 2)]
    exact = swap_test(first, second, 256, Random(1))
    # A budget just below 2**8 forces sampling. Average it to remove the noise.
    sampled = [swap_test(first, second, 255, Random(i)) for i in range(40)]
    assert sum(sampled) / 40 == pytest.approx(exact, abs=0.03)
    assert swap_test(first, first, 10, Random(1)) == 1
