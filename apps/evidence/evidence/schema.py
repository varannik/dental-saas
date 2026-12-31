"""The question, evidence snapshot and model response have separate trust boundaries."""

from hashlib import sha256
from importlib.resources import files
from itertools import combinations
from pathlib import Path
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

type Key = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_.-]{0,79}$")]
type Text = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)
]
type Arm = Literal["L", "T", "A", "B", "C", "D"]
type Tier = Literal["unrestricted", "direct", "qualified", "abstain"]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class Question(Record):
    question: Text


class Slot(Record):
    """One required relation under one exact scope. Unknown scope is never a wildcard."""

    subject: Key
    predicate: Key
    population: Literal["adult", "child", "unspecified"]
    dentition: Literal["primary", "permanent", "unspecified"]
    qualifier: Key  # e.g. a temporal or severity restriction in the frozen vocabulary


class Analysis(Record):
    intent: Literal["educational", "patient_specific", "unrelated", "clarify"]
    slots: tuple[Slot, ...] = Field(max_length=6)
    search_terms: tuple[Text, ...] = Field(max_length=12)

    @model_validator(mode="after")
    def unique_slots(self) -> Self:
        if len(self.slots) != len(set(self.slots)):
            raise ValueError("Duplicate required slot")
        return self


class Source(Record):
    family: Key
    attribution: Text
    license: Literal["CC-BY-4.0", "synthetic"]
    quality: float = Field(ge=0, le=1)
    allow_provider: bool


class Passage(Record):
    id: Key
    source_id: Key
    anchor: Text
    passage: Text


class Assertion(Passage):
    slot: Slot
    object_id: Key
    polarity: Literal["positive", "negative"]
    modality: Literal["descriptive", "conditional", "strong"]
    draft: bool = False  # Not yet checked by a dentist. Shown as such in the lab.

    def needs_inference(self, other: "Assertion") -> bool:
        return (self.slot, self.modality, self.object_id, self.polarity) == (
            other.slot,
            other.modality,
            other.object_id,
            other.polarity,
        )


class Direction(Record):
    entailment: float = Field(ge=0, le=1)
    neutral: float = Field(ge=0, le=1)
    contradiction: float = Field(ge=0, le=1)

    @model_validator(mode="after")
    def distribution(self) -> Self:
        if abs(self.entailment + self.neutral + self.contradiction - 1) > 1e-6:
            raise ValueError("Invalid label probabilities")
        return self


class Inference(Record):
    left: Key
    right: Key
    left_span: tuple[int, int]
    right_span: tuple[int, int]
    forward: Direction
    reverse: Direction


class Snapshot(Record):
    version: Key
    subjects: dict[Key, tuple[Text, ...]]
    predicates: dict[Key, tuple[Text, ...]]
    sources: dict[Key, Source]
    assertions: tuple[Assertion, ...]
    nli_model: str | None = None
    inferences: tuple[Inference, ...] = ()

    @model_validator(mode="after")
    def check_references(self) -> Self:
        ids = set()
        for entry in self.assertions:
            if entry.id in ids or entry.source_id not in self.sources:
                raise ValueError("Duplicate assertion or missing source")
            if not self.subjects.get(entry.slot.subject) or not self.predicates.get(
                entry.slot.predicate
            ):
                raise ValueError("Missing concept or predicate")
            ids.add(entry.id)
        lengths = {a.id: len(a.passage) for a in self.assertions}
        seen = set()
        for pair in self.inferences:
            identity = (pair.left, pair.right)
            if not self.nli_model or pair.left >= pair.right or identity in seen:
                raise ValueError("Invalid directional pair")
            seen.add(identity)
            for key, (start, end) in (
                (pair.left, pair.left_span),
                (pair.right, pair.right_span),
            ):
                if not 0 <= start < end <= lengths.get(key, 0):
                    raise ValueError("NLI span is outside the source passage")
        if self.nli_model:
            expected = {
                (a.id, b.id)
                for a, b in combinations(sorted(self.assertions, key=lambda x: x.id), 2)
                if a.needs_inference(b)
            }
            if seen != expected:
                raise ValueError("Inconsistent inference coverage")
        return self

    @property
    def digest(self) -> str:
        return sha256(self.model_dump_json(exclude_defaults=True).encode()).hexdigest()

    def vocabulary(self) -> dict:
        return {
            "subjects": self.subjects,
            "predicates": self.predicates,
            "qualifiers": sorted({item.slot.qualifier for item in self.assertions}),
        }


def snapshot(path: Path | None = None, *, demo: bool = False) -> Snapshot:
    name = "fictional.json" if demo else "review.json"
    source = path or files("evidence").joinpath("data", name)
    return Snapshot.model_validate_json(source.read_bytes())


class Claim(Record):
    text: Text
    evidence_ids: tuple[Key, ...] = Field(max_length=6)


class Draft(Record):
    """Only these claims are rendered. The provider cannot set a tier or a citation URL."""

    claims: tuple[Claim, ...] = Field(max_length=8)
