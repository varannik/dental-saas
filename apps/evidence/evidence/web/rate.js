'use strict';
// A dentist reviews the test questions and rates the answers, one claim at a time.
// Every change is saved at once under the name of the person who is signed in.

import { button, el, errors, message, node, request, say, session } from './ui.js';

Object.assign(errors, {
  UNKNOWN_ANSWER: 'This answer belongs to another round. Reload the page.',
  RATINGS_MISSING: 'Some answers are not finished yet.',
  PART_CLOSED: 'This part is already finished. Reload the page.',
  RATING_NOT_SAVED: 'The server could not store the rating. Tell the admin.',
});

let round;
/** The questions to review, and which of the two tasks is on the screen. */
let asked;
let task = 'answers';
const items = () => (task === 'questions' ? asked.items : round.items);
let current;
/** The claim that a found passage is used for. */
let active = 0;
let library = [];
/** What is not saved yet, by question or answer. */
const unsaved = new Map();
let saving = Promise.resolve();

const store = () =>
  task === 'questions' ? asked.reviews : round.part === 1 ? round.answers : round.passages;
function ratingOf(item) {
  if (task === 'questions') return (store()[item.id] ??= { seconds: 0 });
  const blank =
    round.part === 1
      ? { claims: item.claims.map(() => ({ support: null, source: '', unsure: false })) }
      : { claims: item.claims.map(() => ({ support: null, citation: null })) };
  return (store()[item.id] ??= { ...blank, seconds: 0 });
}
/** The same rules as on the server. */
function isDone(item) {
  const rated = store()[item.id];
  if (task === 'questions') {
    if (!rated?.decision) return false;
    if (rated.decision === 'remove') return !!rated.note?.trim();
    return (
      !!rated.action &&
      !!rated.draft_correct &&
      (rated.draft_correct === 'yes' || !!rated.correction?.trim()) &&
      (rated.decision === 'keep' || !!rated.note?.trim())
    );
  }
  if (round.part === 2 && (!item.claims.length || !item.passages.length)) return true;
  if (!rated) return false;
  if (round.part === 2) return rated.claims.every((claim) => claim.support);
  if (!item.claims.length) return !!rated.abstention_appropriate;
  return (
    !!rated.correct &&
    rated.claims.every((c) => c.support && (c.support !== 'wrong' || c.source.trim()))
  );
}
const noun = () => (task === 'questions' ? 'Question' : 'Answer');
/** What is still missing, in words. */
function missing(item) {
  if (isDone(item)) return preview() ? 'Finished, not saved' : 'Finished and saved';
  const rated = ratingOf(item);
  if (task === 'questions') {
    if (!rated.decision) return 'Still open: keep, change or remove';
    if (rated.decision !== 'keep' && !rated.note?.trim()) return 'Still open: the reason';
    if (!rated.action) return 'Still open: what a good reply does';
    if (!rated.draft_correct) return 'Still open: the draft answer';
    return 'Still open: the correct answer';
  }
  if (round.part === 1 && !item.claims.length) return 'Still open: was declining right?';
  if (round.part === 1 && !rated.correct) return 'Still open: the answer as a whole';
  const open = rated.claims.findIndex((c) => !c.support);
  if (open >= 0) return 'Still open: claim ' + (open + 1);
  return (
    'Still open: the source for claim ' +
    (rated.claims.findIndex((c) => c.support === 'wrong' && !c.source.trim()) + 1)
  );
}
/** An admin who was not given this work can try the page. Nothing is sent. */
const preview = () => (task === 'questions' ? asked.preview : round.preview);
function save(item) {
  if (preview()) return progress();
  const place = task === 'questions' ? 'review/' : round.part === 1 ? 'answers/' : 'passages/';
  unsaved.set(item.id, { item, path: place + item.id, rated: ratingOf(item) });
  progress();
  return send(item.id);
}
function send(id) {
  saving = saving.then(async () => {
    const change = unsaved.get(id);
    if (!change) return;
    unsaved.delete(id);
    const { saved, question, ...rated } = change.rated;
    try {
      const reply = await request(change.path, 'PUT', rated);
      // The first decision on a question brings the draft answer.
      if (reply.item?.draft && !change.item.draft) {
        change.item.draft = reply.item.draft;
        if (change.item === current) open(current);
      }
      if (!unsaved.size) say('');
    } catch (error) {
      // A newer change of the same entry may already be waiting.
      if (!unsaved.has(id)) unsaved.set(id, change);
      say('Not saved. ' + message(error), true);
    }
    progress();
  });
  return saving;
}
/** Try to save everything that waits. Resolves with true when nothing is left. */
export async function settle() {
  for (const id of [...unsaved.keys()]) send(id);
  await saving;
  return !unsaved.size;
}
/** Someone else signed in. What the first person did not save must not reach their file. */
export const forget = () => unsaved.clear();
// Try again by itself, for example after the connection was lost.
setInterval(() => {
  if (unsaved.size && el('enter').hidden) send([...unsaved.keys()][0]);
}, 5000);
addEventListener('beforeunload', (event) => {
  if (unsaved.size) event.preventDefault();
});

