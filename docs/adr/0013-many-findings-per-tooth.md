# ADR 0013: Every finding, several per tooth

- Status: Proposed
- Date: 2026-12-29

## Context

The chart knew eleven findings and kept one per place. A dentist could not record tooth wear, an infection at a root tip or a retained root, and a crown hid the root filling of the same tooth. The product owner asked for all possible problems.

## Decision

1. **One list for the whole system** (`packages/contracts/src/findings.ts`): about seventy findings in nine groups. The chart, the 3D model, voice, the review of X-rays and the API all use it.
2. **"Something else" closes the list.** It needs a note, and the note is its name on the chart. So nothing is impossible to record.
3. **A tooth holds many findings.** A new one ends only what it makes untrue: a filling ends the caries on its surface, an extraction ends everything the tooth had. What was seen at one moment never ends another, so a review records its lines in an order that keeps them all.
4. **"No longer there" ends one finding.** It is a new finding with `ended`, so the history stays complete. "Sound" still clears a whole place.
5. **Old events keep their old meaning.** `chart_events.rule` is 1 for events from before migration 0018, which replaced everything at their place, and 2 for the rules above. Changing the rules needs a new number, or old charts would change when they are rebuilt.
6. **The AI gets a shorter list**, only what a panoramic X-ray can show. It now includes retained roots, dark areas at root tips and clear bone loss.

## Consequences

- Colours and marks on the 3D model show the kind and rough place of a finding, not its real size or shape.
- Position findings such as crowding are named by a label only, except rotated, over-erupted and under-erupted.
- "Something else" is kept once per place on the chart; a second one replaces it there. Both stay in the visit.
- Speech recognition is told first about the common terms, because the provider limits how many it takes. The others are understood, but may be misheard more often.
- The list has not been checked by a dentist or mapped to SNOMED CT.
