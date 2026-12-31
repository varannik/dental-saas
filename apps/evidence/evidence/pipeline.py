"""Deterministic research stages shared by the CLI and the guarded HTTP endpoint."""

import json
import re
import unicodedata
from dataclasses import dataclass
from hashlib import sha256
from itertools import combinations
from statistics import fmean
from typing import Literal, Protocol

from .calibration import Calibration, fingerprint
from .nli import THRESHOLD
from .schema import (
    Analysis,
    Arm,
    Assertion,
    Claim,
    Draft,
    Inference,
    Passage,
    Record,
    Slot,
    Snapshot,
    Source,
    Tier,
)

ARMS: tuple[Arm, ...] = ("L", "T", "A", "B", "C", "D")
PIPELINE = "lexical-one-hop-dev-3"
DB_PIPELINE = "e5-pgvector-neo4j-nli-dev-4"
MAX_CONTEXT = 6
MAX_CANDIDATES = 30
MIN_SELECTION = 0.30
LOW, HIGH = 0.45, 0.80
REFUSED = ("patient_specific", "unrelated")  # The same for all six arms.
WEIGHTS = {"relevance": 0.45, "corroboration": 0.20, "quality": 0.35, "conflict": 0.40}
GRAPH_TEXT, GRAPH_MATCH = 0.7, 0.3


def graph_relevance(fused: float) -> float:
    return GRAPH_TEXT * fused + GRAPH_MATCH


@dataclass(frozen=True)
class Retrieval:
    """A single, shared database retrieval for a paired run."""

    text: dict[str, float]
    graph: dict[str, float]
    passages: tuple[Passage, ...]


class ServiceError(Exception):
    """Only stable codes cross the service boundary."""

    def __init__(self, code: str, status: int = 502):
        self.code = code
        self.status = status
        super().__init__(code)


class TextAPI(Protocol):
    model: str

    async def analyze(self, question: str, vocabulary: dict) -> Analysis: ...

    async def generate(
        self, question: str, context: str, tier: Tier, *, grounded: bool
    ) -> Draft: ...


type Label = Literal["consistent", "contradictory", "unknown"]


class Pair(Record):
    left: str
    right: str
    label: Label
    reason: str
    inference: Inference | None = None


class Candidate(Record):
    evidence: Assertion | Passage
    relevance: float
    quality: float
    corroboration: float
    contradiction: int
    selection_score: float
    disposition: Literal["selected", "below_threshold", "context_full"]


class Confidence(Record):
    coverage: float
    relevance: float
    consistency: float
    quality: float
    raw: float
    calibrated: float | None = None
    calibration_id: str | None = None


class Result(Record):
    pipeline_version: str = PIPELINE
    profile: str
    arm: Arm
    nli_model: str | None = None
    snapshot_version: str
    snapshot_hash: str
    model: str
    analysis: Analysis
    context_ids: tuple[str, ...]
    context_hash: str
    candidates: tuple[Candidate, ...]
    sources: dict[str, Source]
    pairs: tuple[Pair, ...]
    confidence: Confidence | None
    policy_tier: Tier
    tier: Tier
    reason: str
    generated: bool
    claims: tuple[Claim, ...]
    answer: str


