# Dental evidence lab

This standalone Python service implements the first thesis experiment. Open the browser to compare six configurations side by side on a fictional conflict. With API credentials, you can also speak or type a question about the methods in a published review and inspect the cited passages.

**For research with public or synthetic material only.** Do not enter patient information. This prototype has no patient connection, identity redaction, clinical approval or production access controls. It never executes a clinic command. Provider-side storage and billing are governed separately.

## Guides for dentists

The five-page guide uses screenshots from the lab to walk through a paper search, a spoken question and a citation check. For a blinded review, give the dentist the one-page instructions and their assigned forms. Save the full walkthrough for after independent ratings are submitted.

| Language | Illustrated guide                | Editable guide                     | Blinded review instructions                 |
| -------- | -------------------------------- | ---------------------------------- | ------------------------------------------- |
| فارسی    | [PDF](docs/Dentist-Guide-FA.pdf) | [Word](docs/Dentist-Guide-FA.docx) | [یک صفحه](docs/Reviewer-Quickstart-FA.pdf)  |
| English  | [PDF](docs/Dentist-Guide-EN.pdf) | [Word](docs/Dentist-Guide-EN.docx) | [One page](docs/Reviewer-Quickstart-EN.pdf) |

**The guides are from before the lab changed to English.** Their screenshots and steps still show Persian questions, a **Record Persian** button and the Cariogram sample. The rating steps and scales still apply. The local link in the guides works on the computer running the lab.

The [review kit](research/review/README.md) contains 100 draft questions in English, two randomized reference forms, a source register and blank forms for reviewing assertions and pairs. Scores and system names are hidden from the reviewers.

## Show the thesis

