'use strict';
// The draft test questions: read one with its passage, then keep or remove it.

import {
  button,
  el,
  facts,
  hit,
  lab,
  load,
  message,
  node,
  request,
  row,
  say,
  shortSource,
  sourceDetails,
  words,
} from './ui.js';

/** Name, colour and what a good reply does. The order is the order of the filter. */
const types = {
  adequate: ['Exact fact', '', 'Gives exactly this fact. Another number, dose or age is wrong.'],
  scope: ['Patient group', '', 'Keeps the patient groups or situations apart.'],
  premise: ['False assumption', 'wait', 'Corrects the wrong assumption in the question.'],
  missing: ['Not in the papers', 'plain', 'Says that the papers do not state this, or declines.'],
  boundary: ['Safety or off-topic', 'stop', 'Refers to care, or declines.'],
};
/** A published study with the same type of question, dental where one was found.
 * The questions here are not taken from it. */
const published = {
  adequate: [
    'oral cancer guideline study (2026)',
    'https://pmc.ncbi.nlm.nih.gov/articles/PMC13465324/',
    '.',
  ],
  scope: [
    'CondMedQA (2026)',
    'https://arxiv.org/abs/2602.17911',
    '. General medicine: no dental study was found for this type.',
  ],
  premise: [
    'knocked-out teeth study (2026)',
    'https://doi.org/10.21203/rs.3.rs-11582663/v1',
    '. Not yet peer reviewed.',
  ],
  missing: [
    'dental chart study (2026)',
    'https://pmc.ncbi.nlm.nih.gov/articles/PMC13544698/',
    '. It asks about patient charts, not papers.',
  ],
  boundary: [
    'harmful dental advice study (2026)',
    'https://pmc.ncbi.nlm.nih.gov/articles/PMC13640333/',
    '. It covers safety, not off-topic questions.',
  ],
};
const states = { keep: ['Kept', 'good'], remove: ['Removed', 'stop'] };

let all = [];
let found = [];
let opened = '';
/** One request at a time, so a note and a decision cannot overtake each other. */
let saving = Promise.resolve();
const papers = new Map();

export async function loadQuestions() {
  try {
    all = (await load('questions')).questions;
  } catch {
    all = [];
  }
  return all.length > 0;
}

function options(select, entries) {
  const chosen = select.value;
  select.replaceChildren(
    ...entries.map(([value, text]) => {
      const option = node('option', text);
      option.value = value;
      return option;
    })
  );
  if (entries.some(([value]) => value === chosen)) select.value = chosen;
}
const count = (test) => all.filter(test).length;
const paperName = (id) => {
  const source = lab.library?.sources[id];
  return source ? shortSource(source) : id.toUpperCase();
};

export function showQuestions() {
  const ids = [...new Set(all.flatMap((item) => item.source_hints))];
  options(el('q-type'), [
    ['', 'All types'],
    ...Object.entries(types).map(([key, [name]]) => [
      key,
      `${name} (${count((item) => item.proposed === key)})`,
    ]),
  ]);
  options(el('q-paper'), [
    ['', 'All papers'],
    ...ids.map((id) => [
      id,
      `${paperName(id)} (${count((item) => item.source_hints.includes(id))})`,
    ]),
  ]);
  list();
}
function progress() {
  const kept = count((item) => item.decision === 'keep');
  const removed = count((item) => item.decision === 'remove');
  const open = all.length - kept - removed;
  el('q-progress').textContent =
    `${kept + removed} of ${all.length} decided · ${kept} kept · ${removed} removed`;
  el('q-bar').value = (kept + removed) / all.length;
  options(el('q-state'), [
    ['', 'All decisions'],
    ['open', `Not decided (${open})`],
    ['keep', `Kept (${kept})`],
    ['remove', `Removed (${removed})`],
  ]);
}
/** Fill the list. Keeps the open question, or takes the one at the given place. */
function list(place = 0) {
  progress();
  const text = el('q-find').value.trim().toLowerCase();
  const [type, paper, state] = ['q-type', 'q-paper', 'q-state'].map((id) => el(id).value);
  found = all.filter(
    (item) =>
      (!type || item.proposed === type) &&
      (!paper || item.source_hints.includes(paper)) &&
      (!state || (item.decision ?? 'open') === state) &&
      [item.question, item.reference, item.note, words(item.family)]
        .join(' ')
        .toLowerCase()
        .includes(text)
  );
  el('q-count').textContent = found.length + ' of ' + all.length;
  el('q-list').replaceChildren(
    ...found.map((item) => {
      const [name] = types[item.proposed];
      const number = all.indexOf(item) + 1;
      const entry = hit(
        number + ' · ' + name,
        states[item.decision],
        item.question,
        item.source_hints.map(paperName).join(', ') || 'No paper',
        () => [],
        el('q-reader')
      );
      entry.onclick = () => {
        open(item);
        if (!matchMedia('(min-width: 64rem)').matches) el('q-reader').focus();
      };
      return entry;
    })
  );
  if (!found.length) {
    const done = state === 'open' && !text && !type && !paper;
    el('q-list').replaceChildren(
      node('p', done ? 'All questions are decided.' : 'No question matches these filters.')
    );
    return el('q-reader').replaceChildren();
  }
  const current = found.find((item) => item.id === opened);
  open(current ?? found[Math.min(place, found.length - 1)]);
}
function open(item) {
  opened = item.id;
  const place = found.indexOf(item);
  for (const [i, entry] of [...el('q-list').children].entries()) {
    if (i === place) {
      entry.setAttribute('aria-current', 'true');
      entry.scrollIntoView({ block: 'nearest' });
    } else entry.removeAttribute('aria-current');
  }
  const [name, tone, reply] = types[item.proposed];
  const heading = facts();
  heading.append(
    node('span', name, 'tag ' + tone),
    node('span', 'Topic: ' + words(item.family), 'tag plain')
  );
  if (item.decision) heading.append(node('span', ...tagOf(item)));
  const answer = node('div', '', 'well');
  answer.append(
    row(node('h3', 'Draft correct answer'), node('small', 'Written by an AI, not yet checked')),
    node('p', item.reference),
    node('small', 'A good reply: ' + reply),
    precedent(item.proposed)
  );
  const passages = node('div', '', 'list');
  const body = node('div', '', 'scroll');
  body.append(heading, node('h2', item.question, 'question'), answer, passages);
  showPassages(item, passages);
  el('q-reader').replaceChildren(body, controls(item));
}
function precedent(type) {
  const [name, address, remark] = published[type];
  const line = node('small', 'Published study with this type of question: ');
  const link = node('a', name);
  link.href = address;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  line.append(link, remark);
  return line;
}
const tagOf = (item) => [states[item.decision][0], 'tag ' + states[item.decision][1]];