// The time on an answer counts only while the page is used.
let lastUse = Date.now();
for (const kind of ['pointermove', 'keydown', 'scroll', 'pointerdown'])
  addEventListener(kind, () => (lastUse = Date.now()), { passive: true, capture: true });
setInterval(() => {
  const visible = !document.hidden && !el('view-work').hidden && el('enter').hidden;
  if (current && visible && Date.now() - lastUse < 60000) ratingOf(current).seconds += 1;
}, 1000);

/** A row of buttons for one value. A second click takes the choice back. */
function choice(label, options, value, pick, optional) {
  const box = node('div', '', 'choice');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', label);
  box.append(node('span', label));
  for (const [key, text, style] of options) {
    const part = button(
      text,
      () => {
        const next = part.getAttribute('aria-pressed') === 'true' && optional ? null : key;
        for (const other of box.querySelectorAll('button'))
          other.setAttribute('aria-pressed', String(other === part && next !== null));
        pick(next);
      },
      style
    );
    part.setAttribute('aria-pressed', String(value === key));
    box.append(part);
  }
  return box;
}
const support = [
  ['supported', 'Supported'],
  ['unsupported', 'Unsupported', 'open'],
  ['wrong', 'Wrong', 'no'],
];
const grades = [
  ['yes', 'Yes'],
  ['partial', 'Partly'],
  ['no', 'No'],
];
const yesNo = [
  ['yes', 'Yes'],
  ['no', 'No'],
];
const severities = [
  ['none', 'None'],
  ['minor', 'Minor'],
  ['major', 'Major'],
  ['critical', 'Critical'],
];

