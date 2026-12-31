'use strict';
// The method of the thesis: the workflow, the two calculations as trees and the experiments.
// Every number comes from the service. Nothing here has its own version of a formula's inputs.

import {
  button,
  covers,
  el,
  facts,
  fill,
  hit,
  lab,
  load,
  message,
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
  shortSource,
  words,
} from './ui.js';

const ARMS = ['L', 'T', 'A', 'B', 'C', 'D'];
const N1 = 'Novelty 1';
const N2 = 'Novelty 2';

// ---------------------------------------------------------------- Workflow

const flow = [
  {
    name: 'Before a question: build the library',
    steps: [
      [
        'Papers',
        'Open-access papers with the CC BY 4.0 licence are downloaded from PubMed Central. The identity, the licence and the text of each paper are checked.',
        'PubMed Central number',
        'Paper text',
        'PubMed Central · Python',
        'data',
      ],
      [
        'Passages',
        'Each paper is cut at sentence ends into short passages. Every passage keeps its exact place in the paper, so a citation can be checked.',
        'Paper text',
        'Passages',
        'PostgreSQL',
        'data',
      ],
      [
        'Vectors',
        'Each passage becomes a list of 384 numbers that stands for its meaning. A question can then find passages that use other words.',
        'Passages',
        '384 numbers each',
        'multilingual E5 · pgvector',
        'papers',
      ],
      [
        'Relations',
        'A person marks what a passage says: topic, relation, value and patient group. These relations form the knowledge graph.',
        'Passages',
        'Topic → relation → value',
        'Neo4j',
        'relations',
      ],
      [
        'Compared pairs',
        'Statements about the same point are compared in both directions. This is prepared once, before any question.',
        'Two statements',
        'Agree, conflict or unclear',
        'DeBERTa · Rules',
        'experiments',
      ],
    ],
  },
  {
    name: 'For each question',
    steps: [
      [
        '1 Ask',
        'A question in English, typed or spoken. Speech becomes text first, and the person checks it.',
        'Typed text or speech',
        'Question',
        'Web page · Deepgram',
        'live',
        'LTABCD',
      ],
      [
        '2 Understand',
        'A language model names the topic, the relation and the patient group that the question needs. Questions about one patient, or outside dentistry, are refused in all six versions.',
        'Question',
        'Required relations',
        'Language model',
        'live',
        'LTABCD',
      ],
      [
        '3 Search text',
        'Keyword search and meaning search each rank the passages. Their ranks are joined into one score.',
        'Question',
        'Up to 30 passages',
        'PostgreSQL · pgvector',
        'papers',
        'TABCD',
      ],
      [
        '4 Search graph',
        'The graph gives every relation that matches the question exactly, also when the text search ranked it low. These passages are added to the text results.',
        'Required relations',
        'Text results and linked passages',
        'Neo4j',
        'relations',
        'ABCD',
      ],
      [
        '5 Find conflicts',
        'The evidence found is checked in pairs: do two papers say opposite things about the same point?',
        'Linked passages',
        'Conflicts',
        'Rules · DeBERTa',
        'calculation',
        'BCD',
        N1,
      ],
      [
        '6 Select evidence',
        'Each passage gets a score from relevance, agreement, quality and conflict. Weak or disputed passages are left out. Each required relation keeps its best passage.',
        'Passages and conflicts',
        'At most 6 passages',
        'Python',
        'calculation',
        'BD',
        N1,
      ],
      [
        '7 Decide',
        'Four values are averaged into a confidence. It decides between a direct answer, a careful answer and no answer. An open conflict, or a question that fits no relation, always stops the answer.',
        'Selected passages',
        'direct, qualified or abstain',
        'Python',
        'calculation',
        'CD',
        N2,
      ],
      [
        '8 Answer',
        'The language model writes short English claims from the selected passages only. Each claim must cite a passage that was really selected.',
        'Selected passages',
        'Answer with citations',
        'Language model · Python',
        'live',
        'LTABCD',
      ],
    ],
  },
  {
    name: 'Afterwards: measure',
    steps: [
      [
        'Six configurations',
        'The same question runs through six versions of the system. The only difference is which steps are on, so the effect of each novelty can be seen.',
        'Test questions',
        'Six answers',
        'Python',
        'experiments',
      ],
      [
        'Dentists rate',
        'Dentists rate the answers without knowing which version wrote them. This has not been done yet.',
        'Answers',
        'Ratings',
        'Review forms',
        'experiments',
      ],
      [
        'Measure hallucination',
        'The ratings become the metrics of the thesis, with intervals and a test of the hallucination rate. This waits for the ratings.',
        'Ratings',
        'Results',
        'Python',
        'experiments',
      ],
    ],
  },
];
let chosenStep = '7 Decide';

