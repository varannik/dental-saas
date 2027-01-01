# Dental research collection

The lab has a local search mode and a separate API-backed question mode. Both use the same published PostgreSQL and Neo4j snapshot. The preloaded comparison stays fictional and independent. All examples are for research with public content. No patient records or clinic credentials are involved.

The current [manifest](../evidence/data/expanded.json) covers **19 papers, 789 eligible paragraphs, 853 passages and 56 graph assertions**. The [expert review kit](review/README.md) contains 100 candidate questions in English, independent review forms and a separate key. The first five-paper [pilot manifest](../evidence/data/pilot.json) remains available for historical comparison.

## Run locally

Use Python 3.12, Docker Engine and the Docker Compose plugin. On Ubuntu 24.04 install the system libraries with `sudo apt-get install -y python3.12-venv ca-certificates libpq5 libgomp1`. Start in `apps/evidence`. Stop the smaller demo if it already occupies port 18547.

```bash
bash scripts/research.sh setup
bash scripts/research.sh test
bash scripts/research.sh probe
bash scripts/research.sh start
```

Open [Paper search](http://127.0.0.1:18547/#papers) and press **Search papers**. The first five passages show keyword and vector ranks. The graph badge means a linked concept matches a development annotation. Additional graph matches are listed separately and do not change the text retrieval ranks. A graph match alone cannot establish support.

Press **Compare Cariogram descriptions** to see three source pairs. Expand a pair to inspect the two exact excerpts and all six directional scores. Try both questions to see different retrieval outcomes.

- What is the number of risk factors in the Cariogram?
- How was the overlap of studies measured in the umbrella review?

The second question illustrates a missing top-five passage that a graph lookup can locate. Paper search embeds the query locally and returns excerpts. There is no generated answer, automatic diagnosis or external analysis request in this mode.

For **Ask via API**, follow [the provider settings](../README.md#enable-text-and-voice-apis). Export those settings before `bash scripts/research.sh start`. The browser receives only the local token from the user. Recorded speech goes to Deepgram and the reviewed question goes to the configured analysis endpoint. The endpoint also generates the answer when the local policy permits it. The UI and API serve the same version of the collection.

Use Ctrl+C to stop the web process and `bash scripts/research.sh stop` to stop the two containers. The database volumes and local download cache persist. Run `start` to resume. Setup is repeatable and checks the stored passages and graph before republishing the runtime settings.

## Storage and reproduction

- The [Compose project](compose.yml) binds PostgreSQL to loopback port 15439 and Neo4j Bolt to 17689. Both images use fixed digests. Data lives in separate named volumes. PostgreSQL database `dental_evidence` uses a dedicated owner to install [the migration](../evidence/sql/001_snapshot.sql) and an independent read-only account for queries. The code never uses the clinic's `DATABASE_URL`.
- Keep the ignored `.research/admin.env` private and backed up with the volumes. Setup creates it once. The serving process reads `.research/runtime.env`, which omits the SQL owner password. Neo4j Community uses a single local graph account. The reader requests read access and runs fixed parameterized Cypher. It has no separately restricted graph credential. Keep this deployment private.
- The [40 Python pins](../requirements-research.txt) include the original 22 packages plus the optional `research` dependencies. Setup checks installed versions and declared licenses. It does not require a Node installation, local speech model, PyTorch, CUDA or a model-provider key. The [multilingual E5 small checkpoint](https://huggingface.co/intfloat/multilingual-e5-small/tree/614241f622f53c4eeff9890bdc4f31cfecc418b3/onnx) and tokenizer are hash-checked before use. The source records and model files stay outside Git.
- Source and passage hashes identify the collection. The XML parser verifies DOI, PMCID and the [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) license link before accepting a paper. A changed paragraph collection stops the build. Review changes and amend the [manifest](../evidence/data/expanded.json) deliberately. Source quality 0.70 is a uniform development assumption. The 56 manually chosen graph annotations and provider-transfer flags require review before any formal study.
- Passage anchors give a PMCID, section ID, one-based direct paragraph number and half-open character offsets in the whitespace-normalized prose. For a missing JATS section ID the parser uses the one-based section ordinal in document order. For the original papers the extractor omits embedded figures, tables, graphics, media and supplements. It splits at sentence or word boundaries with caps of 1,400 characters and 512 embedding tokens including the prefix. The extracts preserve source language. The [parser and model code](../evidence/corpus.py) records the precise transformations.
- PostgreSQL stores the snapshot, source register, passages, 384-dimensional embeddings and assertions. Each assertion points to one passage. Graph nodes have snapshot-qualified IDs. The graph is verified before SQL commits. Reads require the selected snapshot, compare the stored assertion text with its SQL source and reject a mismatched graph projection. Replaying the build reuses matching vectors and merges the same graph IDs.

### Collection and attribution

Article text was obtained through the [PMC OAI-PMH service](https://pmc.ncbi.nlm.nih.gov/tools/oai/). All 19 records link to CC BY 4.0. A fifteenth expansion candidate, [PMC9328486](https://pmc.ncbi.nlm.nih.gov/articles/PMC9328486/), declared version 2.5 and was excluded under the version-specific intake rule. The normalized excerpts, segmentation, bilingual terms and development annotations are project transformations. The license and author attribution accompany each source in the application.

| Article                                                                                               | PMCID       | Eligible paragraphs |
| ----------------------------------------------------------------------------------------------------- | ----------- | ------------------: |
| [Cheng et al. (2022), dental caries management](https://doi.org/10.1038/s41368-022-00167-3)           | PMC8971510  |                  45 |
| [Hamilton and Ricketts (2026), deep caries](https://doi.org/10.1038/s41415-025-9350-7)                | PMC12987717 |                  50 |
| [Seifo et al. (2019), umbrella review](https://doi.org/10.1186/s12903-019-0830-5)                     | PMC6626340  |                  60 |
| [Trieu et al. (2019), fluoride interventions in children](https://doi.org/10.1038/s41598-019-38569-9) | PMC6376061  |                  30 |
| [Hon et al. (2019), colour and hardness assessment](https://doi.org/10.1038/s41598-019-41270-6)       | PMC6484026  |                  34 |
| [Paul et al. (2025), Cariogram model](https://doi.org/10.7759/cureus.80069)                           | PMC11969287 |                  22 |
| [Català-Benavent et al. (2025), risk assessment methods](https://doi.org/10.3390/jcm14155378)         | PMC12347080 |                  38 |
| [Cagetti et al. (2022), Cariogram variants](https://doi.org/10.1371/journal.pone.0264945)             | PMC9231745  |                  25 |
| [Alqalaleef et al. (2024), silver diamine fluoride trials](https://doi.org/10.3389/froh.2024.1492762) | PMC11628507 |                  26 |
| [Muntean et al. (2024), pediatric fluoride research](https://doi.org/10.3390/children11040499)        | PMC11049537 |                  78 |
| [Baghlaf et al. (2023), indirect pulp capping](https://doi.org/10.1016/j.heliyon.2023.e19462)         | PMC10558611 |                  32 |
| [Kosan et al. (2025), cavity liners](https://doi.org/10.1007/s00784-025-06479-y)                      | PMC12552239 |                  59 |
| [Herbst et al. (2025), direct pulp capping](https://doi.org/10.1111/iej.14256)                        | PMC12254524 |                  31 |
| [Chen et al. (2024), endo-periodontal lesions](https://doi.org/10.1038/s41368-024-00320-0)            | PMC11365950 |                  40 |
| [Zhong et al. (2025), periodontal orthodontics](https://doi.org/10.1038/s41368-025-00356-w)           | PMC11965299 |                  57 |
| [Moharrami et al. (2025), oral photographs](https://doi.org/10.1111/cdoe.70001)                       | PMC12627268 |                  37 |
| [Tsilingaridis et al. (2026), gingivitis in children](https://doi.org/10.1111/jcpe.70122)             | PMC13263723 |                  55 |
| [Ramanathan et al. (2026), peri-implantitis diagnostics](https://doi.org/10.3389/fdmed.2025.1722375)  | PMC12827795 |                  28 |
| [Atieh et al. (2025), implant levels](https://doi.org/10.1002/cre2.70242)                             | PMC12529224 |                  42 |

### Search and paired experiments

The [SQL query](../evidence/sql/rank.sql) ranks up to 30 passages by exact cosine distance and up to 30 by keyword matches. It prioritizes passages matching both a concept and a requested relation, then breaks ties in favor of the requested relation and uses length-normalized PostgreSQL cover-density rank. Only matched aliases expand the query. Reciprocal-rank fusion assigns each list a contribution of `6 / (5 + rank) / 2` or zero for an absent passage. T uses the top 30 fused candidates. Graph arms follow matching one-hop slots under the literal subject, including scope, and score each edge with `0.7 × fused score + 0.3`. The experiment retrieves once, then shares the result across all six arms. Unannotated text can be returned in T. The assertions are proposed annotations. Different source IDs may share primary studies. The initial one-family-per-paper assignment needs review.

`GET /evidence/corpus` reports the active version and counts. `POST /evidence/search` accepts the same question JSON as the question API and uses no paid endpoint. Only published papers are indexed. The search response includes scored pairs among graph matches even when one source falls outside the first five passages. These two development routes require no token. Keep the server on loopback.

The [ten development probes](../evidence/data/probes.json) rank distinct sections by first appearance in the fused list. No expected section ID goes to the search function. After expansion, the original ranking found 7 of 10 designated sections in the top five. Adding the relation tie-break and changing the fusion constant from 60 to 5 raised this to 9 of 10. The remaining miss ranked sixth. Those runs used Persian wording. On 30 December 2026 the probes were rewritten in English, and all 10 sections ranked in the top five without any change to the ranking. The ranking design and vocabulary were iterated on these questions. Do not use them as held-out questions, a thesis result, or evidence of clinical accuracy.

### Bidirectional model check

The [local classifier](../evidence/nli.py) runs on the CPU during indexing. The [upstream DeBERTa model](https://huggingface.co/MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli) declares MIT. [Xenova describes the conversion](https://huggingface.co/Xenova/DeBERTa-v3-base-mnli-fever-anli) and publishes the [pinned FP16 ONNX file](https://huggingface.co/Xenova/DeBERTa-v3-base-mnli-fever-anli/tree/72a1ce83a0144efaf828b3c3844320a61197a53d/onnx). The conversion card has no separate license field. Preserve original notices and review redistribution terms before sharing weights. Setup checks the configuration, tokenizer and model hashes. No model weights are included in the repository.

The model sees only the preselected English excerpts. Question analysis and generation use the configured text API. Speech transcription uses the voice API. Indexing, browsing and reviewer exports make no paid inference calls.

1. Compare assertions only within the same subject, relation, population, dentition and qualifier. Different scopes remain separate. Review different modalities or object IDs manually. A matching proposition with opposite explicit polarity is a rule-based conflict.
2. For the remaining candidates, score the two statement excerpts in both directions. Reject truncated input, changed paragraphs, invalid offsets, missing comparisons or inconsistent scores. Store the model revision, offsets and distributions with the snapshot. Rebuilding on different hardware can produce slightly different scores and thus a different snapshot ID.
3. The provisional threshold is 0.80 in both directions for the same label, entailment or contradiction. All other model outcomes require review. These softmax scores are uncalibrated. The selection step penalizes contradictions. The policy abstains on an unresolved pair in its ledger. D retains the evidence from before filtering.

The five real pairs cover the display of Cariogram results (three), SDF discoloration (one) and gingivitis descriptions (one). Four were uncertain. One pair of chart descriptions triggered a likely false positive, with contradiction scores around 0.905 and 0.985. The authors may be describing different details of the same chart. No expert has resolved these comparisons. The unscored pair sheet for these papers is in the git history before 30 December 2026.

Run the separate stress check from the service directory after setup.

```bash
.venv-research/bin/python scripts/check_pairs.py > .research/fictional-scores.json
```

This test holds the graph annotations equal to exercise the classifier on the 20 invented disagreements in [conflict-items.jsonl](review/conflict-items.jsonl). It bypasses retrieval, user-question analysis and generation. All 20 triggered the flag on both clients. The cases lack negative controls and have already been inspected. They cannot measure precision or clinical validity. Keep these items in the development challenge and replace them before a locked test.

## Compute the thesis metrics

[Evaluation](evaluation.md) defines the metrics, the values reviewers may enter and the statistics. It covers the `agreement` and `evaluate` commands.

## Load the guideline collection

`dental-evidence guidelines` replaces the collection by the seven open guidelines and consensus papers in [guidelines.json](../evidence/data/guidelines.json) and links 83 relations. From the repository root:

```sh
docker compose --env-file infra/.env -f infra/compose/compose.yml run --rm --no-deps evidence-index \
  dental-evidence guidelines
```

- **Tables.** These papers include their table rows, one passage per recommendation, with the caption and headings. The anchor is `PMC9824988/Tab3/r17 [0,342)`, or `/box` for a table without a caption. A table whose caption, notes or rights statement points to another owner is left out. A separate hash covers the rows. The original 19 papers stay text only.
- **Drafts.** A language model proposed the 83 relations. Each points to an exact quote, and the build stops if the quote is not found. The lab marks them "Draft". They are used in retrieval and scoring like any other relation, so results with them are development results until a dentist has checked them on the [form](review/guideline-relations.csv).
- **Coverage.** The relations come from four of the seven papers. The other three are searchable text only.
- **Your changes.** The command stops if the lab holds another added paper or a relation you added. Changed quality values and removed drafts are reset.
- **Way back.** **Restore original** in the lab returns to the 19 papers. The ten development probes above ask about those papers and do not apply to the guidelines.

## Fit confidence after expert review

The default is an uncalibrated development score. No real calibration artifact is distributed. A reviewer must judge the scientific acceptability and independent reference support of each unguarded A and B response. C and D respectively use the corresponding raw pre-generation features on the same context. Reviewer labels must come from the development split only.

1. Export the provider settings for a fixed model, then run the following from `apps/evidence`. The example makes up to seven external text calls. Use a distinct output filename for each question and keep related variants in the same family.

   ```bash
   set -a
   source .research/runtime.env
   set +a
   printf '%s' "$development_question" | .venv-research/bin/dental-evidence compare --family group-001 > .research/run-001.json
   ```

2. Pair the blinded expert judgments with the two `development_rows` in each report. Set `correct` to the adjudicated JSON boolean for that baseline and retain the other fields. Write one object per line to `.research/labels.jsonl`. Exclude technical failures from training and report those failures separately. The trainer rejects nulls, test-split rows, duplicate arms, missing pairs, inconsistent families, mixed profiles and folds without both outcome classes. The software cannot verify the origin of a human-entered label.
3. Supply approved low and high thresholds in `LOW` and `HIGH`. The following fits a nonnegative-slope logistic model with a slope penalty. It reports raw and leave-one-family-out Brier scores and five-bin expected calibration error. It refuses to overwrite an existing artifact.

   ```bash
   .venv-research/bin/dental-evidence calibrate .research/labels.jsonl \
     --low "$LOW" --high "$HIGH" --output .research/calibration.json
   ```

4. After independent review, set `EVIDENCE_CALIBRATION` to the absolute path of the frozen JSON and restart. C and D use the same mapping. A changed model, endpoint, prompt, snapshot or pipeline version produces a profile mismatch. Insufficient evidence and unresolved disagreement still block generation. Threshold optimization and clinical validation remain research tasks.

## Rate the answers

The dentists review questions and rate answers in the lab, <http://localhost:18548>, under their own name. An admin decides which parts each person can open. For dentists on other computers, [put the lab on the server](../../../infra/README.md#the-evidence-lab-for-the-dentists).

1. Sign in with the token from `make evidence-token`. Under **Users**, add each dentist and tick **Review questions** and **Rate answers**. Give them the address and the personal code, which is shown once. Give a dentist no other part until all ratings are finished: the others show the draft answers or how the versions work.
2. Review the draft questions under **Test questions** first. Then choose **Open the questions** under **Rating results**. The dentists see every question that you did not remove, with its passages, under **Review questions** and decide: keep, change or remove, what a good reply should do, and whether the draft answer is correct. The draft appears only after the first decision. After changing the bank, choose **Update the questions**. Existing reviews are kept.
3. Until a round is started, **Rate answers** shows six invented answers to try it out. They do not count.
4. Export the reports with `scripts/review.py --reports`, as described in [the review kit](review/README.md#generate-a-new-packet). Then start the round. Only the versions L, T, A and D are rated unless `--arms` says otherwise.

   ```bash
   .venv-research/bin/python scripts/rating.py start .research/rating-round \
     --name final --title "Final test" --shared 50 --seed 1733
   ```

5. In part 1 the dentists rate claims without the passages that the system used. Part 1 closes before part 2 shows them.
6. When both have finished, collect the ratings. This writes one folder per dentist for [the agreement](evaluation.md#run) and a `rated` folder for `evaluate`.

   ```bash
   .venv-research/bin/python scripts/rating.py collect .research/rating-round --name final
   ```

7. Settle the rows of `rated/disagreements.csv` in `rated/answers.csv` and `rated/claims.csv`. They are blank there, and `evaluate` refuses blank ratings. `rated/references.csv` holds their decisions on the questions, blank where they differ. If no question was reviewed, add this file yourself.

Ratings are stored in `ratings/rounds/<round>/<dentist>.json`, one file per dentist, and the question reviews in `ratings/questions/<dentist>.json`. The users are in `ratings/users.json`, with a hash of each code. **Git ignores this folder.** `make backup` copies it. To go back to the try-out, delete `ratings/active.txt`.
