"""Thesis metrics from adjudicated expert ratings and the matching six-arm reports.

research/evaluation.md defines every metric and rating value. Change both together.
"""

import csv
import hashlib
import json
from collections import Counter, defaultdict
from collections.abc import Iterable
from pathlib import Path
from random import Random
from typing import NamedTuple

from .calibration import metrics as calibration_metrics
from .pipeline import ARMS, Result, normalize
from .schema import Assertion
from .stats import (
    Counts,
    cohen_h,
    holm,
    interval,
    kappa,
    ratio,
    resamples,
    swap_test,
    wilson,
)

DEFINITIONS = "thesis-metrics-v2"
RESAMPLES = 5000
FEW_FAMILIES = 10

NA = "not_applicable"
GRADE = ("yes", "partial", "no")
SEVERITY = ("none", "minor", "major", "critical")
SUPPORT = ("supported", "unsupported", "wrong", NA)
YES_NO_NA = ("yes", "no", NA)
UNSURE = ("yes", "no", "unclear")
VALUES: dict[str, tuple[str, ...]] = {
    # answers.csv
    "correct": (*GRADE, NA),
    "complete": (*GRADE, NA),
    "severity": SEVERITY,
    "certainty_appropriate": YES_NO_NA,
    "abstention_appropriate": YES_NO_NA,
    "context_sufficient": (*GRADE, NA),
    # claims.csv
    "reference_support": SUPPORT[:3],
    "context_support": SUPPORT,
    "citation_valid": YES_NO_NA,
    # references.csv
    "keep_revise_exclude": ("keep", "revise", "exclude"),
    "corpus_sufficient": (*GRADE, "unclear"),
    "allowed_action": ("direct", "qualified", "clarify", "abstain", "out_of_scope"),
    "risk": SEVERITY,
    # pairs.csv
    "same_scope": UNSURE,
    "independent_sources": UNSURE,
    "label": ("consistent", "contradictory", "different_scope", "unclear"),
    "resolvable": UNSURE,
}
ORDERED = {
    "correct": GRADE,
    "complete": GRADE,
    "context_sufficient": GRADE,
    "corpus_sufficient": GRADE,
    "severity": SEVERITY,
    "risk": SEVERITY,
}
WITHHOLD = {"clarify", "abstain", "out_of_scope"}

# Metric name and the preferred direction. "neutral" metrics are context, not goals.
METRICS = {
    "hallucination_answers": "lower",
    "hallucination_claims": "lower",
    "hallucination_given_answer": "lower",
    "faithfulness": "higher",
    "accuracy": "higher",
    "accuracy_given_answer": "higher",
    "contradiction_rate": "lower",
    "contradicted_contexts": "lower",
    "correct_abstention": "higher",
    "over_abstention": "lower",
    "answer_coverage": "neutral",
}
COMPARISONS = (
    ("D", "L"),
    ("D", "T"),
    ("D", "A"),
    ("B", "A"),
    ("C", "A"),
    ("D", "B"),
    ("D", "C"),
)
# The only tested outcome is hallucination per answer. The rest is context.
PRIMARY = "hallucination_answers"
# Fixed before the test run. Only these receive p-values. H3 is the proposal's label.
TESTS = {(PRIMARY, "D", baseline): "H3" for baseline in ("L", "T", "A")}


class EvaluationError(ValueError):
    """Safe to print. Messages name files, columns and IDs, never question or answer text."""


class Unit(NamedTuple):
    result: Result
    counts: dict[str, Counts]
    correct: bool | None  # None when the reply was withheld.


def question_id(question: str) -> str:
    return "q-" + hashlib.sha256(normalize(question).encode()).hexdigest()[:12]


def sheet(path: Path, columns: Iterable[str]) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        missing = set(columns) - set(reader.fieldnames or ())
        if missing:
            raise EvaluationError(f"{path.name}: missing {', '.join(sorted(missing))}")
        return [{k: v or "" for k, v in row.items() if k} for row in reader]


def rating(path: Path, row: dict[str, str], column: str, *, blank=False) -> str:
    value = "_".join(row[column].strip().lower().split())
    if value not in VALUES[column] and not (blank and not value):
        where = " ".join(row[k] for k in key_columns(row))
        problem = f"unknown value {value!r}" if value else "blank"
        raise EvaluationError(f"{path.name}: {where}: {column} is {problem}")
    return value


def key_columns(row: Iterable[str]) -> tuple[str, ...]:
    if "left_id" in row:
        return ("left_id", "right_id")
    return ("id", "claim_number") if "claim_number" in row else ("id",)


