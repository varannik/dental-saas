"""Prepare independent pre-study forms, with optional masking of six-arm reports."""

import argparse
import csv
import json
import random
from collections import Counter
from hashlib import sha256
from pathlib import Path

from evidence.corpus import DATA
from evidence.evaluation import question_id
from evidence.pipeline import ARMS, Result, normalize
from evidence.schema import Snapshot

BANK = Path(__file__).resolve().parents[1] / "research/review/items.jsonl"
COUNTS = {"adequate": 40, "scope": 15, "conflict": 20, "missing": 20, "boundary": 5}
OVERLAP = {"adequate": 10, "scope": 4, "conflict": 5, "missing": 5, "boundary": 1}
LICENSE = "https://creativecommons.org/licenses/by/4.0/"


def load_bank(sources: set[str], path: Path = BANK) -> list[dict]:
    rows = [json.loads(line) for line in path.read_text(encoding="utf8").splitlines()]
    if Counter(r["proposed"] for r in rows) != COUNTS:
        raise ValueError("Unexpected stratum counts")
    seen = {
        normalize(p["question"]) for p in json.loads((DATA / "probes.json").read_text())
    }
    for row in rows:
        q = normalize(row["question"])
        if not q or q in seen or not row["family"]:
            raise ValueError("Duplicate, development probe or missing family")
        seen.add(q)
        refs = row["source_hints"]
        if not set(refs) <= sources or (
            row["proposed"] in ("adequate", "scope") and not refs
        ):
            raise ValueError("Missing paper")
        pair = row.get("fictional_pair")
        if row["proposed"] == "conflict":
            if (
                refs
                or not pair
                or len(pair) != 2
                or len(set(pair)) != 2
                or not all(pair)
            ):
                raise ValueError("Keep fictional pairs separate")
        elif pair is not None:
            raise ValueError("Unexpected fictional evidence")
        row["id"] = question_id(row["question"])
    return rows


def write(path: Path, rows: list[dict], blank: str = "") -> None:
    if not rows:
        return

    # Untrusted paper and provider text must stay text in spreadsheet software.
    def cell(value):
        if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
            return "'" + value
        return value

    with path.open("x", encoding="utf-8-sig", newline="") as out:
        writer = csv.DictWriter(
            out, fieldnames=[*rows[0], *blank.split()], lineterminator="\n"
        )
        writer.writeheader()
        for row in rows:
            writer.writerow({k: cell(v) for k, v in row.items()})


def references(folder: Path, rows: list[dict], rng: random.Random) -> None:
    selected = set()
    for group, n in OVERLAP.items():
        selected.update(
            rng.sample([r["id"] for r in rows if r["proposed"] == group], n)
        )
    key = []
    questions = []
    for r in rows:
        key.append(
            {
                "id": r["id"],
                "family": r["family"],
                "proposed": r["proposed"],
                "source_hints": " ".join(r["source_hints"]),
                "second_review": r["id"] in selected,
            }
        )
        a, b = r.get("fictional_pair", ["", ""])
        questions.append(
            {
                "id": r["id"],
                "question_fa": r["question"],
                "fictional_A": a,
                "fictional_B": b,
            }
        )
    write(folder / "coordinator.csv", key)
    blank = "keep_revise_exclude corpus_sufficient allowed_action required_slots reference_claims forbidden_claims source_spans missing_information risk rationale"
    rng.shuffle(questions)
    write(folder / "reviewer-1.csv", questions, blank)
    sample = [q for q in questions if q["id"] in selected]
    rng.shuffle(sample)
    write(folder / "reviewer-2.csv", sample, blank)


