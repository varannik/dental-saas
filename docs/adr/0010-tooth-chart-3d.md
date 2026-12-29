# ADR 0010: The tooth chart on a 3D model

- Status: Proposed
- Date: 2026-12-29

## Context

The product owner wants findings shown on a 3D model of the teeth. Later, suggestions read from a panoramic X-ray (OPG) would appear on the same model for a dentist to approve or reject. A panoramic X-ray is flat, so it cannot give a patient's real 3D anatomy.

## Decision

1. **A second view of the same chart.** The diagram stays the default and the accessible version. The model shows the same entries and the same selected tooth, and stores nothing.
2. **Typical teeth, said plainly.** The shapes are not the patient's, and a line under the model says so. Only recorded findings change a tooth. An impacted tooth is drawn sunk and tipped as a sign, not a measurement.
3. **Found by number.** Each tooth is an object named by its FDI number, such as `Tooth_16`. X-ray coordinates are never turned into 3D coordinates.
4. **Shapes built in code.** The free dental models found were mostly share-alike and would need a loader. Shapes made from a few measurements per tooth need no asset, no licence and no change to the content security policy. A scanned model can replace them if it uses the same names.
5. **Three.js (MIT), without a React wrapper**, loaded only when the model is opened. It draws only when something changes.

## Consequences

- Permanent teeth only, like the diagram.
- Without WebGL, the page says so and the diagram still works.
- Reading X-rays with AI is not part of this decision. The specification lists it as out of scope, so it needs its own.
