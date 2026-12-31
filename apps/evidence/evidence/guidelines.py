"""The guideline collection: seven licensed papers and draft relations read from their tables.

`data/guidelines.json` names each relation by its place and an exact quote. The relations were
proposed by a language model and stay drafts until a dentist has checked them.
"""

import csv
import json
from pathlib import Path

from .changes import Changes, Edge, Paper, manifest, passage_hash
from .corpus import DATA
from .pipeline import ServiceError
from .schema import Passage, Slot

COLUMNS = (
    "id,source,anchor,passage,statement,subject,predicate,population,dentition,qualifier,"
    "object_id,modality,polarity,span_valid,scope_valid,direction_valid,correction,justification"
).split(",")


def package() -> dict:
    return json.loads((DATA / "guidelines.json").read_text())


def papers(data: dict) -> Changes:
    """Only the guidelines: every paper of the original collection is taken out."""
    return Changes(
        papers={k: Paper(**v) for k, v in data["papers"].items()},
        removed_papers=tuple(manifest()["papers"]),
        subjects={k: tuple(v) for k, v in data["subjects"].items()},
        predicates={k: tuple(v) for k, v in data["predicates"].items()},
    )


def locate(relation: dict, passages: list[Passage]) -> Edge:
    """Bind a relation to the one passage that holds its quote."""
    number, place = relation["place"].split("/", 1)
    found = [
        p
        for p in passages
        if p.anchor.startswith(f"PMC{number}/{place} [") and relation["quote"] in p.passage
    ]
    if len(found) != 1 or found[0].passage.count(relation["quote"]) != 1:
        raise ValueError(f"The quote for {relation['place']} is not in exactly one place.")
    part = found[0]
    start = part.passage.index(relation["quote"])
    return Edge(
        passage_id=part.id,
        passage_hash=passage_hash(part.passage),
        source_id=part.source_id,
        statement=(start, start + len(relation["quote"])),
        slot=Slot(
            **{
                k: relation[k]
                for k in ("subject", "predicate", "population", "dentition", "qualifier")
            }
        ),
        object_id=relation["object"],
        polarity=relation["polarity"],
        modality=relation["modality"],
        draft=True,
    )


def check_replaceable(current: Changes, data: dict) -> None:
    """Do not discard work done in the lab: other papers, or relations a person added."""
    if set(current.papers) - set(data["papers"]) or any(not e.draft for e in current.edges):
        raise ServiceError("LAB_EDITS_WOULD_BE_LOST", 409)


def write_sheet(path: Path, edges: tuple[Edge, ...], passages: list[Passage]) -> None:
    """The form on which a dentist checks each draft. The last five columns are theirs."""
    parts = {p.id: p for p in passages}
    with path.open("x", encoding="utf-8-sig", newline="") as target:
        sheet = csv.DictWriter(target, COLUMNS, restval="")
        sheet.writeheader()
        for e in edges:
            part = parts[e.passage_id]
            sheet.writerow(
                {
                    "id": e.passage_id,
                    "source": e.source_id,
                    "anchor": part.anchor,
                    "passage": part.passage,
                    "statement": part.passage[slice(*e.statement)],
                    **e.slot.model_dump(),
                    "object_id": e.object_id,
                    "modality": e.modality,
                    "polarity": e.polarity,
                }
            )


def load_guidelines(sheet: Path | None = None) -> dict:
    from .changes import load, merge
    from .corpus import E5, collection, fetch
    from .index import build_index

    data = package()
    check_replaceable(load(), data)
    changes = papers(data)
    active = merge(manifest(), changes)
    fetch(active)
    _, passages, _ = collection(active, E5())
    edges = tuple(locate(r, passages) for r in data["relations"])
    if sheet:
        write_sheet(sheet, edges, passages)
    return build_index(changes.model_copy(update={"edges": edges}))