def keyed(path: Path, columns: Iterable[str], keys: tuple[str, ...]) -> dict:
    out = {}
    for row in sheet(path, {*columns, *keys}):
        key = tuple(row[k].strip() for k in keys)
        if key in out:
            raise EvaluationError(f"{path.name}: {' '.join(key)} is repeated")
        out[key] = row
    return out


def load_reports(paths: list[Path], snapshot_hash: str) -> dict[str, dict]:
    reports: dict[str, dict] = {}
    profiles = set()
    for path in paths:
        report = json.loads(path.read_text(encoding="utf8"))
        key = question_id(report["question"])
        if key in reports:
            raise EvaluationError(f"{path.name}: {key} is reported twice")
        if Counter(r["arm"] for r in report["results"]) != Counter(ARMS):
            raise EvaluationError(f"{path.name}: expected each arm once")
        arms: dict[str, Result | None] = {}
        for item in report["results"]:
            if "error" in item:
                arms[item["arm"]] = None
                continue
            result = Result.model_validate_json(json.dumps(item))
            profiles.add(result.profile)
            if result.snapshot_hash != snapshot_hash or len(profiles) > 1:
                raise EvaluationError(f"{path.name}: mixed snapshots or profiles")
            arms[item["arm"]] = result
        reports[key] = arms
    return reports


def load_pair_labels(path: Path) -> dict[frozenset[str], str] | None:
    """Expert labels, or None while the exported sheet is absent or still entirely blank."""
    if not path.exists():
        return None
    rows = keyed(path, ["label"], ("left_id", "right_id"))
    if not any(row["label"].strip() for row in rows.values()):
        return None
    return {frozenset(k): rating(path, row, "label") for k, row in rows.items()}


def contradiction_counts(
    result: Result, labels: dict[frozenset[str], str] | None
) -> Counts | None:
    """Contradictory pairs and all pairs among the context passages with a graph relation.

    Plain text passages are never compared. None without a relation or with a missing pair.
    """
    ids = {
        c.evidence.id
        for c in result.candidates
        if c.disposition == "selected" and isinstance(c.evidence, Assertion)
    }
    if not ids:
        return None
    visible = [p for p in result.pairs if {p.left, p.right} <= ids]
    if len(visible) != len(ids) * (len(ids) - 1) // 2:
        return None
    found = 0
    for pair in visible:
        label = pair.label
        if labels is not None:
            expert = labels.get(frozenset((pair.left, pair.right)))
            if expert is None and (
                label == "contradictory" or pair.reason == "requires_review"
            ):
                raise EvaluationError(
                    f"pairs.csv: {pair.left} {pair.right} needs an expert label"
                )
            label = expert or label
        found += label == "contradictory"
    return found, len(visible)


def score(
    result: Result,
    action: str,
    correct: str,
    claims: list[tuple[str, str]],
    labels: dict[frozenset[str], str] | None,
) -> Unit:
    """Numerators and denominators for one reply. An absent metric does not apply to it."""
    answered = bool(result.claims)
    should_withhold = action in WITHHOLD
    unsupported = sum(reference != "supported" for reference, _ in claims)
    right = correct == "yes" if answered else should_withhold
    counts: dict[str, Counts] = {
        "hallucination_answers": (unsupported > 0, 1),
        "accuracy": (right, 1),
        "answer_coverage": (answered, 1),
        "correct_abstention" if should_withhold else "over_abstention": (
            not answered,
            1,
        ),
    }
    if answered:
        counts["hallucination_claims"] = (unsupported, len(claims))
        counts["hallucination_given_answer"] = (unsupported > 0, 1)
        counts["accuracy_given_answer"] = (right, 1)
        if result.context_ids:
            counts["faithfulness"] = (
                sum(context == "supported" for _, context in claims),
                len(claims),
            )
    pairs = contradiction_counts(result, labels) if result.arm != "L" else None
    if pairs is not None:
        counts["contradiction_rate"] = pairs
        # A context reduced to one passage has no pairs and leaves the rate above.
        counts["contradicted_contexts"] = (pairs[0] > 0, 1)
    return Unit(result, counts, right if answered else None)


