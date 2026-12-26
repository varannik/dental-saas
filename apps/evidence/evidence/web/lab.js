'use strict';

const el = (id) => document.getElementById(id);
const names = ['Plain model', 'Text', 'Base graph', 'Selection', 'Confidence', 'Full system'];
const reasons = {
  UNRESOLVED_CRITICAL_CONFLICT: 'A possible conflict needs review. Generation was skipped.',
  POLICY_DISABLED: 'This comparison has no confidence policy.',
  LIMITED_SUPPORT: 'The available support is limited. Check each cited passage.',
  MISSING_REQUIRED_EVIDENCE: 'At least one required part of the question lacks evidence.',
  CLARIFY: 'Try asking about a specific method in the sample paper.',
};
const errors = {
  ACCESS_NOT_CONFIGURED: 'Start the service with EVIDENCE_TOKEN set.',
  UNAUTHORIZED: 'Check the local service token.',
  TEXT_NOT_CONFIGURED: 'Configure the text API URL, key and model on the server.',
  SPEECH_NOT_CONFIGURED: 'Configure DEEPGRAM_API_KEY on the server.',
  NO_SPEECH: 'No speech detected. Please try again.',
};
function node(tag, text, style) {
  const part = document.createElement(tag);
  part.textContent = text;
  if (style) part.className = style;
  return part;
}
function sourceDetails(source, anchor) {
  const details = node('small', '');
  const doi = source.attribution.match(/https:\/\/doi\.org\/10\.[0-9]+\/[-a-zA-Z0-9_.]+$/);
  if (doi) {
    const link = node('a', 'Open article');
    link.href = doi[0];
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    details.append(source.attribution.slice(0, doi.index), link);
  } else details.append(source.attribution);
  if (anchor) details.append(' · ' + anchor);
  details.append(' · ');
  if (source.license === 'CC-BY-4.0') {
    const license = node('a', source.license);
    license.href = 'https://creativecommons.org/licenses/by/4.0/';
    license.target = '_blank';
    license.rel = 'noopener noreferrer';
    details.append(license);
  } else details.append(source.license);
  return details;
}
function render(result) {
  el('tier').textContent = result.tier === 'unrestricted' ? 'Policy off' : result.tier;
  el('tier').className = result.tier === 'abstain' ? 'warn' : '';
  // Isolate Latin evidence IDs so RTL layout keeps each citation together.
  el('answer').replaceChildren();
  for (const part of result.answer_fa.split(/(\[[a-z0-9_.-]+\])/g)) {
    el('answer').append(part.startsWith('[') ? node('bdi', part) : part);
  }
  el('reason').textContent =
    reasons[result.reason] || result.reason.split('_').join(' ').toLowerCase();
  el('score').textContent = result.confidence ? result.confidence.raw.toFixed(3) : 'Off';
  el('note').textContent = result.confidence
    ? 'Raw development score. No probability calibration.'
    : '';
  if (result.confidence?.calibrated != null)
    el('note').textContent =
      'Calibrated score ' + result.confidence.calibrated.toFixed(3) + ' · raw score above';
  el('features').replaceChildren();
  if (result.confidence) {
    for (const key of ['Coverage', 'Relevance', 'Consistency', 'Quality']) {
      const value = result.confidence[key.toLowerCase()];
      const bar = document.createElement('progress');
      bar.setAttribute('aria-label', key);
      bar.value = value;
      const row = node('div', '', 'metric');
      row.append(node('span', key), bar, node('span', value.toFixed(2)));
      el('features').append(row);
    }
  }
  el('count').textContent =
    result.context_ids.length + ' of ' + result.candidates.length + ' selected';
  el('sources').replaceChildren();
  for (const item of result.candidates) {
    const evidence = item.evidence;
    const source = result.sources[evidence.source_id];
    const article = document.createElement('article');
    const title = node('div', '', 'row');
    const kept = item.disposition === 'selected';
    title.append(
      node('strong', evidence.id),
      node('span', kept ? 'Selected' : 'Excluded', kept ? 'tag' : 'tag warn')
    );
    const details = sourceDetails(source, evidence.anchor);
    article.append(title, node('p', evidence.passage), details);
    el('sources').append(article);
  }
  if (!result.candidates.length) el('sources').append(node('p', 'No passages in this run.'));
  el('conflicts').replaceChildren();
  for (const pair of result.pairs) {
    if (pair.label === 'contradictory')
      el('conflicts').append(node('p', pair.left + ' and ' + pair.right + ' may conflict.'));
  }
  el('json').textContent = JSON.stringify(result, null, 2);
  el('output').hidden = false;
}

