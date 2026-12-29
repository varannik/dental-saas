'use strict';
// The frame, the paper search, the API question and the fictional case.

import { refreshLibrary, showData, showRelations, watchEditor } from './library.js';
import { showCalculation, showExperiments, showWorkflow } from './method.js';
import {
  button,
  el,
  fill,
  hit,
  load,
  message,
  meter,
  names,
  node,
  pairNames,
  readPair,
  readPassage,
  reasons,
  row,
  say,
  segments,
  shortSource,
  sourceDetails,
  words,
} from './ui.js';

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
  workflow: {
    title: 'How the system works',
    intro: 'The steps of the thesis system. Choose a step to see what it does.',
    show: showWorkflow,
  },
  data: {
    title: 'The paper collection',
    intro: 'Every paper, passage and relation the system uses. Add or remove them here.',
    show: showData,
  },
  relations: {
    title: 'Relationships in the knowledge graph',
    intro: 'Topics, what the papers say about them, and where it is written.',
    show: showRelations,
  },
  calculation: {
    title: 'How a decision is calculated',
    intro: 'The two novelties of the thesis as trees, with the real numbers of one question.',
    show: showCalculation,
  },
  experiments: {
    title: 'Experiments',
    intro: 'What is compared, what can be run now, and what still waits for dentists.',
    show: showExperiments,
  },
};
/** What was last shown in each view, so changing the view loses nothing. */
const shown = {};

function clearAnswer() {
  delete shown.live;
  el('output').hidden = true;
  el('empty').hidden = false;
}
function openView(name) {
  view = name;
  const { top, title, intro, empty, show } = views[name];
  for (const [key, item] of Object.entries(views)) {
    if (item.top) el(item.top).hidden = key !== name;
    else el('view-' + key).hidden = key !== name;
    if (key === name) el('menu-' + key).setAttribute('aria-current', 'page');
    else el('menu-' + key).removeAttribute('aria-current');
  }
  document.querySelector('h1').textContent = title;
  el('intro').textContent = intro;
  el('menu-' + name).scrollIntoView({ block: 'nearest', inline: 'center' });
  say('');
  el('calc-form').hidden = true;
  el('empty').hidden = !top || name in shown;
  el('library').hidden = name !== 'papers' || !shown.papers;
  el('output').hidden = !top || name === 'papers' || !shown[name];
  if (show) show();
  else {
    [el('empty-title').textContent, el('empty-text').textContent] = empty;
    if (name !== 'papers' && shown[name]) render(shown[name]);
  }
}
// The menu ids differ from the addresses, or the browser would focus the button named there.
/** The view named in the address, when it can be opened. */
function fromAddress() {
  const name = location.hash.slice(1);
  if (name in views && !el('menu-' + name).hidden) return name;
  return 'workflow';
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
    ...Object.keys(views).map((key) => 'menu-' + key),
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
  say(message(error), true);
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
  const demo = await load('demo');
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
  return segments(
    el('groups'),
    groups.map(([name, note, hits]) => [
      name + ' ' + hits.length,
      () => {
        el('group-note').textContent = note;
        fill(el('matches'), hits);
      },
      !hits.length,
    ])
  );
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
    const comparisons = showResults(await load('search', question)).at(-1);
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

function showSize(info) {
  el('size').replaceChildren(
    ...[
      [info.sources, 'papers'],
      [info.passages, 'passages'],
      [info.assertions, 'relations'],
      [info.scored_pairs, 'pairs'],
    ].map(([count, name]) => {
      const entry = node('li', '');
      entry.append(node('strong', count), ' ' + name);
      return entry;
    })
  );
  el('size').hidden = false;
}
/** After an edit nothing calculated from the earlier collection may stay on the page. */
async function collectionChanged() {
  delete shown.papers;
  clearAnswer();
  showSize(await load('corpus'));
  await refreshLibrary();
  if (view) openView(view);
}

async function start() {
  await loadDemo();
  const info = await load('corpus');
  if (info.enabled) {
    for (const key of ['data', 'relations', 'papers', 'experiments'])
      el('menu-' + key).hidden = false;
    showSize(info);
    await refreshLibrary();
    views.live.intro = 'Ask a question about the indexed dental papers.';
    el('suggestion').textContent =
      'Try the sample or ask about Cariogram, CAMBRA or dentine assessment.';
    watchEditor(collectionChanged);
  }
  openView(fromAddress());
}
start().catch(fail);
