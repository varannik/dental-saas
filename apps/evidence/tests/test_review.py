import asyncio
import csv
import json
from collections import Counter
from pathlib import Path
from random import Random

import pytest

from evidence.corpus import DATA, file_hash
from evidence.experiments import DEMO_QUESTION, FixtureAPI, compare
from evidence.schema import snapshot
from scripts.review import BANK, OVERLAP, answers, load_bank, write


def read(path):
    with path.open(encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def test_public_forms_separate_reference_decisions_and_targets():
    sources = {
        "pmc" + n for n in json.loads((DATA / "expanded.json").read_text())["papers"]
    }
    bank = load_bank(sources)
    forms = BANK.parent / "packets"
    assert json.loads((forms / "manifest.json").read_text())[
        "bank_sha256"
    ] == file_hash(BANK)
    all_rows = read(forms / "reviewer-1.csv")
    sample = read(forms / "reviewer-2.csv")
    key = {r["id"]: r for r in read(forms / "coordinator.csv")}
    assert len(all_rows) == len(key) == 100 and len(sample) == 25
    assert {r["id"] for r in bank} == {r["id"] for r in all_rows} == key.keys()
    assert {r["id"] for r in sample} == {
        k for k, v in key.items() if v["second_review"] == "True"
    }
    assert Counter(key[r["id"]]["proposed"] for r in sample) == OVERLAP
    for row in all_rows + sample:
        assert not {"family", "proposed", "source_hints", "second_review"} & row.keys()
        assert row["reference_claims"] == row["allowed_action"] == ""
        assert bool(row["fictional_A"]) == (key[row["id"]]["proposed"] == "conflict")
    pairs = read(forms / "pairs.csv")
    assert len(pairs) == 5
    for pair in pairs:
        assert not ("forward" in pair or "reverse" in pair or pair["label"])
        assert pair["left_statement"] and pair["right_statement"]


def test_answer_export_is_blinded_and_rejects_mixed_or_constructed_reports(
    tmp_path: Path,
):
    data = snapshot(demo=True)
    report = asyncio.run(compare(DEMO_QUESTION, data, FixtureAPI()))
    report["results"][0] = {"arm": "L", "error": "UNAVAILABLE"}
    path = tmp_path / "report.json"
    path.write_text(json.dumps(report))
    bank = [{"question": DEMO_QUESTION, "id": "fixture"}]
    with pytest.raises(ValueError, match="Mixed"):
        answers(tmp_path, [path], bank, "wrong", Random(44))
    with pytest.raises(ValueError, match="constructed"):
        answers(
            tmp_path,
            [path],
            [{**bank[0], "fictional_pair": ["A", "B"]}],
            data.digest,
            Random(44),
        )
    answers(tmp_path, [path], bank, data.digest, Random(44))
    key = read(tmp_path / "answer-key.csv")
    rows = read(tmp_path / "answers.csv")
    assert len(key) == 6 and len(rows) == 5
    assert {r["id"] for r in rows} == {r["id"] for r in key if not r["error"]}
    assert all(
        not {"arm", "model", "reason", "tier", "profile"} & r.keys()
        and not r["correct"]
        for r in rows
    )
    assert read(tmp_path / "contexts.csv") and read(tmp_path / "claims.csv")
    with pytest.raises(FileExistsError):
        write(tmp_path / "answers.csv", rows)


def test_sheets_neutralize_formula_prefixes(tmp_path):
    file = tmp_path / "review.csv"
    write(file, [{"text": "  =1+2"}])
    assert read(file)[0]["text"].startswith("'")