let demo;
let recorder;
let timer;
let hasCorpus = false;
function switchMode(live) {
  document.querySelector('h1').textContent = 'Inspect an answer';
  el('library').hidden = true;
  el('papers').setAttribute('aria-pressed', 'false');
  el('live').setAttribute('aria-pressed', String(live));
  el('demo').setAttribute('aria-pressed', String(!live));
  el('form').hidden = !live;
  el('example').hidden = live;
  el('output').hidden = true;
  el('status').textContent = '';
  el('intro').textContent = live
    ? hasCorpus
      ? 'Ask a question about the indexed dental papers.'
      : 'Ask about the methods in one sample dental review.'
    : 'See how evidence selection and confidence affect the same question.';
  if (!live && demo) el('arms').lastChild.click();
}
el('demo').onclick = () => switchMode(false);
el('live').onclick = () => switchMode(true);
function busy(active) {
  for (const id of ['record', 'ask', 'demo', 'live', 'question', 'key', 'papers', 'chart'])
    el(id).disabled = active;
}
function fail(error) {
  el('status').textContent = errors[error.message] || error.message;
  busy(false);
}
function token() {
  const key = el('key').value.trim();
  if (!key) throw new Error('Enter your local service token first.');
  return key;
}
async function post(path, body, type) {
  const headers = { Authorization: 'Bearer ' + token(), 'Content-Type': type };
  const response = await fetch('/evidence/' + path, { method: 'POST', body, headers });
  const data = await response.json();
  if (!response.ok) throw new Error(data.detail);
  return data;
}
el('ask').onclick = async () => {
  const question = el('question').value.trim();
  if (!question) return fail(new Error('Enter a research question.'));
  el('output').hidden = true;
  busy(true);
  el('status').textContent = 'Checking the evidence…';
  try {
    render(await post('ask', JSON.stringify({ question }), 'application/json'));
    el('status').textContent = '';
    busy(false);
  } catch (error) {
    fail(error);
  }
};
el('question').oninput = () => {
  el('output').hidden = true;
};
el('record').onclick = async () => {
  if (recorder?.state === 'recording') {
    recorder.stop();
    return;
  }
  let stream;
  busy(true);
  try {
    token();
    if (!navigator.mediaDevices || !window.MediaRecorder)
      throw new Error('Use a browser with microphone support on localhost or HTTPS.');
    el('status').textContent = 'Waiting for microphone access…';
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream);
    const chunks = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    recorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      clearTimeout(timer);
      el('record').textContent = 'Record Persian';
      el('record').disabled = true;
      el('status').textContent = 'Transcribing…';
      try {
        const audio = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type });
        const data = await post('transcribe?language=fa', audio, audio.type);
        el('question').value = data.transcript;
        el('status').textContent = 'Check the transcript before asking.';
        busy(false);
      } catch (error) {
        fail(error);
      }
    };
    recorder.start();
    el('record').textContent = 'Stop and transcribe';
    el('record').disabled = false;
    el('status').textContent = 'Recording up to 45 seconds…';
    el('output').hidden = true;
    timer = setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop();
    }, 45000);
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop());
    fail(error);
  }
};
async function loadDemo() {
  const response = await fetch('/evidence/demo');
  if (!response.ok) throw new Error('Could not load the offline case.');
  demo = await response.json();
  el('prompt').textContent = demo.question;
  demo.results.forEach((item, index) => {
    const button = node('button', item.arm);
    button.append(node('span', names[index]));
    button.onclick = () => {
      for (const other of el('arms').children)
        other.setAttribute('aria-pressed', String(other === button));
      render(item);
    };
    el('arms').append(button);
  });
  if (el('form').hidden) switchMode(false);
}
function paperCard(item, label) {
  const card = node('article', '', 'card');
  const heading = node('div', '', 'row');
  heading.append(node('strong', label), node('small', item.anchor));
  if (item.linked) heading.append(node('span', 'Graph match', 'tag'));
  const body = node('p', item.passage);
  body.lang = 'en';
  const attribution = sourceDetails(item);
  card.append(heading, body, attribution);
  if (item.score != null) {
    card.append(
      node(
        'div',
        'Vector rank ' + (item.dense_rank ?? '—') + ' · Keyword rank ' + (item.lexical_rank ?? '—'),
        'ranks'
      )
    );
  }
  return card;
}