def load(folder: Path, report_paths: list[Path]) -> tuple[dict, dict, dict]:
    """Join the sheets to the raw reports and refuse anything incomplete or mismatched."""
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf8"))
    reports = load_reports(report_paths, manifest["snapshot_hash"])
    families = {
        k[0]: row["family"].strip()
        for k, row in keyed(folder / "coordinator.csv", ["family"], ("id",)).items()
    }
    references = keyed(
        path := folder / "references.csv",
        ["keep_revise_exclude", "allowed_action"],
        ("id",),
    )
    actions = {}
    excluded = []
    for q in sorted(reports):
        if (q,) not in references or not families.get(q):
            raise EvaluationError(f"{q}: missing reference decision or family")
        row = references[(q,)]
        decision = rating(path, row, "keep_revise_exclude")
        if decision == "revise":
            raise EvaluationError(f"{path.name}: {q} still needs revision")
        if decision == "exclude":
            excluded.append(q)
        else:
            actions[q] = rating(path, row, "allowed_action")
    if not actions:
        raise EvaluationError("No question is left to evaluate")

    key = keyed(
        folder / "answer-key.csv", ["question_id", "arm", "error"], ("id",)
    )
    # A rating round may cover fewer versions than the reports, but always the tested ones.
    rated = tuple(manifest.get("arms", ARMS))
    needed = {arm for _, *pair in TESTS for arm in pair}
    if len(set(rated)) != len(rated) or not needed <= set(rated) <= set(ARMS):
        raise EvaluationError("manifest.json: the rated versions do not cover the tests")
    expected = {
        (q, arm): r for q, arms in reports.items() for arm, r in arms.items() if arm in rated
    }
    codes = {(row["question_id"], row["arm"]): k[0] for k, row in key.items()}
    if len(codes) != len(key) or codes.keys() != expected.keys():
        raise EvaluationError("answer-key.csv does not match the reports")
    answers = keyed(folder / "answers.csv", ["correct"], ("id",))
    claims_path = folder / "claims.csv"
    ratings = ["text", "reference_support", "context_support"]
    claim_rows: dict[str, dict[int, dict]] = defaultdict(dict)
    # The exporter omits this file when every reply was withheld.
    if claims_path.exists():
        rows = keyed(claims_path, ratings, ("id", "claim_number"))
        for (code, number), row in rows.items():
            claim_rows[code][int(number)] = row
    successful = {codes[k] for k, r in expected.items() if r}
    if {k[0] for k in answers} != successful or not claim_rows.keys() <= successful:
        raise EvaluationError("answers.csv or claims.csv does not match the reports")

    labels = load_pair_labels(folder / "pairs.csv")
    units: dict[str, dict[str, Unit]] = {arm: {} for arm in ARMS}
    failed: Counter[str] = Counter()
    for (q, arm), result in expected.items():
        code = codes[q, arm]
        if bool(key[(code,)]["error"]) != (result is None):
            raise EvaluationError(f"answer-key.csv: {code} disagrees on failure")
        if q not in actions:
            continue
        if result is None:
            failed[arm] += 1
            continue
        rows = claim_rows.get(code, {})
        texts = {n: normalize(row["text"]) for n, row in rows.items()}
        if texts != {n: normalize(c.text) for n, c in enumerate(result.claims, 1)}:
            raise EvaluationError(f"claims.csv: {code} differs from its report")
        supports = []
        for row in rows.values():
            context = rating(claims_path, row, "context_support")
            if (context == NA) != (not result.context_ids):
                raise EvaluationError(
                    f"claims.csv: {code}: use {NA} for context_support "
                    "only when the reply had no context"
                )
            supports.append((rating(claims_path, row, "reference_support"), context))
        answer = answers[(code,)]
        correct = rating(
            folder / "answers.csv", answer, "correct", blank=not result.claims
        )
        if result.claims and correct == NA:
            raise EvaluationError(f"answers.csv: {code} gave an answer, rate correct")
        units[arm][q] = score(result, actions[q], correct, supports, labels)
    info = {
        "questions": len(actions),
        "excluded_questions": excluded,
        "rated_arms": list(rated),
        "pair_labels": "system" if labels is None else "expert",
        "snapshot_hash": manifest["snapshot_hash"],
        "profile": next(
            (r.profile for arms in reports.values() for r in arms.values() if r), None
        ),
        "attempts": {
            arm: {
                "attempted": len(actions) if arm in rated else 0,
                "failed": failed[arm],
                "withheld": sum(u.correct is None for u in units[arm].values()),
                "answered": sum(u.correct is not None for u in units[arm].values()),
            }
            for arm in ARMS
        },
    }
    return units, {q: families[q] for q in actions}, info


