"""Research-only PostgreSQL snapshots with an explicitly versioned Neo4j projection."""

import json
import os
import shlex
import threading
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

import psycopg
from neo4j import READ_ACCESS, GraphDatabase
from neo4j.exceptions import DriverError, Neo4jError
from pgvector import Vector
from psycopg.types.json import Jsonb

from .changes import FILE, Changes, load, manifest, merge
from .corpus import DATA, E5, REVISION, ROOT, collection, digest, fetch
from .nli import MODEL, Classifier, compile_pairs, fetch_nli
from .pipeline import (
    REFUSED,
    Retrieval,
    ServiceError,
    graph_relevance,
    linked,
    normalize,
    pair_matrix,
)
from .schema import Analysis, Assertion, Passage, Snapshot

SQL = Path(__file__).parent / "sql"
RANK_QUERY = (SQL / "rank.sql").read_text()
WRITE_GRAPH = """
UNWIND $rows AS r
MERGE (s:Concept {uid: $v + '/' + r.subject})
SET s.id=r.subject
MERGE (o:Concept {uid: $v + '/' + r.object})
SET o.id=r.object
MERGE (a:Assertion {uid: $v + '/' + r.id})
SET a.version=$v, a.id=r.id, a.slot=r.slot, a.predicate=r.predicate,
    a.polarity=r.polarity, a.modality=r.modality
MERGE (c:Chunk {uid: $v + '/' + r.id})
SET c.id=r.id
MERGE (v:SourceVersion {uid: $v + '/' + r.source})
SET v.id=r.source
MERGE (a)-[:SUBJECT]->(s)
MERGE (a)-[:OBJECT]->(o)
MERGE (a)-[:SUPPORTED_BY]->(c)
MERGE (c)-[:PART_OF]->(v)
"""
READ_GRAPH = """
MATCH (s:Concept)<-[:SUBJECT]-(a:Assertion)-[:OBJECT]->(o:Concept),
      (a)-[:SUPPORTED_BY]->(c:Chunk)-[:PART_OF]->(v:SourceVersion)
WHERE a.version=$v AND ($all OR a.slot IN $slots)
AND a.uid=$v+'/'+a.id AND s.uid=$v+'/'+s.id AND o.uid=$v+'/'+o.id
AND c.uid=$v+'/'+a.id AND c.id=a.id AND v.uid=$v+'/'+v.id
RETURN a.id AS id, s.id AS subject, a.predicate AS predicate, o.id AS object,
       a.polarity AS polarity, a.modality AS modality, a.slot AS slot, v.id AS source
ORDER BY id
"""


def credential(name: str) -> str:
    value = os.getenv("EVIDENCE_" + name)
    if not value:
        raise ServiceError("RESEARCH_NOT_CONFIGURED", 503)
    return value


@contextmanager
def postgres(*, owner=False):
    # Avoid environment defaults such as the clinic's DATABASE_URL and PGHOST.
    role = "owner" if owner else "reader"
    with psycopg.connect(
        host=os.getenv("EVIDENCE_PG_HOST", "127.0.0.1"),
        port=int(os.getenv("EVIDENCE_PG_PORT", "15439")),
        dbname="dental_evidence",
        user="evidence_" + role,
        password=credential(role.upper() + "_PASSWORD"),
        connect_timeout=5,
    ) as db:
        active = db.execute(
            "SELECT current_database(), current_user, current_setting('is_superuser')"
        ).fetchone()
        if (
            not active
            or active[:2] != ("dental_evidence", "evidence_" + role)
            or (not owner and active[2] != "off")
        ):
            raise ServiceError("RESEARCH_ROLE_MISMATCH", 503)
        yield db


def graph():
    return GraphDatabase.driver(
        os.getenv("EVIDENCE_GRAPH_URI", "bolt://127.0.0.1:17689"),
        auth=("neo4j", credential("GRAPH_PASSWORD")),
        connection_timeout=5,
        max_transaction_retry_time=0,
    )


def edge(item: Assertion) -> dict:
    return {
        "id": item.id,
        "subject": item.slot.subject,
        "predicate": item.slot.predicate,
        "object": item.object_id,
        "polarity": item.polarity,
        "modality": item.modality,
        "slot": item.slot.model_dump_json(),
        "source": item.source_id,
    }


def verify_graph(
    driver, snapshot: Snapshot, slots: list[str] | None = None
) -> list[str]:
    with driver.session(database="neo4j", default_access_mode=READ_ACCESS) as session:
        found = session.run(
            READ_GRAPH,
            {"v": snapshot.version, "all": slots is None, "slots": slots or []},
        ).data()
    expected = [
        edge(i)
        for i in snapshot.assertions
        if slots is None or i.slot.model_dump_json() in slots
    ]
    if sorted(expected, key=lambda r: r["id"]) != found:
        raise ServiceError("GRAPH_SNAPSHOT_MISMATCH", 503)
    return [row["id"] for row in found]


