# ADR 0011: X-ray upload and AI suggestions

- Status: Proposed
- Date: 2026-12-29

## Context

The product owner wants clinics to upload a panoramic X-ray (OPG), have an AI suggest findings, and have a dentist decide on each one. Reviewed images should later help to train a model of the clinic's own.

The specification lists imaging AI as out of scope and asks for a written decision to add it. This is that decision. It concerns the clinic product only: the thesis proposal leaves image analysis out, and nothing here is part of the thesis.

General AI models are not made for reading X-rays. They miscount teeth, and their positions are approximate.

## Decision

1. **A suggestion is never a finding.** Suggestions have their own tables. No code path leads from them to findings, the chart or a diagnosis. The review screen, which comes next, will record approved ones through `finding.add` like any other finding.
2. **The reader can be changed.** Every AI sits behind one interface (`readers/types.ts`), chosen with `XRAY_READER`. Our own code checks each answer the same way. `claude` is the first adapter; `manual` uses no AI. Each reading stores its adapter, exact model and prompt version.
3. **Only a prepared copy leaves.** X-ray machines often print the patient's name into the picture. Staff cover it in the browser and confirm that nothing is visible. The copy is a new drawing, so it has none of the original's metadata, and the server refuses a copy that has any. No names, numbers or ids go along.
4. **Three conditions before sending:** the patient's consent to AI analysis, a clinic profile that allows external AI, and staff confirmation. The first two are checked again just before sending. Consent to training is asked separately.
5. **Claude Opus 5.5 by default.** The specification asks for zero data retention from AI providers, and Opus 5.6 needs 30 days. The agreement itself has to be made with Anthropic.
6. **Encrypted files on a private volume, not SeaweedFS.** Files are encrypted with a key derived from `DATA_ENCRYPTION_KEY` and tied to their clinic and image. They never change, so backups copy only new ones while the system runs. On one server an object store would add a service without a benefit; `ImageStore` leaves room for one.
7. **The queue is a table.** A restart loses no job, and a busy provider is tried three times.
8. **Images are removed from view, not deleted**, because retention rules apply to them.

## Consequences

- Hiding details depends on a person. There is no automatic check for names inside the picture.
- Accuracy is unmeasured. Before use with real patients, compare readers on about 20 public or anonymised images, and check the medical-device rules of the clinic's country.
- No DICOM: staff export a JPEG or PNG.
- Losing `DATA_ENCRYPTION_KEY` loses every X-ray.
