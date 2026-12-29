-- Several findings on one tooth at the same time (ADR 0013).
--
-- Until now one place on the chart held one state, so a crown hid a root filling. Now a place
-- holds many, and a new one ends only what it makes untrue (packages/contracts, findings.ts).

-- The dentist says that something is no longer there. It leaves the chart, not the history.
ALTER TABLE clinical.findings ADD COLUMN ended boolean NOT NULL DEFAULT false;

ALTER TABLE clinical.chart_events
  -- The one state that ended; null with a null state means the whole place was cleared.
  ADD COLUMN ended_state text,
  -- How to replay the event. 1: it replaces everything at its place, as all did before this
  -- migration. 2: the rules in findings.ts. A change of those rules needs a new number.
  ADD COLUMN rule smallint NOT NULL DEFAULT 1,
  ADD CONSTRAINT chart_events_ended_check CHECK (ended_state IS NULL OR state IS NULL),
  ADD CONSTRAINT chart_events_rule_check CHECK (rule IN (1, 2));
ALTER TABLE clinical.chart_events ALTER COLUMN rule SET DEFAULT 2;

ALTER TABLE clinical.chart_entries
  DROP CONSTRAINT chart_entries_pkey,
  ADD PRIMARY KEY (patient_id, tooth, surface, state);
