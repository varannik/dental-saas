import pytest

from evidence.corpus import chunks, parse_paper, read_record


def paper():
    return (
        """<root xmlns="test"><article><front><article-meta>
    <article-id pub-id-type="pmcid">PMC42</article-id><article-id pub-id-type="doi">test-doi</article-id>
    <title-group><article-title>Dataset</article-title></title-group>
    <permissions><license><license_ref>https://creativecommons.org/licenses/by/4.0/</license_ref></license></permissions>
    </article-meta></front><body><sec id="Sec4"><p>tiny</p><p>Before <fig>art</fig>after
    <table-wrap>confidential</table-wrap> text """
        + "long " * 25
        + """</p></sec></body></article></root>"""
    ).encode()


def test_jats_anchors_preserve_tails_and_exclude_embedded_art():
    title, items = parse_paper(paper(), "42", "test-doi")
    assert title == "Dataset"
    assert items == {"Sec4/p2": "Before after text " + " ".join(["long"] * 25)}


@pytest.mark.parametrize("change", [b"PMC42", b"test-doi", b"by/4.0/"])
def test_wrong_record_or_restricted_rights_fail_closed(change):
    with pytest.raises(ValueError):
        parse_paper(paper().replace(change, b"different"), "42", "test-doi")


def test_long_paragraph_reversible_offsets_without_truncation():
    class Encoder:
        def tokens(self, text):
            return list(text)

    text = " ".join(["A lengthy sentence."] * 180)
    results = list(chunks(text, Encoder()))
    assert len(results) > 2
    assert " ".join(chunk for _, _, chunk in results) == text
    for start, end, chunk in results:
        assert text[start:end] == chunk
        assert len("passage: " + chunk) <= 512


def test_missing_section_id_uses_stable_ordinal():
    _, items = parse_paper(paper().replace(b' id="Sec4"', b""), "42", "test-doi")
    assert list(items) == ["section-1/p2"]


def test_record_gives_its_own_citation():
    names = "".join(
        f"<contrib><name><surname>{n}</surname></name></contrib>"
        for n in ("Paul", "Roe", "Lee")
    )
    xml = paper().replace(
        b"<permissions>",
        f"<contrib-group>{names}</contrib-group><pub-date><year>2025</year></pub-date>"
        "<pub-date><year>2024</year></pub-date><permissions>".encode(),
    )
    assert read_record(xml) == ("test-doi", "Paul et al. (2024)")
    with pytest.raises(ValueError, match="Incomplete"):
        read_record(paper())
