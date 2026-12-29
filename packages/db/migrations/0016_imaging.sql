-- X-ray images, consent and AI suggestions (ADR 0011).
--
-- The files are encrypted outside the database; these rows describe them. What an AI suggests
-- stays in its own tables and never touches findings or the chart: only a dentist's decision
-- becomes a finding, through finding.add.

-- Every answer is kept; the newest one per purpose counts.
CREATE TABLE clinical.consents (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  clinic_id uuid NOT NULL REFERENCES core.clinics (id),
  patient_id uuid NOT NULL REFERENCES clinical.patients (id),
  purpose text NOT NULL,
  granted boolean NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid REFERENCES core.users (id),
  CONSTRAINT consents_purpose_check CHECK (purpose IN ('ai_image_analysis', 'ai_training'))
);

CREATE INDEX consents_patient_idx ON clinical.consents (clinic_id, patient_id, purpose, seq DESC);

CREATE TABLE clinical.images (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES core.clinics (id),
  patient_id uuid NOT NULL REFERENCES clinical.patients (id),
  kind text NOT NULL,
  content_type text NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  byte_size integer NOT NULL,
  -- Of the original file, before encryption. Also names the stored file.
  sha256 text NOT NULL,
  taken_on date,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  uploaded_by uuid REFERENCES core.users (id),
  -- A removed image is hidden, not deleted: retention rules still apply to it.
  removed_at timestamptz,
  removed_by uuid REFERENCES core.users (id),
  remove_reason text,
  CONSTRAINT images_kind_check CHECK (kind IN ('opg')),
  CONSTRAINT images_type_check CHECK (content_type IN ('image/jpeg', 'image/png')),
  CONSTRAINT images_sha256_check CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT images_removed_check CHECK ((removed_at IS NULL) = (remove_reason IS NULL))
);

CREATE INDEX images_patient_idx ON clinical.images (clinic_id, patient_id, uploaded_at);
CREATE UNIQUE INDEX images_no_duplicates
  ON clinical.images (patient_id, sha256) WHERE removed_at IS NULL;

CREATE FUNCTION clinical.image_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'images are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.removed_at IS NOT NULL OR NEW.removed_at IS NULL
     OR (NEW.id, NEW.clinic_id, NEW.patient_id, NEW.kind, NEW.content_type, NEW.width, NEW.height,
         NEW.byte_size, NEW.sha256, NEW.taken_on, NEW.uploaded_at, NEW.uploaded_by)
          IS DISTINCT FROM
        (OLD.id, OLD.clinic_id, OLD.patient_id, OLD.kind, OLD.content_type, OLD.width, OLD.height,
         OLD.byte_size, OLD.sha256, OLD.taken_on, OLD.uploaded_at, OLD.uploaded_by)
  THEN
    RAISE EXCEPTION 'an image is only ever removed, once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER images_guard BEFORE UPDATE OR DELETE ON clinical.images
  FOR EACH ROW EXECUTE FUNCTION clinical.image_guard();

-- One request to an AI reader, and the queue the API works through.
CREATE TABLE clinical.image_readings (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES core.clinics (id),
  image_id uuid NOT NULL REFERENCES clinical.images (id),
  -- The copy that was sent: smaller, with patient details covered.
  copy_sha256 text NOT NULL,
  copy_width integer NOT NULL,
  copy_height integer NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  requested_by uuid REFERENCES core.users (id),
  status text NOT NULL DEFAULT 'queued',
  attempts smallint NOT NULL DEFAULT 0,
  not_before timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  -- Which adapter, model and instructions produced the answer.
  reader text NOT NULL,
  model text,
  prompt_version integer,
  prompt_fingerprint text,
  input_tokens integer,
  output_tokens integer,
  quality text,
  -- Suggestions that were not usable, such as a tooth number that does not exist.
  dropped integer,
  error text,
  CONSTRAINT readings_status_check CHECK (status IN ('queued', 'running', 'done', 'failed')),
  CONSTRAINT readings_quality_check CHECK (quality IS NULL OR quality IN ('good', 'limited', 'unusable')),
  CONSTRAINT readings_finished_check CHECK ((status IN ('done', 'failed')) = (finished_at IS NOT NULL)),
  CONSTRAINT readings_error_check CHECK ((status = 'failed') = (error IS NOT NULL)),
  CONSTRAINT readings_done_check CHECK (status <> 'done' OR (model IS NOT NULL AND quality IS NOT NULL))
);

