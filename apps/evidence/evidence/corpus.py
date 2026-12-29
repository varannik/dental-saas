"""Build the development collection from fixed public JATS records and reviewed coordinates."""

import hashlib
import json
import time
from pathlib import Path
from xml.etree import ElementTree as ET

import httpx

from .schema import Assertion, Passage, Slot, Snapshot, Source

ROOT = Path(".research")
DATA = Path(__file__).parent / "data"
REVISION = "614241f622f53c4eeff9890bdc4f31cfecc418b3"
WEIGHTS = {
    "model.onnx": "ca456c06b3a9505ddfd9131408916dd79290368331e7d76bb621f1cba6bc8665",
    "tokenizer.json": "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
}


def digest(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


def file_hash(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def download(url: str, path: Path, expected: str | None = None) -> None:
    if path.is_file():
        if expected and file_hash(path) != expected:
            raise ValueError(f"Unexpected file hash for {path.name}")
        return
    path.parent.mkdir(exist_ok=True, parents=True)
    temporary = path.with_suffix(".partial")
    with httpx.stream("GET", url, follow_redirects=True, timeout=180) as response:
        response.raise_for_status()
        with temporary.open("wb") as f:
            for chunk in response.iter_bytes():
                f.write(chunk)
    if expected and file_hash(temporary) != expected:
        raise ValueError(f"Unexpected download for {path.name}")
    temporary.replace(path)


def paper_path(number: str) -> Path:
    return ROOT / "papers" / f"{number}.xml"


def fetch_paper(number: str) -> None:
    path = paper_path(number)
    if not path.exists():
        download(
            "https://pmc.ncbi.nlm.nih.gov/api/oai/v1/mh/"
            f"?verb=GetRecord&identifier=oai:pubmedcentral.nih.gov:{number}&metadataPrefix=pmc",
            path,
        )
        time.sleep(1)


def fetch(manifest: dict) -> None:
    for number in manifest["papers"]:
        fetch_paper(number)
    for name, expected in WEIGHTS.items():
        download(
            f"https://huggingface.co/intfloat/multilingual-e5-small/resolve/{REVISION}/onnx/{name}",
            ROOT / "e5" / name,
            expected,
        )


def prose(node: ET.Element) -> str:
    # Embedded figures and tables can carry separate rights. Keep the following text.
    pieces = [node.text or ""]
    for child in node:
        if child.tag not in {
            "fig",
            "table-wrap",
            "graphic",
            "supplementary-material",
            "media",
        }:
            pieces.append(prose(child))
        pieces.append(child.tail or "")
    return "".join(pieces)


def read_record(xml: bytes) -> tuple[str, str]:
    """The DOI and a short citation such as "Paul et al. (2025)", as the record states them."""
    root = ET.fromstring(xml)
    for node in root.iter():
        node.tag = node.tag.split("}")[-1]
    meta = root.find(".//article/front/article-meta")
    if meta is None:
        raise ValueError("Missing article")
    doi = meta.findtext("article-id[@pub-id-type='doi']")
    years = [int(y.text) for y in meta.findall("pub-date/year") if y.text]
    names = [
        n.text for n in meta.findall("contrib-group/contrib/name/surname") if n.text
    ]
    if not doi or not years or not names:
        raise ValueError("Incomplete article record")
    if len(names) > 2:
        names = [names[0] + " et al."]
    return doi, f"{' & '.join(names)} ({min(years)})"


def parse_paper(xml: bytes, number: str, doi: str) -> tuple[str, dict[str, str]]:
    root = ET.fromstring(xml)
    for node in root.iter():
        node.tag = node.tag.split("}")[-1]
    article = root.find(".//article")
    if article is None:
        raise ValueError("Missing article")
    meta = article.find("./front/article-meta")
    if (
        meta is None
        or meta.findtext("article-id[@pub-id-type='pmcid']") != f"PMC{number}"
        or meta.findtext("article-id[@pub-id-type='doi']") != doi
    ):
        raise ValueError("Source identity mismatch")
    if (
        meta.findtext("permissions/license/license_ref")
        != "https://creativecommons.org/licenses/by/4.0/"
    ):
        raise ValueError("Source rights require review")
    paragraphs = {}
    for position, sec in enumerate(article.findall("./body//sec"), 1):
        # Several publishers omit the JATS section ID. Ordinals are pinned by the text hash.
        section = sec.get("id") or f"section-{position}"
        for n, p in enumerate(sec.findall("p"), 1):
            text = " ".join(prose(p).split())
            if len(text) < 80:
                continue
            key = f"{section}/p{n}"
            if key in paragraphs:
                raise ValueError("Duplicate paragraph anchor")
            paragraphs[key] = text
    if not paragraphs:
        raise ValueError("No eligible evidence")
    title = meta.find("title-group/article-title")
    if title is None:
        raise ValueError("Missing article title")
    return "".join(title.itertext()), paragraphs


class E5:
    """Unpadded single sequences, mean pooling, L2 norm and exact cosine ranking."""

    def __init__(self, directory: Path = ROOT / "e5"):
        import onnxruntime as ort  # type: ignore[import-untyped]
        from tokenizers import Tokenizer  # type: ignore[import-untyped]

        if any(file_hash(directory / name) != value for name, value in WEIGHTS.items()):
            raise ValueError("Unverified embedding files")
        self.tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        self.tokenizer.no_truncation()
        self.tokenizer.no_padding()
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        self.model = ort.InferenceSession(
            str(directory / "model.onnx"), options, providers=["CPUExecutionProvider"]
        )

    def tokens(self, text: str) -> list[int]:
        return self.tokenizer.encode(text).ids

    def vector(self, text: str):
        import numpy as np

        ids = self.tokens(text)
        if len(ids) > 512:
            raise ValueError("Embedding input too long")
        x = np.asarray([ids], dtype=np.int64)
        inputs = {
            "input_ids": x,
            "attention_mask": np.ones_like(x),
            "token_type_ids": np.zeros_like(x),
        }
        v = self.model.run(None, inputs)[0][0].mean(axis=0)
        norm = np.linalg.norm(v)
        if v.shape != (384,) or not np.isfinite(norm) or norm <= 0:
            raise ValueError("Invalid embedding")
        return v / norm


def chunks(text: str, encoder: E5):
    start = 0
    while start < len(text):
        end = min(start + 1400, len(text))
        while len(encoder.tokens("passage: " + text[start:end])) > 512:
            end = start + (end - start) * 3 // 4
        if end < len(text):
            boundary = max(text.rfind(mark, start, end) for mark in (". ", "? ", "! "))
            end = (
                boundary + 1 if boundary >= start + 400 else text.rfind(" ", start, end)
            )
        if end <= start:
            raise ValueError("Unsplittable text")
        yield start, end, text[start:end]
        start = end
        while start < len(text) and text[start].isspace():
            start += 1


def collection(
    manifest: dict, encoder: E5, edits: dict | None = None
) -> tuple[Snapshot, list[Passage], dict[str, tuple[int, int]]]:
    """Returns the snapshot, its passages and the statement offsets of the relations.

    `edits` holds relations added in the lab and the IDs of relations removed there.
    """
    passages = []
    sources = {}
    first: dict[str, Passage] = {}
    for number, info in manifest["papers"].items():
        xml = paper_path(number).read_bytes()
        title, paragraphs = parse_paper(xml, number, info["doi"])
        if digest(paragraphs) != info["paragraph_hash"]:
            raise ValueError(
                f"PMC{number} has changed. Review annotations before indexing."
            )
        source_id = f"pmc{number}"
        sources[source_id] = Source(
            family=source_id,
            license="CC-BY-4.0",
            quality=info["quality"],
            attribution=f"{info['authors']}. {title}. https://doi.org/{info['doi']}",
            allow_provider=info["allow_provider"],
        )
        for key, text in paragraphs.items():
            for start, end, span in chunks(text, encoder):
                part = Passage(
                    id="p-" + digest([source_id, key, start, end, span])[:24],
                    source_id=source_id,
                    anchor=f"PMC{number}/{key} [{start},{end})",
                    passage=span,
                )
                passages.append(part)
                first.setdefault(f"{number}/{key}", part)

    edges = []
    spans: dict[str, tuple[int, int]] = {}
    removed = set(edits["removed_edges"]) if edits else set()
    for row in manifest["edges"]:
        part = first[row["paragraph"]]
        if part.id in removed:
            continue
        if "statement" in row:
            spans[part.id] = tuple(row["statement"])
        if digest(part.passage) != row["passage_hash"]:
            raise ValueError("Annotation span changed")
        slot = Slot(
            subject=row["subject"],
            predicate=row["predicate"],
            population=row.get("population", "unspecified"),
            dentition=row.get("dentition", "unspecified"),
            qualifier=row.get("qualifier", "none"),
        )
        edges.append(
            Assertion(
                **part.model_dump(),
                slot=slot,
                object_id=row["object"],
                modality=row.get("modality", "descriptive"),
                polarity=row.get("polarity", "positive"),
            )
        )
    by_id = {p.id: p for p in passages}
    for row in edits["edges"] if edits else ():
        part = by_id.get(row["passage_id"])
        if (
            part is None
            or hashlib.sha256(part.passage.encode()).hexdigest() != row["passage_hash"]
        ):
            raise ValueError("Annotation span changed")
        spans[part.id] = tuple(row["statement"])
        edges.append(
            Assertion(
                **part.model_dump(),
                slot=Slot(**row["slot"]),
                object_id=row["object_id"],
                modality=row["modality"],
                polarity=row["polarity"],
            )
        )
    content: list = [manifest, REVISION, [p.id for p in passages]]
    # The unedited collection keeps the version it always had.
    if edits:
        content.append(edits)
    key = digest(content)
    snapshot = Snapshot.model_validate_json(
        json.dumps(
            {
                "version": "pilot-" + key,
                "subjects": manifest["subjects"],
                "predicates": manifest["predicates"],
                "sources": {k: v.model_dump() for k, v in sources.items()},
                "assertions": [a.model_dump() for a in edges],
            }
        )
    )
    return snapshot, passages, spans
