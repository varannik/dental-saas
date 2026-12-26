"""Monotone logistic calibration against paired, human-labelled development outcomes."""

import hashlib
import math
import os
from collections import defaultdict
from pathlib import Path
from statistics import fmean
from typing import Annotated, Literal

from pydantic import Field, model_validator

from .schema import Key, Record

type Unit = Annotated[float, Field(ge=0, le=1)]


class Example(Record):
    split: Literal["development"]
    family: Key
    question_id: Key
    profile: Key
    baseline: Literal["A", "B"]
    context_hash: Key
    raw: Unit
    correct: bool


class Calibration(Record):
    version: Literal["monotone-logistic-v1"]
    profile: Key
    training_digest: Key
    slope: float = Field(ge=0, le=50)
    intercept: float = Field(ge=-100, le=100)
    low: Unit
    high: Unit

    @model_validator(mode="after")
    def ordered(self):
        if self.low >= self.high:
            raise ValueError("Expected low < high")
        return self

    def predict(self, raw: float) -> float:
        return sigmoid(self.slope * raw + self.intercept)

    @property
    def digest(self):
        return fingerprint(self.model_dump_json())


def configured_calibration() -> Calibration | None:
    path = os.getenv("EVIDENCE_CALIBRATION")
    return Calibration.model_validate_json(Path(path).read_bytes()) if path else None


def fingerprint(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def sigmoid(z: float) -> float:
    return 1 / (1 + math.exp(-z))


def fit(rows: list[Example]) -> tuple[float, float]:
    """Fit the slope and intercept together. Penalize only the slope to avoid separation."""
    if {r.correct for r in rows} != {False, True}:
        raise ValueError("Calibration requires both outcomes in every training fold")
    # Safeguarded Newton steps on a strictly convex, two-parameter objective.
    slope, intercept = 0.0, 0.0
    ridge = 0.01

    def loss(a, b):
        return (
            sum(
                math.log1p(math.exp(a * r.raw + b)) - r.correct * (a * r.raw + b)
                for r in rows
            )
            + ridge * a * a / 2
        )

    for _ in range(60):
        g1, g2, aa, ab, bb = ridge * slope, 0.0, ridge, 0.0, 0.0
        for row in rows:
            x = row.raw
            p = sigmoid(slope * x + intercept)
            w = p * (1 - p)
            g1 += (p - row.correct) * x
            g2 += p - row.correct
            aa += w * x * x
            ab += w * x
            bb += w
        det = aa * bb - ab * ab
        if det <= 0:
            raise ValueError("Degenerate fit")
        da = (bb * g1 - ab * g2) / det
        db = (aa * g2 - ab * g1) / det
        if slope - da < 0 or slope - da > 50:
            da = slope - max(0.0, min(50.0, slope - da))
            db = (g2 - ab * da) / bb
        if abs(da) + abs(db) < 1e-8:
            break
        initial = loss(slope, intercept)
        step = 1.0
        while step > 1e-8 and loss(slope - step * da, intercept - step * db) > initial:
            step /= 2
        slope -= step * da
        intercept -= step * db
    return slope, intercept


def metrics(pairs: list[tuple[float, bool]]) -> dict:
    bins = defaultdict(list)
    for p, y in pairs:
        bins[min(4, int(p * 5))].append((p, y))
    return {
        "brier": fmean((p - y) ** 2 for p, y in pairs),
        "ece": sum(abs(sum(p - y for p, y in group)) for group in bins.values())
        / len(pairs),
        "bin_counts": [len(bins[i]) for i in range(5)],
    }


def train(rows: list[Example], low: float, high: float) -> tuple[Calibration, dict]:
    if len({r.profile for r in rows}) != 1:
        raise ValueError("Provide one pipeline, corpus and generator profile")
    families: dict[str, str] = {}
    seen = set()
    for r in rows:
        if families.setdefault(r.question_id, r.family) != r.family:
            raise ValueError("Same question in multiple families")
        key = (r.question_id, r.baseline)
        if key in seen:
            raise ValueError("Duplicate question and arm")
        seen.add(key)
    if len(seen) != 2 * len(families):
        raise ValueError("Both A and B outcomes are required per question")
    folds = sorted(set(families.values()))
    out: list[tuple[float, bool]] = []
    for fold in folds:
        a, b = fit([r for r in rows if r.family != fold])
        out.extend(
            (sigmoid(a * r.raw + b), r.correct) for r in rows if r.family == fold
        )
    a, b = fit(rows)
    artifact = Calibration(
        version="monotone-logistic-v1",
        profile=rows[0].profile,
        training_digest=fingerprint(
            "\n".join(sorted(r.model_dump_json() for r in rows))
        ),
        slope=a,
        intercept=b,
        low=low,
        high=high,
    )
    report = {
        "families": len(folds),
        "questions": len(families),
        "rows": len(rows),
        "raw": metrics([(r.raw, r.correct) for r in rows]),
        "leave_one_family_out": metrics(out),
    }
    return artifact, report