CREATE INDEX readings_image_idx ON clinical.image_readings (clinic_id, image_id, requested_at);
CREATE INDEX readings_queue_idx ON clinical.image_readings (not_before) WHERE status IN ('queued', 'running');
CREATE UNIQUE INDEX readings_one_active
  ON clinical.image_readings (image_id) WHERE status IN ('queued', 'running');

CREATE FUNCTION clinical.reading_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'readings are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('done', 'failed')
     OR (NEW.id, NEW.clinic_id, NEW.image_id, NEW.copy_sha256, NEW.copy_width, NEW.copy_height,
         NEW.requested_at, NEW.requested_by)
          IS DISTINCT FROM
        (OLD.id, OLD.clinic_id, OLD.image_id, OLD.copy_sha256, OLD.copy_width, OLD.copy_height,
         OLD.requested_at, OLD.requested_by)
  THEN
    RAISE EXCEPTION 'a finished reading never changes' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER readings_guard BEFORE UPDATE OR DELETE ON clinical.image_readings
  FOR EACH ROW EXECUTE FUNCTION clinical.reading_guard();

CREATE TABLE clinical.image_suggestions (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES core.clinics (id),
  reading_id uuid NOT NULL REFERENCES clinical.image_readings (id),
  tooth text NOT NULL,
  code text NOT NULL,
  certainty text NOT NULL,
  -- Shares of the image's width and height, from its top left corner.
  box_x real,
  box_y real,
  box_width real,
  box_height real,
  note text,
  CONSTRAINT suggestions_tooth_check CHECK (tooth ~ '^[1-8][1-8]$'),
  CONSTRAINT suggestions_certainty_check CHECK (certainty IN ('low', 'medium', 'high')),
  CONSTRAINT suggestions_box_check CHECK (
    num_nulls(box_x, box_y, box_width, box_height) IN (0, 4)
    AND (box_x IS NULL OR (box_x >= 0 AND box_y >= 0 AND box_width > 0 AND box_height > 0
                           AND box_x + box_width <= 1.0001 AND box_y + box_height <= 1.0001))
  ),
  UNIQUE (reading_id, tooth, code)
);

CREATE TRIGGER consents_insert_only BEFORE UPDATE OR DELETE ON clinical.consents
  FOR EACH ROW EXECUTE FUNCTION audit.reject_change();
CREATE TRIGGER image_suggestions_insert_only BEFORE UPDATE OR DELETE ON clinical.image_suggestions
  FOR EACH ROW EXECUTE FUNCTION audit.reject_change();

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'clinical.consents', 'clinical.images', 'clinical.image_readings', 'clinical.image_suggestions'
  ] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format(
      'CREATE POLICY clinic_isolation ON %s USING (clinic_id = core.current_clinic_id()) '
      'WITH CHECK (clinic_id = core.current_clinic_id())',
      tbl
    );
  END LOOP;
END
$$;

GRANT SELECT, INSERT ON clinical.consents, clinical.image_suggestions TO app;
GRANT SELECT, INSERT, UPDATE ON clinical.images, clinical.image_readings TO app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA clinical TO app;

-- The worker serves every clinic, so it cannot see the queue through row-level security. This
-- hands it one job's ids and nothing else; it then works inside that clinic like any request.
-- A job whose worker died is handed out again after ten minutes.
CREATE FUNCTION clinical.claim_image_reading()
RETURNS TABLE (reading_id uuid, clinic uuid, attempt smallint)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  UPDATE clinical.image_readings AS r
  SET status = 'running', attempts = r.attempts + 1, started_at = now()
  WHERE r.id = (
    SELECT q.id FROM clinical.image_readings AS q
    WHERE (q.status = 'queued' AND q.not_before <= now())
       OR (q.status = 'running' AND q.started_at < now() - interval '10 minutes')
    ORDER BY q.not_before
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  RETURNING r.id, r.clinic_id, r.attempts
$$;

-- Its owner may bypass row-level security, but can touch only this queue.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dental_jobs') THEN
    CREATE ROLE dental_jobs NOLOGIN BYPASSRLS;
  END IF;
END
$$;
GRANT USAGE ON SCHEMA clinical TO dental_jobs;
GRANT SELECT, UPDATE ON clinical.image_readings TO dental_jobs;
ALTER FUNCTION clinical.claim_image_reading() OWNER TO dental_jobs;
REVOKE ALL ON FUNCTION clinical.claim_image_reading() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION clinical.claim_image_reading() TO app;
