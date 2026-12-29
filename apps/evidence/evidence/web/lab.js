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
const pairNames = {
  contradictory: ['Possible conflict', 'wait'],
  consistent: ['Possible agreement', 'good'],
  unknown: ['Uncertain', 'plain'],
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
function button(text, action, style) {
  const part = node('button', text, style);
  part.type = 'button';
  part.onclick = action;
  return part;
}
/** Two or more things on one line. */
function row(...parts) {
  const line = node('div', '', 'row');
  line.append(...parts);
  return line;
}
/** A named bar for a value between 0 and 1. */
function meter(name, value, text) {
  const line = node('div', '', 'metric');
  const bar = document.createElement('progress');
  bar.setAttribute('aria-label', name);
  bar.value = value;
  line.append(node('span', name), bar, node('span', text));
  return line;
}
const words = (id) => id.replaceAll('_', ' ');
/** "Paul et al. (2025)" out of the full reference. */
const shortSource = (item) =>
  item.attribution.match(/^.+?\(\d{4}\)/)?.[0] ?? item.source_id.toUpperCase();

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
  el('tier').className =
    'tag ' + ({ direct: 'good', abstain: 'wait', unrestricted: 'plain' }[result.tier] ?? '');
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
      el('features').append(meter(key, value, value.toFixed(2)));
    }
  }
  el('count').textContent =
    result.context_ids.length + ' of ' + result.candidates.length + ' selected';
  el('sources').replaceChildren();
  for (const item of result.candidates) {
    const evidence = item.evidence;
    const source = result.sources[evidence.source_id];
    const kept = item.disposition === 'selected';
    const article = node('article', '', kept ? 'well' : 'well out');
    const title = row(
      node('strong', evidence.id),
      node('span', kept ? 'Selected' : 'Excluded', kept ? 'tag good' : 'tag plain')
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
  el('empty').hidden = true;
  el('output').hidden = false;
}

let recorder;
let timer;
let hasCorpus = false;
let working = false;
let view;

const views = {
  papers: {
    top: 'lookup',
    title: 'Search the papers',
    intro: 'Explore source passages with vector, keyword and graph search.',
    empty: [
      'Search the collection',
      'You get the five best passages, the graph links to the question, and statements from different papers compared with each other.',
    ],
  },
  live: {
    top: 'form',
    title: 'Ask a question',
    intro: 'Ask about the methods in one sample dental review.',
    empty: [
      'No answer yet',
      'The answer appears here with its evidence score and every passage that was considered.',
    ],
  },
  demo: {
    top: 'example',
    title: 'Inspect an answer',
    intro: 'See how evidence selection and confidence affect the same question.',
    empty: ['Loading the case', 'The six replies are stored with the lab.'],
  },
};
/** What was last shown in each view, so changing the view loses nothing. */
const shown = {};

function say(text, bad = false) {
  el('status').textContent = text;
  el('status').className = bad ? 'bad' : '';
}
function clearAnswer() {
  delete shown.live;
  el('output').hidden = true;
  el('empty').hidden = false;
}
function openView(name) {
  view = name;
  for (const [key, item] of Object.entries(views)) {
    el(item.top).hidden = key !== name;
    if (key === name) el('menu-' + key).setAttribute('aria-current', 'page');
    else el('menu-' + key).removeAttribute('aria-current');
  }
  document.querySelector('h1').textContent = views[name].title;
  el('intro').textContent = views[name].intro;
  [el('empty-title').textContent, el('empty-text').textContent] = views[name].empty;
  say('');
  el('empty').hidden = name in shown;
  el('library').hidden = name !== 'papers' || !shown.papers;
  el('output').hidden = name === 'papers' || !shown[name];
  if (name !== 'papers' && shown[name]) render(shown[name]);
}
// The menu ids differ from the addresses, or the browser would focus the button named there.
/** The view named in the address, when it can be opened. */
function fromAddress() {
  const name = location.hash.slice(1);
  if (name in views && !el('menu-' + name).hidden) return name;
  return hasCorpus ? 'papers' : 'demo';
}
for (const name of Object.keys(views)) {
  el('menu-' + name).onclick = () => {
    if (name === view) return;
    history.pushState(null, '', '#' + name);
    openView(name);
  };
}
window.onpopstate = () => {
  if (working) history.replaceState(null, '', '#' + view);
  else openView(fromAddress());
};

function setMenu(isOpen) {
  document.body.classList.toggle('menu-closed', !isOpen);
  const label = isOpen ? 'Close menu' : 'Open menu';
  el('fold').setAttribute('aria-expanded', String(isOpen));
  el('fold').title = label;
  el('fold').lastElementChild.textContent = label;
}
el('fold').onclick = () => {
  const isOpen = document.body.classList.contains('menu-closed');
  document.body.classList.add('menu-moves');
  setMenu(isOpen);
  try {
    localStorage.setItem('lab.menu', isOpen ? 'open' : 'closed');
  } catch {
    // Remembering the choice is a convenience only.
  }
};
try {
  const kept = localStorage.getItem('lab.menu');
  setMenu(kept ? kept === 'open' : innerWidth >= 1280);
} catch {
  setMenu(innerWidth >= 1280);
}

let focused;
function busy(active) {
  if (active && !working) focused = document.activeElement;
  working = active;
  for (const id of [
    'record',
    'ask',
    'menu-demo',
    'menu-live',
    'menu-papers',
    'question',
    'key',
    'chart',
    'find',
  ])
    el(id).disabled = active;
  el('query').readOnly = active;
  // A disabled control loses the keyboard; give it back.
  if (!active && document.activeElement === document.body) focused?.focus();
}
function fail(error) {
  say(errors[error.message] || error.message, true);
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
  clearAnswer();
  busy(true);
  say('Checking the evidence…');
  try {
    shown.live = await post('ask', JSON.stringify({ question }), 'application/json');
    render(shown.live);
    say('');
    busy(false);
  } catch (error) {
    fail(error);
  }
};
el('question').oninput = clearAnswer;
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
    say('Waiting for microphone access…');
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream);
    const chunks = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    recorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      clearTimeout(timer);
      el('record').textContent = 'Record Persian';
      el('record').classList.remove('recording');
      el('record').disabled = true;
      say('Transcribing…');
      try {
        const audio = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type });
        const data = await post('transcribe?language=fa', audio, audio.type);
        el('question').value = data.transcript;
        say('Check the transcript before asking.');
        busy(false);
      } catch (error) {
        fail(error);
      }
    };
    recorder.start();
    el('record').textContent = 'Stop and transcribe';
    el('record').disabled = false;
    el('record').classList.add('recording');
    say('Recording up to 45 seconds…');
    clearAnswer();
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
  const demo = await response.json();
  el('prompt').textContent = demo.question;
  demo.results.forEach((item, index) => {
    const step = button(item.arm, () => {
      for (const other of el('arms').children)
        other.setAttribute('aria-pressed', String(other === step));
      shown.demo = item;
      render(item);
    });
    step.append(node('span', names[index]));
    step.setAttribute('aria-pressed', String(index === demo.results.length - 1));
    el('arms').append(step);
  });
  shown.demo = demo.results.at(-1);
}

