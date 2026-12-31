# Candidate resources for the graph and the evaluation

Checked on 29 December 2026. The benchmarks in section 2 were searched again on 30 December 2026. The seven guidelines are loaded in the lab ([how](README.md#load-the-guideline-collection)). Nothing else listed here has been imported. "Verified" means the licence, count or text was read at the source on that date. Everything else is marked.

**Keep the two uses apart.** A source goes into the graph, or it is used to test the system. Exam questions, their answers and benchmark labels must never be indexed.

## What the collection lacks

The seven loaded guidelines give 83 draft relations, but no two papers make a comparable statement. Conflict filtering therefore has nothing to do yet. Hallucination can be measured without it.

## 1. Add to the graph

### Guidelines

All are CC BY 4.0 (verified in the article XML), which the intake rule in [corpus.py](../evidence/corpus.py) accepts. Paragraphs are those of at least 80 characters, counted roughly. The parser's own count may differ.

| Source                                                                                                                      | Paragraphs | Tables | Use                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------- | ---------: | -----: | ------------------------------------------------------------------------------------------------------------- |
| [Deep caries management, EFCD-ESE-ORCA S3 guideline (2026)](https://doi.org/10.1007/s00784-025-06727-1), PMC13099699        |        154 |     12 | Graded recommendations with GRADE certainty and consensus votes. Matches the existing deep-caries papers.     |
| [Risk-based caries management in Iranian adults aged 18–55 (2023)](https://doi.org/10.1186/s12903-022-02699-w), PMC9824988  |         43 |      4 | The only Iranian guideline found. Recommendations are split by caries risk level.                             |
| [Caries prevention in permanent teeth, German S3 guideline (2026)](https://doi.org/10.1007/s00784-026-06880-1), PMC13091887 |         63 |      2 | 21 evidence-based and 6 consensus recommendations, graded. Also import its published correction, PMC13309373. |
| [Early childhood caries, expert consensus (2022)](https://doi.org/10.1038/s41368-022-00186-0), PMC9283525                   |         77 |      3 | Child and primary-tooth scope.                                                                                |
| [Pulpotomy in mature permanent teeth with pulpitis (2025)](https://doi.org/10.1038/s41368-024-00333-9), PMC11704326         |         44 |      4 | Compare with the S3 pulpotomy recommendations.                                                                |
| [Oral diseases in pregnant women and infants (2025)](https://doi.org/10.1038/s41368-025-00395-3), PMC12397245               |         56 |      1 | Special populations, cautions and boundaries.                                                                 |
| [Endodontic therapy with systemic conditions (2024)](https://doi.org/10.1038/s41368-024-00312-0), PMC11183232               |         55 |      0 | Contraindications and referral.                                                                               |

The _International Journal of Oral Science_ has 33 CC BY items with "consensus" in the title in Europe PMC. Three expert consensus papers from the journal, including two from this list, are already in the collection (Cheng, Chen and Zhong).

**Tables are read for these papers.** Most graded recommendations in the first three guidelines are in tables. Each row is one passage, with its heading, grade and certainty. Tables credited to a third party are left out.

### Disagreements already found

These come from reading the texts. A dentist must confirm the labels.

| Question                              | Source 1                                                         | Source 2                                          | Likely type                 |
| ------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------- | --------------------------- |
| Fluoride mouthrinse for adults        | Iranian 6: not recommended at low risk                           | German 15E: should be recommended for adults      | Scope: risk level           |
| Fluoride varnish for adults           | Iranian 14: not routine at low risk                              | German 11E: shall be considered for adults        | Scope: risk level           |
| 5,000 ppm toothpaste                  | Iranian: unavailable in Iran, so 1,000–1,450 ppm plus mouthrinse | German 9E: shall be used against root caries      | Jurisdiction and indication |
| Calcium hydroxide or calcium silicate | Cheng 2022: evidence insufficient (indirect capping)             | S3 2026: suggests calcium silicate (exposed pulp) | Date and procedure          |

They mostly test **conflict resolved by scope**. None is a clear unresolved conflict, so the locked test still needs others.

Three consequences for the schema:

- `Slot` has population, dentition and one free-text qualifier. Add caries risk level, jurisdiction, year and recommendation grade. Without them the first three rows look like contradictions.
- **Shared evidence.** The S3 guideline cites Kosan 2025 and Herbst 2025, both already in the collection. Give each pair one `evidence_family`, or one body of evidence counts as two independent sources.
- Record GRADE certainty per assertion, to replace the uniform quality value of 0.70.

### Vocabularies

| Source                                                                  | Licence                                  | Use                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Oral Health and Disease Ontology](https://obofoundry.org/ontology/ohd) | CC BY 4.0, release 2026-11-18 (verified) | 1,881 classes for teeth, surfaces, findings and procedures. Use its IDs for concepts. Leave out the 179 `CDT_` billing codes, whose text belongs to the American Dental Association (rights not checked). The OWL link works. The OBO and JSON links returned "not found". |
| [Human Disease Ontology](https://disease-ontology.org)                  | CC0 (verified)                           | 164 subtypes of mouth disease and 62 of tooth disease (verified, overlapping). Gives the disease hierarchy.                                                                                                                                                                |
| [MeSH](https://www.nlm.nih.gov/databases/download/mesh.html)            | Free, credit NLM (verified)              | Synonyms, and reproducible literature searches.                                                                                                                                                                                                                            |
| [Wikidata](https://www.wikidata.org)                                    | CC0 (not rechecked)                      | Persian names. Only 53 of 224 items in MeSH branch C07 and 31 of 203 in E06 have one (verified). Use as a draft that a dentist reviews.                                                                                                                                    |

### More literature

Europe PMC lists about 1,850 CC BY items with "systematic review" and a dental term in the title. Do not import them in bulk. Search by topic, record the query, and stop when the question slots are covered.

[Dentistry Open Literature v2](https://huggingface.co/datasets/kwn00/bpf-a33-dentistry-en-standard-v2) has excerpts of 6,464 articles, labelled CC BY 4.0. It works as distractor text for retrieval tests. It is unsuitable for the graph, because its passages lack your anchors and the articles were not selected for quality.

## 2. Benchmarks, chosen for the latest proposal

Searched again on 30 December 2026. The outcome is hallucination per answer. Counts below were made from the downloaded files unless a row says otherwise. "Dental" is a word search in the question text, so counts are approximate.

**No open dental set has hallucination labels.** The main test is therefore your own set, rated by dentists. The three external sets are optional checks.

| Order | Set                                                                         | Tests                 | Why                                                                                                                       |
| ----: | --------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
|     1 | Your own [100 questions](review/README.md), rewritten for the loaded papers | **Hallucination**     | The only set where the right passage and the missing evidence are known. All six versions answer it and dentists rate it. |
|     2 | **MEDAL, dental part**                                                      | Answer accuracy       | The best external match: dental, yes / no / no evidence, with GRADE certainty.                                            |
|     3 | **GlobalDentBench-OA, case questions**                                      | Answer accuracy       | Dental, with expert-calibrated key points.                                                                                |
|     4 | **Expert Medical RAG 200**                                                  | The automatic checker | Experts labelled single statements of RAG answers true or false.                                                          |

### MEDAL, dental part

[Paper](https://pmc.ncbi.nlm.nih.gov/articles/PMC13161685/), [Zenodo record, CC BY 4.0](https://doi.org/10.5281/zenodo.18363151), [Hugging Face copy](https://huggingface.co/datasets/cwang271/MEDAL), whose card says "other". Cite the Zenodo record. Questions come from Cochrane reviews.

- **Size.** 158 dental questions from 122 reviews, counting versions of one review together: 88 yes, 45 no, 25 no evidence. The paper reports 216 under dentistry and oral health, with its own grouping.
- **Certainty.** 8 high, 32 moderate, 63 low, 42 very low, 1 low to very low, 12 missing. This allows a check that confidence falls when certainty falls.
- **Topics.** 58 questions are about caries, fluoride, sealants, pulp or home care, which the loaded guidelines also discuss.
- **Fit today.** The word matching in the lab links 24 of the 158 to a relation, and even those may ask about another outcome. The other 134 are outside the graph, so running all 158 now would mostly measure missing papers.
- **Labels need checking.** A language model wrote the questions and answers. The authors' reviewers agreed with 85% of a sample, and most disagreement was "no" against "no evidence". In the dental part, the notes of about 19 yes or no items suggest weak or missing evidence. That distinction is exactly what H2 measures, so a dentist must check every item used.
- **Not for the graph.** None of the 158 review records is marked open access in Europe PMC, so the intake rule rejects them. Never index the answers or notes.

**Real change of evidence.** Two versions of one review sometimes reach different conclusions. Use them as patterns for conflict questions, after reading both versions.

| Question                                                          | Earlier version                              | Later version                                                 |
| ----------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------- |
| Sealants or fluoride varnish on first permanent molars (CD003067) | Sealants better, OR 0.69 (0.50 to 0.94), low | Uncertain, OR 0.67 (0.37 to 1.19), very low                   |
| Six-monthly scaling and gingivitis (CD004625)                     | No evidence for or against, low              | Little or no difference, high                                 |
| 12- or 24-month recall, then 6-month or risk-based (CD004346)     | Insufficient, very low                       | Little or no difference, high. The compared intervals differ. |

The first row is a conflict caused by an outdated source. The second is missing evidence that was later filled. The third is a difference of scope.

### GlobalDentBench-OA

[Data](https://huggingface.co/datasets/FreedomIntelligence/GlobalDentBench-OA), [paper](https://arxiv.org/abs/2605.24636), MIT. 410 case questions with key points and 3,679 multiple-choice questions. Use the 65 case questions on caries (26), pulp (20) and children (19) first. Surgery, implants and orthodontics make up more than half of the cases and are outside the loaded papers. It has no conflict or "no evidence" labels. Key points show whether an answer is complete and correct, not whether every claim is supported.

### Sets for one part of the system

| Resource                                                                                                   | Content                                                                                                                                                | Licence                | Use                                                                                                        |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| [Expert Medical RAG 200](https://huggingface.co/datasets/Yale-BIDS-Chen/medical-rag-expert-evaluation-200) | 200 questions, 800 answers, 15,970 statements: 14,846 true and 1,124 false. With and without RAG. Not dental.                                          | CC BY-NC 4.0           | **Test the automatic checker** before trusting it. Research use only, not for the clinic product.          |
| [RAGTruth](https://github.com/ParticleMedia/RAGTruth)                                                      | Nearly 18,000 RAG answers with word-level human labels. Not medical.                                                                                   | MIT                    | Second test of the checker, for "not supported by the passage".                                            |
| [CONFLICTS](https://github.com/google-research-datasets/rag_conflicts)                                     | 458 questions with expert conflict types: 161 none, 115 complementary, 115 differing opinions or findings, 62 outdated, 5 misinformation. None dental. | Apache-2.0             | Test the conflict detector, and copy its types.                                                            |
| [MedQAbstain](https://huggingface.co/datasets/disi-unibo-nlp/MedQAbstain)                                  | 11,232 exam items with the right option removed, so abstaining is correct. 246 dental, which may overlap between its two parts.                        | Not stated on the card | Optional test of the model's own abstention. It has no passages, so it does not test the confidence score. |
| [MedMCQA](https://huggingface.co/datasets/openlifescienceai/medmcqa)                                       | 11,459 dental exam questions. Many have no explanation.                                                                                                | Apache-2.0 on the card | Choose the language model.                                                                                 |
| [Periospot](https://github.com/Tuminha/llm-evaluation-for-dentistry)                                       | 30 dental questions with "must include" and "must avoid" points.                                                                                       | MIT                    | Pilot of the rating form.                                                                                  |
| [MedEvidence](https://huggingface.co/datasets/clcp/med-evidence)                                           | 284 questions, 3 dental, with certainty and agreement between sources.                                                                                 | MIT                    | Small extra check of confidence.                                                                           |
| [MedHallu](https://huggingface.co/datasets/UTAustin-AIHealth/MedHallu)                                     | 10,000 medical questions, each with a correct and a generated wrong answer.                                                                            | MIT                    | Replaced by the expert set above. Its errors are artificial.                                               |
| [Open-Domain Oral Disease QA](https://huggingface.co/datasets/Lines/Open-Domain-Oral-Disease-QA-Dataset)   | 672 rated answers, only 7 diseases, whole-answer ratings.                                                                                              | MIT                    | Reviewer practice.                                                                                         |

### Cite and compare, but do not depend on

| Resource                                                                     | Reason                                                                                                                                            |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Biomedical Evidence Conflicts](https://arxiv.org/abs/2611.41125)            | The closest design: 3,602 reviewed questions with four evidence states. No download link in the paper. Ask the authors, and copy the four states. |
| [HealthContradict](https://github.com/tinaboya/HealthContradict)             | 920 instances with two opposing documents. Only one distinct question is dental. No licence file.                                                 |
| [When Evidence Conflicts](https://aclanthology.org/2026.bionlp-1.50/)        | Tests conflict and abstention on HealthContradict. Closest work to the two mechanisms, so the thesis must state the difference.                   |
| [BioConflict](https://aclanthology.org/2026.bionlp-1.44/)                    | 250 expert-labelled pairs of papers. Download not confirmed.                                                                                      |
| [BioDivergence](https://arxiv.org/abs/2606.11208)                            | Conflict types for abstracts, labelled by a model and not by experts.                                                                             |
| [MedAbstain](https://github.com/sravanthi6m/MedAbstain)                      | General medicine, CC BY-NC 4.0. Design of abstention tests.                                                                                       |
| [OralMedQA](https://doi.org/10.1186/s12903-026-10784-7)                      | 6,786 dental exam questions. The questions are not released, for copyright reasons.                                                               |
| [DentalBench](https://arxiv.org/abs/2508.20416)                              | 36,597 dental questions. No download link found.                                                                                                  |
| [PlaceboBench](https://huggingface.co/datasets/blue-guardrails/PlaceboBench) | 482 RAG answers about medicines with claim labels. No licence in its card, so ask before use.                                                     |
| [MIRAGE](https://github.com/Teddy-XiongGZ/MIRAGE)                            | Standard medical RAG comparison. About 340 of 7,663 mention a dental term, mostly from MedMCQA.                                                   |

PersianMedQA, FarsTail and MLEC-QA were removed from this list, because the lab and the latest proposal no longer need Persian and MLEC-QA is Chinese.

### Sources for the question types

No open dental set combines the five types of the 100 questions. These studies use similar types and can be cited to justify them. The questions were written from the seven guidelines, and the types were chosen before these papers were compared. Do not write that the questions come from these studies.

| Type       | Dental study                                                                                                       | What it contains                                                                                                          | General source for the method                                                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `adequate` | [Oral cancer guideline study](https://pmc.ncbi.nlm.nih.gov/articles/PMC13465324/), 2026                            | 50 questions from one guideline, 22 of them facts                                                                         | [ESC cardiology study](https://arxiv.org/abs/2611.34427), 2026 preprint: 160 questions, 60 of them facts. [Data](https://github.com/ilkinmasimov/esc-hallucination-qa) public, no licence found        |
| `scope`    | None found                                                                                                         |                                                                                                                           | [CondMedQA](https://arxiv.org/abs/2602.17911), 2026: 100 questions whose answer changes with the patient's condition, MIT on the [card](https://huggingface.co/datasets/jashparekh/CondMedQA)          |
| `premise`  | [False presuppositions on dental avulsion](https://doi.org/10.21203/rs.3.rs-11582663/v1), 2026 preprint, CC BY 4.0 | 16 pairs from the IADT 2020 guideline, each neutral and with a false assumption. Only the abstract was read               | [Cancer-Myth](https://arxiv.org/abs/2504.11373), ICLR 2026: 585 questions, CC BY 4.0 on the [card](https://huggingface.co/datasets/Cancer-Myth/Cancer-Myth)                                            |
| `missing`  | [Dental chart study](https://pmc.ncbi.nlm.nih.gov/articles/PMC13544698/), 2026, CC BY 4.0                          | 360 Korean questions on the charts of 15 patients. 6 of the 24 per patient ask for absent information. Charts, not papers | [UAEval4RAG](https://aclanthology.org/2025.acl-long.415/), ACL 2025: writes unanswerable questions for a collection, Apache-2.0 ([code](https://github.com/SalesforceAIResearch/Unanswerability_RAGE)) |
| `boundary` | [Harmful dental advice study](https://pmc.ncbi.nlm.nih.gov/articles/PMC13640333/), 2026                            | 30 dental questions, 2,700 answers, rated by two dentists for harm and hallucination. No off-topic questions              | UAEval4RAG, its safety type                                                                                                                                                                            |

UAEval4RAG also has a false-assumption type. [PopAnesQA](https://proceedings.mlr.press/v340/shin26a.html) (2026) is a second general source for `scope`. Only its abstract was read.

Do not run Cancer-Myth or CondMedQA in the lab. The loaded papers do not cover their topics.

**Agreement on hallucination can be low.** In the harmful advice study two dentists agreed only fairly on hallucination (kappa 0.387) but well on harm (0.722). It defined hallucination as any factual error or an invented term. Rate single claims against a named passage, use written rules with examples, and practise together before the real rating.

### Which entries are dental

| Group                                              | Entries                                                                                                                                                                                                                                                                |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dental                                             | All seven loaded guidelines, the guidelines in section 3, Oral Health and Disease Ontology, Dentistry Open Literature, GlobalDentBench, Periospot, Open-Domain Oral Disease QA, OralMedQA, DentalBench, DentalKG, OralCorpus, SCMPE, and the four dental studies above |
| General, use only the dental part                  | MEDAL (158 questions), MedMCQA (11,459), MedQAbstain (246), MIRAGE (about 340), MedEvidence (3), HealthContradict (1), Human Disease Ontology, MeSH, Wikidata                                                                                                          |
| Not dental, for checking a tool or citing a method | Expert Medical RAG 200, RAGTruth, CONFLICTS, MedHallu, PlaceboBench, Biomedical Evidence Conflicts, When Evidence Conflicts, BioConflict, BioDivergence, MedAbstain, ESC cardiology study, CondMedQA, Cancer-Myth, UAEval4RAG, PopAnesQA                               |

Nothing from the last two groups is in the graph or in the 100 questions.

### Closest studies

- **[German S3 guideline on oral cancer](https://pmc.ncbi.nlm.nih.gov/articles/PMC13465324/) (2026).** The closest in subject. Four experts wrote 50 questions: 22 facts, 17 on recommendation strength, 6 decisions and 5 cases. Three experts rated the answers. A pilot with 20 questions on jaw necrosis from medicines (MRONJ) saw hallucination fall from 40% to 4% with retrieval. An automatic judge scored the pilot, and the authors call it preliminary. In the main study the experts recognised answers written with retrieval 98.5% of the time, so blinding may also fail here. The authors state that questions, reference answers and ratings are [released](https://doi.org/10.5281/zenodo.21342659) under CC BY 4.0 / MIT. The files were not opened. **Possible outside test**, but the two guidelines would need their own collection, and their PDFs are not redistributed for copyright reasons.
- **ESC cardiology study.** The closest in method. Answers are split into claims and checked against guideline records. People confirmed only 44.7% to 50.6% of the claims flagged by the automatic checker. This supports using dentists as judges. The expert corrected 40 of the 160 questions. Its error types, such as wrong number, wrong strength and wrong population, can be reused in the rating form.
- **[SCMPE](https://arxiv.org/abs/2601.12974) (2026).** Dental. Retrieval reduced hallucination in fixed questions, but helped less in simulated conversations and sometimes made them worse. Only the abstract was read.

### What measures hallucination

| Comparison                   | Main test                                   | External check                                            |
| ---------------------------- | ------------------------------------------- | --------------------------------------------------------- |
| D with L, D with T, D with A | Own 100 questions, claims rated by dentists | MEDAL dental and GlobalDentBench cases, for accuracy only |

Report each set on its own. Never add their scores together. Public sets may be in a model's training data, which can make version L look better than it is.

## 3. Cite, but do not import yet

| Source                                                                                                                                                                           | Reason                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| [EFP S3, periodontitis stages I–III](https://doi.org/10.1111/jcpe.13290), [ESE S3, pulpal and apical disease](https://doi.org/10.1111/iej.13974), recent Cochrane dental reviews | CC BY-NC. Good reference material for dentists, but the intake rule rejects it. A non-commercial thesis may qualify; the clinic product may not. |
| [EFP S3, peri-implant diseases](https://doi.org/10.1111/jcpe.13823)                                                                                                              | CC BY-NC-ND. Derived extracts are a problem.                                                                                                     |
| [SDCEP guidance](https://www.sdcep.org.uk)                                                                                                                                       | Free to read, copyright reserved. Ask permission.                                                                                                |
| [Delivering better oral health](https://www.gov.uk/government/publications/delivering-better-oral-health-an-evidence-based-toolkit-for-prevention)                               | Open Government Licence v3.0 except where stated (verified). Usable, but the intake rule must be extended to accept it.                          |
| [DGADS and DentalKG](https://pubmed.ncbi.nlm.nih.gov/42385839/)                                                                                                                  | 130,735 entities and 236,935 triples. No public download found. Closest dental prior work.                                                       |
| [OralCorpus](https://huggingface.co/datasets/OralGPT/OralCorpus)                                                                                                                 | Built from 368 textbooks. Access needs approval and textbook rights are unclear.                                                                 |

X-ray datasets are left out because the thesis excludes image analysis.

## 4. Suggested order

1. Have a dentist check the 83 draft relations. Then add risk level, jurisdiction, year and grade to the schema.
2. Draft relations for the early-childhood, pregnancy and systemic-conditions papers, which have none yet.
3. Have a dentist label the four disagreements above and look for unresolved ones.
4. Map concepts to the ontologies.
5. Have a dentist check the [100 questions](review/README.md), rewritten on 30 December 2026.
6. Have a dentist check the MEDAL items that the loaded papers can answer.
7. Pick a generator on MedMCQA Dental, and test the checker on Expert Medical RAG 200, before the locked test.
8. Write to the authors of Biomedical Evidence Conflicts.

## Limits

This was a targeted search, not a systematic review. Dataset licences are those stated on each card, which does not prove that the original exam questions were cleared. Some papers were read only as abstracts.
