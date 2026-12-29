# ADR 0012: Dentist review of the 3D model, and learning without training

- Status: Proposed
- Date: 2026-12-29

## Context

ADR 0011 ends with an AI draft beside the record. The product owner set two goals, in this order:

1. Complete the patient's record: the dentist corrects the 3D model that the AI drafted, and the result and every correction are stored with the patient.
2. Use the same corrections to improve the AI. There is no data yet, nobody has time to label images, and there is no hardware to train a model.

## Decision

1. **One command, `image.review`, finishes a model.** Only a dentist can run it. Every line of the draft needs an answer, the dentist confirms looking at the whole mouth, and each X-ray is reviewed once. Later changes happen in a visit.
2. **The server works out each decision** (approved, corrected, rejected or added) by comparing with the stored draft. The browser cannot claim an approval that was a correction.
3. **Kept findings enter the chart through `finding.add`**, in the open visit or in one of their own that still needs a signature. What the chart already says is not recorded twice.
4. **Position is a rough picture, never a measurement.** A flat X-ray shows no depth. A tooth has a lean in degrees and one of four heights. The shapes stay typical teeth, and the screen says so.
5. **Examples instead of training.** With a new X-ray, the worker sends up to `XRAY_EXAMPLES` earlier reviewed ones with the dentist's answer, and counts of what dentists changed for each finding with at least five decisions. The provider's model does not change.
6. **Limits on examples.** They come from the same clinic only, and only while the patient's consents to AI analysis and to improving the AI both stand and the image is not removed. Only the copy without patient details is sent. Dentists' notes never leave. Each reading stores which examples it used.
7. **The benefit is measured, not assumed.** `GET /v1/learning` compares how often dentists keep the AI's lines with and without examples.

## Consequences

- The reviews are also a labelled data set, should training become possible. An export is not built.
- Each example makes a reading larger, and so slower and dearer.
- The comparison is not an experiment: the X-rays differ, and dentists may agree with a draft too easily. A fair test reads the same images both ways.
- Reviews made without an AI draft complete the record but cannot be examples, because no copy without patient details exists.
- The dentist can record any finding of ADR 0013 in a review. Only those an X-ray can show are used as examples.