def project(driver, snapshot: Snapshot):
    with driver.session(database="neo4j") as session:
        for label in ("Concept", "Assertion", "Chunk", "SourceVersion"):
            session.run(
                f"CREATE CONSTRAINT IF NOT EXISTS FOR (n:{label}) REQUIRE n.uid IS UNIQUE"
            ).consume()
        session.run(
            WRITE_GRAPH, v=snapshot.version, rows=[edge(i) for i in snapshot.assertions]
        ).consume()
    verify_graph(driver, snapshot)


def publish(corpus: Snapshot, passages: list[Passage], encoder: E5) -> None:
    # The SQL commit is the publication boundary. Interrupted graph builds can be replayed.
    with postgres(owner=True) as db, graph() as driver:
        db.execute("SELECT pg_advisory_xact_lock(7002551)")
        db.execute((SQL / "001_snapshot.sql").read_text())
        existing = db.execute(
            "SELECT digest FROM kb.snapshots WHERE version=%s", (corpus.version,)
        ).fetchone()
        if existing:
            if existing[0] != corpus.digest:
                raise ServiceError("SNAPSHOT_COLLISION")
        else:
            db.execute(
                "INSERT INTO kb.snapshots(version,content,digest,encoder) VALUES (%s,%s,%s,%s)",
                (corpus.version, corpus.model_dump_json(), corpus.digest, REVISION),
            )
            # An ID covers the paper, the place and the text, so its vector can be used again.
            known = dict(
                db.execute(
                    """SELECT DISTINCT ON (p.id) p.id, p.embedding::text
                    FROM kb.passages p JOIN kb.snapshots s USING (version)
                    WHERE s.encoder=%s AND p.id = ANY(%s) ORDER BY p.id""",
                    (REVISION, [p.id for p in passages]),
                ).fetchall()
            )
            with db.cursor() as cur:
                cur.executemany(
                    "INSERT INTO kb.sources VALUES (%s,%s,%s)",
                    [
                        (corpus.version, k, Jsonb(v.model_dump()))
                        for k, v in corpus.sources.items()
                    ],
                )
                cur.executemany(
                    """INSERT INTO kb.passages(version,id,source_id,anchor,passage,embedding)
                    VALUES (%s,%s,%s,%s,%s,%s::vector)""",
                    (
                        (
                            corpus.version,
                            p.id,
                            p.source_id,
                            p.anchor,
                            p.passage,
                            known.get(p.id)
                            or Vector(
                                encoder.vector("passage: " + p.passage)
                            ).to_text(),
                        )
                        for p in passages
                    ),
                )
                cur.executemany(
                    "INSERT INTO kb.assertions VALUES (%s,%s,%s)",
                    [
                        (corpus.version, a.id, Jsonb(a.model_dump()))
                        for a in corpus.assertions
                    ],
                )
        stored = db.execute(
            "SELECT id, source_id, anchor, passage FROM kb.passages WHERE version=%s ORDER BY id",
            (corpus.version,),
        ).fetchall()
        if stored != sorted((p.id, p.source_id, p.anchor, p.passage) for p in passages):
            raise ServiceError("INCOMPLETE_SNAPSHOT")
        project(driver, corpus)


def build_index(changes: Changes | None = None) -> dict:
    changes = load() if changes is None else changes
    active = merge(manifest(), changes)
    fetch(active)
    fetch_nli()
    encoder = E5()
    edits = changes.model_dump(mode="json") if changes != Changes() else None
    corpus, passages, spans = collection(active, encoder, edits)
    scores = compile_pairs(corpus.assertions, spans, Classifier())
    observations = [s.model_dump() for s in scores]
    version = "research-" + digest([corpus.version, MODEL, observations])
    corpus = Snapshot.model_validate_json(
        json.dumps(
            {
                **corpus.model_dump(),
                "version": version,
                "nli_model": MODEL,
                "inferences": observations,
            }
        )
    )
    publish(corpus, passages, encoder)
    if edits:
        pending = FILE.with_suffix(".tmp")
        pending.write_text(changes.model_dump_json(indent=2))
        pending.replace(FILE)
    else:
        FILE.unlink(missing_ok=True)
    # Never copy the owner password into the serving environment.
    temporary = ROOT / "runtime.tmp"
    temporary.write_text(
        f"EVIDENCE_SNAPSHOT={corpus.version}\n"
        f"EVIDENCE_READER_PASSWORD={shlex.quote(credential('READER_PASSWORD'))}\n"
        f"EVIDENCE_GRAPH_PASSWORD={shlex.quote(credential('GRAPH_PASSWORD'))}\n"
    )
    temporary.chmod(0o600)
    temporary.replace(ROOT / "runtime.env")
    return {
        "version": corpus.version,
        "sources": len(corpus.sources),
        "passages": len(passages),
        "assertions": len(corpus.assertions),
        "dimensions": 384,
        "scored_pairs": len(corpus.inferences),
    }