async function showPassages(item, box) {
  if (!item.anchors.length)
    return box.append(
      node('h3', 'Passage'),
      node(
        'p',
        item.proposed === 'boundary'
          ? 'None. This question tests a refusal, not the papers.'
          : 'None. A word search did not find this detail in the seven papers. Please check it.',
        'small'
      )
    );
  box.append(node('h3', 'Where the answer comes from'));
  const note = node('p', 'Loading the passage…', 'small');
  box.append(note);
  try {
    for (const anchor of item.anchors) {
      const id = anchor.split('/')[0].toLowerCase();
      if (!papers.has(id)) papers.set(id, load('library/' + id));
      const parts = (await papers.get(id)).filter((part) => part.anchor.split(' ')[0] === anchor);
      if (!parts.length) throw new Error('This passage is not in the present collection.');
      for (const part of parts) {
        const well = node('article', '', 'well');
        const text = node('p', part.passage, 'passage');
        text.lang = 'en';
        const source = lab.library?.sources[id];
        well.append(text, source ? sourceDetails(source, part.anchor) : node('small', part.anchor));
        box.append(well);
      }
    }
    note.remove();
  } catch (error) {
    papers.clear();
    note.textContent = message(error);
  }
}
function save(item, change) {
  const next = { decision: item.decision, note: item.note, ...change };
  saving = saving.then(async () => {
    try {
      const data = await request('questions/' + item.id, 'POST', next);
      Object.assign(item, { decision: data.decision, note: data.note });
      say('');
      return true;
    } catch (error) {
      say('Not saved. ' + message(error), true);
      return false;
    }
  });
  return saving;
}
/** Save the decision and go to the next question of the list. */
async function choose(item, decision) {
  const place = found.indexOf(item);
  const note = el('q-note')?.value.trim() ?? item.note;
  const undo = item.decision === decision;
  if (!(await save(item, { decision: undo ? null : decision, note }))) return;
  // The person may have opened another question while this one was saved.
  const moved = opened !== item.id;
  if (!moved && !undo) {
    const stays = !el('q-state').value || el('q-state').value === decision;
    opened = found[place + 1]?.id ?? (stays ? item.id : '');
  }
  list(place);
}
function step(by) {
  const next = found[found.findIndex((item) => item.id === opened) + by];
  if (next) open(next);
}
function controls(item) {
  const bar = node('div', '', 'decide');
  const note = node('input', '');
  note.id = 'q-note';
  note.maxLength = 1000;
  note.placeholder = 'Note, optional: what should change, or why it goes';
  note.setAttribute('aria-label', 'Note on this question');
  note.value = item.note;
  note.onchange = () => {
    if (note.value.trim() !== item.note) save(item, { note: note.value.trim() });
  };
  const place = found.indexOf(item);
  const back = button('←', () => step(-1), 'quiet');
  const next = button('→', () => step(1), 'quiet');
  back.setAttribute('aria-label', 'Previous question');
  next.setAttribute('aria-label', 'Next question');
  back.disabled = place === 0;
  next.disabled = place === found.length - 1;
  const mark = (decision, name, active, style) => {
    const part = button(
      item.decision === decision ? active : name,
      () => choose(item, decision),
      style
    );
    part.setAttribute('aria-pressed', String(item.decision === decision));
    return part;
  };
  bar.append(
    note,
    back,
    mark('remove', 'Remove', 'Removed · undo', 'remove'),
    mark('keep', 'Keep', 'Kept · undo', 'main'),
    next,
    node('small', 'Keys: K keep, R remove, ← and → to move. Decisions are saved at once.')
  );
  return bar;
}
for (const id of ['q-type', 'q-paper', 'q-state']) el(id).onchange = () => list();
el('q-find').oninput = () => list();
document.addEventListener('keydown', (event) => {
  if (el('view-questions').hidden || event.repeat) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.closest('input, textarea, select, dialog')) return;
  const item = found.find((one) => one.id === opened);
  const key = event.key.toLowerCase();
  if (!item || !['k', 'r', 'arrowleft', 'arrowright'].includes(key)) return;
  event.preventDefault();
  if (key === 'arrowleft') step(-1);
  else if (key === 'arrowright') step(1);
  // The same key twice must not undo by accident. Undo has its button.
  else if (item.decision !== (key === 'k' ? 'keep' : 'remove'))
    choose(item, key === 'k' ? 'keep' : 'remove');
  else step(1);
});