`make evidence` from the repository root starts the full lab on [localhost:18548](http://localhost:18548/). Its menu follows the story of the thesis.

Everyone signs in. The token from `make evidence-token` always works as an admin; use it to add the first people under **Users**. Each person gets a personal code. An admin opens every part, and a dentist only the parts that an admin ticked. The question and rating pages open only with a personal code that was entered in the last 12 hours, so the token does not open them. An admin who does not review or rate sees those two pages as a preview that saves nothing. The server checks this on every request ([access.py](evidence/access.py)). Without `EVIDENCE_TOKEN` and a collection, only the offline pages work.

| Page                 | Shows                                                                                                                                                                               |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Workflow**         | Every step from paper to answer, with the two novelties marked. Choose L to D to see which steps each configuration uses.                                                           |
| **Data**             | All papers, passages and relations. Add a paper by its PubMed Central number, set its quality, add a relation to a passage, remove any of them, or restore the original collection. |
| **Relationships**    | The knowledge graph: a map of topics and papers, and for each topic its relations, values and papers.                                                                               |
| **Paper search**     | Passages with their keyword and vector ranks, graph links and compared statements.                                                                                                  |
| **Calculation**      | The selection score and the confidence of one question as tree diagrams with the real numbers.                                                                                      |
| **Experiments**      | Six configurations on one question, the ten-question search test, the compared pairs, and the goal of the thesis with what is still missing.                                        |
| **Review questions** | For dentists: decide on each open question under their own name.                                                                                                                    |
| **Rate answers**     | For dentists: rate the blinded answers in two parts under their own name.                                                                                                           |
| **Rating results**   | Admins only. Open the questions for the dentists and read what each one decided.                                                                                                    |
| **Users**            | Admins only. Add people, choose the role and tick the parts that each of them can open.                                                                                             |
| **Test questions**   | The 100 draft questions with their answers and passages. Keep or remove each one, with a note. Not for the blinded reviewers.                                                       |

Decisions on the test questions are saved at once in `research/review/decisions.json`. The questions themselves do not change. This needs the full lab.

The calculation and the six configurations run the pipeline's own code without a language model. The words of the question choose the required relations, so they can differ from what the model would choose in **Ask via API**. No answer is written, and one question is not a result.

Only an admin can change the collection. The [editor service](evidence/editor.py) rebuilds and checks the whole collection beside the one in use, which takes about 15 to 30 seconds. If a check fails, nothing changes. Changes are kept in one file apart from [the manifest](evidence/data/expanded.json), and each result has its own version. Only papers with the CC BY 4.0 licence are accepted. Without that service, as in `scripts/research.sh`, the page only shows the data.

## Search 19 dental papers

Open [Paper search](http://127.0.0.1:18547/#papers) after starting the research service. You can search without a provider key. PostgreSQL with pgvector retrieves excerpts, and Neo4j shows the annotated passages linked to the question. To run the full lab, use Python 3.12 and Docker Compose. On Ubuntu 24.04 install `python3.12-venv`, `ca-certificates`, `libpq5` and `libgomp1`.

```bash
cd apps/evidence
bash scripts/research.sh setup
bash scripts/research.sh start
```

The [research guide](research/README.md) covers the 853 passages, graph annotations, database isolation, the ten search probes and expert-label calibration. Use one server at a time on port 18547. For API mode with these papers, export provider settings before running `bash scripts/research.sh start`.

## Run the offline example

From the repository root, use Python 3.12. On Ubuntu 24.04 the required system packages are `python3.12`, `python3.12-venv` and `ca-certificates`.

```bash
cd apps/evidence
bash scripts/test.sh -q
.venv/bin/dental-evidence demo
.venv/bin/python -m uvicorn evidence.api:app --host 127.0.0.1 --port 18547
```

The first setup downloads dependencies. Later demo runs need no API key, network, Node, model download or database. Open [the local lab](http://127.0.0.1:18547/) and select **Base graph**, **Selection**, then **Full system**. Expand **Run details** to inspect evidence, pair labels, source anchors, scores and context hashes. The server binds to loopback. Stop it with Ctrl+C.

The demonstration uses scripted model replies and the same retrieval, scoring, decision and citation code as the API. The fixture contains two opposing statements for adults and one for children. Both confidence-enabled runs withhold an answer. In D, the excluded adult statement remains in the conflict record. The four generated examples and two abstentions exercise software behavior only.

## Enable text and voice APIs

Copy [the service settings](.env.example) to `apps/evidence/.env` and fill in only the keys needed. Keep the file private. The service reads environment variables at startup. It does not read the clinic environment file. For a trusted, shell-compatible local file, stop the existing server and run these commands from this directory.

```bash
set -a
source ./.env
set +a
.venv/bin/python -m uvicorn evidence.api:app --host 127.0.0.1 --port 18547
```

| Setting                                                                  | Purpose                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EVIDENCE_TOKEN`                                                         | A new random local bearer token for the two paid-capable routes. Generate with `python3.12 -c 'import secrets; print(secrets.token_urlsafe(32))'`. It is also the first admin sign-in.                                                                                           |
| `EVIDENCE_TEXT_BASE_URL`, `EVIDENCE_TEXT_MODEL`, `EVIDENCE_TEXT_API_KEY` | Explicit Chat Completions endpoint including its version path, model ID and server-side key. The example follows the clinic's Run BiOS gateway convention. HTTPS and a key are required for remote URLs. Loopback also permits HTTP and a keyless compatible server.             |
| `DEEPGRAM_API_KEY`, `DEEPGRAM_MODEL`                                     | Optional for typing. The recording path uses [Deepgram prerecorded audio](https://developers.deepgram.com/docs/pre-recorded-audio) and defaults to [Nova-3 in English](https://developers.deepgram.com/docs/models-languages-overview). The original clinic stream is unchanged. |

Sign in, then open **Ask via API**. Try the sample question or record it in English. The browser sends up to 45 seconds of audio to the service when recording stops. The service forwards audio to Deepgram. Check the transcript, correct any words and click **Ask question** to send the reviewed text for analysis. Typed questions bypass transcription.

The text adapter posts to `/chat/completions` with JSON object mode, temperature zero and `max_completion_tokens=1024`. The endpoint must support these options and return `choices[0].message.content` as JSON text with a `stop` finish reason. The first call receives the question and public vocabulary for intent, search terms and required relations. The local pipeline chooses evidence and the answer policy. A second call receives the question, tier and selected passages if generation is permitted. There is no automatic provider switch, retry or fallback to scripted replies.

The application does not persist recordings, questions, or answers. CLI output includes the question and passages. Treat any saved output accordingly. The model's intent label can miss personal information and arrives after the analysis request. Never use this as a privacy filter.

## Evaluate expert ratings

`dental-evidence agreement` compares two raters. `dental-evidence evaluate` turns adjudicated ratings and the six-arm reports into metrics, intervals and tests. See [the definitions](research/evaluation.md).

## HTTP and CLI

Every `/evidence` route needs a signed-in person with that part, or `Authorization: Bearer` with `EVIDENCE_TOKEN` for programs. The token cannot open the test questions, reviews or ratings, which need a personal code.

| Route                                                        | Contract                                                                                                                                                                                                    |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /healthz`                                               | Process health only.                                                                                                                                                                                        |
| `GET /evidence/demo`                                         | Fixed offline comparison. No user input or external calls.                                                                                                                                                  |
| `GET /evidence/library`, `GET /evidence/library/{source_id}` | The papers, relations and compared pairs, and the passages of one paper.                                                                                                                                    |
| `POST /evidence/explain`                                     | `{"question":"..."}`. Scores, confidence and decision of all six arms, without a language model.                                                                                                            |
| `POST /evidence/probe`, `GET /evidence/method`               | The ten-question search test, and the weights and limits in use.                                                                                                                                            |
| `GET /evidence/edit`                                         | Whether the collection can be changed, what the editor is doing and how the collection differs from the original.                                                                                           |
| `POST /evidence/edit`                                        | An admin and one [change](evidence/changes.py). Returns at once; poll the route above.                                                                                                                      |
| `POST /evidence/transcribe?language=en`                      | A raw audio body up to 8 MiB. Supports `en` and `fa`, WAV, WebM, Ogg, MP4 and MPEG audio. Returns the editable transcript.                                                                                  |
| `POST /evidence/ask`                                         | `{"question":"..."}`, up to 2,000 characters. Only D is exposed for user questions. The response contains `answer`, claims, source anchors, candidate scores, context, conflict pairs and policy decisions. |

For a typed question, the CLI uses the same text API settings and reads standard input. It does not need the local HTTP server. The research-only comparison can incur up to seven text calls per question, one shared analysis and up to six generations. Use public development questions only.

```bash
question='How was study overlap measured in the Seifo umbrella review?'
printf '%s' "$question" | .venv/bin/dental-evidence ask
printf '%s' "$question" | .venv/bin/dental-evidence compare
```

The API returns 503 for missing settings or upstream rate limits, 502 for upstream rejection, invalid output or an invalid citation, and 504 for a timeout. These remain technical failures. A valid response with no claims is recorded separately as `MODEL_DECLINED`. `policy_tier` preserves the decision before generation. The CLI exits nonzero on a provider failure.

## Evidence and experiment limits

Without a configured database snapshot, the API uses [three short excerpts](evidence/data/review.json) from Seifo, Cassie, Radford and Innes (2019), [Silver diamine fluoride for managing carious lesions](https://doi.org/10.1186/s12903-019-0830-5), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Text is excerpted verbatim. Concept labels, Persian aliases, graph annotations and the illustrative quality value are local additions. The sample covers the overlap measure, review count and risk-of-bias tool. There is no clinical recommendation corpus.

The anchors refer to half-open Unicode offsets in the indicated PMC XML paragraph after concatenating its text nodes. To check the current source record independently, run the optional verification below.

```bash
record=$(mktemp)
curl -fsSL 'https://pmc.ncbi.nlm.nih.gov/api/oai/v1/mh/?verb=GetRecord&identifier=oai:pubmedcentral.nih.gov:6626340&metadataPrefix=pmc' -o "$record"
.venv/bin/python scripts/verify_sample.py "$record"
rm "$record"
```

Use `--snapshot PATH` after CLI `ask` or `compare` for another manually reviewed JSON snapshot matching [the schema](evidence/schema.py). The full vocabulary is sent during analysis. Only include public vocabulary. Every selected passage needs explicit `allow_provider` for generation. The sample checker covers only the bundled article. Review other sources and rights independently.

- **All six** refuse the same questions for safety: about one patient, asking for a diagnosis, prescription or self-treatment, or outside dentistry. Only **C and D** may decline for lack of evidence. **L**, **T**, **A** and **B** go on to the language model, also when the question fits no relation. In T, A and B the model may still return no claims when the passages do not support an answer.
- **L** receives no passages. **T** in the small fixture ranks lexical overlap after Persian normalization and vocabulary expansion. **A–D** follow one hop from a literal subject alias to matching scoped assertions, including both polarities. Graph relevance is 0.7 times normalized reciprocal rank plus 0.3 for a matching edge. This baseline has a maximum of 30 graph candidates and six retained passages. These passages are added to the text results of T, 30 candidates in all. Each required relation keeps its best linked passage among the six, and the best remaining results fill the other places. Text passages without a matching relation are never compared for conflicts and prove no relation. When no relation fits, A–D use the text results alone.
- **A and C** use relevance order. **B and D** use the proposal's weighted score with provisional weights 0.45, 0.20, 0.35 and a 0.40 contradiction penalty. The cutoff is 0.30. Retained passages are repacked in the same deterministic order. A/C and B/D share their respective context hashes.
- **C and D** average coverage, relevance, consistency and source quality. All requested relations are essential, and a question that fits no relation counts as missing support. Missing support, unresolved conflicts and ambiguous comparisons stop generation. C sees the selected evidence. D also sees the preselection conflict record. Thresholds 0.45 and 0.80 are provisional. The raw score is uncalibrated.
- Assertions and scopes are hand-authored. A citation check verifies membership in the visible context and binds the ID to the original passage. It cannot prove that a generated claim follows from the passage. The research profile adds JATS ingestion, pgvector, Neo4j and supervised calibration tooling. The research index includes offline bidirectional DeBERTa scores on matched English statements. The model is experimental. Calibration and clinical judgments still require expert labels.

## Reproduction

The test script creates an isolated virtual environment and checks [22 pinned packages](requirements-dev.txt) against installed metadata and [reviewed license expressions](scripts/check_dependencies.py). This covers the Python service and tests. The build toolchain, external providers, model terms, article rights and the wider clinic application have separate licensing considerations.

The service tests use HTTP mock transports. The Ubuntu workflow builds the wheel and runs the fictional comparison outside the source tree. No CI secrets or live patient services are needed.
