"""Edits to the paper collection, kept beside the original manifest and never inside it.

The editor service stores one file of changes. Every build applies it to the manifest and gives
the result its own version, so the original collection can always be restored.
"""

import hashlib
import json
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Request
from pydantic import Field, StringConstraints, ValidationError

from .corpus import DATA, ROOT
from .pipeline import ServiceError
from .schema import Assertion, Key, Record, Slot, Text

FILE = ROOT / "changes.json"

type Number = Annotated[str, StringConstraints(pattern=r"^[1-9]\d{3,9}$")]
type SourceId = Annotated[str, StringConstraints(pattern=r"^pmc[1-9]\d{3,9}$")]
type Quality = Annotated[float, Field(ge=0, le=1)]
type Names = Annotated[tuple[Text, ...], Field(min_length=1, max_length=12)]


class Paper(Record):
    doi: Text
    authors: Text
    quality: Quality
    allow_provider: bool
    paragraph_hash: Text
    # Pins the table rows. Papers without it are read as text only.
    table_hash: Text | None = None


class Edge(Record):
    """One relation, bound to the exact text of one passage."""

    passage_id: Key
    passage_hash: Text
    source_id: SourceId
    statement: tuple[int, int]
    slot: Slot
    object_id: Key
    polarity: Literal["positive", "negative"]
    modality: Literal["descriptive", "conditional", "strong"]
    draft: bool = False


class Changes(Record):
    papers: dict[Number, Paper] = {}
    removed_papers: tuple[Number, ...] = ()
    quality: dict[Number, Quality] = {}
    edges: tuple[Edge, ...] = ()
    removed_edges: tuple[Key, ...] = ()
    subjects: dict[Key, Names] = {}
    predicates: dict[Key, Names] = {}

    def summary(self) -> dict[str, int]:
        return {
            "papers_added": len(self.papers),
            "papers_removed": len(self.removed_papers),
            "quality_changed": len(self.quality),
            "relations_added": len(self.edges),
            "relations_removed": len(self.removed_edges),
        }


class AddPaper(Record):
    action: Literal["add_paper"]
    number: Number
    quality: Quality
    allow_provider: bool = False


class RemovePaper(Record):
    action: Literal["remove_paper"]
    source_id: SourceId


class SetQuality(Record):
    action: Literal["set_quality"]
    source_id: SourceId
    quality: Quality


class AddRelation(Record):
    action: Literal["add_relation"]
    passage_id: Key
    statement: tuple[int, int]
    slot: Slot
    object_id: Key
    polarity: Literal["positive", "negative"]
    modality: Literal["descriptive", "conditional", "strong"]
    # Search words for a topic or relation that is not in the collection yet.
    subject_names: tuple[Text, ...] = Field(default=(), max_length=12)
    predicate_names: tuple[Text, ...] = Field(default=(), max_length=12)


class RemoveRelation(Record):
    action: Literal["remove_relation"]
    passage_id: Key


class Restore(Record):
    action: Literal["restore"]


type Edit = Annotated[
    AddPaper | RemovePaper | SetQuality | AddRelation | RemoveRelation | Restore,
    Field(discriminator="action"),
]


class EditBody(Record):
    edit: Edit


async def read_edit(request: Request) -> Edit:
    """Strict models read JSON text. A decoded body would turn every tuple into a list."""
    try:
        return EditBody.model_validate_json(await request.body()).edit
    except ValidationError:
        raise ServiceError("INVALID_INPUT", 422) from None


def manifest() -> dict:
    return json.loads((DATA / "expanded.json").read_text())


def load(path: Path = FILE) -> Changes:
    if not path.is_file():
        return Changes()
    return Changes.model_validate_json(path.read_bytes())


def passage_hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def merge(base: dict, changes: Changes) -> dict:
    """The manifest as the next build should read it. Added relations are handled separately."""
    papers = {k: dict(v) for k, v in base["papers"].items()}
    papers.update({k: v.model_dump() for k, v in changes.papers.items()})
    for number, quality in changes.quality.items():
        if number in papers:
            papers[number]["quality"] = quality
    for number in changes.removed_papers:
        papers.pop(number, None)
    return {
        **base,
        "papers": papers,
        "subjects": {
            **base["subjects"],
            **{k: list(v) for k, v in changes.subjects.items()},
        },
        "predicates": {
            **base["predicates"],
            **{k: list(v) for k, v in changes.predicates.items()},
        },
        "edges": [e for e in base["edges"] if e["paragraph"].split("/")[0] in papers],
    }


