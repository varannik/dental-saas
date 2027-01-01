-- Requests from the public website (ADR 0016).
--
-- A visitor sends an OPG, or asks for one, with a number to call. They are not a patient yet,
-- so this is an inbox beside the records. Unlike records, its rows are really deleted: the
-- visitor agreed to a limited number of days.

CREATE TABLE clinical.opg_requests (
  -- Also the id of the image: a request that is added to a patient keeps its file.
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES core.clinics (id),
  kind text NOT NULL,
  locale text NOT NULL,
  -- Phone number and national ID, encrypted by the API. The index limits requests per number.
  contact_encrypted text NOT NULL,
  phone_index text NOT NULL,
  consent_version text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  content_type text,
  width integer,
  height integer,
  byte_size integer,
  sha256 text,
  closed_at timestamptz,
  closed_by uuid REFERENCES core.users (id),
  CONSTRAINT opg_requests_kind_check CHECK (kind IN ('upload', 'request')),
  CONSTRAINT opg_requests_locale_check CHECK (locale IN ('fa', 'en')),
  CONSTRAINT opg_requests_image_check CHECK (
    num_nonnulls(content_type, width, height, byte_size, sha256)
      = CASE kind WHEN 'upload' THEN 5 ELSE 0 END
  ),
  CONSTRAINT opg_requests_type_check CHECK (content_type IN ('image/jpeg', 'image/png')),
  CONSTRAINT opg_requests_sha256_check CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT opg_requests_expiry_check CHECK (expires_at > received_at),
  CONSTRAINT opg_requests_closed_check CHECK ((closed_at IS NULL) = (closed_by IS NULL))
);

CREATE INDEX opg_requests_open_idx
  ON clinical.opg_requests (clinic_id, received_at) WHERE closed_at IS NULL;
CREATE INDEX opg_requests_recent_idx ON clinical.opg_requests (clinic_id, received_at);
CREATE INDEX opg_requests_expiry_idx ON clinical.opg_requests (clinic_id, expires_at);

CREATE FUNCTION clinical.opg_request_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.expires_at > now() THEN
      RAISE EXCEPTION 'a request is deleted only after it expires'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.closed_at IS NOT NULL
     OR (to_jsonb(NEW) - 'closed_at' - 'closed_by') <> (to_jsonb(OLD) - 'closed_at' - 'closed_by')
  THEN
    RAISE EXCEPTION 'a request is only ever closed, once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER opg_requests_guard BEFORE UPDATE OR DELETE ON clinical.opg_requests
  FOR EACH ROW EXECUTE FUNCTION clinical.opg_request_guard();

ALTER TABLE clinical.opg_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical.opg_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY clinic_isolation ON clinical.opg_requests
  USING (clinic_id = core.current_clinic_id())
  WITH CHECK (clinic_id = core.current_clinic_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON clinical.opg_requests TO app;

INSERT INTO core.permissions (id, key, description)
VALUES (gen_random_uuid(), 'site.intake', 'Receive and expire website requests (system only; no clinic role)')
ON CONFLICT (key) DO NOTHING;