/** Subject, relation and object, as the graph stores them. */
function graphPath(item) {
  const path = node('div', '', 'path');
  path.append(
    node('span', words(item.slot.subject), 'name'),
    node('span', '— ' + words(item.slot.predicate) + ' →', 'link'),
    node('span', words(item.object_id), 'name')
  );
  return path;
}
function facts(...texts) {
  const list = node('div', '', 'facts');
  for (const text of texts) if (text) list.append(node('span', text, 'tag plain'));
  return list;
}
function readPassage(item, label) {
  const heading = row(node('h2', label));
  if (item.linked) heading.append(node('span', 'Graph match', 'tag'));
  const text = node('p', item.passage, 'passage');
  text.lang = 'en';
  const parts = [heading, text, sourceDetails(item, item.anchor)];
  if (item.score != null)
    parts.push(
      facts('Vector rank ' + (item.dense_rank ?? '—'), 'Keyword rank ' + (item.lexical_rank ?? '—'))
    );
  if (item.slot) {
    const { population, dentition, qualifier } = item.slot;
    parts.splice(1, 0, graphPath(item));
    parts.push(
      facts(
        population !== 'unspecified' && 'Population: ' + words(population),
        dentition !== 'unspecified' && 'Dentition: ' + words(dentition),
        qualifier !== 'none' && 'Qualifier: ' + words(qualifier),
        words(item.polarity),
        words(item.modality)
      )
    );
  }
  return parts;
}
function readPair(pair, a, b) {
  const nli = pair.inference;
  const [name, tone] = pairNames[pair.label];
  const sides = node('div', '', 'pair');
  for (const [label, item, offsets, direction, scores] of [
    ['A', a, nli.left_span, 'A → B', nli.forward],
    ['B', b, nli.right_span, 'B → A', nli.reverse],
  ]) {
    const side = node('div', '', 'well');
    // The offsets count characters, not UTF-16 units.
    const sentence = Array.from(item.passage)
      .slice(...offsets)
      .join('');
    const quote = node('p', sentence);
    quote.lang = 'en';
    side.append(
      node('h3', label + ' · ' + shortSource(item)),
      quote,
      sourceDetails(item, item.anchor),
      node('h3', direction)
    );
    for (const [key, value] of Object.entries(scores))
      side.append(meter(key, value, (value * 100).toFixed(1) + '%'));
    sides.append(side);
  }
  return [row(node('h2', 'Statement comparisons'), node('span', name, 'tag ' + tone)), sides];
}

