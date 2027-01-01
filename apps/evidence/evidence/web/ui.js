'use strict';
// Parts and helpers shared by every view. User and paper text is only ever set as text.

export const names = [
  'Plain model',
  'Text',
  'Base graph',
  'Selection',
  'Confidence',
  'Full system',
];
export const el = (id) => document.getElementById(id);
export const pairNames = {
  contradictory: ['Possible conflict', 'wait'],
  consistent: ['Possible agreement', 'good'],
  unknown: ['Uncertain', 'plain'],
};
export const reasons = {
  UNRESOLVED_CRITICAL_CONFLICT: 'A possible conflict needs review. Generation was skipped.',
  POLICY_DISABLED: 'This comparison has no confidence policy.',
  LIMITED_SUPPORT: 'The available support is limited. Check each cited passage.',
  MISSING_REQUIRED_EVIDENCE: 'At least one required part of the question lacks evidence.',
  NEEDS_REVIEW: 'The model could not decide whether two statements agree. A person must check.',
  LOW_SUPPORT: 'The confidence is below the lower limit.',
  SUPPORTED: 'Every required relation is supported and nothing is in conflict.',
  CLARIFY: 'The question is too vague to check. Name a topic.',
  OUT_OF_SCOPE:
    'Questions about one patient, or outside dentistry, are refused in all six versions.',
};
export const errors = {
  ACCESS_NOT_CONFIGURED: 'Start the service with EVIDENCE_TOKEN set.',
  UNAUTHORIZED: 'The lab and its editor service use different tokens. Run: make evidence',
  SIGN_IN: 'Please sign in again.',
  TOKEN_NOT_ENOUGH: 'That is the token. Enter the personal code of a user instead.',
  WRONG_CODE: 'This code is not known. Check it, or ask the admin.',
  WRONG_ORIGIN: 'Open the dashboard at its own address and try again.',
  CODE_NEEDED: 'Enter your personal code to open this page.',
  NO_ACCESS: 'You do not have access to this part any more. Reload the page.',
  RATINGS_NOT_AVAILABLE: 'The ratings folder is not connected. Run: make evidence',
  ROUND_NOT_FOUND: 'The rating round in active.txt does not exist.',
  TEXT_NOT_CONFIGURED: 'Configure the text API URL, key and model on the server.',
  SPEECH_NOT_CONFIGURED: 'Configure DEEPGRAM_API_KEY on the server.',
  NO_SPEECH: 'No speech detected. Please try again.',
  INDEX_NOT_CONFIGURED: 'The paper collection is not loaded.',
  INVALID_INPUT: 'Check the fields. Something is missing or has the wrong form.',
  EDITOR_BUSY: 'Another change is still being processed.',
  EDITOR_UNAVAILABLE: 'The editor service is not running. Start it with: make evidence',
  EDITOR_NOT_CONFIGURED: 'Editing is only available in the full lab. Start it with: make evidence',
  LICENSE_NOT_ACCEPTED: 'This paper does not have the CC BY 4.0 licence, so it cannot be used.',
  PAPER_NOT_FOUND: 'PubMed Central has no open full text under this number.',
  PAPER_UNAVAILABLE:
    'The paper could not be downloaded. Check the number and the internet connection.',
  PAPER_INCOMPLETE: 'The record has no authors, year or DOI.',
  PAPER_WITHOUT_TEXT: 'The record has no text that can be used.',
  PAPER_EXISTS: 'This paper is already in the collection.',
  LAST_PAPER: 'The collection needs at least one paper.',
  RELATION_EXISTS: 'This passage already has a relation.',
  DECISION_NOT_SAVED: 'The decision could not be written to the project folder.',
  UNKNOWN_QUESTION: 'This question was changed in the meantime. Reload the page.',
  REBUILD_FAILED: 'The collection could not be rebuilt. Nothing was changed.',
};
export function node(tag, text, style) {
  const part = document.createElement(tag);
  part.textContent = text;
  if (style) part.className = style;
  return part;
}
export function button(text, action, style) {
  const part = node('button', text, style);
  part.type = 'button';
  part.onclick = action;
  return part;
}
/** Two or more things on one line. */
export function row(...parts) {
  const line = node('div', '', 'row');
  line.append(...parts);
  return line;
}
/** A named bar for a value between 0 and 1. */
export function meter(name, value, text) {
  const line = node('div', '', 'metric');
  const bar = document.createElement('progress');
  bar.setAttribute('aria-label', name);
  bar.value = value;
  line.append(node('span', name), bar, node('span', text));
  return line;
}
export const words = (id) => id.replaceAll('_', ' ');
/** "Paul et al. (2025)" out of the full reference. */
export const shortSource = (item) =>
  item.attribution.match(/^.+?\(\d{4}\)/)?.[0] ?? item.source_id?.toUpperCase() ?? item.attribution;