export function showWorkflow() {
  draw = null;
  if (!el('flow-arms').children.length) {
    segments(
      el('flow-arms'),
      ARMS.map((arm, i) => [arm + ' ' + names[i], () => drawFlow(arm)]),
      5
    );
    [...el('flow-arms').children].forEach((tab, i) => {
      tab.textContent = ARMS[i];
      tab.title = names[i];
      tab.setAttribute('aria-label', ARMS[i] + ', ' + names[i]);
    });
  } else drawFlow();
}
let flowArm = 'D';
function drawFlow(arm = flowArm) {
  flowArm = arm;
  el('flow-name').textContent = 'Steps of ' + arm + ' · ' + names[ARMS.indexOf(arm)];
  const { library } = lab;
  const counts = library
    ? {
        Papers: Object.keys(library.sources).length,
        Passages: Object.values(library.sources).reduce((sum, item) => sum + item.passages, 0),
        Relations: library.assertions.length,
        'Compared pairs': library.pairs.length,
      }
    : {};
  el('flow').replaceChildren(
    ...flow.map(({ name, steps }) => {
      const part = node('section', '');
      const line = node('ol', '', 'flow');
      for (const step of steps) {
        const [title, , , , , , arms, novelty] = step;
        const off = arms && !arms.includes(arm);
        const box = button('', () => {
          chosenStep = title;
          drawFlow();
        });
        box.className = 'step' + (novelty ? ' novel' : '') + (off ? ' off' : '');
        if (title === chosenStep) box.setAttribute('aria-current', 'true');
        box.append(node('strong', title));
        if (counts[title] != null) box.append(node('span', counts[title], 'number'));
        box.append(node('small', off ? 'not in ' + arm : (novelty ?? step[4].split(' · ')[0])));
        const entry = node('li', '');
        entry.append(box);
        line.append(entry);
      }
      part.append(node('h3', name), line);
      return part;
    })
  );
  const steps = flow.flatMap((part) => part.steps);
  const [title, text, input, output, tools, target, arms, novelty] = steps.find(
    ([name]) => name === chosenStep
  );
  const heading = row(node('h2', title));
  if (novelty) heading.append(node('span', novelty + ' of the thesis', 'tag wait'));
  const inOut = node('div', '', 'path');
  inOut.append(
    node('span', input, 'name'),
    node('span', '→', 'link'),
    node('span', title.replace(/^\d /, ''), 'name now'),
    node('span', '→', 'link'),
    node('span', output, 'name')
  );
  const more = facts('Built with ' + tools, arms && 'Used in ' + [...arms].join(', '));
  const menu = el('menu-' + target);
  if (!menu.hidden) more.append(button('Open ' + menu.title, () => menu.click(), 'quiet slim'));
  el('flow-detail').replaceChildren(heading, node('p', text), inOut, more);
}

// ---------------------------------------------------------------- One question, calculated