@dataclass(frozen=True)
class Hit:
    passage: Passage
    lexical: int | None
    dense: int | None

    @property
    def score(self) -> float:
        return (
            sum(
                6 / (5 + rank)
                for rank in (self.lexical, self.dense)
                if rank is not None
            )
            / 2
        )


class ResearchIndex:
    def __init__(self, version: str | None = None, base: "ResearchIndex | None" = None):
        """`base` is an open index whose model and graph connection can be shared."""
        version = version or credential("SNAPSHOT")
        with postgres() as db:
            row = db.execute(
                "SELECT content,digest,encoder FROM kb.snapshots WHERE version=%s",
                (version,),
            ).fetchone()
            if not row:
                raise ServiceError("SNAPSHOT_NOT_FOUND", 503)
            self.corpus = Snapshot.model_validate_json(row[0])
            if (self.corpus.version, self.corpus.digest, REVISION) != (
                version,
                row[1],
                row[2],
            ):
                raise ServiceError("SNAPSHOT_MISMATCH", 503)
            records = db.execute(
                """SELECT a.passage_id, a.assertion, p.source_id, p.anchor, p.passage
                FROM kb.assertions a JOIN kb.passages p ON p.version=a.version AND p.id=a.passage_id
                WHERE a.version=%s ORDER BY a.passage_id""",
                (version,),
            ).fetchall()
            expected = [
                (a.id, a.model_dump(), a.source_id, a.anchor, a.passage)
                for a in self.corpus.assertions
            ]
            if records != sorted(expected):
                raise ServiceError("SOURCE_SPAN_MISMATCH", 503)
            self.count = db.execute(
                "SELECT count(*) FROM kb.passages WHERE version=%s", (version,)
            ).fetchone()[0]
        self.encoder = base.encoder if base else E5()
        self.lock = base.lock if base else threading.Lock()
        self.driver = base.driver if base else graph()
        try:
            verify_graph(self.driver, self.corpus)
        except Exception:
            if not base:
                self.close()
            raise

    def reopen(self, version: str) -> "ResearchIndex":
        return ResearchIndex(version, self)

    def close(self):
        self.driver.close()

    def search(self, question: str, terms: tuple[str, ...] = ()) -> list[Hit]:
        # Expand each linked concept once. Keep the requested relation prominent
        # when a common subject term occurs frequently in long passages.
        def english_aliases(aliases):
            return [
                next((term for term in group if term.isascii()), group[0])
                for group in aliases
                if linked(question, group)
            ]

        concepts = english_aliases(self.corpus.subjects.values())
        focus = english_aliases(self.corpus.predicates.values())
        expanded = " ".join(dict.fromkeys([question, *terms, *focus, *concepts]))
        focus_words = " OR ".join(normalize(" ".join(focus)).split())
        words = " OR ".join(dict.fromkeys(normalize(expanded).split()))
        if not words:
            raise ServiceError("EMPTY_QUERY", 422)
        try:
            with self.lock:
                vector = self.encoder.vector("query: " + expanded)
            with postgres() as db:
                rows = db.execute(
                    RANK_QUERY,
                    {
                        "words": words,
                        "focus": focus_words,
                        "concepts": " OR ".join(normalize(" ".join(concepts)).split()),
                        "embedding": Vector(vector).to_text(),
                        "version": self.corpus.version,
                    },
                ).fetchall()
        except ValueError:
            raise ServiceError("QUERY_TOO_LONG", 422) from None
        except psycopg.Error:
            raise ServiceError("SEARCH_UNAVAILABLE", 503) from None
        hits = [
            Hit(Passage(id=i, source_id=s, anchor=a, passage=p), l, d)
            for i, s, a, p, l, d in rows
        ]
        return sorted(hits, key=lambda h: (-h.score, h.passage.id))

    def retrieve(self, question: str, analysis: Analysis) -> Retrieval:
        if analysis.intent in REFUSED:
            return Retrieval({}, {}, ())
        hits = self.search(question, analysis.search_terms)
        slots = [
            s.model_dump_json()
            for s in analysis.slots
            if linked(question, self.corpus.subjects.get(s.subject, ()))
        ]
        try:
            ids = verify_graph(self.driver, self.corpus, slots) if slots else []
        except (DriverError, Neo4jError):
            raise ServiceError("GRAPH_UNAVAILABLE", 503) from None
        ranks = {h.passage.id: h.score for h in hits}
        return Retrieval(
            {h.passage.id: h.score for h in hits[:30]},
            {i: graph_relevance(ranks.get(i, 0.0)) for i in ids},
            tuple(h.passage for h in hits[:30]),
        )

    def matches(self, question: str) -> list[Assertion]:
        """Relations whose topic, and relation if one is named, occur in the question."""
        predicates = {
            key
            for key, aliases in self.corpus.predicates.items()
            if linked(question, aliases)
        }
        return [
            a
            for a in self.corpus.assertions
            if linked(question, self.corpus.subjects[a.slot.subject])
            and (not predicates or a.slot.predicate in predicates)
        ]

    def passages(self, source_id: str) -> list[dict]:
        try:
            with postgres() as db:
                rows = db.execute(
                    """SELECT id, anchor, passage FROM kb.passages
                    WHERE version=%s AND source_id=%s ORDER BY id""",
                    (self.corpus.version, source_id),
                ).fetchall()
        except psycopg.Error:
            raise ServiceError("SEARCH_UNAVAILABLE", 503) from None
        return [dict(zip(("id", "anchor", "passage"), row, strict=True)) for row in rows]

    def library(self) -> dict:
        """Everything the lab shows about the collection, except the unannotated passages."""
        try:
            with postgres() as db:
                counts = dict(
                    db.execute(
                        """SELECT source_id, count(*) FROM kb.passages
                        WHERE version=%s GROUP BY source_id""",
                        (self.corpus.version,),
                    ).fetchall()
                )
        except psycopg.Error:
            raise ServiceError("SEARCH_UNAVAILABLE", 503) from None
        pairs = pair_matrix(self.corpus, self.corpus.assertions)
        return {
            "version": self.corpus.version,
            "nli_model": self.corpus.nli_model,
            "sources": {
                key: {**source.model_dump(), "passages": counts.get(key, 0)}
                for key, source in self.corpus.sources.items()
            },
            "subjects": self.corpus.subjects,
            "predicates": self.corpus.predicates,
            "assertions": [a.model_dump() for a in self.corpus.assertions],
            "pairs": [
                p.model_dump()
                for p in pairs
                if p.inference or p.label == "contradictory"
            ],
        }

    def inspect(self, question: str) -> dict:
        hits = self.search(question)
        slots = [a.slot.model_dump_json() for a in self.matches(question)]
        try:
            graph_ids = verify_graph(self.driver, self.corpus, slots) if slots else []
        except (DriverError, Neo4jError):
            raise ServiceError("GRAPH_UNAVAILABLE", 503) from None
        results = []
        for hit in hits[:5]:
            part = hit.passage
            source = self.corpus.sources[part.source_id]
            results.append(
                dict(
                    **part.model_dump(),
                    attribution=source.attribution,
                    license=source.license,
                    dense_rank=hit.dense,
                    lexical_rank=hit.lexical,
                    score=hit.score,
                    linked=part.id in graph_ids,
                )
            )
        selected = tuple(a for a in self.corpus.assertions if a.id in graph_ids)
        drafts = {a.id for a in selected if a.draft}
        for item in results:
            item["draft"] = item["id"] in drafts
        pairs = pair_matrix(self.corpus, selected)
        return {
            "version": self.corpus.version,
            "nli_model": self.corpus.nli_model,
            "pairs": [p.model_dump() for p in pairs if p.inference],
            "results": results,
            "linked_ids": graph_ids,
            "additional_links": [
                dict(
                    **a.model_dump(),
                    attribution=self.corpus.sources[a.source_id].attribution,
                    license=self.corpus.sources[a.source_id].license,
                )
                for a in self.corpus.assertions
                if a.id in graph_ids and a.id not in {h.passage.id for h in hits[:5]}
            ],
        }


def probe(index: ResearchIndex) -> dict:
    cases = json.loads((DATA / "probes.json").read_text())
    rows = []
    for case in cases:
        hits = index.search(case["question"])
        sections = list(
            dict.fromkeys("/".join(h.passage.anchor.split("/")[:2]) for h in hits)
        )
        gold = "PMC" + case["section"]
        rank = sections.index(gold) + 1 if gold in sections else None
        rows.append({**case, "rank": rank})
    return {
        "snapshot": index.corpus.version,
        "questions": len(rows),
        "top_5": sum(1 for r in rows if r["rank"] and r["rank"] <= 5),
        "rows": rows,
    }