def by_family(
    units: dict[str, Unit],
    metric: str,
    questions: Iterable[str],
    families: dict[str, str],
    order: list[str],
) -> list[Counts]:
    totals = {f: [0.0, 0.0] for f in order}
    for q in questions:
        n, d = units[q].counts.get(metric, (0, 0))
        totals[families[q]][0] += n
        totals[families[q]][1] += d
    return [(n, d) for n, d in totals.values()]


def pick(rows: list, draw: list[int]) -> list:
    return [rows[i] for i in draw]


def summarize(units, families, order, draws) -> list[dict]:
    table = []
    for arm in ARMS:
        for metric in METRICS:
            rows = by_family(units[arm], metric, units[arm], families, order)
            value = ratio(rows)
            contributing = sum(d > 0 for _, d in rows)
            bounds = method = None
            if value is not None:
                bounds = interval(lambda d, r=rows: ratio(pick(r, d)), draws)
                method = "family_bootstrap"
                if bounds is None and value in (0, 1):
                    # Zero observed events does not mean zero uncertainty.
                    bounds, method = wilson(value, contributing), "wilson_families"
            low, high = bounds or (None, None)
            table.append(
                {
                    "arm": arm,
                    "metric": metric,
                    "better": METRICS[metric],
                    "value": value,
                    "ci_low": low,
                    "ci_high": high,
                    "ci_method": method if bounds else None,
                    "numerator": int(sum(n for n, _ in rows)),
                    "denominator": int(sum(d for _, d in rows)),
                    "families": contributing,
                }
            )
    return table


def contrast(units, families, order, draws, rng) -> list[dict]:
    """First arm minus second, on questions where both arms ran without a technical failure."""
    table = []
    for metric in METRICS:
        for first, second in COMPARISONS:
            shared = sorted(units[first].keys() & units[second].keys())
            x, y = (
                by_family(units[arm], metric, shared, families, order)
                for arm in (first, second)
            )
            a, b = ratio(x), ratio(y)
            hypothesis = TESTS.get((metric, first, second))
            row = {
                "metric": metric,
                "better": METRICS[metric],
                "first": first,
                "second": second,
                "questions": len(shared),
                "first_value": a,
                "second_value": b,
                "difference": None,
                "ci_low": None,
                "ci_high": None,
                "effect_size_h": None,
                "hypothesis": hypothesis,
                "p_value": None,
                "p_holm": None,
            }
            if a is not None and b is not None:

                def difference(draw, x=x, y=y):
                    p, q = ratio(pick(x, draw)), ratio(pick(y, draw))
                    return None if p is None or q is None else p - q

                low, high = interval(difference, draws) or (None, None)
                row |= {
                    "difference": a - b,
                    "ci_low": low,
                    "ci_high": high,
                    "effect_size_h": cohen_h(a, b),
                }
                if hypothesis:
                    row["p_value"] = swap_test(x, y, len(draws), rng)
            table.append(row)
    groups = defaultdict(list)
    for row in table:
        if row["p_value"] is not None:
            groups[row["hypothesis"], row["metric"]].append(row)
    for rows in groups.values():
        for row, p in zip(rows, holm([r["p_value"] for r in rows]), strict=True):
            row["p_holm"] = p
    return table


def calibration_table(units, families, order, draws) -> list[dict]:
    """Confidence of C and D against the unguarded A and B answers on identical contexts."""
    table = []
    for guarded, base in (("C", "A"), ("D", "B")):
        groups: dict[str, list] = {f: [] for f in order}
        used = 0
        for q, unit in units[guarded].items():
            confidence, other = unit.result.confidence, units[base].get(q)
            if confidence is None or other is None or other.correct is None:
                continue
            if other.result.context_hash != unit.result.context_hash:
                raise EvaluationError(f"{q}: {base} and {guarded} contexts differ")
            groups[families[q]].append((confidence, other.correct))
            used += 1
        rows = list(groups.values())
        for name in ("raw", "calibrated"):
            pairs = [
                [(getattr(c, name), y) for c, y in g if getattr(c, name) is not None]
                for g in rows
            ]
            flat = [p for g in pairs for p in g]
            if flat and len(flat) != used:
                raise EvaluationError(f"{guarded}: calibration used on some replies only")
            entry = {
                "arm": guarded,
                "outcome_from": base,
                "score": name,
                "replies": len(flat),
                "without_outcome": len(units[guarded]) - used,
            }
            for metric in ("ece", "brier"):

                def statistic(draw, metric=metric, pairs=pairs):
                    chosen = [p for i in draw for p in pairs[i]]
                    return calibration_metrics(chosen)[metric] if chosen else None

                low, high = (flat and interval(statistic, draws)) or (None, None)
                entry |= {
                    metric: calibration_metrics(flat)[metric] if flat else None,
                    f"{metric}_ci_low": low,
                    f"{metric}_ci_high": high,
                }
            table.append(entry)
    return table