def normalize(text: str) -> str:
    folded = unicodedata.normalize("NFKC", text).casefold()
    folded = folded.translate(
        str.maketrans("يك۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "یک01234567890123456789")
    )
    return " ".join(re.findall(r"\w+", folded))


def linked(question: str, aliases: tuple[str, ...]) -> bool:
    words = f" {normalize(question)} "
    return any(
        f" {normalize(alias)} " in words for alias in aliases if normalize(alias)
    )


def retrieve(
    question: str, analysis: Analysis, corpus: Snapshot, arm: Arm
) -> dict[str, float]:
    """Text uses only passage words. Graph follows a linked subject to matching scoped edges."""
    if arm == "L":
        return {}
    aliases = [
        alias
        for name, names in corpus.subjects.items()
        if linked(question, names)
        for alias in names
    ]
    terms = set(
        normalize(" ".join([question, *aliases, *analysis.search_terms])).split()
    )
    hits = {}
    for item in corpus.assertions:
        overlap = terms.intersection(normalize(item.passage).split())
        if overlap:
            hits[item.id] = len(overlap)
    order = sorted(hits, key=lambda i: (-hits[i], i))
    text = {key: 61 / (60 + rank) for rank, key in enumerate(order[:30], 1)}
    if arm == "T":
        return text
    wanted = set(analysis.slots)
    # Retrieve both polarities even if one lacks lexical overlap. No query-generated code.
    return {
        item.id: graph_relevance(text.get(item.id, 0.0))
        for item in corpus.assertions
        if item.slot in wanted and linked(question, corpus.subjects[item.slot.subject])
    }


def compare(a: Assertion, b: Assertion, inference: Inference | None = None) -> Pair:
    label: Label
    if (a.slot.subject, a.slot.predicate) != (b.slot.subject, b.slot.predicate):
        label, reason = "unknown", "different_relation"
    elif a.slot != b.slot:
        label, reason = "unknown", "different_scope"
    elif (a.object_id, a.modality) != (b.object_id, b.modality):
        label, reason = "unknown", "requires_review"
    elif a.polarity != b.polarity:
        label, reason = "contradictory", "opposite_polarity"
    elif inference:
        if (a.id, b.id) != (inference.left, inference.right):
            raise ServiceError("PAIR_ID_MISMATCH")
        directions = (inference.forward, inference.reverse)
        if min(d.contradiction for d in directions) >= THRESHOLD:
            label, reason = "contradictory", "bidirectional_contradiction"
        elif min(d.entailment for d in directions) >= THRESHOLD:
            label, reason = "consistent", "bidirectional_entailment"
        else:
            label, reason = "unknown", "requires_review"
        return Pair(
            left=a.id, right=b.id, label=label, reason=reason, inference=inference
        )
    else:
        label, reason = "consistent", "same_scoped_proposition"
    return Pair(left=a.id, right=b.id, label=label, reason=reason)


def pair_matrix(corpus: Snapshot, entries: tuple[Assertion, ...]) -> tuple[Pair, ...]:
    scores = {(p.left, p.right): p for p in corpus.inferences}
    pairs = []
    for a, b in combinations(sorted(entries, key=lambda item: item.id), 2):
        observation = scores.get((a.id, b.id))
        if corpus.nli_model and a.needs_inference(b) and observation is None:
            raise ServiceError("PAIR_SCORE_MISSING", 503)
        pairs.append(compare(a, b, observation))
    return tuple(pairs)


def selection_score(
    relevance: float, corroboration: float, quality: float, conflict: int
) -> float:
    return (
        WEIGHTS["relevance"] * relevance
        + WEIGHTS["corroboration"] * corroboration
        + WEIGHTS["quality"] * quality
        - WEIGHTS["conflict"] * conflict
    )


def select(
    corpus: Snapshot,
    ranks: dict[str, float],
    arm: Arm,
    passages: tuple[Passage, ...] | None = None,
    required: tuple[Slot, ...] = (),
) -> tuple[tuple[Candidate, ...], tuple[Pair, ...]]:
    pool = corpus.assertions if passages is None else passages
    entries = {item.id: item for item in pool if item.id in ranks}
    if entries.keys() != ranks.keys():
        raise ServiceError("UNKNOWN_PASSAGE")
    if len(entries) > MAX_CANDIDATES:
        raise ServiceError("CANDIDATE_LIMIT", 422)
    pairs = pair_matrix(
        corpus, tuple(i for i in entries.values() if isinstance(i, Assertion))
    )
    supporters: dict[str, set[str]] = {key: set() for key in entries}
    disputed: set[str] = set()
    for pair in pairs:
        if pair.label == "contradictory":
            disputed.update((pair.left, pair.right))
        elif pair.label == "consistent":
            for a, b in ((pair.left, pair.right), (pair.right, pair.left)):
                supporters[a].add(corpus.sources[entries[b].source_id].family)
    scores = {}
    for key, item in entries.items():
        source = corpus.sources[item.source_id]
        k = min(1.0, len(supporters[key] - {source.family}) / 2)
        d = int(key in disputed)
        scores[key] = Candidate(
            evidence=item,
            relevance=ranks[key],
            quality=source.quality,
            corroboration=k,
            contradiction=d,
            selection_score=selection_score(ranks[key], k, source.quality, d),
            disposition="selected",
        )
    active = arm in ("B", "D")
    priority = {
        i: c.selection_score if active else c.relevance for i, c in scores.items()
    }
    order = sorted(priority, key=lambda i: (-priority[i], i))
    # Each required relation keeps its best linked passage. Text results fill the rest.
    first: dict[Slot, str] = {}
    for key in order:
        item = entries[key]
        if isinstance(item, Assertion) and item.slot in required:
            first.setdefault(item.slot, key)
    kept = set(first.values())
    selected = 0
    for key in sorted(order, key=lambda i: i not in kept):
        if active and priority[key] < MIN_SELECTION:
            reason = "below_threshold"
        elif selected >= MAX_CONTEXT:
            reason = "context_full"
        else:
            selected += 1
            continue
        scores[key] = scores[key].model_copy(update={"disposition": reason})
    # Packing order is independent of the selection treatment.
    return tuple(scores[i] for i in sorted(ranks, key=lambda i: (-ranks[i], i))), pairs


def combine(
    corpus: Snapshot,
    text: dict[str, float],
    graph: dict[str, float],
    passages: tuple[Passage, ...] | None,
) -> tuple[dict[str, float], tuple[Passage, ...]]:
    """Text results plus the passages linked by the graph, the same for A to D.

    A linked passage keeps its annotation and its graph relevance, which is never below its
    text relevance. The others stay plain text: they are never compared or counted as proof.
    """
    found = {p.id: p for p in (corpus.assertions if passages is None else passages)}
    order = sorted(text.keys() - graph.keys(), key=lambda i: (-text[i], i))
    extra = order[: max(0, MAX_CANDIDATES - len(graph))]
    pool = tuple(a for a in corpus.assertions if a.id in graph) + tuple(
        Passage(**found[i].model_dump(include=set(Passage.model_fields))) for i in extra
    )
    return graph | {i: text[i] for i in extra}, pool


def policy(
    required: tuple[Slot, ...],
    chosen: tuple[Candidate, ...],
    pairs: tuple[Pair, ...],
    corpus: Snapshot,
    calibration: Calibration | None = None,
) -> tuple[Confidence, Tier, str]:
    visible = {
        c.evidence.id: c.evidence for c in chosen if isinstance(c.evidence, Assertion)
    }
    slots = {e.id: e.slot for e in corpus.assertions}
    disputed = {slots[p.left] for p in pairs if p.label == "contradictory"}
    uncertain = {slots[p.left] for p in pairs if p.reason == "requires_review"}
    blocked = disputed | uncertain
    covered = {item.slot for item in visible.values()} - blocked
    families: dict[str, list[float]] = {}
    support: dict[Slot, set[str]] = {}
    for item in visible.values():
        source = corpus.sources[item.source_id]
        families.setdefault(source.family, []).append(source.quality)
        support.setdefault(item.slot, set()).add(source.family)
    corroborated = {slot for slot in covered if len(support[slot]) >= 2}
    # A question that fits no relation has nothing required and nothing proven.
    total = max(1, len(required))
    v = len(covered) / total
    r = fmean(c.relevance for c in chosen) if chosen else 0.0
    k = len(corroborated) / total
    q = fmean(fmean(group) for group in families.values()) if families else 0.0
    score = Confidence(
        coverage=v, relevance=r, consistency=k, quality=q, raw=(v + r + k + q) / 4
    )
    value, low, high = score.raw, LOW, HIGH
    if calibration:
        value, low, high = (
            calibration.predict(score.raw),
            calibration.low,
            calibration.high,
        )
        score = score.model_copy(
            update={"calibrated": value, "calibration_id": calibration.digest}
        )
    if disputed:
        return score, "abstain", "UNRESOLVED_CRITICAL_CONFLICT"
    if uncertain:
        return score, "abstain", "NEEDS_REVIEW"
    if v < 1:
        return score, "abstain", "MISSING_REQUIRED_EVIDENCE"
    if value < low:
        return score, "abstain", "LOW_SUPPORT"
    if value < high:
        return score, "qualified", "LIMITED_SUPPORT"
    return score, "direct", "SUPPORTED"


def context_json(chosen: tuple[Candidate, ...]) -> str:
    return json.dumps(
        [{"id": c.evidence.id, "passage": c.evidence.passage} for c in chosen],
        ensure_ascii=False,
        separators=(",", ":"),
    )


def validate_claims(draft: Draft, arm: Arm, context_ids: tuple[str, ...]) -> None:
    for claim in draft.claims:
        ids = set(claim.evidence_ids)
        if (arm == "L" and ids) or (arm != "L" and not ids):
            raise ServiceError("INVALID_CITATION")
        if not ids.issubset(context_ids) or len(ids) != len(claim.evidence_ids):
            raise ServiceError("INVALID_CITATION")
        if re.search(r"https?://|www\.|[\[\]]", claim.text, re.IGNORECASE):
            raise ServiceError("INVALID_CITATION")
        if not re.search(r"[A-Za-z]", claim.text) or re.search(
            r"[\u0600-\u06ff]", claim.text
        ):
            raise ServiceError("INVALID_ANSWER_LANGUAGE")


def render(claims: tuple[Claim, ...], tier: Tier, reason: str) -> str:
    if not claims:
        return {
            "UNRESOLVED_CRITICAL_CONFLICT": "The evidence may be in conflict. No firm answer is given until the sources are reviewed.",
            "NEEDS_REVIEW": "It is unclear how the pieces of evidence relate to each other. They need review.",
            "OUT_OF_SCOPE": "This tool is only for research questions. It cannot diagnose or prescribe.",
            "CLARIFY": "Please state the topic and conditions of the question more clearly.",
            "MODEL_DECLINED": "The model gave no answer.",
        }.get(reason, "There is not enough evidence to answer this question.")
    lines = ["This answer is limited by the available evidence."] if tier == "qualified" else []
    for claim in claims:
        citations = " ".join(f"[{key}]" for key in claim.evidence_ids)
        lines.append(f"{claim.text} {citations}".strip())
    return "\n".join(lines)


def weigh(
    question: str,
    analysis: Analysis,
    corpus: Snapshot,
    arm: Arm,
    *,
    retrieval: Retrieval | None = None,
    calibration: Calibration | None = None,
) -> tuple[tuple[Candidate, ...], tuple[Pair, ...], Confidence | None, Tier, str]:
    """Every calculation before the answer is written. The lab shows this same result.

    Safety refusals are the same for every arm. Only C and D may decline for lack of evidence.
    """
    confidence = None
    tier: Tier = "unrestricted"
    reason = "POLICY_DISABLED"
    if analysis.intent in REFUSED:
        tier, reason = "abstain", "OUT_OF_SCOPE"

    passages: tuple[Passage, ...] | None = None
    ranks: dict[str, float] = {}
    if tier != "abstain" and arm != "L":
        if retrieval is None:
            ranks = retrieve(question, analysis, corpus, "T")
            graph = {} if arm == "T" else retrieve(question, analysis, corpus, arm)
        else:
            ranks, passages = retrieval.text, retrieval.passages
            graph = {} if arm == "T" else retrieval.graph
        if arm != "T":
            ranks, passages = combine(corpus, ranks, graph, passages)
    required = () if arm == "T" else analysis.slots
    candidates, pairs = select(corpus, ranks, arm, passages, required)
    if arm in ("C", "D") and tier != "abstain":
        chosen = tuple(c for c in candidates if c.disposition == "selected")
        ids = {c.evidence.id for c in chosen}
        # C only sees the packed context. D must remember opponents excluded by selection.
        ledger = (
            pairs
            if arm == "D"
            else tuple(p for p in pairs if p.left in ids and p.right in ids)
        )
        confidence, tier, reason = policy(
            analysis.slots, chosen, ledger, corpus, calibration
        )
        if analysis.intent == "clarify":
            tier, reason = "abstain", "CLARIFY"
    return candidates, pairs, confidence, tier, reason


async def run(
    question: str,
    analysis: Analysis,
    corpus: Snapshot,
    api: TextAPI,
    arm: Arm = "D",
    *,
    retrieval: Retrieval | None = None,
    calibration: Calibration | None = None,
) -> Result:
    pipeline = DB_PIPELINE if retrieval is not None else PIPELINE
    profile = fingerprint(
        json.dumps([pipeline, corpus.digest, api.model, getattr(api, "profile", "")])
    )
    if calibration and calibration.profile != profile:
        raise ServiceError("CALIBRATION_PROFILE_MISMATCH", 503)
    candidates, pairs, confidence, tier, reason = weigh(
        question,
        analysis,
        corpus,
        arm,
        retrieval=retrieval,
        calibration=calibration,
    )
    chosen = tuple(c for c in candidates if c.disposition == "selected")
    ids = tuple(c.evidence.id for c in chosen)

    context = context_json(chosen)
    generated = tier != "abstain"
    claims: tuple[Claim, ...] = ()
    if generated:
        if any(not corpus.sources[c.evidence.source_id].allow_provider for c in chosen):
            raise ServiceError("TRANSFER_NOT_APPROVED", 403)
        draft = await api.generate(question, context, tier, grounded=arm != "L")
        validate_claims(draft, arm, ids)
        claims = draft.claims
        if not claims:
            reason = "MODEL_DECLINED"
    return Result(
        pipeline_version=pipeline,
        profile=profile,
        arm=arm,
        nli_model=corpus.nli_model,
        snapshot_version=corpus.version,
        snapshot_hash=corpus.digest,
        model=api.model,
        analysis=analysis,
        context_ids=ids,
        context_hash=sha256(context.encode()).hexdigest(),
        candidates=candidates,
        sources={
            c.evidence.source_id: corpus.sources[c.evidence.source_id]
            for c in candidates
        },
        pairs=pairs,
        confidence=confidence,
        policy_tier=tier,
        tier=tier if claims else "abstain",
        reason=reason,
        generated=generated,
        claims=claims,
        answer=render(claims, tier, reason),
    )
