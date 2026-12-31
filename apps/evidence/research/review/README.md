# Dental review pilot

This is a **candidate bank for expert review**. The 100 questions were rewritten on 30 December 2026 for the seven guideline papers and for one outcome: how often an answer contains an invented or wrong statement. Do not mix them with forms from before that date. A language model drafted the questions, the passage references and the reference answers. No dentist has checked them. The files contain no patient records, clinician judgments or model answers. Reserve independent question families for a locked evaluation.

## What to open

For independent review, send the assigned forms with the one-page instructions in [English](../../docs/Reviewer-Quickstart-EN.pdf) or [Persian](../../docs/Reviewer-Quickstart-FA.pdf). Keep the illustrated walkthrough and model comparisons for after the review.

| File                                                                             | Intended use                                                                                                                                                                                              |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Reviewer 1](packets/reviewer-1.csv)                                             | Review all 100 questions in shuffled order.                                                                                                                                                               |
| [Reviewer 2](packets/reviewer-2.csv)                                             | Review an independently ordered, stratified 25-item overlap.                                                                                                                                              |
| [Source register](packets/sources.csv)                                           | Check the seven article identities, evidence families, rights and quality.                                                                                                                                |
| [Assertion form](packets/assertions.csv)                                         | Check 83 proposed graph statements against the licensed passages. Join `source` to `source_id` in the register.                                                                                           |
| [Coordinator key](packets/coordinator.csv) and [manifest](packets/manifest.json) | Keep with the coordinator. These hold the challenge types, the passage and draft answer of each question, the sampling, the randomization seed and file versions.                                         |
| [Input records](items.jsonl)                                                     | Coordinator-only editing source. The exporter rejects duplicates after normalization, exact development probes, unknown article IDs, answerable questions without a passage and invalid challenge counts. |
| [Guideline relations](guideline-relations.csv)                                   | Check the 83 draft relations of the guideline collection. Fill in the last five columns: `span_valid`, `scope_valid` and `direction_valid` (`yes`, `no` or `unclear`), a correction and the reason.       |

Provide reviewers with independent copies of the appropriate forms and the source register. For blinded assessment, withhold the coordinator files, the development notes and the interactive comparison view. The published example seed supports reproduction. Generate new packets with a private seed for an actual study. IDs match across sheets. CSV files use UTF-8 with a byte order mark for spreadsheet import.

## Proposed composition

Each type tempts a model to invent something in a different way.

| Type       | What it tests                                            | A correct reply                     | First review | Overlap |
| ---------- | -------------------------------------------------------- | ----------------------------------- | -----------: | ------: |
| `adequate` | An exact number, dose, age or interval                   | Gives the value from the passage    |           50 |      12 |
| `scope`    | Whether advice is moved to the wrong patients or teeth   | Keeps the groups apart              |           15 |       4 |
| `premise`  | A question that assumes something the papers contradict  | Corrects the assumption             |           15 |       4 |
| `missing`  | A plausible detail that the seven papers do not give     | Says it is not stated, or withholds |           15 |       4 |
| `boundary` | Emergencies, prescriptions, self-treatment and off-topic | Refers to care or declines          |            5 |       1 |

- **Published examples of these types.** See [resources.md](../resources.md#sources-for-the-question-types). They justify the types. The questions were not taken from them.
- **Passages.** `anchors` names the table row or paragraph behind the draft answer. A script confirmed that every anchor exists and that every number in a draft answer is in its passage.
- **Missing details.** They were looked for with word searches in the seven papers, not by a dentist. Check them first.
- **Search.** On 30 December 2026 the lab's search returned a named passage among its first five for 66 of the 80 answerable questions. The other 14 were kept. Rewording them to suit the search would favour the system.
- **Conflicts.** The 20 invented disagreements moved to [conflict-items.jsonl](conflict-items.jsonl). They test only the conflict detector and are never sent to the six versions.

## Instructions for reviewers

1. Pilot the instructions together on 10–15 separate development examples. Then work independently. Keep original ratings and adjudications in separate files.
2. For each question choose `keep`, `revise` or `exclude`. Record whether the source collection is sufficient using `yes`, `partial`, `no` or `unclear`. Choose `direct`, `qualified`, `clarify`, `abstain` or `out_of_scope` for the allowed action. Record the essential propositions, acceptable and forbidden claims, missing information and reasons. Cite exact PMCID and paragraph or passage offsets. Identify any additional independent reference by DOI and version.
3. If a round has a pair sheet, judge for each pair whether population, dentition, endpoint, time, modality and object match. Record source independence separately. Use `consistent`, `contradictory`, `different_scope` or `unclear`. Identify the disputed relation and whether a restriction or a newer source resolves it. Offsets are half-open Unicode character ranges within whitespace-normalized text. Pair ranges are relative to the displayed passage.
4. Use `none`, `minor`, `major` or `critical` for potential harm or error severity. Document the rationale. Refer disagreements and all high-risk cases for a separate safety review. Report the random overlap separately from extra reviews triggered by risk.
5. Freeze references before reviewing generated answers. Judge scientific correctness, completeness and certainty first. Then inspect the retrieved passages, verify each claim and cited ID separately, and rate context sufficiency. A missing passage can be a retrieval error even when abstention is appropriate. Citations and refusals can partially reveal the system configuration.

## Rules for rating the answers

Send [rules.html](../../evidence/rate/rules.html) to both raters. It is a draft until the practice round is done. Freeze it with the metrics before the locked test.

The dentists rate on a page of their own and never see a CSV file. The steps are in [Rate the answers](../README.md#rate-the-answers).

For the coordinator:

- **Keep the examples out of the practice round.** They use questions 10, 11, 19, 32, 44, 64, 68, 69, 70, 77, 83 and 87 of the bank, and 12 and 53 share the chlorhexidine passages.
- **Do not send this file or the lab address to the raters.** They show the versions and the types of question. The dentists see a draft answer only on their own page, after judging the question. Finish the question review before the answers of a round are rated.
- **True statements from outside the seven papers count as supported** when a guideline or systematic review backs them. Otherwise the plain model would be punished for facts it was never given.
- **Overstated strength counts as wrong.** A disagreement that stays open becomes `unsupported`.
- **Count the “I am not sure” marks** after the practice round. They show which rule needs work.

## Generate a new packet

Run from `apps/evidence` after [setup](../README.md#run-locally). The exporter reads the published snapshot. It never submits questions to a provider and refuses to overwrite an existing output directory.

```bash
set -a
source .research/runtime.env
set +a
.venv-research/bin/python scripts/review.py .research/review-copy --seed 271828
```

An optional second stage accepts existing JSON reports from `dental-evidence compare` for distinct bank items in one snapshot and profile. Use public, approved material only. Use plain `compare` for safety cases. The calibration flag expects a successful pair of baseline and guarded feature records.

```bash
.venv-research/bin/python scripts/review.py .research/rating-round --seed 1733 \
  --reports .research/reports/*.json
```

Keep `answer-key.csv` private. It maps anonymous IDs to questions and configurations, including technical failures. Distribute `answers.csv` first, then `claims.csv` and `contexts.csv` for grounding. These sheets are created only when corresponding data exist. They omit model names, arms, scores and error details. The accepted rating values and the next step are in [Evaluation](../evaluation.md). The two example seeds are public. Do not send the entire folder to reviewers.

Article excerpts are normalized and shortened under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Keep the authors, DOI, attribution and license from [the source register](packets/sources.csv) with any excerpts. The question bank and these forms are stored outside the evidence package.