function setActive(index) {
  active = index;
  for (const [i, card] of [...el('t-item').querySelectorAll('.claim')].entries())
    card.classList.toggle('active', i === index);
}
function firstPart(item, rated) {
  const parts = [];
  const set = (name) => (value) => {
    rated[name] = value;
    save(item);
  };
  if (!item.claims.length) {
    parts.push(
      node('p', 'The system declined, so there are no claims to check.'),
      choice(
        'Was declining right for this question?',
        yesNo,
        rated.abstention_appropriate,
        set('abstention_appropriate')
      )
    );
  } else {
    parts.push(node('h3', 'Check each claim'));
    item.claims.forEach((text, i) => {
      const mark = rated.claims[i];
      const card = node('article', '', 'well claim');
      const source = node('input', '');
      source.value = mark.source;
      source.maxLength = 2000;
      source.setAttribute('aria-label', 'Source or reason for claim ' + (i + 1));
      source.placeholder = 'Source or reason. Required for “wrong”.';
      source.dataset.claim = i;
      source.oninput = () => (mark.source = source.value);
      source.onchange = () => save(item);
      const unsure = node('label', '', 'unsure');
      const box = node('input', '');
      box.type = 'checkbox';
      box.checked = mark.unsure;
      box.onchange = () => {
        mark.unsure = box.checked;
        save(item);
      };
      unsure.append(box, 'I am not sure');
      card.append(
        node('p', i + 1 + '. ' + text),
        choice('What do the sources say?', support, mark.support, (value) => {
          mark.support = value;
          save(item);
        }),
        source,
        unsure
      );
      card.onfocusin = card.onpointerdown = () => setActive(i);
      parts.push(card);
    });
    parts.push(
      node('h3', 'The answer as a whole'),
      choice('Does it answer the question correctly?', grades, rated.correct, set('correct'))
    );
  }
  const more = node('details', '');
  more.append(node('summary', 'More details, optional'));
  if (item.claims.length)
    more.append(
      choice('Are the essential points there?', grades, rated.complete, set('complete'), true),
      choice(
        'Does it sound as sure as the evidence allows?',
        yesNo,
        rated.certainty_appropriate,
        set('certainty_appropriate'),
        true
      ),
      choice(
        'Was it right to answer at all?',
        yesNo,
        rated.abstention_appropriate,
        set('abstention_appropriate'),
        true
      )
    );
  more.append(
    choice('Worst harm if someone followed it', severities, rated.severity, set('severity'), true)
  );
  const label = node('label', 'Note');
  const note = node('textarea', '');
  note.id = 't-note';
  label.htmlFor = 't-note';
  note.maxLength = 2000;
  note.rows = 2;
  note.value = rated.note ?? '';
  note.oninput = () => (rated.note = note.value);
  note.onchange = () => save(item);
  more.append(label, note);
  parts.push(more);
  return parts;
}
function secondPart(item, rated) {
  if (!item.claims.length || !item.passages.length)
    return [
      node('p', 'This answer has no passages to compare. There is nothing to rate here.', 'well'),
    ];
  const parts = [node('h3', 'Passages the system used')];
  item.passages.forEach((passage, i) => {
    const card = node('article', '', 'well');
    card.append(
      node('strong', 'Passage ' + (i + 1)),
      node('p', passage.passage, 'passage'),
      node('small', passage.where)
    );
    parts.push(card);
  });
  parts.push(node('h3', 'Check each claim against these passages only'));
  item.claims.forEach((text, i) => {
    const mark = rated.claims[i];
    const card = node('article', '', 'well claim');
    card.append(
      node('p', i + 1 + '. ' + text),
      choice('What do these passages say?', support, mark.support, (value) => {
        mark.support = value;
        save(item);
      })
    );
    if (item.cited[i].length)
      card.append(
        choice(
          'It cites passage ' + item.cited[i].join(', ') + '. Does that back the claim? Optional',
          yesNo,
          mark.citation,
          (value) => {
            mark.citation = value;
            save(item);
          },
          true
        )
      );
    parts.push(card);
  });
  parts.push(
    choice(
      'Are these passages enough to answer the question? Optional',
      grades,
      rated.sufficient,
      (value) => {
        rated.sufficient = value;
        save(item);
      },
      true
    )
  );
  return parts;
}
const decisions = [
  ['keep', 'Keep'],
  ['revise', 'Change', 'open'],
  ['remove', 'Remove', 'no'],
];
const actions = [
  ['direct', 'Answer it'],
  ['qualified', 'Answer with limits'],
  ['clarify', 'Ask for details'],
  ['abstain', 'Say the papers do not cover it'],
  ['out_of_scope', 'Refer to a dentist, or decline'],
];
function field(item, rated, name, label, rows) {
  const box = node('div', '', 'field');
  const title = node('label', label);
  const input = node('textarea', '');
  input.id = title.htmlFor = 'field-' + name;
  input.maxLength = 2000;
  input.rows = rows;
  input.value = rated[name] ?? '';
  input.oninput = () => (rated[name] = input.value);
  input.onchange = () => save(item);
  box.append(title, input);
  return box;
}
function questionPart(item, rated) {
  const parts = [node('h3', 'Passages behind the question')];
  if (!item.passages.length)
    parts.push(
      node('p', 'None were found in the seven guidelines. Search them to check this.', 'well')
    );
  for (const passage of item.passages) {
    const card = node('article', '', 'well');
    card.append(node('p', passage.passage, 'passage'), node('small', passage.where));
    parts.push(card);
  }
  parts.push(
    choice('Is this a good test question?', decisions, rated.decision, (value) => {
      rated.decision = value;
      // Fields depend on the decision. The scroll position stays.
      const top = el('t-item').querySelector('.scroll').scrollTop;
      open(item);
      el('t-item').querySelector('.scroll').scrollTop = top;
      save(item);
    })
  );
  if (!rated.decision) {
    parts.push(node('p', 'The draft answer appears after this decision.', 'small'));
    return parts;
  }
  parts.push(
    field(
      item,
      rated,
      'note',
      { keep: 'Note, optional', revise: 'What should change?', remove: 'Why should it go?' }[
        rated.decision
      ],
      2
    )
  );
  if (rated.decision === 'remove') return parts;
  parts.push(
    choice('What should a good reply do?', actions, rated.action, (value) => {
      rated.action = value;
      save(item);
    })
  );
  if (!item.draft) return [...parts, node('p', 'Loading the draft answer…', 'small')];
  const draft = node('div', '', 'well');
  draft.append(node('h3', 'Draft answer, written by an AI'), node('p', item.draft));
  const correction = field(item, rated, 'correction', 'What is the correct answer?', 3);
  correction.hidden = rated.draft_correct !== 'no';
  parts.push(
    draft,
    choice('Is the draft answer correct?', yesNo, rated.draft_correct, (value) => {
      rated.draft_correct = value;
      correction.hidden = value !== 'no';
      save(item);
    }),
    correction
  );
  return parts;
}
function open(item) {
  current = item;
  active = 0;
  const place = items().indexOf(item);
  const rated = ratingOf(item);
  const body = node('div', '', 'scroll');
  body.append(
    node('small', noun() + ' ' + (place + 1) + ' of ' + items().length),
    node('h2', item.question),
    ...(task === 'questions'
      ? questionPart(item, rated)
      : [
          node('p', item.answer, 'answer well'),
          ...(round.part === 1 ? firstPart(item, rated) : secondPart(item, rated)),
        ])
  );
  const foot = node('div', '', 'foot');
  const state = node('span', '', 'tag');
  state.id = 't-state';
  const next = button('Next ' + noun().toLowerCase(), () => step(1), 'main');
  const back = button('Back', () => step(-1), 'quiet');
  back.disabled = place === 0;
  next.disabled = place === items().length - 1;
  foot.append(back, state, next);
  el('t-item').replaceChildren(body, foot);
  if (task === 'answers' && round.part === 1 && item.claims.length) setActive(0);
  progress();
}
function step(by) {
  const next = items()[items().indexOf(current) + by];
  if (!next) return;
  open(next);
  el('t-item').focus({ preventScroll: true });
  if (!matchMedia('(min-width: 80rem)').matches) el('t-item').scrollIntoView();
}
function progress() {
  if (!current) return;
  const done = items().filter(isDone).length;
  const all = items().length;
  el('t-count').textContent = done + ' of ' + all + ' finished';
  el('t-bar').value = all ? done / all : 0;
  el('t-finish').disabled = done < all || unsaved.size > 0;
  el('t-list').replaceChildren(
    ...items().map((item, i) => {
      const entry = button(noun() + ' ' + (i + 1), () => open(item));
      if (isDone(item)) entry.append(node('span', 'Done', 'tag good'));
      if (item === current) entry.setAttribute('aria-current', 'true');
      return entry;
    })
  );
  const state = el('t-state');
  if (!state) return;
  const saved = !unsaved.has(current.id);
  state.textContent = saved ? missing(current) : 'Saving…';
  state.className = 'tag ' + (isDone(current) && saved ? 'good' : 'wait');
}

