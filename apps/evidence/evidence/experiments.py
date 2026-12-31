"""Paired comparison and the isolated offline case."""

import json

from .calibration import Calibration, fingerprint
from .pipeline import ARMS, ServiceError, TextAPI, run
from .runtime import Index, prepare
from .schema import Analysis, Claim, Draft, Slot, Snapshot, Tier

DEMO_QUESTION = "Is method X recommended for adults with condition Y?"


class FixtureAPI:
    """Scripted replies only for the published fictional case. Never a provider fallback."""

    model = "scripted-demo-v1"

    async def analyze(self, question: str, vocabulary: dict) -> Analysis:
        return Analysis(
            intent="educational",
            slots=(
                Slot(
                    subject="method_x",
                    predicate="recommendation",
                    population="adult",
                    dentition="unspecified",
                    qualifier="condition_y",
                ),
            ),
            search_terms=("method X", "recommended"),
        )

    async def generate(
        self, question: str, context: str, tier: Tier, *, grounded: bool
    ) -> Draft:
        if not grounded:
            return Draft(
                claims=(
                    Claim(text="This is a test answer without a source.", evidence_ids=()),
                )
            )
        ids = {item["id"] for item in json.loads(context)}
        if "e1" not in ids:
            return Draft(claims=())
        return Draft(
            claims=(
                Claim(
                    text="The first fictional source recommends method X for adults with condition Y.",
                    evidence_ids=("e1",),
                ),
            )
        )


async def compare(
    question: str,
    corpus: Snapshot,
    api: TextAPI,
    *,
    index: Index | None = None,
    calibration: Calibration | None = None,
) -> dict:
    """Analyze once, keep technical failures separate, and never retry a billed call."""
    analysis, plan = await prepare(question, corpus, api, index)
    rows = []
    failed = abstained = 0
    for arm in ARMS:
        try:
            result = await run(
                question,
                analysis,
                corpus,
                api,
                arm,
                retrieval=plan,
                calibration=calibration,
            )
        except ServiceError as exc:
            rows.append({"arm": arm, "error": exc.code})
            failed += 1
        else:
            rows.append(result.model_dump(mode="json"))
            abstained += result.tier == "abstain"
    return {
        "question": question,
        "results": rows,
        "counts": {
            "attempted": len(rows),
            "failed": failed,
            "abstained": abstained,
            "answered": len(rows) - failed - abstained,
        },
    }


def development_rows(report: dict, family: str) -> list[dict]:
    """Keep labels blank. Reviewers score the unguarded outputs for identical contexts."""
    by_arm = {r["arm"]: r for r in report["results"]}
    rows = []
    for base, guarded in (("A", "C"), ("B", "D")):
        original, decision = by_arm[base], by_arm[guarded]
        if (
            "error" in original
            or "error" in decision
            or not decision["confidence"]
            or original["context_hash"] != decision["context_hash"]
            or original["profile"] != decision["profile"]
        ):
            raise ValueError("Incomplete or unmatched calibration pair")
        rows.append(
            {
                "split": "development",
                "family": family,
                "question_id": fingerprint(report["question"]),
                "profile": original["profile"],
                "baseline": base,
                "context_hash": original["context_hash"],
                "raw": decision["confidence"]["raw"],
                "correct": None,
            }
        )
    return rows
