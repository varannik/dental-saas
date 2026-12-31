'use strict';
// For admins: the progress of the dentists and what each of them decided.

import { dialog, el, facts, fill, hit, message, node, request, row, say } from './ui.js';

const minutes = (seconds) => (seconds / 60).toFixed(1) + ' min per answer';
const tones = { supported: 'good', unsupported: 'wait', wrong: 'stop' };

export async function showRatings() {
  try {
    render(await request('ratings'));
  } catch (error) {
    say(message(error), true);
  }
}
el('r-refresh').onclick = showRatings;
el('r-open-questions').onclick = async () => {
  const answer = await dialog(
    'Open the questions for the dentists?',
    'They will see every question that you did not remove, with its passages. Reviews that exist already are kept.',
    'Open'
  );
  if (!answer) return;
  try {
    const { questions } = await request('question-set', 'POST');
    await showRatings();
    say(questions + ' questions are open for the dentists.');
  } catch (error) {
    say(message(error), true);
  }
};
const verdicts = {
  keep: ['Keep', 'good'],
  revise: ['Change', 'wait'],
  remove: ['Remove', 'stop'],
};
const replies = {
  direct: 'answer it',
  qualified: 'answer with limits',
  clarify: 'ask for details',
  abstain: 'say the papers do not cover it',
  out_of_scope: 'refer to a dentist, or decline',
};
function reviewed({ question, draft, review, done }) {
  const card = node('article', '', 'well list');
  const tags = facts();
  if (review.decision)
    tags.append(node('span', verdicts[review.decision][0], 'tag ' + verdicts[review.decision][1]));
  if (!done) tags.append(node('span', 'Not finished', 'tag plain'));
  card.append(node('strong', question), tags);
  if (review.action)
    card.append(node('small', 'A good reply should ' + replies[review.action] + '.'));
  if (review.draft_correct === 'yes') card.append(node('small', 'The draft answer is correct.'));
  if (review.draft_correct === 'no')
    card.append(
      node('small', 'Draft answer: ' + draft),
      node('p', 'Corrected: ' + (review.correction || 'still open'))
    );
  if (review.note) card.append(node('small', 'Note: ' + review.note));
  return card;
}
function render(data) {
  el('r-questions').textContent = data.questions
    ? data.questions + ' questions are open for the dentists to review.'
    : 'The dentists cannot see the test questions yet.';
  el('r-open-questions').textContent = data.questions
    ? 'Update the questions'
    : 'Open the questions';
  el('r-round').textContent = data.title;
  el('r-none').hidden = data.dentists.length > 0;
  el('r-panes').hidden = !data.dentists.length;
  fill(
    el('r-list'),
    data.dentists.map((person) => {
      const lines = [];
      if (data.questions)
        lines.push(
          person.reviews.filter((item) => item.done).length +
            ' of ' +
            data.questions +
            ' questions reviewed'
        );
      let state = ['Questions only', 'plain'];
      if (person.progress) {
        const { answers, passages, total } = person.progress;
        const [now, tone, text] = {
          1: ['Part 1', 'plain', answers + ' of ' + total + ' answers rated'],
          2: ['Part 2', '', passages + ' of ' + total + ' compared with the passages'],
          3: ['Finished', 'good', 'All ' + total + ' answers rated'],
        }[person.part];
        state = [now, tone];
        lines.push(text);
      }
      return hit(
        person.name,
        state,
        lines.join(' · '),
        person.seconds ? minutes(person.seconds) : 'No finished rating yet',
        () => read(person),
        el('r-reader')
      );
    })
  );
}
function read(person) {
  const parts = [node('h2', person.name)];
  if (person.reviews.length)
    parts.push(node('h3', 'Decisions on the questions'), ...person.reviews.map(reviewed));
  if (person.rows.length) parts.push(node('h3', 'Ratings of the answers'));
  if (!person.rows.length && !person.reviews.length) parts.push(node('p', 'Nothing saved yet.'));
  for (const item of person.rows) {
    const card = node('article', '', 'well list');
    card.append(
      row(
        node('strong', item.question),
        node('span', item.done ? 'Finished' : 'Open', 'tag ' + (item.done ? 'good' : 'wait'))
      )
    );
    if (!item.claims.length)
      card.append(
        node('p', item.answer),
        facts('Declining was right: ' + (item.rating.abstention_appropriate ?? 'open'))
      );
    item.claims.forEach((text, i) => {
      const mark = item.rating.claims[i];
      const line = facts();
      line.append(
        node('span', mark.support ?? 'open', 'tag ' + (tones[mark.support] ?? 'plain')),
        node('span', text)
      );
      if (mark.unsure) line.append(node('span', 'Not sure', 'tag wait'));
      card.append(line);
      if (mark.source) card.append(node('small', 'Source or reason: ' + mark.source));
    });
    if (item.claims.length)
      card.append(node('small', 'Answer as a whole correct: ' + (item.rating.correct ?? 'open')));
    if (item.rating.note) card.append(node('small', 'Note: ' + item.rating.note));
    parts.push(card);
  }
  return parts;
}
