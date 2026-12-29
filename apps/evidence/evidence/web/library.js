'use strict';
// The collection: its papers and relations, how they connect, and changes to them.

import {
  button,
  dialog,
  el,
  facts,
  fill,
  graphPath,
  hit,
  lab,
  load,
  message,
  node,
  readPassage,
  reference,
  row,
  segments,
  shortSource,
  words,
} from './ui.js';

const SVG = 'http://www.w3.org/2000/svg';
const natural = new Intl.Collator('en', { numeric: true }).compare;
const relationsOf = (sourceId) =>
  lab.library.assertions.filter((item) => item.source_id === sourceId);
/** An assertion with the reference of its paper, as the readers expect it. */
const withSource = (item) => ({ ...lab.library.sources[item.source_id], ...item });

export async function refreshLibrary() {
  lab.library = await load('library');
}

// ---------------------------------------------------------------- Changes

let token = '';
let editable = false;
let working = false;
let whenChanged = () => {};

function showEditor(state) {
  editable = state.enabled;
  working = state.status === 'working';
  for (const control of el('add-paper').elements) control.disabled = !editable || working;
  el('restore').hidden = !state.changed;
  const parts = Object.entries(state.summary ?? {})
    .filter(([, count]) => count)
    .map(([name, count]) => words(name) + ': ' + count);
  el('edit-note').textContent = !editable
    ? 'Viewing only. Start the full lab with “make evidence” to add or remove data.'
    : state.changed
      ? 'Changed from the original collection · ' + parts.join(' · ')
      : 'This is the original collection. Only open papers with the CC BY 4.0 licence can be added.';
  for (const control of document.querySelectorAll('#data-reader .edit')) {
    control.disabled = working;
    control.hidden = !editable;
  }
}
function tell(text, bad = false) {
  el('edit-state').textContent = text;
  el('edit-state').className = bad ? 'bad' : '';
}
async function editorState() {
  try {
    return await load('edit');
  } catch {
    return { enabled: false };
  }
}
/** Wait for the editor. The collection in use stays available until the new one is ready. */
async function follow(done) {
  const began = Date.now();
  for (;;) {
    const state = await editorState();
    if (!state.enabled) {
      showEditor(state);
      return tell('The editor service stopped answering. Reload the page to see the result.', true);
    }
    if (state.status !== 'working') {
      if (state.error) {
        showEditor(state);
        return tell(message(new Error(state.error)), true);
      }
      await whenChanged();
      showEditor(state);
      return tell(done);
    }
    showEditor(state);
    tell(
      'Rebuilding the collection and checking it… ' + Math.round((Date.now() - began) / 1000) + ' s'
    );
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}
async function change(edit, done) {
  if (working) return;
  token ||=
    (await dialog(
      'Local service token',
      'Changes need the token of this lab. Show it in a terminal with: make evidence-token',
      'Continue',
      'Local service token'
    )) ?? '';
  if (!token) return;
  try {
    const response = await fetch('/evidence/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ edit }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail);
    await follow(done);
  } catch (error) {
    if (error.message === 'UNAUTHORIZED') token = '';
    tell(message(error), true);
  }
}
export async function watchEditor(changed) {
  whenChanged = changed;
  const state = await editorState();
  showEditor(state);
  if (state.status === 'working') follow('The collection is ready.');
}
el('add-paper').onsubmit = (event) => {
  event.preventDefault();
  const number = el('paper-number').value.trim().replace(/^pmc/i, '');
  const quality = Number(el('paper-quality').value);
  change(
    { action: 'add_paper', number, quality },
    'PMC' + number + ' was added. Open it to add its first relation.'
  );
};
el('restore').onclick = async () => {
  if (
    await dialog(
      'Restore the original collection?',
      'All papers and relations that were added here are taken out, and everything removed here comes back.',
      'Restore'
    )
  )
    change({ action: 'restore' }, 'The original collection is back.');
};
function editButton(text, action, style = 'quiet') {
  const part = button(text, action, style + ' edit');
  part.hidden = !editable;
  part.disabled = working;
  return part;
}

// ---------------------------------------------------------------- Data

let group = 0;
let opened = '';

export function showData() {
  const { sources, assertions } = lab.library;
  const list = (name) => () => {
    group = name;
    el('data-filter').value = '';
    listData();
  };
  segments(
    el('data-groups'),
    [
      ['Papers ' + Object.keys(sources).length, list(0)],
      ['Relations ' + assertions.length, list(1), !assertions.length],
    ],
    group
  );
}
function listData() {
  const { sources, assertions } = lab.library;
  const find = el('data-filter').value.trim().toLowerCase();
  const pane = el('data-reader');
  const entries = group
    ? assertions.map((item) => [
        item.id,
        words(item.slot.subject) + ' → ' + words(item.slot.predicate),
        null,
        item.passage,
        shortSource(withSource(item)),
        () => readRelation(item),
      ])
    : Object.entries(sources).map(([id, source]) => {
        const about = reference(source);
        const count = relationsOf(id).length;
        return [
          id,
          about.authors,
          ['Quality ' + source.quality.toFixed(2), 'plain'],
          about.title,
          source.passages + ' passages · ' + count + (count === 1 ? ' relation' : ' relations'),
          () => readPaper(id, source),
        ];
      });
  const found = entries.filter((entry) =>
    [entry[0], entry[1], entry[3], entry[4]].join(' ').toLowerCase().includes(find)
  );
  if (!found.length) {
    el('data-list').replaceChildren(node('p', 'Nothing matches this filter.'));
    return pane.replaceChildren();
  }
  fill(
    el('data-list'),
    found.map(([id, title, tag, text, source, read]) =>
      hit(
        title,
        tag,
        text,
        source,
        () => {
          opened = id;
          return read();
        },
        pane
      )
    ),
    Math.max(
      0,
      found.findIndex(([id]) => id === opened)
    )
  );
}
el('data-filter').oninput = listData;

function readRelation(item) {
  return [
    ...readPassage(withSource(item), words(item.slot.predicate)),
    editButton('Remove relation', async () => {
      if (
        await dialog(
          'Remove this relation?',
          'The passage stays searchable. Only its link in the graph is removed.',
          'Remove'
        )
      )
        change(
          { action: 'remove_relation', passage_id: item.id },
          'The relation was removed. Restore original brings it back.'
        );
    }),
  ];
}
function readPaper(id, source) {
  const about = reference(source);
  const link = node('a', 'Open article');
  link.href = about.doi ?? 'https://pmc.ncbi.nlm.nih.gov/articles/' + id.toUpperCase() + '/';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const where = node(
    'p',
    about.authors + ' · ' + id.toUpperCase() + ' · ' + source.license + ' · '
  );
  where.className = 'small';
  where.append(link);

  const quality = document.createElement('input');
  Object.assign(quality, { type: 'number', min: 0, max: 1, step: 0.05, value: source.quality });
  quality.setAttribute('aria-label', 'Quality of this paper, from 0 to 1');
  quality.className = 'edit';
  quality.hidden = !editable;
  quality.disabled = working;
  const actions = node('div', '', 'actions tools');
  actions.append(
    node('span', 'Quality ' + source.quality.toFixed(2), 'tag'),
    quality,
    editButton('Save quality', () => {
      if (!quality.value || !quality.reportValidity()) return;
      change(
        { action: 'set_quality', source_id: id, quality: Number(quality.value) },
        'The quality was saved. New calculations use it.'
      );
    }),
    editButton('Remove paper', async () => {
      if (
        await dialog(
          'Remove ' + about.authors + '?',
          'Its ' + source.passages + ' passages and its relations leave the search and the graph.',
          'Remove'
        )
      )
        change(
          { action: 'remove_paper', source_id: id },
          'The paper was removed. Add its number again or restore the original to bring it back.'
        );
    })
  );
  const passages = node('div', '', 'list');
  passages.append(node('p', 'Loading the passages…'));
  load('library/' + id).then(
    (rows) => {
      const related = new Map(relationsOf(id).map((item) => [item.id, item]));
      rows.sort((a, b) => natural(a.anchor, b.anchor));
      // Passages with a relation first: they are the ones the graph uses.
      rows.sort((a, b) => related.has(b.id) - related.has(a.id));
      passages.replaceChildren(
        ...rows.map((part) => {
          const box = node('article', '', 'well');
          const relation = related.get(part.id);
          const text = node('p', part.passage);
          text.lang = 'en';
          if (relation) box.append(graphPath(relation));
          box.append(text, row(node('small', part.anchor)));
          if (!relation)
            box.lastChild.append(
              editButton('Add relation', () => box.append(relationForm(part, box)), 'quiet slim')
            );
          return box;
        })
      );
    },
    (error) => passages.replaceChildren(node('p', message(error)))
  );
  return [node('h2', about.title), where, actions, passages];
}

const slug = (text) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
/** Sentences with their offsets, counted in characters as the service counts them. */
function sentences(text) {
  const found = [];
  let start = 0;
  for (const part of text.split(/(?<=[.?!]) +/)) {
    const at = text.indexOf(part, start);
    start = at + part.length;
    const from = Array.from(text.slice(0, at)).length;
    found.push({ text: part, span: [from, from + Array.from(part).length] });
  }
  return found;
}
let forms = 0;
function relationForm(part, box) {
  box.querySelector('form')?.remove();
  const form = node('form', '', 'relation');
  const id = 'relation-' + ++forms;
  const inputs = {};
  function field(name, label, control, hint) {
    const holder = node('div', '', 'field');
    const title = node('label', label);
    control.id = title.htmlFor = id + '-' + name;
    inputs[name] = control;
    holder.append(title, control);
    if (hint) holder.append(node('small', hint));
    form.append(holder);
  }
  function text(options, required = true) {
    const input = document.createElement('input');
    input.required = required;
    input.maxLength = 80;
    if (options) {
      const list = document.createElement('datalist');
      list.id = id + '-' + forms + '-' + form.children.length;
      list.append(...Object.keys(options).map((key) => new Option(words(key), words(key))));
      form.append(list);
      input.setAttribute('list', list.id);
    }
    return input;
  }
  function choice(options) {
    const select = document.createElement('select');
    select.append(...options.map(([value, label]) => new Option(label, value)));
    return select;
  }
  const parts = sentences(part.passage);
  field('subject', 'Topic', text(lab.library.subjects), 'Choose one or type a new one in English.');
  field(
    'predicate',
    'Relation',
    text(lab.library.predicates),
    'For example: staining, definition.'
  );
  field(
    'object',
    'What it says',
    text(),
    'A short name in English. Use the same name in papers that say the same.'
  );
  field(
    'names',
    'Search words for a new topic',
    text(null, false),
    'Separate with commas. Persian words help Persian questions.'
  );
  field('statement', 'Sentence that says it', choice(parts.map((item, i) => [i, item.text])));
  field(
    'polarity',
    'The paper',
    choice([
      ['positive', 'states this'],
      ['negative', 'denies this'],
    ])
  );
  field(
    'modality',
    'Strength',
    choice([
      ['descriptive', 'describes'],
      ['conditional', 'may / in some cases'],
      ['strong', 'recommends'],
    ])
  );
  field(
    'population',
    'Patients',
    choice([
      ['unspecified', 'not stated'],
      ['adult', 'adults'],
      ['child', 'children'],
    ])
  );
  field(
    'dentition',
    'Teeth',
    choice([
      ['unspecified', 'not stated'],
      ['primary', 'primary'],
      ['permanent', 'permanent'],
    ])
  );
  const save = button('Save relation', null, 'main edit');
  save.type = 'submit';
  const actions = node('div', '', 'actions');
  actions.append(
    button('Cancel', () => form.remove(), 'quiet'),
    save
  );
  form.append(actions);
  form.onsubmit = (event) => {
    event.preventDefault();
    const [subject, predicate, object] = ['subject', 'predicate', 'object'].map((name) =>
      slug(inputs[name].value)
    );
    for (const [name, value] of Object.entries({ subject, predicate, object })) {
      inputs[name].setCustomValidity(value ? '' : 'Use English letters or numbers.');
      if (!inputs[name].reportValidity()) return;
    }
    const others = inputs.names.value
      .split(/[,،]/)
      .map((name) => name.trim())
      .filter(Boolean);
    change(
      {
        action: 'add_relation',
        passage_id: part.id,
        statement: parts[inputs.statement.value].span,
        slot: {
          subject,
          predicate,
          population: inputs.population.value,
          dentition: inputs.dentition.value,
          qualifier: 'none',
        },
        object_id: object,
        polarity: inputs.polarity.value,
        modality: inputs.modality.value,
        subject_names: [...new Set([inputs.subject.value.trim(), ...others])].slice(0, 12),
        predicate_names: [inputs.predicate.value.trim()],
      },
      'The relation was added. See it under Relationships.'
    );
  };
  for (const name of ['subject', 'predicate', 'object'])
    inputs[name].oninput = () => inputs[name].setCustomValidity('');
  queueMicrotask(() => inputs.subject.focus());
  return form;
}

// ---------------------------------------------------------------- Relationships

let topic = '';

function shape(name, attributes, text) {
  const part = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) part.setAttribute(key, value);
  if (text !== undefined) part.textContent = text;
  return part;
}
export function showRelations() {
  const { subjects, assertions } = lab.library;
  const pane = el('topic-reader');
  const used = Object.keys(subjects)
    .map((key) => [key, assertions.filter((item) => item.slot.subject === key)])
    .filter(([, items]) => items.length)
    .sort((a, b) => b[1].length - a[1].length || natural(a[0], b[0]));
  const keys = ['', ...used.map(([key]) => key)];
  fill(
    el('topic-list'),
    [
      hit(
        'Whole map',
        null,
        '',
        used.length + ' topics · ' + assertions.length + ' relations',
        () => readMap(used),
        pane
      ),
      ...used.map(([key, items]) => {
        const papers = new Set(items.map((item) => item.source_id)).size;
        return hit(
          words(key),
          papers > 1 && [papers + ' papers', ''],
          '',
          items.length + (items.length === 1 ? ' relation' : ' relations'),
          () => readTopic(key, items),
          pane
        );
      }),
    ],
    Math.max(0, keys.indexOf(topic))
  );
}
function openTopic(key) {
  topic = key;
  showRelations();
}
/** Topics and papers settle where their links pull them. The same data gives the same picture. */
function place(nodes, links, width, height) {
  nodes.forEach((item, i) => {
    const angle = i * 2.4;
    const far = 14 * Math.sqrt(i + 1);
    item.x = width / 2 + far * Math.cos(angle) * 2;
    item.y = height / 2 + far * Math.sin(angle);
  });
  for (let round = 0; round < 420; round++) {
    const heat = 1 - round / 420;
    for (const item of nodes) {
      item.dx = (width / 2 - item.x) * 0.012;
      item.dy = (height / 2 - item.y) * 0.03;
    }
    for (let i = 0; i < nodes.length; i++)
      for (let j = 0; j < i; j++) {
        const [a, b] = [nodes[i], nodes[j]];
        const x = (a.x - b.x) / 1.9;
        const y = a.y - b.y || 0.1;
        const force = 1500 / (x * x + y * y + 20);
        const size = Math.hypot(x, y);
        a.dx += (x / size) * force;
        b.dx -= (x / size) * force;
        a.dy += (y / size) * force;
        b.dy -= (y / size) * force;
      }
    for (const { from, to } of links) {
      const x = to.x - from.x;
      const y = to.y - from.y;
      from.dx += x * 0.06;
      to.dx -= x * 0.06;
      from.dy += y * 0.06;
      to.dy -= y * 0.06;
    }
    for (const item of nodes) {
      item.x = Math.min(
        width - 70,
        Math.max(70, item.x + Math.max(-14, Math.min(14, item.dx)) * heat)
      );
      item.y = Math.min(
        height - 22,
        Math.max(18, item.y + Math.max(-14, Math.min(14, item.dy)) * heat)
      );
    }
  }
  // Use the whole picture.
  for (const [axis, from, to] of [
    ['x', 75, width - 75],
    ['y', 20, height - 32],
  ]) {
    const values = nodes.map((item) => item[axis]);
    const [least, most] = [Math.min(...values), Math.max(...values)];
    for (const item of nodes)
      item[axis] =
        most > least
          ? from + ((item[axis] - least) / (most - least)) * (to - from)
          : (from + to) / 2;
  }
}
function readMap(used) {
  topic = '';
  const [width, height] = [900, 540];
  const topics = used.map(([key]) => ({ key, name: words(key), kind: 'topic' }));
  const papers = [...new Set(used.flatMap(([, items]) => items.map((item) => item.source_id)))].map(
    (key) => ({ key, name: shortSource(lab.library.sources[key]), kind: 'paper' })
  );
  const links = used.flatMap(([key, items]) =>
    papers
      .map((paper) => ({
        from: topics.find((item) => item.key === key),
        to: paper,
        count: items.filter((item) => item.source_id === paper.key).length,
      }))
      .filter((link) => link.count)
  );
  place([...papers, ...topics], links, width, height);
  const picture = shape('svg', { viewBox: `0 0 ${width} ${height}`, class: 'map', role: 'group' });
  picture.setAttribute('aria-label', 'Topics and the papers they come from');
  for (const { from, to, count } of links)
    picture.append(
      shape('line', { x1: from.x, y1: from.y, x2: to.x, y2: to.y, 'stroke-width': 1 + count * 0.8 })
    );
  for (const item of [...papers, ...topics]) {
    const spot = shape('g', { class: item.kind, tabindex: 0, role: 'button' });
    const open = () => {
      if (item.kind === 'topic') return openTopic(item.key);
      group = 0;
      opened = item.key;
      el('menu-data').click();
    };
    spot.onclick = open;
    spot.onkeydown = (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      open();
    };
    spot.append(
      item.kind === 'topic'
        ? shape('circle', { cx: item.x, cy: item.y, r: 8 })
        : shape('rect', { x: item.x - 6, y: item.y - 6, width: 12, height: 12, rx: 3 }),
      shape('text', { x: item.x, y: item.y + 21, 'text-anchor': 'middle' }, item.name)
    );
    picture.append(spot);
  }
  const legend = node('div', '', 'facts');
  legend.append(
    node('span', '● Topic', 'tag'),
    node('span', '■ Paper', 'tag plain'),
    node(
      'small',
      'A thicker line means more relations. Choose a topic to see what each paper says.'
    )
  );
  return [legend, picture];
}
/** One topic: its relations, what each one says and the papers behind it, joined by lines. */
function readTopic(key, items) {
  topic = key;
  const ordered = [...items].sort(
    (a, b) => natural(a.slot.predicate, b.slot.predicate) || natural(a.object_id, b.object_id)
  );
  const groups = [];
  for (const item of ordered) {
    const same = groups.find(
      (one) => one.predicate === item.slot.predicate && one.object === item.object_id
    );
    if (same) same.items.push(item);
    else groups.push({ predicate: item.slot.predicate, object: item.object_id, items: [item] });
  }
  const [width, step] = [900, 46];
  const height = Math.max(150, ordered.length * step + 34);
  const picture = shape('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'map topic-map',
    role: 'group',
  });
  picture.setAttribute('aria-label', 'Relations of ' + words(key));
  const passage = node('div', '', 'list');
  const middle = (height + 24) / 2;
  const curve = (x1, y1, x2, y2) =>
    shape('path', { d: `M${x1} ${y1}C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}` });
  const box = (x, y, wide, text, style) => {
    const spot = shape('g', { class: style });
    spot.append(
      shape('rect', { x, y: y - 16, width: wide, height: 32, rx: 16 }),
      shape('text', { x: x + wide / 2, y: y + 5, 'text-anchor': 'middle' }, text)
    );
    return spot;
  };
  for (const [x, label] of [
    [90, 'Topic'],
    [320, 'Relation'],
    [540, 'What it says'],
    [780, 'Paper'],
  ])
    picture.append(shape('text', { x, y: 14, 'text-anchor': 'middle', class: 'head' }, label));
  let line = 0;
  const spots = [];
  for (const { predicate, object, items: parts } of groups) {
    const y = 46 + (line + (parts.length - 1) / 2) * step;
    picture.append(curve(180, middle, 235, y), curve(405, y, 435, y));
    picture.append(box(235, y, 170, words(predicate), 'relation'));
    // The value often repeats the topic: show only what is new.
    const value = words(object).replace(new RegExp('^' + words(key) + ' '), '');
    picture.append(box(435, y, 210, value, 'value'));
    for (const item of parts) {
      const at = 46 + line++ * step;
      picture.append(curve(645, y, 680, at));
      const spot = box(680, at, 200, shortSource(withSource(item)), 'paper');
      spot.setAttribute('tabindex', 0);
      spot.setAttribute('role', 'button');
      spot.onclick = () => {
        for (const other of spots) other.classList.toggle('on', other === spot);
        passage.replaceChildren(...readPassage(withSource(item), words(predicate)));
      };
      spot.onkeydown = (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        spot.onclick();
      };
      spots.push(spot);
      picture.append(spot);
    }
  }
  picture.append(box(10, middle, 170, words(key), 'topic'));
  spots[0].onclick();
  const names = facts(...lab.library.subjects[key].map((name) => name));
  names.prepend(node('small', 'Found by the words'));
  return [
    row(
      node('h2', words(key)),
      button('Whole map', () => openTopic(''), 'quiet')
    ),
    names,
    picture,
    passage,
  ];
}