export function sourceDetails(source, anchor) {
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
/** Subject, relation and object, as the graph stores them. */
export function graphPath(item) {
  const path = node('div', '', 'path');
  path.append(
    node('span', words(item.slot.subject), 'name'),
    node('span', '— ' + words(item.slot.predicate) + ' →', 'link'),
    node('span', words(item.object_id), 'name')
  );
  return path;
}
export function facts(...texts) {
  const list = node('div', '', 'facts');
  for (const text of texts) if (text) list.append(node('span', text, 'tag plain'));
  return list;
}
export function readPassage(item, label) {
  const heading = row(node('h2', label));
  if (item.linked) heading.append(node('span', 'Graph match', 'tag'));
  if (item.draft) heading.append(node('span', 'Draft, not checked by a dentist', 'tag wait'));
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
export function readPair(pair, a, b) {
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

export function say(text, bad = false) {
  el('status').textContent = text;
  el('status').className = bad ? 'bad' : '';
}

/** One entry of a list; choosing it opens it in the reader beside the list. */
export function hit(title, tag, text, source, read, pane = el('reader')) {
  const top = node('span', '', 'row');
  top.append(node('strong', title));
  if (tag) top.append(node('span', tag[0], 'tag ' + tag[1]));
  const entry = button(
    '',
    () => {
      for (const other of entry.parentElement.children) other.removeAttribute('aria-current');
      entry.setAttribute('aria-current', 'true');
      const body = node('div', '', 'scroll');
      body.append(...read());
      pane.replaceChildren(body);
      // In one column the reader is below the list.
      if (entry.dataset.ready && !matchMedia('(min-width: 64rem)').matches) pane.focus();
      entry.dataset.ready = 'yes';
    },
    'hit'
  );
  entry.append(top);
  if (text) entry.append(node('span', text, 'text'));
  entry.append(node('small', source));
  return entry;
}
/** Fill a list and open one entry, without moving the keyboard to it. */
export function fill(list, hits, index = 0) {
  list.replaceChildren(...hits);
  list.scrollTop = 0;
  const first = hits[index] ?? hits[0];
  if (!first) return;
  delete first.dataset.ready;
  first.click();
  for (const entry of hits) entry.dataset.ready = 'yes';
}
/** A row of choices, one of them pressed. Each choice is [name, action, disabled]. */
export function segments(holder, choices, index = 0) {
  const tabs = choices.map(([name, action, disabled]) => {
    const tab = button(name, () => {
      for (const other of tabs) other.setAttribute('aria-pressed', String(other === tab));
      action();
    });
    tab.setAttribute('aria-pressed', 'false');
    tab.disabled = !!disabled;
    return tab;
  });
  holder.replaceChildren(...tabs);
  (tabs[index]?.disabled ? tabs.find((tab) => !tab.disabled) : tabs[index])?.click();
  return tabs;
}
export const message = (error) => errors[error.message] || error.message;
/** The person who is signed in, and what to do when the sign-in ends. */
export const session = { person: null, ended() {} };
export async function request(path, method = 'GET', body) {
  const raw = body instanceof Blob;
  let response;
  try {
    response = await fetch('/evidence/' + path, {
      method,
      headers: body ? { 'Content-Type': raw ? body.type : 'application/json' } : {},
      body: body && !raw ? JSON.stringify(body) : body,
    });
  } catch {
    throw new Error('No connection to the server.');
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  if (data.detail === 'SIGN_IN' || data.detail === 'CODE_NEEDED') session.ended();
  throw new Error(data.detail ?? 'The server could not answer. Try again.');
}
export const load = (path, question) =>
  question === undefined ? request(path) : request(path, 'POST', { question });
/** Title and DOI out of the full reference. */
export function reference(source) {
  const text = source.attribution.replace(/\s+/g, ' ');
  const [, authors, title, doi] =
    text.match(/^(.+?\(\d{4}\))\. (.+?)[. ]*(https:\/\/doi\.org\/\S+)$/) ?? [];
  return { authors: authors ?? text, title: title ?? text, doi };
}
/** Ask in a dialog. Resolves with true, or false when it is closed. */
export function dialog(title, text, action) {
  const box = el('dialog');
  el('dialog-title').textContent = title;
  el('dialog-text').textContent = text;
  el('dialog-ok').textContent = action;
  box.returnValue = '';
  box.showModal();
  return new Promise((resolve) => {
    box.onclose = () => resolve(box.returnValue === 'ok');
  });
}

/** What the pages know about the collection. Null while no collection is loaded. */
export const lab = { library: null };
/** Whether the collection has a relation about this topic. The samples depend on it. */
export const covers = (topic) =>
  Boolean(lab.library?.assertions.some((item) => item.slot.subject === topic));
