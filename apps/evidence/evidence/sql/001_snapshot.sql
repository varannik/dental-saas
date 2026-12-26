CREATE TABLE IF NOT EXISTS kb.snapshots (
    version text PRIMARY KEY,
    content text NOT NULL,
    digest text NOT NULL,
    encoder text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS kb.sources (
    version text REFERENCES kb.snapshots,
    source_id text NOT NULL,
    metadata jsonb NOT NULL,
    PRIMARY KEY (version, source_id)
);
CREATE TABLE IF NOT EXISTS kb.passages (
    version text,
    id text NOT NULL,
    source_id text NOT NULL,
    anchor text NOT NULL,
    passage text NOT NULL,
    embedding vector(384) NOT NULL,
    lexemes tsvector GENERATED ALWAYS AS (to_tsvector('english', passage)) STORED,
    PRIMARY KEY (version, id),
    FOREIGN KEY (version, source_id) REFERENCES kb.sources
);
CREATE INDEX IF NOT EXISTS kb_lexemes ON kb.passages USING gin(lexemes);
CREATE TABLE IF NOT EXISTS kb.assertions (
    version text,
    passage_id text,
    assertion jsonb NOT NULL,
    PRIMARY KEY (version, passage_id),
    FOREIGN KEY (version, passage_id) REFERENCES kb.passages
);
GRANT SELECT ON kb.snapshots, kb.sources, kb.passages, kb.assertions TO evidence_reader;
