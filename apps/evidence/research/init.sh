#!/usr/bin/env bash
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set=reader_password="$EVIDENCE_READER_PASSWORD" <<'SQL'
REVOKE ALL ON DATABASE dental_evidence FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE SCHEMA kb;
CREATE ROLE evidence_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD :'reader_password';
GRANT CONNECT ON DATABASE dental_evidence TO evidence_reader;
GRANT USAGE ON SCHEMA kb TO evidence_reader;
ALTER ROLE evidence_reader SET default_transaction_read_only = on;
SQL