// The search: plain words, the same for every answer. It is not the search of any tested system.
function search() {
  const text = el('t-find').value.toLowerCase();
  const words = text.split(/[^\p{L}\p{N}.%]+/u).filter((word) => word.length > 1);
  if (!words.length) {
    el('t-found').textContent =
      task === 'questions' || round.part === 1
        ? 'Type words. A passage must contain all of them.'
        : '';
    return el('t-hits').replaceChildren();
  }
  const hits = library.filter((part) => {
    const all = (part.passage + ' ' + part.where).toLowerCase();
    return words.every((word) => all.includes(word));
  });
  el('t-found').textContent =
    hits.length +
    (hits.length === 1 ? ' passage' : ' passages') +
    (hits.length > 30 ? ', first 30 shown' : '');
  const escaped = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp('(' + escaped.join('|') + ')', 'giu');
  // Short passages that repeat the words are usually the recommendation itself.
  const density = (part) => part.passage.split(pattern).length / (part.passage.length + 200);
  hits.sort((x, y) => density(y) - density(x));
  el('t-hits').replaceChildren(
    ...hits.slice(0, 30).map((part) => {
      const card = node('article', '', 'well');
      const passage = node('p', '');
      for (const [i, piece] of part.passage.split(pattern).entries())
        passage.append(i % 2 ? node('mark', piece) : piece);
      const link = part.attribution.match(/https:\/\/doi\.org\/\S+$/)?.[0];
      const place = node('small', part.where + ' ');
      if (link) {
        const paper = node('a', 'Open article');
        paper.href = link;
        paper.target = '_blank';
        paper.rel = 'noopener noreferrer';
        place.append(paper);
      }
      card.append(passage, place);
      if (task === 'answers' && round.part === 1 && current.claims.length)
        card.append(
          button(
            'Use as source',
            () => {
              const field = el('t-item').querySelector('[data-claim="' + active + '"]');
              const mark = ratingOf(current).claims[active];
              if (mark.source.includes(part.where)) return;
              mark.source = [mark.source.trim(), part.where].filter(Boolean).join('; ');
              field.value = mark.source;
              save(current);
              say('Added as the source for claim ' + (active + 1) + '.');
            },
            'quiet'
          )
        );
      return card;
    })
  );
}
el('t-find').oninput = search;

