-- What a dentist changed by hand on the 3D model of a tooth (ADR 0015).
--
-- Each row is the whole adjustment of one tooth at one moment; the newest counts. A row without
-- numbers takes the adjustment back, so the history of the model stays complete. None of these
-- numbers is a measurement of the patient.

CREATE TABLE clinical.tooth_adjustments (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  clinic_id uuid NOT NULL REFERENCES core.clinics (id),
  session_id uuid NOT NULL REFERENCES clinical.clinical_sessions (id),
  patient_id uuid NOT NULL REFERENCES clinical.patients (id),
  tooth text NOT NULL,
  -- Degrees: the lean towards the midline, and the turn around the long axis.
  tip smallint,
  turn smallint,
  -- Millimetres of the model: towards the midline, outwards, towards the bite.
  along double precision,
  outwards double precision,
  rise double precision,
  -- Per cent of the typical tooth.
  crown_width smallint,
  crown_height smallint,
  root_length smallint,
  adjusted_at timestamptz NOT NULL DEFAULT now(),
  adjusted_by uuid REFERENCES core.users (id),
  CONSTRAINT tooth_adjustments_tooth_check CHECK (tooth ~ '^[1-4][1-8]$'),
  CONSTRAINT tooth_adjustments_whole_check CHECK (
    num_nonnulls(tip, turn, along, outwards, rise, crown_width, crown_height, root_length) IN (0, 8)
  ),
  CONSTRAINT tooth_adjustments_place_check CHECK (
    tip BETWEEN -90 AND 90 AND turn BETWEEN -180 AND 180
    AND along BETWEEN -10 AND 10 AND outwards BETWEEN -10 AND 10 AND rise BETWEEN -15 AND 8
  ),
  CONSTRAINT tooth_adjustments_shape_check CHECK (
    crown_width BETWEEN 60 AND 140 AND crown_height BETWEEN 40 AND 140
    AND root_length BETWEEN 40 AND 140
  )
);

CREATE INDEX tooth_adjustments_patient_idx
  ON clinical.tooth_adjustments (clinic_id, patient_id, tooth, seq DESC);

CREATE TRIGGER tooth_adjustments_insert_only BEFORE UPDATE OR DELETE ON clinical.tooth_adjustments
  FOR EACH ROW EXECUTE FUNCTION audit.reject_change();
CREATE TRIGGER tooth_adjustments_signed_lock BEFORE INSERT OR UPDATE ON clinical.tooth_adjustments
  FOR EACH ROW EXECUTE FUNCTION clinical.reject_if_signed();

ALTER TABLE clinical.tooth_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical.tooth_adjustments FORCE ROW LEVEL SECURITY;
CREATE POLICY clinic_isolation ON clinical.tooth_adjustments
  USING (clinic_id = core.current_clinic_id())
  WITH CHECK (clinic_id = core.current_clinic_id());
GRANT SELECT, INSERT ON clinical.tooth_adjustments TO app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA clinical TO app;
