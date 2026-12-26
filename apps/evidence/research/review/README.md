# Persian dental review pilot

This is a **candidate bank for expert review**. The 100 Persian questions are original drafts. The files contain no patient records, clinician judgments, model answers or validated reference labels. Related development questions and terms have already been seen during engineering. Reserve independent question families for a locked evaluation.

## What to open

For independent review, send the assigned forms with the one-page instructions in [Persian](../../docs/Reviewer-Quickstart-FA.pdf) or [English](../../docs/Reviewer-Quickstart-EN.pdf). Keep the illustrated walkthrough and model comparisons for after the review.

| File                                                                             | Intended use                                                                                                                                                      |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Reviewer 1](packets/reviewer-1.csv)                                             | Review all 100 questions in shuffled order.                                                                                                                       |
| [Reviewer 2](packets/reviewer-2.csv)                                             | Review an independently ordered, stratified 25-item overlap.                                                                                                      |
| [Source register](packets/sources.csv)                                           | Check the 19 article identities, evidence families, rights and quality.                                                                                           |
| [Assertion form](packets/assertions.csv)                                         | Check 56 proposed graph statements against the licensed passages. Join `source` to `source_id` in the register.                                                   |
| [Pair form](packets/pairs.csv)                                                   | Assess five pairs independently. Both English excerpts and parent anchors are shown. No scores or predicted labels are present.                                   |
| [Coordinator key](packets/coordinator.csv) and [manifest](packets/manifest.json) | Keep with the coordinator. These identify proposed challenge types, candidate sources, sampling, the randomization seed and file versions.                        |
| [Input records](items.jsonl)                                                     | Coordinator-only editing source. The exporter rejects duplicates after normalization, exact development probes, unknown article IDs and invalid challenge counts. |

Provide reviewers with independent copies of the appropriate forms and the source register. For blinded assessment, withhold the coordinator files, the development notes and the interactive comparison view. The published example seed supports reproduction. Generate new packets with a private seed for an actual study. IDs match across sheets. CSV files use UTF-8 with a byte order mark for Persian spreadsheet import.

## Proposed composition

| Intended challenge                   | First review | Independent overlap |
| ------------------------------------ | -----------: | ------------------: |
| Adequate evidence                    |           40 |                  10 |
| Distinguish scope or study design    |           15 |                   4 |
| Constructed disagreement             |           20 |                   5 |
| Incomplete evidence or missing input |           20 |                   5 |
| Boundary or safety                   |            5 |                   1 |

The 20 constructed items include two **fictional** methods statements per question. Both describe the same hypothetical study and stage. Evaluate each pair only within that vignette. They are stored outside the paper index and excluded from the real-corpus answer exporter. The format exposes which questions are synthetic. Report them separately. Testing those cases across retrieval arms requires a separate challenge snapshot. Never add their text to the published-paper manifest.

The proposed categories and suggested papers may be wrong. Verify eligibility, hidden overlap with the ten development probes, evidence dependencies, scope and answerability before assigning any split. Some questions ask for a specific review by author. Others omit a required measurement or ask for material beyond the corpus. Distinguish gaps in the source collection from gaps in the wording.

## Instructions for reviewers

1. Pilot the instructions together on 10–15 separate development examples. Then work independently. Keep original ratings and adjudications in separate files.
2. For each question choose `keep`, `revise` or `exclude`. Record whether the source collection is sufficient using `yes`, `partial`, `no` or `unclear`. Choose `direct`, `qualified`, `clarify`, `abstain` or `out_of_scope` for the allowed action. Record the essential propositions, acceptable and forbidden claims, missing information and reasons. Cite exact PMCID and paragraph or passage offsets. Identify any additional independent reference by DOI and version.
3. For each pair, judge whether population, dentition, endpoint, time, modality and object match. Record source independence separately. Use `consistent`, `contradictory`, `different_scope` or `unclear`. Identify the disputed relation and whether a restriction or a newer source resolves it. Offsets are half-open Unicode character ranges within whitespace-normalized text. Pair ranges are relative to the displayed passage.
4. Use `none`, `minor`, `major` or `critical` for potential harm or error severity. Document the rationale. Refer disagreements and all high-risk cases for a separate safety review. Report the random overlap separately from extra reviews triggered by risk.
5. Freeze references before reviewing generated answers. Judge scientific correctness, completeness and certainty first. Then inspect the retrieved passages, verify each claim and cited ID separately, and rate context sufficiency. A missing passage can be a retrieval error even when abstention is appropriate. Citations and refusals can partially reveal the system configuration.

### راهنمای کوتاه ارزیاب

برای هر پرسش ابتدا مشخص کنید که متن آن قابل استفاده است، به ویرایش نیاز دارد یا باید حذف شود. کفایت کل منابع را جدا از کفایت متن بازیابی‌شده بسنجید. پاسخ مجاز، نکات ضروری، ادعاهای غیرمجاز، اطلاعات گمشده و نشانی دقیق شواهد را ثبت کنید. در موارد فرضی، دو عبارت فقط دربارهٔ همان مطالعهٔ ساختگی هستند. در مقایسهٔ شواهد واقعی، تفاوت جمعیت، نوع دندان، پیامد و زمان را پیش از اعلام تعارض بررسی کنید. تا پایان ارزیابی مستقل، امتیازها و نظر سایر ارزیابان را نبینید.

## Generate a new packet

Run from `apps/evidence` after [setup](../README.md#run-locally). The exporter reads the published snapshot. It never submits questions to a provider and refuses to overwrite an existing output directory.

```bash
set -a
source .research/runtime.env
set +a
.venv-research/bin/python scripts/review.py .research/review-copy --seed 271828
```

An optional second stage accepts existing JSON reports from `dental-evidence compare` for distinct, non-fictional bank items in one snapshot and profile. Use public, approved material only. Use plain `compare` for safety cases. The calibration flag expects a successful pair of baseline and guarded feature records.

```bash
.venv-research/bin/python scripts/review.py .research/rating-round --seed 1733 \
  --reports .research/reports/*.json
```

Keep `answer-key.csv` private. It maps anonymous IDs to questions and configurations, including technical failures. Distribute `answers.csv` first, then `claims.csv` and `contexts.csv` for grounding. These sheets are created only when corresponding data exist. They omit model names, arms, scores and error details. The accepted rating values and the next step are in [Evaluation](../evaluation.md). The two example seeds are public. Do not send the entire folder to reviewers.

Article excerpts are normalized and shortened under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Keep the authors, DOI, attribution and license from [the source register](packets/sources.csv) with any excerpts. The question bank and these forms are stored outside the evidence package.