/** One entry of the list; choosing it opens it in the reader. */
function hit(title, tag, text, source, read) {
  const top = node('span', '', 'row');
  top.append(node('strong', title));
  if (tag) top.append(node('span', tag[0], 'tag ' + tag[1]));
  const entry = button(
    '',
    () => {
      for (const other of el('matches').children) other.removeAttribute('aria-current');
      entry.setAttribute('aria-current', 'true');
      const body = node('div', '', 'scroll');
      body.append(...read());
      el('reader').replaceChildren(body);
      // In one column the reader is below the list.
      if (entry.dataset.ready && !matchMedia('(min-width: 64rem)').matches) el('reader').focus();
      entry.dataset.ready = 'yes';
    },
    'hit'
  );
  entry.append(top, node('span', text, 'text'), node('small', source));
  return entry;
}
function showResults(data) {
  const passages = new Map([...data.results, ...data.additional_links].map((p) => [p.id, p]));
  const groups = [
    [
      'Passages',
      '',
      data.results.map((item, i) =>
        hit(
          'Rank ' + (i + 1),
          item.linked && ['Graph match', ''],
          item.passage,
          shortSource(item),
          () => readPassage(item, 'Rank ' + (i + 1))
        )
      ),
    ],
    [
      'Graph links',
      'Graph links outside the first five passages.',
      data.additional_links.map((item) =>
        hit(words(item.slot.predicate), null, item.passage, shortSource(item), () =>
          readPassage(item, words(item.slot.predicate))
        )
      ),
    ],
    [
      'Comparisons',
      'Experimental. The model checks each pair in both directions. A flag can be wrong. Review the original papers before drawing conclusions.',
      data.pairs
        .filter((pair) => passages.has(pair.left) && passages.has(pair.right))
        .map((pair) => {
          const [a, b] = [passages.get(pair.left), passages.get(pair.right)];
          const sentence = Array.from(a.passage)
            .slice(...pair.inference.left_span)
            .join('');
          return hit(
            pairNames[pair.label][0],
            null,
            sentence,
            shortSource(a) + ' / ' + shortSource(b),
            () => readPair(pair, a, b)
          );
        }),
    ],
  ];
  el('groups').replaceChildren(
    ...groups.map(([name, note, hits]) => {
      const tab = button(name + ' ' + hits.length, () => {
        for (const other of el('groups').children)
          other.setAttribute('aria-pressed', String(other === tab));
        el('group-note').textContent = note;
        el('matches').replaceChildren(...hits);
        el('matches').scrollTop = 0;
        delete hits[0].dataset.ready;
        hits[0].click();
        for (const entry of hits) entry.dataset.ready = 'yes';
      });
      tab.disabled = !hits.length;
      return tab;
    })
  );
  [...el('groups').children].find((tab) => !tab.disabled)?.click();
}

el('chart').onclick = () => {
  el('query').value = 'کاریوگرام نتیجه را در چه نموداری نمایش می‌دهد؟';
  search(true);
};
async function search(compare) {
  const question = el('query').value.trim();
  if (!question || working) return;
  delete shown.papers;
  el('library').hidden = true;
  el('empty').hidden = false;
  busy(true);
  say('Searching the local index…');
  try {
    const response = await fetch('/evidence/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail);
    showResults(data);
    const comparisons = el('groups').lastElementChild;
    if (compare && !comparisons.disabled) comparisons.click();
    shown.papers = true;
    el('empty').hidden = true;
    el('library').hidden = false;
    say('');
    busy(false);
  } catch (error) {
    fail(error);
  }
}
el('lookup').onsubmit = (event) => {
  event.preventDefault();
  search(false);
};

async function start() {
  await loadDemo();
  const info = await fetch('/evidence/corpus').then((r) => r.json());
  if (info.enabled) {
    hasCorpus = true;
    el('menu-papers').hidden = false;
    for (const [count, name] of [
      [info.sources, 'papers'],
      [info.passages, 'passages'],
      [info.assertions, 'links'],
      [info.scored_pairs, 'pairs'],
    ]) {
      const entry = node('li', '');
      entry.append(node('strong', count), ' ' + name);
      el('size').append(entry);
    }
    el('size').hidden = false;
    views.live.intro = 'Ask a question about the indexed dental papers.';
    el('suggestion').textContent =
      'Try the sample or ask about Cariogram, CAMBRA or dentine assessment.';
  }
  openView(fromAddress());
}
start().catch(fail);
