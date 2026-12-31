"""Table rows as passages, and the draft relations of the guideline collection."""

import csv

import pytest

from evidence.changes import Changes, Edge, manifest, merge, passage_hash
from evidence.corpus import parse_tables
from evidence.guidelines import (
    check_replaceable,
    locate,
    package,
    papers,
    write_sheet,
)
from evidence.pipeline import ServiceError
from evidence.schema import Passage

LONG = "For low-risk adults, routine application of this varnish in the office is not recommended"


def article(tables: str) -> bytes:
    return f"<r><article><body><sec>{tables}</sec></body></article></r>".encode()


def table(body: str, caption="<caption><p>Advice</p></caption>", extra="") -> str:
    return (
        f'<table-wrap id="T1">{caption}<table><thead><tr><th>Topic</th><th>Text</th>'
        f"<th>Source</th></tr></thead><tbody>{body}</tbody></table>{extra}</table-wrap>"
    )


def test_a_recommendation_with_several_sources_is_one_passage():
    body = (
        '<tr><td colspan="3">Fluoride</td></tr>'
        f'<tr><td rowspan="2">Varnish</td><td rowspan="2">{LONG}</td><td>A</td></tr>'
        "<tr><td>B</td></tr>"
        f"<tr><td>Gel</td><td>{LONG}</td><td>C</td></tr>"
    )
    assert parse_tables(article(table(body))) == {
        "T1/r2": f"Fluoride. Topic: Varnish; Text: {LONG}; Source: A, B (Table: Advice)",
        "T1/r4": f"Fluoride. Topic: Gel; Text: {LONG}; Source: C (Table: Advice)",
    }


def test_a_table_without_caption_stays_whole_and_line_breaks_separate_words():
    body = f"<tr><td>Grade:<break/>B</td><td>{LONG}</td><td>100%<break/>Strong</td></tr>"
    assert parse_tables(article(table(body, caption=""))) == {
        "T1/box": f"Topic | Text | Source | Grade: B | {LONG} | 100% Strong"
    }


@pytest.mark.parametrize(
    "change",
    [
        {"caption": "<caption><p>Adapted from another guideline</p></caption>"},
        {"extra": "<table-wrap-foot><p>Reprinted with permission</p></table-wrap-foot>"},
        {"extra": "<attrib>Another owner</attrib>"},
        {"extra": "<permissions/>"},
    ],
)
def test_a_table_with_rights_of_its_own_is_left_out(change):
    row = f"<tr><td>Varnish</td><td>{LONG}</td><td>A</td></tr>"
    assert parse_tables(article(table(row)))
    assert parse_tables(article(table(row, **change))) == {}


def test_package_replaces_the_papers_and_names_every_topic():
    data = package()
    changes = papers(data)
    active = merge(manifest(), changes)
    assert set(active["papers"]) == set(data["papers"])
    assert active["edges"] == []
    for relation in data["relations"]:
        assert relation["subject"] in active["subjects"]
        assert relation["predicate"] in active["predicates"]
        assert relation["place"].split("/")[0] in data["papers"]
    places = [r["place"] for r in data["relations"]]
    assert len(places) == len(set(places)) == 83
    # A recommendation against something must never be stored as one in favour.
    for r in data["relations"]:
        against = "not recommended" in r["quote"] or "not to routinely" in r["quote"]
        assert (r["polarity"] == "negative") == against


def relation() -> tuple[dict, Passage]:
    chosen = package()["relations"][5]
    number, place = chosen["place"].split("/", 1)
    text = f"Text: {chosen['quote']}; Source: A"
    return chosen, Passage(
        id="p-1",
        source_id="pmc" + number,
        anchor=f"PMC{number}/{place} [0,{len(text)})",
        passage=text,
    )


def test_relation_is_a_draft_bound_to_its_exact_quote(tmp_path):
    chosen, part = relation()
    edge = locate(chosen, [part])
    assert edge.draft and edge.passage_hash == passage_hash(part.passage)
    assert part.passage[slice(*edge.statement)] == chosen["quote"]
    other = part.model_copy(update={"passage": "Something else"})
    for passages in ([], [other], [part, part]):
        with pytest.raises(ValueError):
            locate(chosen, passages)

    write_sheet(tmp_path / "sheet.csv", (edge,), [part])
    with (tmp_path / "sheet.csv").open(encoding="utf-8-sig") as source:
        (line,) = csv.DictReader(source)
    assert line["statement"] == chosen["quote"] and line["span_valid"] == ""


def test_loading_refuses_to_discard_lab_edits():
    data = package()
    chosen, part = relation()
    edge = locate(chosen, [part])
    check_replaceable(Changes(), data)
    check_replaceable(papers(data).model_copy(update={"edges": (edge,)}), data)
    own = Edge(**{**edge.model_dump(), "slot": edge.slot, "draft": False})
    with pytest.raises(ServiceError, match="LAB_EDITS_WOULD_BE_LOST"):
        check_replaceable(Changes(edges=(own,)), data)