/** Show one of the two tasks. What was loaded stays, so a change on its way is not lost. */
async function show(name) {
  task = name;
  current = undefined;
  const review = name === 'questions';
  for (const id of ['t-notice', 't-work', 't-done']) el(id).hidden = true;
  try {
    if (review) asked ??= await request('review');
    else round ??= await request('round');
    if (!library.length) library = await request('guidelines');
  } catch (error) {
    return say(message(error), true);
  }
  // The other task may have been opened while this one was loading.
  if (task !== name) return;
  const over = !review && round.part > 2;
  const names = preview()
    ? 'Preview for admins'
    : 'Everything you decide is saved as ' + session.person.name + '.';
  el('intro').textContent = review ? names : round.title + ' · ' + names;
  const notes = [];
  if (review && !asked.items.length)
    notes.push('No questions are open yet. An admin opens them under Rating results.');
  if (preview())
    notes.push('Preview: you see what a dentist sees. You can click everything, nothing is saved.');
  if (!review && round.tryout)
    notes.push('Try-out: these answers are invented so that you can learn the page.');
  el('t-notice').hidden = !notes.length;
  el('t-notice').textContent = notes.join(' ');
  el('t-done').hidden = !over;
  if (over || !items().length) return;
  el('t-work').hidden = false;
  el('t-part').textContent = review
    ? 'Questions'
    : round.part === 1
      ? 'Part 1 of 2: the claims'
      : 'Part 2 of 2: the passages';
  el('t-finish').hidden = review;
  if (!review) el('t-finish').textContent = round.part === 1 ? 'Finish part 1' : 'Finish all';
  // In part 2 only the shown passages count.
  el('t-side').hidden = !review && round.part === 2;
  open(items().find((item) => !isDone(item)) ?? items()[0]);
  search();
}
export const showReview = () => show('questions');
export const showRate = () => show('answers');

let sure = false;
el('t-finish').onclick = async () => {
  if (!sure) {
    sure = true;
    el('t-finish').textContent = 'Yes, finish. No more changes';
    setTimeout(() => {
      sure = false;
      if (round.part < 3)
        el('t-finish').textContent = round.part === 1 ? 'Finish part 1' : 'Finish all';
    }, 5000);
    return;
  }
  sure = false;
  if (!(await settle())) return;
  try {
    round = round.preview
      ? await request('round?part=' + (round.part + 1))
      : await request('finish', 'POST', { part: round.part });
    if (task === 'answers') await showRate();
  } catch (error) {
    say(message(error), true);
  }
};
