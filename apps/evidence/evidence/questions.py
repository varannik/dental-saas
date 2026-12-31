"""The author's keep or remove decisions on the draft test questions.

The questions live in research/review, outside the package and the paper collection. Only the
decisions are written, to a separate file. A question that is reworded gets a new ID and is
open again.
"""

import json
import os
from pathlib import Path
from typing import Annotated, Literal

from pydantic import StringConstraints

from .evaluation import question_id
from .pipeline import ServiceError
from .schema import Record

FIELDS = ("family", "proposed", "question", "source_hints", "anchors", "reference")


class Decision(Record):
    decision: Literal["keep", "remove"] | None
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] = ""


def folder() -> Path:
    path = Path(os.getenv("EVIDENCE_REVIEW_DIR", ""))
    if not os.getenv("EVIDENCE_REVIEW_DIR") or not (path / "items.jsonl").is_file():
        raise ServiceError("QUESTIONS_NOT_AVAILABLE", 503)
    return path


def read_decisions(path: Path) -> dict[str, dict]:
    file = path / "decisions.json"
    return json.loads(file.read_text(encoding="utf8")) if file.exists() else {}


def questions() -> dict:
    path = folder()
    decisions = read_decisions(path)
    rows = []
    for line in (path / "items.jsonl").read_text(encoding="utf8").splitlines():
        item = json.loads(line)
        key = question_id(item["question"])
        known = decisions.get(key, {})
        rows.append(
            {
                "id": key,
                **{name: item[name] for name in FIELDS},
                "decision": known.get("decision"),
                "note": known.get("note", ""),
            }
        )
    return {"questions": rows}


def decide(key: str, change: Decision) -> dict:
    """Save one decision. The file is replaced in one step, so it is never half written."""
    path = folder()
    item = next((q for q in questions()["questions"] if q["id"] == key), None)
    if not item:
        raise ServiceError("UNKNOWN_QUESTION", 404)
    decisions = read_decisions(path)
    decisions.pop(key, None)
    if change.decision or change.note:
        # The question is repeated so that the file can be read on its own.
        decisions[key] = {"question": item["question"], **change.model_dump()}
    draft = path / ".decisions.tmp"
    try:
        draft.write_text(
            json.dumps(dict(sorted(decisions.items())), indent=2, ensure_ascii=False) + "\n",
            encoding="utf8",
        )
        draft.replace(path / "decisions.json")
    except OSError:
        raise ServiceError("DECISION_NOT_SAVED", 503) from None
    return {"id": key, **change.model_dump()}