function reviewPairs(data) {
  if (!data.pairs?.length) return;
  const passages = new Map([...data.results, ...data.additional_links].map((p) => [p.id, p]));
  const card = node('article', '', 'card');
  card.append(
    node('strong', 'Statement comparisons · Experimental'),
    node(
      'p',
      'The model checks each pair in both directions. A flag can be wrong. Review the original papers before drawing conclusions.'
    )
  );
  const names = {
    contradictory: 'Possible conflict',
    consistent: 'Possible agreement',
    unknown: 'Uncertain',
  };
  const score = (direction, values) =>
    node(
      'div',
      direction +
        '  ·  ' +
        Object.entries(values)
          .map(([key, v]) => key + ' ' + (v * 100).toFixed(1) + '%')
          .join('  ·  '),
      'ranks'
    );
  for (const pair of data.pairs) {
    const details = node('details', '');
    const a = passages.get(pair.left);
    const b = passages.get(pair.right);
    const nli = pair.inference;
    details.append(
      node(
        'summary',
        names[pair.label] + ' · ' + a.source_id.toUpperCase() + ' / ' + b.source_id.toUpperCase()
      )
    );
    for (const [label, item, offsets] of [
      ['A', a, nli.left_span],
      ['B', b, nli.right_span],
    ]) {
      const sentence = Array.from(item.passage)
        .slice(...offsets)
        .join('');
      details.append(node('p', label + ' · ' + sentence), sourceDetails(item, item.anchor));
    }
    details.append(score('A → B', nli.forward), score('B → A', nli.reverse));
    card.append(details);
  }
  el('matches').append(card);
}

el('chart').onclick = () => {
  el('query').value = 'کاریوگرام نتیجه را در چه نموداری نمایش می‌دهد؟';
  el('lookup').requestSubmit();
};
el('lookup').onsubmit = async (event) => {
  event.preventDefault();
  const question = el('query').value.trim();
  if (!question) return;
  el('matches').replaceChildren();
  el('find').disabled = true;
  el('query').disabled = true;
  el('status').textContent = 'Searching the local index…';
  busy(true);
  try {
    const response = await fetch('/evidence/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail);
    el('status').textContent = '';
    reviewPairs(data);
    data.results.forEach((item, i) => el('matches').append(paperCard(item, 'Rank ' + (i + 1))));
    if (data.additional_links.length) {
      el('matches').append(node('h2', 'Graph links outside the first five passages'));
      for (const item of data.additional_links)
        el('matches').append(paperCard(item, item.slot.predicate.replaceAll('_', ' ')));
    }
  } catch (error) {
    fail(error);
  } finally {
    busy(false);
    el('find').disabled = false;
    el('query').disabled = false;
  }
};
el('papers').onclick = () => {
  switchMode(false);
  el('demo').setAttribute('aria-pressed', 'false');
  el('papers').setAttribute('aria-pressed', 'true');
  el('example').hidden = el('output').hidden = true;
  el('library').hidden = false;
  el('intro').textContent = 'Explore source passages with vector, keyword and graph search.';
  document.querySelector('h1').textContent = 'Search the papers';
  el('query').focus();
};

async function start() {
  await loadDemo();
  const info = await fetch('/evidence/corpus').then((r) => r.json());
  if (!info.enabled) return;
  hasCorpus = true;
  el('papers').hidden = false;
  el('size').textContent =
    info.sources +
    ' papers · ' +
    info.passages +
    ' passages · ' +
    info.assertions +
    ' links · ' +
    info.scored_pairs +
    ' pairs';
  el('suggestion').textContent =
    'Try the sample or ask about Cariogram, CAMBRA or dentine assessment.';
  if (location.hash === '#papers') el('papers').click();
}
start().catch(fail);
