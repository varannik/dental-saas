-- The dentist's review of an X-ray and the 3D model that follows from it (ADR 0012).
--
-- First of all this is part of the patient's record: findings that the dentist kept go through
-- finding.add, and positions and every change to the AI's draft are kept here. The same rows,
-- with the patient's consent, are examples for later readings.

ALTER TABLE clinical.image_readings
  -- Which reviewed X-rays were sent along as examples. Set just before sending.
  ADD COLUMN example_review_ids uuid[] NOT NULL DEFAULT '{}';

-- How a tooth stands, as the AI drafted it.
CREATE TABLE clinical.image_position_suggestions (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES core.clinics (id),
  reading_id uuid NOT NULL REFERENCES clinical.image_readings (id),
  tooth text NOT NULL,
  -- Degrees. Positive when the crown leans towards the midline.
  tip smallint NOT NULL,
  level text NOT NULL,
  certainty text NOT NULL,
  CONSTRAINT position_suggestions_tooth_check CHECK (tooth ~ '^[1-8][1-8]$'),
  CONSTRAINT position_suggestions_tip_check CHECK (tip BETWEEN -90 AND 90),
  CONSTRAINT position_suggestions_level_check CHECK (level IN ('above', 'in_line', 'below', 'buried')),
  CONSTRAINT position_suggestions_certainty_check CHECK (certainty IN ('low', 'medium', 'high')),
  UNIQUE (reading_id, tooth)
);

CREATE TABLE clinical.image_reviews (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  clinic_id uuid NOT NULL REFERENCES core.clinics (id),
  patient_id uuid NOT NULL REFERENCES clinical.patients (id),
  image_id uuid NOT NULL UNIQUE REFERENCES clinical.images (id),
  -- Null when the dentist worked without an AI draft.
  reading_id uuid REFERENCES clinical.image_readings (id),
  -- The visit its findings belong to; null when nothing new was recorded.
  session_id uuid REFERENCES clinical.clinical_sessions (id),
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES core.users (id)
);

CREATE INDEX image_reviews_patient_idx ON clinical.image_reviews (clinic_id, patient_id, seq DESC);

-- One row per finding: what the AI drafted and what the dentist made of it.
CREATE TABLE clinical.image_review_findings (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES core.clinics (id),
  review_id uuid NOT NULL REFERENCES clinical.image_reviews (id),
  suggestion_id uuid REFERENCES clinical.image_suggestions (id),
  decision text NOT NULL,
  -- The dentist's version; for a rejected one, the AI's.
  tooth text NOT NULL,
  code text NOT NULL,
  surfaces text[] NOT NULL DEFAULT '{}',
  note text,
  -- The findings in the record that hold it.
  finding_ids uuid[] NOT NULL DEFAULT '{}',
  CONSTRAINT review_findings_decision_check CHECK (decision IN ('approved', 'corrected', 'rejected', 'added')),
  CONSTRAINT review_findings_added_check CHECK ((decision = 'added') = (suggestion_id IS NULL)),
  CONSTRAINT review_findings_recorded_check CHECK ((decision = 'rejected') = (finding_ids = '{}'))
);

CREATE INDEX image_review_findings_idx ON clinical.image_review_findings (clinic_id, review_id);

CREATE TABLE clinical.image_review_positions (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES core.clinics (id),
  review_id uuid NOT NULL REFERENCES clinical.image_reviews (id),
  suggestion_id uuid REFERENCES clinical.image_position_suggestions (id),
  decision text NOT NULL,
  tooth text NOT NULL,
  tip smallint NOT NULL,
  level text NOT NULL,
  CONSTRAINT review_positions_decision_check CHECK (decision IN ('approved', 'corrected', 'rejected', 'added')),
  CONSTRAINT review_positions_added_check CHECK ((decision = 'added') = (suggestion_id IS NULL)),
  CONSTRAINT review_positions_tip_check CHECK (tip BETWEEN -90 AND 90),
  CONSTRAINT review_positions_level_check CHECK (level IN ('above', 'in_line', 'below', 'buried'))
);

CREATE INDEX image_review_positions_idx ON clinical.image_review_positions (clinic_id, review_id);

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'image_position_suggestions', 'image_reviews', 'image_review_findings', 'image_review_positions'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %s_insert_only BEFORE UPDATE OR DELETE ON clinical.%s '
      'FOR EACH ROW EXECUTE FUNCTION audit.reject_change()', tbl, tbl);
    EXECUTE format('ALTER TABLE clinical.%s ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE clinical.%s FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format(
      'CREATE POLICY clinic_isolation ON clinical.%s USING (clinic_id = core.current_clinic_id()) '
      'WITH CHECK (clinic_id = core.current_clinic_id())', tbl);
    EXECUTE format('GRANT SELECT, INSERT ON clinical.%s TO app', tbl);
  END LOOP;
END
$$;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA clinical TO app;
