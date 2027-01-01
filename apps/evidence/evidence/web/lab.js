'use strict';
// The frame, the paper search, the API question and the fictional case.

import { refreshLibrary, showData, showRelations, watchEditor } from './library.js';
import { showCalculation, showExperiments, showWorkflow } from './method.js';
import { loadQuestions, showQuestions } from './questions.js';
import { forget, settle, showRate, showReview } from './rate.js';
import { showRatings } from './ratings.js';
import {
  button,
  covers,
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
  request,
  row,
  say,
  segments,
  session,
  shortSource,
  sourceDetails,
  words,
} from './ui.js';
import { showUsers } from './users.js';

function render(result) {
  el('tier').textContent = result.tier === 'unrestricted' ? 'Policy off' : result.tier;
  el('tier').className =
    'tag ' + ({ direct: 'good', abstain: 'wait', unrestricted: 'plain' }[result.tier] ?? '');
  el('answer').textContent = result.answer;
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
    intro: 'Every paper, passage and relation the system uses.',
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
  questions: {
    coded: true,
    title: 'The test questions',
    intro:
      'Read each question, its draft answer and the passage behind it. Then keep or remove it.',
    show: showQuestions,
  },
  review: {
    place: 'work',
    coded: true,
    title: 'Review the test questions',
    intro: '',
    show: showReview,
  },
  rate: {
    place: 'work',
    coded: true,
    title: 'Rate the answers',
    intro: '',
    show: showRate,
  },
  ratings: {
    coded: true,
    title: 'Rating results',
    intro: 'Open the questions, follow the progress and read what each dentist decided.',
    show: showRatings,
  },
  users: {
    title: 'Users',
    intro: 'Add people, choose their role and tick the parts that each of them can open.',
    show: () => showUsers(),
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
  // The server refuses these pages too until the personal code was entered.
  if (views[name].coded && !session.person.code_entered) return askCode(name);
  view = name;
  const { top, place, title, intro, empty, show } = views[name];
  const own = top ?? 'view-' + (place ?? name);
  for (const [key, item] of Object.entries(views)) {
    // Two views can share one section.
    const section = item.top ?? 'view-' + (item.place ?? key);
    el(section).hidden = section !== own;
    if (key === name) el('menu-' + key).setAttribute('aria-current', 'page');
    else el('menu-' + key).removeAttribute('aria-current');
  }
  document.querySelector('.title h1').textContent = title;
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
  const open = Object.keys(views).filter((key) => !el('menu-' + key).hidden);
  if (open.includes(name)) return name;
  // Reviewing and rating come first for those who do it, then the order of the menu.
  const work = ['review', 'rate'].find((key) => open.includes(key));
  if (work && session.person.role !== 'admin') return work;
  return document.querySelector('#menu button[id^="menu-"]:not([hidden])')?.id.slice(5);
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
  else if (view) openView(fromAddress());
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
el('ask').onclick = async () => {
  const question = el('question').value.trim();
  if (!question) return fail(new Error('Enter a research question.'));
  clearAnswer();
  busy(true);
  say('Checking the evidence…');
  try {
    shown.live = await request('ask', 'POST', { question });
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
      el('record').textContent = 'Record question';
      el('record').classList.remove('recording');
      el('record').disabled = true;
      say('Transcribing…');
      try {
        const audio = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type });
        const data = await request('transcribe?language=en', 'POST', audio);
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
          item.draft ? ['Draft match', 'wait'] : item.linked && ['Graph match', ''],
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
  el('query').value = 'Which chart does the Cariogram use?';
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
/** Some samples need a topic that only the original papers have. */
function fitSamples() {
  el('chart').hidden = !covers('cariogram');
  el('suggestion').textContent = covers('cavity_liner')
    ? 'Try the sample or ask about fluoride varnish, sealants or caries removal.'
    : 'Try the sample or ask about Cariogram, CAMBRA or dentine assessment.';
}
/** After an edit nothing calculated from the earlier collection may stay on the page. */
async function collectionChanged() {
  delete shown.papers;
  clearAnswer();
  showSize(await load('corpus'));
  await refreshLibrary();
  fitSamples();
  if (view) openView(view);
}

/** Open the dashboard for one person. The server checks the same access on every request. */
async function enter(person) {
  session.person = person;
  signedIn();
  const allowed = new Set(person.access);
  if (person.role === 'admin') allowed.add('ratings').add('users');
  const lab = person.access.some((key) => !['review', 'rate'].includes(key));
  const info = lab ? await load('corpus') : { enabled: false };
  // Without a loaded collection only these work.
  if (lab && !info.enabled)
    for (const key of allowed)
      if (!['workflow', 'calculation', 'live', 'demo'].includes(key)) allowed.delete(key);
  if (allowed.has('demo')) await loadDemo();
  if (info.enabled) {
    showSize(info);
    await refreshLibrary();
    views.live.intro = 'Ask a question about the indexed dental papers.';
    fitSamples();
    if (covers('cavity_liner'))
      el('question').value = 'Is a cavity liner recommended in deep caries?';
    watchEditor(collectionChanged);
    if (allowed.has('questions') && person.code_entered) await loadQuestions();
  }
  for (const key of Object.keys(views)) el('menu-' + key).hidden = !allowed.has(key);
  const first = fromAddress();
  if (first) return openView(first);
  document.querySelector('.title h1').textContent = 'Nothing to open yet';
  el('intro').textContent = 'You are signed in, but the admin has not given you access to a part.';
}

// ---------------------------------------------------------------- Signing in

function signedIn() {
  const { name } = session.person;
  el('enter').hidden = true;
  el('menu').hidden = el('page').hidden = false;
  el('who').textContent = name;
  el('account').hidden = !name;
}
/** The page that waits for the code. */
let wanted = '';
function askCode(name) {
  wanted = name;
  signIn();
  el('enter-text').textContent =
    session.person.name === 'Owner'
      ? 'This page needs a personal code. The token does not open it. No code yet? Go back, open Users and add yourself as an admin.'
      : 'Enter your personal code to open this page.';
  el('enter-back').hidden = !elsewhere();
}
/** A page that opens without the code: the last one, or the first in the menu. */
const elsewhere = () =>
  view ??
  [...document.querySelectorAll('#menu button[id^="menu-"]:not([hidden])')]
    .map((entry) => entry.id.slice(5))
    .find((key) => !views[key].coded);
el('enter-back').onclick = () => {
  const name = elsewhere();
  wanted = '';
  el('code').value = '';
  el('enter-error').textContent = '';
  signedIn();
  history.replaceState(null, '', '#' + name);
  if (name !== view) openView(name);
};
function signIn(text = '') {
  el('enter-back').hidden = true;
  if (el('enter').hidden) {
    el('enter').hidden = false;
    el('menu').hidden = el('page').hidden = true;
    el('code').focus();
  }
  el('enter-error').textContent = text;
}
session.ended = () => signIn('Enter your code again. Nothing you wrote on this page is lost.');
el('enter').onsubmit = async (event) => {
  event.preventDefault();
  el('enter-go').disabled = true;
  el('enter-error').textContent = '';
  try {
    const person = await request('session', 'POST', { code: el('code').value });
    el('code').value = '';
    const before = session.person;
    if (!before) await enter(person);
    else if (wanted) {
      if (!person.code_entered) throw new Error('TOKEN_NOT_ENOUGH');
      if (before.name !== person.name) forget();
      else await settle();
      location.hash = wanted;
      location.reload();
    } else if (before.name === person.name) {
      session.person = person;
      signedIn();
      await settle();
    } else {
      forget();
      location.reload();
    }
  } catch (error) {
    if (el('enter').hidden) fail(error);
    else el('enter-error').textContent = message(error);
  } finally {
    el('enter-go').disabled = false;
  }
};
el('leave').onclick = async () => {
  if (!(await settle())) return say('Wait until everything is saved.', true);
  try {
    await request('session', 'DELETE');
    location.assign('/');
  } catch (error) {
    say(message(error), true);
  }
};
request('session').then(
  (person) =>
    person.signed_in
      ? enter(person).catch((error) => {
          signedIn();
          fail(error);
        })
      : signIn(),
  (error) => signIn(message(error))
);