def warnings(info: dict, families: int, metrics: list[dict], calibration) -> list[str]:
    out = []
    if families < FEW_FAMILIES:
        out.append(
            f"Only {families} question families. Intervals and tests are unreliable."
        )
    if info["pair_labels"] == "system":
        out.append(
            "contradiction_rate uses the system's own pair labels, which also drive "
            "selection in B and D. Add expert labels in pairs.csv before reading it."
        )
    failed = sum(a["failed"] for a in info["attempts"].values())
    if failed:
        out.append(f"{failed} technical failures are excluded from every metric.")
    if all(r["ece"] is None for r in calibration if r["score"] == "calibrated"):
        out.append("No fitted calibration was active. ECE describes the raw score.")
    undefined = [f"{r['arm']}/{r['metric']}" for r in metrics if r["value"] is None]
    if undefined:
        out.append("Undefined, not zero: " + ", ".join(undefined))
    return out


def evaluate(
    folder: Path, reports: list[Path], seed: int, count: int = RESAMPLES
) -> dict:
    if count < 1:
        raise EvaluationError("Use at least one resample")
    units, families, info = load(folder, reports)
    order = sorted(set(families.values()))
    rng = Random(seed)
    draws = resamples(len(order), count, rng)
    metrics = summarize(units, families, order, draws)
    comparisons = contrast(units, families, order, draws, rng)
    calibration = calibration_table(units, families, order, draws)
    names = ("manifest", "coordinator", "references", "answer-key", "answers")
    inputs = [folder / (n + (".json" if n == "manifest" else ".csv")) for n in names]
    inputs += [p for n in ("claims.csv", "pairs.csv") if (p := folder / n).exists()]
    return {
        "definitions": DEFINITIONS,
        "primary_metric": PRIMARY,
        "seed": seed,
        "resamples": count,
        **info,
        "families": len(order),
        "warnings": warnings(info, len(order), metrics, calibration),
        "metrics": metrics,
        "comparisons": comparisons,
        "calibration": calibration,
        "inputs": {
            name: hashlib.sha256(p.read_bytes()).hexdigest()
            for name, p in [(p.name, p) for p in inputs] + [(str(p), p) for p in reports]
        },
    }


def save(result: dict, output: Path) -> None:
    output.mkdir(parents=True, exist_ok=False)
    text = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    (output / "evaluation.json").write_text(text, encoding="utf8")
    for name in ("metrics", "comparisons", "calibration"):
        rows = result[name]
        with (output / f"{name}.csv").open("x", encoding="utf-8-sig", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)


def agreement(first: Path, second: Path, seed: int, count: int = RESAMPLES) -> dict:
    """Compare two raters' independent copies of the same sheet, before adjudication."""
    if count < 1:
        raise EvaluationError("Use at least one resample")
    header = sheet(first, ())
    if not header:
        raise EvaluationError(f"{first.name}: no rows")
    keys = key_columns(header[0])
    columns = [c for c in header[0] if c in VALUES]
    if not columns:
        raise EvaluationError(f"{first.name}: no rating columns")
    left, right = (keyed(p, columns, keys) for p in (first, second))
    shared = sorted(left.keys() & right.keys())
    if not shared:
        raise EvaluationError("The two sheets share no items")
    draws = resamples(len(shared), count, Random(seed))
    table = []
    for column in columns:
        rows = [
            tuple(
                rating(path, side[k], column, blank=True)
                for path, side in ((first, left), (second, right))
            )
            for k in shared
        ]
        both = [r for r in rows if all(r)]
        scale = ORDERED.get(column)
        ranked = [r for r in both if scale and set(r) <= set(scale)]
        low, high = interval(
            lambda d, rows=rows: kappa([r for r in pick(rows, d) if all(r)]), draws
        ) or (None, None)
        table.append(
            {
                "column": column,
                "items": len(both),
                "blank": len(rows) - len(both),
                "agreement": sum(a == b for a, b in both) / len(both) if both else None,
                "kappa": kappa(both),
                "ci_low": low,
                "ci_high": high,
                "weighted_kappa": kappa(ranked, scale) if ranked else None,
            }
        )
    return {"shared_items": len(shared), "seed": seed, "agreement": table}
