# ADR 0015: Correcting findings and adjusting the 3D model by hand

- Status: Proposed
- Date: 2026-12-29

## Context

A dentist could correct a finding only by ending it and recording a new one, which said something untrue: that the first had once been there. The position of a tooth in the 3D model could be set only while reviewing an X-ray, and its shape not at all.

## Decision

1. **Editing a finding is one step.** A finding with `supersedesId` takes the earlier one off the chart in the same transaction. The earlier finding stays in the visit, marked as corrected later. If it is no longer on the chart, because someone else changed it first, nothing is written.
2. **A tooth can be moved, leaned, turned and shaped** during an open visit, by dragging it or with sliders. The shape has three numbers: crown width, crown height and root length, in per cent of the typical tooth.
3. **Never a measurement.** The typical shapes stay the base (ADR 0010). The screen says that the tooth was adjusted by a dentist and not measured. An adjustment is not a finding and changes no chart entry.
4. **Dentists only** (`diagnosis.write`), like the positions of an X-ray review. It is not offered to voice.
5. **Every saved change is kept.** `clinical.tooth_adjustments` is insert-only, with the visit, the account and the time. The newest row of a tooth counts. "Reset" adds a row without numbers, and the tooth goes back to its X-ray position or to the typical tooth.
6. **The newer source places the tooth.** A later X-ray review that places the tooth wins over an earlier adjustment. The shape set by hand stays, because a review has none.

## Consequences

- The adjustments can serve later training together with the X-ray reviews of the same patient. Whoever uses them must check the `ai_training` consent at that moment, as the examples for X-ray reading do. Nothing uses them yet.
- They are not sent to the AI as examples: what the dentist saw in the mouth cannot be learned from an X-ray.
- A signed visit takes no adjustments, also not through an amendment. A later visit can change the tooth.
- Accounts have no names yet, so the screen says "you" or "a dentist". The record holds the account.