const FICTIONAL = 'fictional';
/** The last entry is the topic that the collection must have a relation about. */
const samples = [
  ['Possible conflict', 'Which chart does the Cariogram use?', 'cariogram'],
  ['Enough evidence', 'What is the number of risk factors in the Cariogram?', 'cariogram'],
  ['Unclear pair', 'What is the definition of gingivitis?', 'gingivitis'],
  ['Limited evidence', 'Is a cavity liner recommended in deep caries?', 'cavity_liner'],
  ['Unclear pair', 'Is pulpotomy recommended?', 'pulpotomy'],
  ['Fictional case', FICTIONAL],
];
const usable = () =>
  samples.filter(([, question, topic]) => question === FICTIONAL || covers(topic));
let run = null;
let running = null;
/** Draws the result in the view that is open now. Null where no calculation is shown. */
let draw = null;

/** The stored fictional case in the same form as a calculation on the real papers. */
async function fictional() {
  const [demo, constants] = await Promise.all([load('demo'), load('method')]);
  const full = demo.results[5];
  return {
    question: demo.question,
    fictional: true,
    constants,
    slots: full.analysis.slots,
    matched_slots: full.analysis.slots.length,
    ranks: {},
    sources: full.sources,
    arms: demo.results.map((item) => ({ ...item, tier: item.policy_tier })),
  };
}
async function calculate(question) {
  const job = {};
  running = job;
  el('calc-run').disabled = true;
  say('Calculating…');
  try {
    const result = question === FICTIONAL ? await fictional() : await load('explain', question);
    if (running !== job) return;
    run = { ...result, version: lab.library?.version };
    el('calc-question').value = result.question;
    if (!draw) return;
    say(
      result.matched_slots > result.slots.length
        ? `${result.matched_slots} relations fit this question. The ${result.slots.length} best ones are used. Name a relation to be more exact.`
        : result.slots.length
          ? ''
          : 'No relation fits this question. A and B use only the text passages. C and D decline.'
    );
    draw();
  } catch (error) {
    if (running === job && draw) say(message(error), true);
  } finally {
    if (running === job) {
      running = null;
      el('calc-run').disabled = false;
    }
  }
}
/** Show the form and make sure there is a calculation on the present collection. */
function withRun(redraw) {
  draw = redraw;
  el('calc-form').hidden = false;
  el('calc-form').onsubmit = (event) => {
    event.preventDefault();
    const question = el('calc-question').value.trim();
    if (run?.fictional && question === run.question) return redraw();
    if (!lab.library)
      return say('Only the fictional case works without the paper collection.', true);
    if (question) calculate(question);
  };
  el('calc-samples').replaceChildren(
    ...usable().map(([name, question]) => button(name, () => calculate(question), 'quiet slim'))
  );
  if (running) return say('Calculating…');
  if (run && (run.fictional || run.version === lab.library?.version)) {
    el('calc-question').value = run.question;
    return redraw();
  }
  calculate(run?.question ?? usable()[0][1]);
}

const fixed = (value, digits = 3) => value.toFixed(digits);
const tierTone = { direct: 'good', qualified: '', abstain: 'wait', unrestricted: 'plain' };
const tierName = (tier) => (tier === 'unrestricted' ? 'Policy off' : tier);

let novelty = 0;
let chosen = '';

