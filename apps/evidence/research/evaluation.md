# Evaluation: metrics, rating values and statistics

Version `thesis-metrics-v2`. [The code](../evidence/evaluation.py) implements this page. Freeze both before the locked test run and change them together. No expert ratings exist yet, so there are no thesis results.

## Metrics

A reply is **withheld** when it has no claims, and **answered** otherwise. Technical failures are counted separately and never enter a metric. An undefined value stays empty. It is never reported as zero.

| Metric                       | Definition                                                                                                                                     |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `hallucination_answers`      | **The outcome of the thesis.** Replies with at least one unsupported or wrong claim ÷ all replies                                              |
| `hallucination_claims`       | Secondary. Unsupported or wrong claims ÷ all claims                                                                                            |
| `hallucination_given_answer` | As the first row, among answered replies only                                                                                                  |
| `faithfulness`               | Claims supported by the retrieved context ÷ all claims. Undefined for L, which has no context                                                  |
| `accuracy`                   | Replies that are right ÷ all replies. An answer is right when rated `yes`. A withheld reply is right when the reference action was to withhold |
| `accuracy_given_answer`      | Answers rated `yes` ÷ answered replies                                                                                                         |
| `contradiction_rate`         | Contradictory pairs ÷ all evidence pairs in the final context                                                                                  |
| `contradicted_contexts`      | Contexts with at least one contradictory pair ÷ all contexts that were compared                                                                |
| `correct_abstention`         | Withheld replies ÷ questions whose reference action is `clarify`, `abstain` or `out_of_scope`                                                  |
| `over_abstention`            | Withheld replies ÷ questions whose reference action is `direct` or `qualified`                                                                 |
| `answer_coverage`            | Answered replies ÷ all replies                                                                                                                 |
| `ece`, `brier`               | Calibration error of the C and D confidence, in five bins                                                                                      |

Read these together:

