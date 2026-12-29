"""The calculation behind one question, step by step and without a language model.

The full system asks a language model which relations a question needs. Here the words of the
question decide, so the page works without a key. Everything after that is the same code.
"""

from .nli import THRESHOLD
from .pipeline import (
    ARMS,
    GRAPH_MATCH,
    GRAPH_TEXT,
    HIGH,
    LOW,
    MAX_CONTEXT,
    MIN_SELECTION,
    WEIGHTS,
    ServiceError,
    weigh,
)
from .schema import Analysis

MAX_SLOTS = 6
CONSTANTS = {
    "weights": WEIGHTS,
    "graph_text": GRAPH_TEXT,
    "graph_match": GRAPH_MATCH,
    "min_selection": MIN_SELECTION,
    "max_context": MAX_CONTEXT,
    "low": LOW,
    "high": HIGH,
    "nli_threshold": THRESHOLD,
}


def explain(index, question: str) -> dict:
    hits = {h.passage.id: h for h in index.search(question)}
    matches = index.matches(question)
    if not matches:
        raise ServiceError("NO_RELATION", 422)
    # The pipeline accepts six required relations. Keep those with the best search results.
    order = sorted(
        matches, key=lambda a: (-(hits[a.id].score if a.id in hits else 0), a.id)
    )
    slots = tuple(dict.fromkeys(a.slot for a in order))
    analysis = Analysis(intent="educational", slots=slots[:MAX_SLOTS], search_terms=())
    retrieval = index.retrieve(question, analysis)
    arms = []
    for arm in ARMS:
        candidates, pairs, confidence, tier, reason = weigh(
            question, analysis, index.corpus, arm, retrieval=retrieval
        )
        arms.append(
            {
                "arm": arm,
                "candidates": [c.model_dump(mode="json") for c in candidates],
                "pairs": [p.model_dump(mode="json") for p in pairs],
                "confidence": confidence.model_dump() if confidence else None,
                "tier": tier,
                "reason": reason,
            }
        )
    used = {c["evidence"]["id"] for a in arms for c in a["candidates"]}
    return {
        "question": question,
        "version": index.corpus.version,
        "constants": CONSTANTS,
        "slots": [s.model_dump() for s in analysis.slots],
        "matched_slots": len(slots),
        "ranks": {
            i: {"keyword": h.lexical, "vector": h.dense, "fused": h.score}
            for i, h in hits.items()
            if i in used
        },
        "sources": {k: v.model_dump() for k, v in index.corpus.sources.items()},
        "arms": arms,
    }