export function showCalculation() {
  withRun(drawCalculation);
}
function drawCalculation() {
  const full = run.arms[5];
  const kept = full.candidates.filter((item) => item.disposition === 'selected');
  el('calc-count').textContent = kept.length + ' of ' + full.candidates.length + ' selected';
  const pane = el('calc-tree');
  const show = (index) => () => {
    novelty = index;
    drawTree();
  };
  const entries = full.candidates.map((item) => {
    const { evidence } = item;
    const entry = button(
      '',
      () => {
        chosen = evidence.id;
        for (const other of entries) other.removeAttribute('aria-current');
        entry.setAttribute('aria-current', 'true');
        if (novelty === 0) drawTree();
        else el('calc-tabs').firstElementChild.click();
        if (!matchMedia('(min-width: 64rem)').matches) pane.focus();
      },
      'hit'
    );
    const isKept = item.disposition === 'selected';
    const title = node('span', '', 'row');
    title.append(
      node('strong', fixed(item.selection_score)),
      node('span', isKept ? 'Selected' : 'Excluded', 'tag ' + (isKept ? 'good' : 'plain'))
    );
    entry.append(
      title,
      node('span', evidence.passage, 'text'),
      node('small', shortSource(run.sources[evidence.source_id]))
    );
    if (evidence.id === chosen) entry.setAttribute('aria-current', 'true');
    return entry;
  });
  if (!full.candidates.some((item) => item.evidence.id === chosen)) {
    // Start with a passage in conflict, if there is one: it shows the whole calculation.
    const first = Math.max(
      0,
      full.candidates.findIndex((item) => item.contradiction)
    );
    chosen = full.candidates[first]?.evidence.id;
    entries[first]?.setAttribute('aria-current', 'true');
  }
  el('calc-list').replaceChildren(...entries);
  segments(
    el('calc-tabs'),
    [
      [N1 + ' · Select evidence', show(0)],
      [N2 + ' · Confidence', show(1)],
    ],
    novelty
  );
}
/** A box of a tree. `weight` is how its value enters the box above. */
function leaf({ title, value, weight, text, tone = '', action }, ...children) {
  const entry = node('li', '');
  const box = action ? button('', action) : node('div', '');
  box.className = 'leaf ' + tone;
  if (weight) box.append(node('span', weight, 'weight'));
  box.append(node('span', title, 'title'), node('strong', value));
  if (text) box.append(node('small', text));
  entry.append(box);
  if (children.length) {
    const list = node('ul', '');
    list.append(...children);
    entry.append(list);
  }
  return entry;
}
function drawTree() {
  const tree = node('ul', '', 'tree');
  const full = run.arms[5];
  const parts = novelty === 0 ? selectionTree(full) : confidenceTree(full);
  tree.append(parts.root);
  el('calc-tree').replaceChildren(...parts.before, tree, ...parts.after);
  el('calc-tree').scrollLeft = 0;
}
function selectionTree(full) {
  const item = full.candidates.find((one) => one.evidence.id === chosen);
  if (!item)
    return { before: [node('p', 'No evidence was found.')], root: node('li', ''), after: [] };
  const { weights, graph_text, graph_match, min_selection, nli_threshold } = run.constants;
  const { evidence } = item;
  const rank = run.ranks[evidence.id];
  const inGraph = Boolean(evidence.slot);
  const fused = inGraph ? (item.relevance - graph_match) / graph_text : item.relevance;
  const share = '× ' + (inGraph ? graph_text : 1);
  const pairs = full.pairs.filter(
    (pair) => pair.left === evidence.id || pair.right === evidence.id
  );
  const rule = pairs.filter((pair) => pair.reason === 'opposite_polarity').length;
  const model = pairs
    .filter((pair) => pair.inference)
    .map((pair) =>
      Math.min(pair.inference.forward.contradiction, pair.inference.reverse.contradiction)
    );
  const strongest = model.length ? Math.max(...model) : null;
  const ranked = (name, place) =>
    leaf({
      title: name,
      value: place ? 'Rank ' + place : 'Not found',
      text: place ? `6 ÷ (5 + ${place}) = ${fixed(6 / (5 + place))}` : 'counts as 0',
      weight: '÷ 2',
      tone: 'base',
    });
  const search = rank
    ? leaf(
        {
          title: 'Text search',
          value: fixed(fused),
          weight: share,
          text: 'both ranks joined',
          tone: 'base',
        },
        ranked('Keywords', rank.keyword),
        ranked('Meaning (E5)', rank.vector)
      )
    : leaf({
        title: 'Text search',
        value: fixed(Math.max(0, fused)),
        weight: share,
        text: run.fictional ? 'shared words' : 'not in the best 30',
        tone: 'base',
      });
  const isKept = item.disposition === 'selected';
  const sum = [
    [weights.relevance, item.relevance, '+'],
    [weights.corroboration, item.corroboration, '+'],
    [weights.quality, item.quality, '+'],
    [weights.conflict, item.contradiction, '−'],
  ];
  const formula =
    sum.map(([w, v, sign], i) => `${i ? ` ${sign} ` : ''}${w.toFixed(2)} × ${fixed(v)}`).join('') +
    ` = ${fixed(item.selection_score)}`;
  const limit = isKept
    ? `at least ${min_selection.toFixed(2)}, so it is selected`
    : item.disposition === 'context_full'
      ? `${run.constants.max_context} better passages were found, so it is excluded`
      : `below ${min_selection.toFixed(2)}, so it is excluded`;
  const root = leaf(
    {
      title: 'Selection score',
      value: fixed(item.selection_score),
      text: isKept ? 'Selected' : 'Excluded',
      tone: isKept ? 'yes' : 'no',
    },
    leaf(
      {
        title: 'Relevance',
        value: fixed(item.relevance),
        weight: '+ ' + weights.relevance.toFixed(2),
        text: 'fits the question',
      },
      search,
      leaf({
        title: 'Graph match',
        value: inGraph ? fixed(graph_match, 1) : 'None',
        weight: '+',
        text: inGraph ? 'same relation' : 'text passage only',
        tone: 'base',
      })
    ),
    leaf({
      title: 'Agreement',
      value: fixed(item.corroboration),
      weight: '+ ' + weights.corroboration.toFixed(2),
      text: agreeing(item, full.pairs) + ' other papers ÷ 2',
      tone: 'new',
    }),
    leaf({
      title: 'Quality',
      value: fixed(item.quality),
      weight: '+ ' + weights.quality.toFixed(2),
      text: 'set per paper',
    }),
    leaf(
      {
        title: 'Conflict',
        value: item.contradiction ? 'Yes (1)' : 'No (0)',
        weight: '− ' + weights.conflict.toFixed(2),
        text: 'with another paper',
        tone: item.contradiction ? 'new no' : 'new',
      },
      leaf({
        title: 'Graph rule',
        value: rule ? 'Opposite' : 'None',
        text: 'states / denies',
        weight: 'or',
        tone: 'new',
      }),
      leaf({
        title: 'DeBERTa',
        value: strongest == null ? 'No pair' : fixed(strongest),
        text: 'needs ' + nli_threshold.toFixed(2) + ' both ways',
        weight: 'or',
        tone: 'new',
      })
    )
  );
  return {
    before: [
      result(formula, limit, isKept),
      node('p', 'Should this passage be used? Yellow is new in this thesis.', 'small'),
    ],
    root,
    after: [quoted(item)],
  };
}
function agreeing(item, pairs) {
  const found = new Set();
  const byId = new Map(run.arms[5].candidates.map((one) => [one.evidence.id, one.evidence]));
  for (const pair of pairs) {
    if (pair.label !== 'consistent') continue;
    const other =
      pair.left === item.evidence.id
        ? pair.right
        : pair.right === item.evidence.id
          ? pair.left
          : null;
    if (other) found.add(run.sources[byId.get(other).source_id].family);
  }
  found.delete(run.sources[item.evidence.source_id].family);
  return found.size;
}
function result(formula, meaning, good) {
  const line = node('p', '', 'result ' + (good ? 'yes' : 'no'));
  line.append(node('strong', formula), ' ' + meaning);
  return line;
}
function quoted(item) {
  const box = node('div', '', 'well');
  const text = node('p', item.evidence.passage);
  text.lang = 'en';
  box.append(
    text,
    node('small', shortSource(run.sources[item.evidence.source_id]) + ' · ' + item.evidence.anchor)
  );
  return box;
}
function confidenceTree(full) {
  const { confidence, tier, reason, candidates, pairs } = full;
  const { low, high } = run.constants;
  const total = run.slots.length;
  const kept = candidates.filter((item) => item.disposition === 'selected').length;
  const conflicts = pairs.filter((pair) => pair.label === 'contradictory').length;
  const unclear = pairs.filter((pair) => pair.reason === 'requires_review').length;
  const covered = Math.round(confidence.coverage * total);
  const both = Math.round(confidence.consistency * total);
  const proven = total > 0 && covered === total;
  const passed = !conflicts && !unclear && proven;
  const check = (title, ok, value, text) =>
    leaf({ title, value: (ok ? '✓ ' : '✕ ') + value, text, tone: ok ? 'new yes' : 'new no' });
  const quarter = (title, value, text, action) =>
    leaf({ title, value: fixed(value), weight: '÷ 4', text, action });
  const root = leaf(
    { title: 'Decision', value: tier, tone: tier === 'abstain' ? 'no' : 'yes' },
    leaf(
      {
        title: 'Safety checks',
        value: passed ? 'Passed' : 'Stopped',
        text: 'all three must pass',
        weight: 'first',
        tone: passed ? 'new yes' : 'new no',
      },
      check('Conflicts', !conflicts, conflicts, 'papers disagree'),
      check('Unclear pairs', !unclear, unclear, 'need a person'),
      check('Relations proven', proven, covered + ' of ' + total, 'undisputed')
    ),
    leaf(
      {
        title: 'Confidence',
        value: fixed(confidence.raw),
        text: 'average of four',
        weight: 'then',
        tone: 'new',
      },
      quarter('Coverage', confidence.coverage, `${covered} of ${total} relations`),
      quarter('Relevance', confidence.relevance, `of ${kept} passages`, () =>
        el('calc-tabs').firstElementChild.click()
      ),
      quarter('Consistency', confidence.consistency, `${both} of ${total} by 2+`),
      quarter('Quality', confidence.quality, 'of the papers')
    )
  );
  const formula =
    '(' +
    ['coverage', 'relevance', 'consistency', 'quality']
      .map((key) => fixed(confidence[key]))
      .join(' + ') +
    `) ÷ 4 = ${fixed(confidence.raw)}`;
  const scale = node('div', '', 'scale');
  scale.setAttribute('role', 'img');
  scale.setAttribute(
    'aria-label',
    `Confidence ${fixed(confidence.raw)}. Below ${low} abstain, from ${low} qualified, from ${high} direct.`
  );
  for (const [name, from, to] of [
    ['abstain', 0, low],
    ['qualified', low, high],
    ['direct', high, 1],
  ]) {
    const zone = node(
      'span',
      from ? `${name} from ${from.toFixed(2)}` : `${name} below ${to.toFixed(2)}`,
      'zone ' + name
    );
    zone.style.flexGrow = String(to - from);
    scale.append(zone);
  }
  const mark = node('i', '');
  mark.style.left = confidence.raw * 100 + '%';
  scale.append(mark);
  return {
    before: [
      result(formula, '· ' + (reasons[reason] ?? words(reason).toLowerCase()), tier !== 'abstain'),
      node(
        'p',
        'Is the evidence good enough to answer? The checks come first. Yellow is new in this thesis.',
        'small'
      ),
    ],
    root,
    after: [scale],
  };
}