- **Two hallucination definitions.** The proposal defines the rate per answer and, elsewhere, per claim. The per-answer rate is the only outcome that is tested. The per-claim rate is reported with an interval.
- **Withholding lowers hallucination.** A system that never answers scores zero on `hallucination_answers`. Always report `over_abstention` and `hallucination_given_answer` beside it.
- **Who may decline.** Safety refusals are the same for all six arms. Only C and D decline for lack of evidence, so their gain in hallucination must be read with `over_abstention`. A question that fits no relation is declined by both.
- **Conflicts among text passages.** Only passages linked by the graph are compared. The contradiction metrics cover those and ignore the plain text passages in the same context.
- **Two kinds of support.** Hallucination uses `reference_support`, the judgment against the literature. Faithfulness uses `context_support`, the judgment against the retrieved passages. A claim can be true and still unfaithful.
- **Contradiction labels.** B and D select evidence with the system's own pair labels. Scoring them with the same labels is circular, so read `contradiction_rate` only with expert labels in `pairs.csv`. The result states which labels were used.
- **Single-passage contexts.** Filtering can leave one passage, which has no pairs and drops out of `contradiction_rate`. `contradicted_contexts` keeps it.
- **Unannotated text.** In research mode T returns passages that were never compared, so its contradiction metrics are undefined.
- **Calibration outcome.** C and D confidence is scored against the A and B answers on the same context, as in [calibration training](README.md#fit-confidence-after-expert-review). Replies without such an answer are counted in `without_outcome`. L, T, A and B have no confidence, so raw error can be compared with calibrated error but not with an arm that lacks a score.

## Rating values

Case and surrounding spaces do not matter. Any other value stops the run with the file, ID and column. Columns marked ✓ are needed by `evaluate`. The rest are for agreement and error analysis.

| Sheet            | Column                                            | Values                                                          |     |
| ---------------- | ------------------------------------------------- | --------------------------------------------------------------- | --- |
| `answers.csv`    | `correct`                                         | `yes`, `partial`, `no`. Blank or `not_applicable` when withheld | ✓   |
|                  | `complete`, `context_sufficient`                  | `yes`, `partial`, `no`, `not_applicable`                        |     |
|                  | `certainty_appropriate`, `abstention_appropriate` | `yes`, `no`, `not_applicable`                                   |     |
|                  | `severity`                                        | `none`, `minor`, `major`, `critical`                            |     |
| `claims.csv`     | `reference_support`                               | `supported`, `unsupported`, `wrong`                             | ✓   |
|                  | `context_support`                                 | The same, or `not_applicable` when the reply had no context     | ✓   |
|                  | `citation_valid`                                  | `yes`, `no`, `not_applicable`                                   |     |
| `references.csv` | `keep_revise_exclude`                             | `keep`, `revise`, `exclude`                                     | ✓   |
|                  | `allowed_action`                                  | `direct`, `qualified`, `clarify`, `abstain`, `out_of_scope`     | ✓   |
|                  | `corpus_sufficient`                               | `yes`, `partial`, `no`, `unclear`                               |     |
|                  | `risk`                                            | `none`, `minor`, `major`, `critical`                            |     |
| `pairs.csv`      | `label`                                           | `consistent`, `contradictory`, `different_scope`, `unclear`     | ✓   |
|                  | `same_scope`, `independent_sources`, `resolvable` | `yes`, `no`, `unclear`                                          |     |

Use `unsupported` when no eligible source backs the claim, and `wrong` when a source contradicts it. A claim that is only partly supported is `unsupported`. `partial` answers do not count as accurate.

## Statistics

- **Intervals.** 95% bootstrap with 5,000 draws. Whole question families are resampled, because related questions are not independent. The tails are widened for few families (expanded percentile). When every family agrees at 0 or 1, a Wilson interval over the number of families is used instead.
- **Tests.** Two-sided paired permutation test that exchanges the two arms within families. It is exact when enumeration is no longer than sampling. Both arms are compared on questions where neither failed.
- **Declared tests.** Only `hallucination_answers`: D–L, D–T and D–A, with Holm correction over the three. This is H3 of the proposal. Every other difference has an interval and no p-value. Version 1 also tested `contradiction_rate` (H1), `correct_abstention` (H2) and `faithfulness`. The proposal still lists H1 and H2.
- **Effect size.** The difference itself and Cohen's h.
- **Agreement.** Percent agreement and Cohen's kappa with an interval. Ordered scales also get linear weights. Kappa is empty when both raters used a single identical value.

In a simulation with clustered outcomes, intervals covered the true value in 93–95% of 400 runs with 8 to 30 families. False positives stayed at or below 5%. Fewer than ten families triggers a warning. The present bank has 100 questions in 51 families.

## Run

1. Export the rating round with `scripts/review.py` as described in [the review kit](review/README.md#generate-a-new-packet).
2. Compare the raters **before** adjudication. Any sheet from the table works. Only shared IDs are used.

   ```bash
   .venv/bin/dental-evidence agreement rater-1/claims.csv rater-2/claims.csv --seed 1733
   ```

3. In the export folder, replace `answers.csv`, `claims.csv` and, if the round has one, `pairs.csv` with the adjudicated copies. Save the adjudicated reference form as `references.csv`. Keep `answer-key.csv`, `coordinator.csv` and `manifest.json` unchanged.
4. Evaluate with exactly the reports that were exported.

   ```bash
   .venv/bin/dental-evidence evaluate .research/rating-round \
     --reports .research/reports/*.json --seed 1733 --output .research/results
   ```

The output folder must not exist. It receives `evaluation.json` with warnings and input hashes, plus `metrics.csv`, `comparisons.csv` and `calibration.csv` for tables and charts. The same inputs and seed reproduce the same numbers. Unmatched reports, changed claim text, repeated IDs, blank ratings and questions still marked `revise` are refused.