def without(values: tuple[str, ...], value: str) -> tuple[str, ...]:
    return tuple(v for v in values if v != value)


def revise(
    changes: Changes,
    edit: Edit,
    base: dict,
    assertions: tuple[Assertion, ...],
    passages: dict[str, tuple[str, str]],
    paper: Paper | None = None,
) -> Changes:
    """Apply one edit. `passages` maps an ID to its paper and text in the current collection."""
    current = merge(base, changes)
    related = {a.id for a in assertions}
    added = {e.passage_id for e in changes.edges}

    def paper_number(source_id: str) -> str:
        number = source_id.removeprefix("pmc")
        if number not in current["papers"]:
            raise ServiceError("UNKNOWN_PAPER", 404)
        return number

    match edit:
        case Restore():
            return Changes()
        case AddPaper(number=number):
            if number in current["papers"]:
                raise ServiceError("PAPER_EXISTS", 409)
            quality = {**changes.quality, number: edit.quality}
            if number in base["papers"]:
                # It was removed earlier. Its reviewed relations return with it.
                if edit.quality == base["papers"][number]["quality"]:
                    quality.pop(number)
                return changes.model_copy(
                    update={
                        "removed_papers": without(changes.removed_papers, number),
                        "quality": quality,
                    }
                )
            if paper is None:
                raise ServiceError("PAPER_NOT_READ")
            return changes.model_copy(
                update={"papers": {**changes.papers, number: paper}}
            )
        case RemovePaper(source_id=source_id):
            number = paper_number(source_id)
            if len(current["papers"]) == 1:
                raise ServiceError("LAST_PAPER", 409)
            return changes.model_copy(
                update={
                    "papers": {k: v for k, v in changes.papers.items() if k != number},
                    "removed_papers": (*changes.removed_papers, number)
                    if number in base["papers"]
                    else changes.removed_papers,
                    "quality": {
                        k: v for k, v in changes.quality.items() if k != number
                    },
                    "edges": tuple(
                        e for e in changes.edges if e.source_id != source_id
                    ),
                }
            )
        case SetQuality(source_id=source_id):
            number = paper_number(source_id)
            if number in changes.papers:
                updated = changes.papers[number].model_copy(
                    update={"quality": edit.quality}
                )
                return changes.model_copy(
                    update={"papers": {**changes.papers, number: updated}}
                )
            quality = {**changes.quality, number: edit.quality}
            if edit.quality == base["papers"][number]["quality"]:
                quality.pop(number)
            return changes.model_copy(update={"quality": quality})
        case RemoveRelation(passage_id=passage_id):
            if passage_id not in related:
                raise ServiceError("UNKNOWN_RELATION", 404)
            if passage_id in added:
                return changes.model_copy(
                    update={
                        "edges": tuple(
                            e for e in changes.edges if e.passage_id != passage_id
                        )
                    }
                )
            return changes.model_copy(
                update={"removed_edges": (*changes.removed_edges, passage_id)}
            )
        case AddRelation(passage_id=passage_id, slot=slot):
            if passage_id not in passages:
                raise ServiceError("UNKNOWN_PASSAGE", 404)
            if passage_id in related:
                raise ServiceError("RELATION_EXISTS", 409)
            source_id, text = passages[passage_id]
            start, end = edit.statement
            if not 0 <= start < end <= len(text):
                raise ServiceError("INVALID_STATEMENT", 422)
            words = {
                "subjects": (slot.subject, edit.subject_names),
                "predicates": (slot.predicate, edit.predicate_names),
            }
            update: dict = {
                "edges": (
                    *changes.edges,
                    Edge(
                        passage_id=passage_id,
                        passage_hash=passage_hash(text),
                        source_id=source_id,
                        statement=edit.statement,
                        slot=slot,
                        object_id=edit.object_id,
                        polarity=edit.polarity,
                        modality=edit.modality,
                    ),
                )
            }
            for kind, (key, names) in words.items():
                if key not in current[kind]:
                    if not names:
                        raise ServiceError("NAMES_REQUIRED", 422)
                    update[kind] = {**getattr(changes, kind), key: names}
            return changes.model_copy(update=update)
    raise ServiceError("INVALID_INPUT", 422)