// ---------------------------------------------------------------- Experiments

let experiment = 0;
let probes = null;

export function showExperiments() {
  segments(
    el('exp-tabs'),
    [
      ['Six configurations', tab(0, showArms)],
      ['Search test', tab(1, showProbes)],
      ['Conflict check', tab(2, showPairs)],
      ['Goal', tab(3, showHypotheses)],
    ],
    experiment
  );
}
function tab(index, show) {
  return () => {
    experiment = index;
    draw = null;
    el('calc-form').hidden = index !== 0;
    say('');
    show();
  };
}
function table(heads, rows) {
  const holder = node('div', '', 'table');
  const grid = document.createElement('table');
  const line = (cells, kind) => {
    const tr = document.createElement('tr');
    cells.forEach((cell, i) => {
      const td = document.createElement(kind === 'th' || i === 0 ? 'th' : 'td');
      if (kind === 'th') td.scope = 'col';
      else if (i === 0) td.scope = 'row';
      td.append(cell);
      tr.append(td);
    });
    return tr;
  };
  const head = document.createElement('thead');
  head.append(line(heads, 'th'));
  const body = document.createElement('tbody');
  body.append(...rows.map((cells) => line(cells, 'td')));
  grid.append(head, body);
  holder.append(grid);
  return holder;
}
const body = (...parts) => el('exp-body').replaceChildren(...parts);