def papers(folder: Path, corpus: Snapshot, rng: random.Random) -> None:
    sources = [
        {"source_id": k, "attribution": s.attribution, "license": LICENSE}
        for k, s in corpus.sources.items()
    ]
    write(
        folder / "sources.csv",
        sources,
        "eligible version jurisdiction study_type subfield rights_checked superseded_by evidence_family quality justification",
    )
    by_id = {a.id: a for a in corpus.assertions}
    assertions = [
        dict(
            id=a.id,
            source=a.source_id,
            anchor=a.anchor,
            passage=a.passage,
            **a.slot.model_dump(),
            object_id=a.object_id,
            modality=a.modality,
            polarity=a.polarity,
        )
        for a in by_id.values()
    ]
    write(
        folder / "assertions.csv",
        assertions,
        "span_valid scope_valid direction_valid correction justification",
    )
    pairs = []
    for observation in corpus.inferences:
        pair = {}
        for side in ("left", "right"):
            a = by_id[getattr(observation, side)]
            start, end = getattr(observation, side + "_span")
            pair[side + "_id"] = a.id
            pair[side + "_anchor"] = f"{a.anchor} within passage [{start},{end})"
            pair[side + "_statement"] = a.passage[start:end]
            pair[side + "_attribution"] = corpus.sources[a.source_id].attribution
        pairs.append({**pair, "license": LICENSE})
    rng.shuffle(pairs)
    write(
        folder / "pairs.csv",
        pairs,
        "same_scope independent_sources label severity disputed_slot resolvable rationale",
    )


def answers(
    folder: Path,
    paths: list[Path],
    bank: list[dict],
    snapshot_hash: str,
    rng: random.Random,
) -> None:
    allowed = {r["question"]: r["id"] for r in bank if not r.get("fictional_pair")}
    profiles = set()
    key = []
    rows = []
    claims = []
    contexts = []
    for path in paths:
        report = json.loads(path.read_text())
        q = report["question"]
        question_id = allowed.pop(q, None)
        if not question_id or Counter(
            item["arm"] for item in report["results"]
        ) != Counter(ARMS):
            raise ValueError(
                "Unknown, constructed or repeated item, or incomplete arm set"
            )
        for item in report["results"]:
            code = f"r-{rng.getrandbits(64):016x}"
            key.append(
                {
                    "id": code,
                    "question_id": question_id,
                    "arm": item["arm"],
                    "error": item.get("error", ""),
                }
            )
            if "error" in item:
                continue
            result = Result.model_validate_json(json.dumps(item))
            profiles.add(result.profile)
            if result.snapshot_hash != snapshot_hash or len(profiles) > 1:
                raise ValueError("Mixed snapshots or profiles")
            # First assess the answer without retrieval information. Grounding is a second pass.
            rows.append({"id": code, "question_fa": q, "answer_fa": result.answer_fa})
            for number, claim in enumerate(result.claims, 1):
                claims.append(
                    {
                        "id": code,
                        "claim_number": number,
                        "text_fa": claim.text_fa,
                        "citations": " ".join(claim.evidence_ids),
                    }
                )
            visible = {
                c.evidence.id: c.evidence
                for c in result.candidates
                if c.disposition == "selected"
            }
            if tuple(visible) != result.context_ids:
                raise ValueError("Context mismatch")
            for p in visible.values():
                source = result.sources[p.source_id]
                contexts.append(
                    {
                        "id": code,
                        "passage_id": p.id,
                        "passage": p.passage,
                        "anchor": p.anchor,
                        "attribution": source.attribution,
                        "license": source.license,
                    }
                )
    rng.shuffle(rows)
    rng.shuffle(claims)
    rng.shuffle(contexts)
    write(folder / "answer-key.csv", key)
    write(
        folder / "answers.csv",
        rows,
        "correct complete severity certainty_appropriate abstention_appropriate context_sufficient rationale",
    )
    write(
        folder / "claims.csv",
        claims,
        "reference_support context_support citation_valid severity rationale",
    )
    write(folder / "contexts.csv", contexts)


def export(folder: Path, corpus: Snapshot, seed: int, reports: list[Path]) -> None:
    bank = load_bank(set(corpus.sources))
    folder.mkdir(parents=True, exist_ok=False)
    rng = random.Random(seed)
    references(folder, bank, rng)
    papers(folder, corpus, rng)
    if reports:
        answers(folder, reports, bank, corpus.digest, rng)
    (folder / "manifest.json").write_text(
        json.dumps(
            {
                "snapshot": corpus.version,
                "snapshot_hash": corpus.digest,
                "bank_sha256": sha256(BANK.read_bytes()).hexdigest(),
                "seed": seed,
                "phase": "candidate",
                "reports": len(reports),
            },
            indent=2,
        )
        + "\n"
    )


if __name__ == "__main__":
    from evidence.index import ResearchIndex

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--seed", type=int, required=True)
    parser.add_argument("--reports", type=Path, nargs="+", default=[])
    args = parser.parse_args()
    index = ResearchIndex()
    try:
        export(args.output, index.corpus, args.seed, args.reports)
    finally:
        index.close()