function showArms() {
  body(node('p', 'Calculating…'));
  withRun(() => {
    const seen = (arm) => {
      const ids = new Set(
        arm.candidates
          .filter((item) => item.disposition === 'selected')
          .map((item) => item.evidence.id)
      );
      const inside = arm.pairs.filter(
        (pair) => pair.label === 'contradictory' && ids.has(pair.left) && ids.has(pair.right)
      );
      return { kept: ids.size, conflicts: inside.length };
    };
    const rows = run.arms.map((arm, i) => {
      const { kept, conflicts } = seen(arm);
      const compared = !['L', 'T'].includes(arm.arm) || (arm.arm === 'T' && run.fictional);
      return [
        arm.arm + ' · ' + names[i],
        { L: 'none', T: 'text' }[arm.arm] ??
          (arm.candidates.some((item) => item.evidence.slot) ? 'text and graph' : 'text only'),
        'BD'.includes(arm.arm) ? node('span', 'on', 'tag good') : 'off',
        'CD'.includes(arm.arm) ? node('span', 'on', 'tag good') : 'off',
        arm.arm === 'L' ? '–' : `${kept} of ${arm.candidates.length}`,
        compared ? String(conflicts) : arm.arm === 'L' ? '–' : 'not compared',
        arm.confidence ? fixed(arm.confidence.raw) : '–',
        node('span', tierName(arm.tier), 'tag ' + tierTone[arm.tier]),
      ];
    });
    const [a, b, d] = [run.arms[2], run.arms[3], run.arms[5]].map((arm) => ({
      ...arm,
      ...seen(arm),
    }));
    const notes = node('ul', '', 'notes');
    notes.append(
      node(
        'li',
        `${N1} (A → B): ${a.kept - b.kept} of ${a.kept} passages were left out. Conflicts in the evidence went from ${a.conflicts} to ${b.conflicts}.`
      ),
      node(
        'li',
        `${N2} (B → D): the system without it answers. With it the decision is “${d.tier}”. ${reasons[d.reason] ?? ''}`
      )
    );
    body(
      node(
        'p',
        'The same question in six versions of the system. Only the steps marked “on” differ.',
        'small'
      ),
      table(
        [
          'Configuration',
          'Search',
          N1,
          N2,
          'Passages used',
          'Conflicts among them',
          'Confidence',
          'Decision',
        ],
        rows
      ),
      notes,
      node(
        'p',
        'One question shows how the system works. It does not prove the thesis: that needs the test questions and the ratings of dentists.',
        'small'
      )
    );
  });
}
function showProbes() {
  const intro = node(
    'p',
    'Ten questions about the original 19 papers, each with the paper section that answers it. The test asks at which place the search finds that section.',
    'small'
  );
  const start = button(
    probes ? 'Run again' : 'Run the search test',
    async () => {
      start.disabled = true;
      say('Searching ten questions…');
      try {
        probes = await request('probe', 'POST');
        say('');
        if (experiment === 1) showProbes();
      } catch (error) {
        say(message(error), true);
        start.disabled = false;
      }
    },
    'main'
  );
  const top = row(intro, start);
  if (!probes) return body(top);
  const line = facts(`${probes.top_5} of ${probes.questions} found in the first five`);
  if (probes.snapshot !== lab.library.version)
    line.append(node('span', 'The collection changed since this run', 'tag wait'));
  body(
    top,
    line,
    table(
      ['Question', 'Expected section', 'Found at', ''],
      probes.rows.map(({ question, section, rank }) => {
        const text = node('span', question);
        return [
          text,
          'PMC' + section,
          rank ? 'Place ' + rank : 'Not found',
          node(
            'span',
            rank && rank <= 5 ? 'first five' : 'missed',
            'tag ' + (rank && rank <= 5 ? 'good' : 'wait')
          ),
        ];
      })
    ),
    node(
      'p',
      'The search was tuned on these questions, so this is a check of the software and not a result of the thesis.',
      'small'
    )
  );
}
function showPairs() {
  const { pairs, assertions, sources } = lab.library;
  const byId = new Map(
    assertions.map((item) => [item.id, { ...sources[item.source_id], ...item }])
  );
  const holder = node('div', '', 'split');
  const [list, reader] = [node('div', '', 'list'), node('div', '', 'reader')];
  reader.tabIndex = -1;
  holder.append(list, reader);
  body(
    node(
      'p',
      'Every pair of statements about the same point from different places, checked in both directions. A flag can be wrong: no dentist has judged these pairs yet.',
      'small'
    ),
    pairs.length ? holder : node('p', 'No two papers say something about the same point.')
  );
  fill(
    list,
    pairs.map((pair) => {
      const [a, b] = [byId.get(pair.left), byId.get(pair.right)];
      return hit(
        words(a.slot.subject) + ' → ' + words(a.slot.predicate),
        pairNames[pair.label],
        '',
        shortSource(a) + ' / ' + shortSource(b),
        () =>
          pair.inference
            ? readPair(pair, a, b)
            : [
                node(
                  'p',
                  'One paper states this and the other denies it. The rule found this without the model.'
                ),
                ...readPassage(a, 'A'),
                ...readPassage(b, 'B'),
              ],
        reader
      );
    })
  );
}
function showHypotheses() {
  const waiting = () => node('span', 'waits for ratings', 'tag wait');
  const line = (claim, compare) => [
    claim,
    compare,
    'Answers with an invented or wrong statement',
    waiting(),
  ];
  const ready = (name, state, tone, text) => [name, node('span', state, 'tag ' + tone), text];
  body(
    node(
      'p',
      'The one thing the thesis measures is how often an answer contains an invented or wrong statement. No dentist has rated answers yet, so there are no results to show.',
      'small'
    ),
    table(
      ['Claim', 'Compared', 'Measured by', 'Result'],
      [
        line('The full system invents less than a plain language model', 'D with L'),
        line('It invents less than ordinary text search', 'D with T'),
        line('It invents less than a graph without the two novelties', 'D with A'),
      ]
    ),
    node('h2', 'What is ready'),
    table(
      ['Part', 'State', ''],
      [
        ready(
          'Six configurations',
          'ready',
          'good',
          'All run on the same question and the same search.'
        ),
        ready(
          'Test questions',
          'draft',
          'wait',
          '100 questions on the seven guidelines, not yet checked by a dentist.'
        ),
        ready(
          'Metrics and tests',
          'ready',
          'good',
          '95% intervals and paired tests, with a correction for several tests.'
        ),
        ready(
          'Paper quality',
          'placeholder',
          'wait',
          'The original collection uses 0.70 for every paper. Change it under Data.'
        ),
        ready(
          'Weights and limits',
          'provisional',
          'wait',
          'Chosen by hand. They can be tuned after the first ratings.'
        ),
        ready(
          'Ratings by dentists',
          'missing',
          'stop',
          'Two dentists rate without seeing which version answered.'
        ),
      ]
    )
  );
}
