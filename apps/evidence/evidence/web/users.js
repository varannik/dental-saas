'use strict';
// For admins: who can sign in, and which parts of the dashboard each person can open.

import {
  button,
  dialog,
  el,
  errors,
  facts,
  fill,
  hit,
  message,
  node,
  request,
  row,
  say,
  session,
} from './ui.js';

const parts = [
  ['review', 'Review questions', 'Their decisions on the test questions are saved and count'],
  ['rate', 'Rate answers', 'Their ratings are saved and count. Two people at most'],
  ['workflow', 'Workflow'],
  ['data', 'Data'],
  ['relations', 'Relationships'],
  ['papers', 'Paper search'],
  ['calculation', 'Calculation'],
  ['experiments', 'Experiments'],
  ['questions', 'Test questions', 'Shows the draft answers and the question types'],
  ['live', 'Ask via API', 'Each question uses the paid API'],
  ['demo', 'Fictional case'],
];
const personal = ['review', 'rate'];
const roles = { admin: 'Admin', dentist: 'Dentist' };
/** These cannot influence someone who reviews or rates. */
const harmless = [...personal, 'data'];
const label = (key) => parts.find(([part]) => part === key)[1];

let users = [];
let address = '';
/** A code that was just made. It is stored nowhere, so it disappears with the page. */
let fresh = null;

export async function showUsers(select) {
  try {
    const data = await request('users');
    users = data.users;
    address = data.address || location.origin;
  } catch (error) {
    return say(message(error), true);
  }
  el('u-none').hidden = users.length > 0;
  el('u-panes').hidden = !users.length;
  const name = typeof select === 'string' ? select : null;
  fill(
    el('u-list'),
    users.map((person) =>
      hit(
        person.name,
        [roles[person.role], person.role === 'admin' ? '' : 'plain'],
        person.role === 'admin'
          ? [
              'All parts',
              ...person.access
                .filter((key) => personal.includes(key))
                .map((key) => label(key) + ' (counts)'),
            ].join(', ')
          : person.access.map(label).join(', ') || 'No access',
        person.rater ? 'Has one of the two places for rating' : '',
        () => read(person),
        el('u-reader')
      )
    ),
    Math.max(
      0,
      users.findIndex((person) => person.name === name)
    )
  );
}
async function act(work, done) {
  try {
    const reply = await work();
    await showUsers(reply.name);
    say(done);
  } catch (error) {
    say(message(error), true);
  }
}
const path = (person) => 'users/' + encodeURIComponent(person.name);

el('u-add').onsubmit = async (event) => {
  event.preventDefault();
  const name = el('u-name').value;
  const role = el('u-role').value;
  const full = users.filter((person) => person.rater).length >= 2;
  const access = role === 'admin' ? [] : full ? ['review'] : personal;
  await act(async () => {
    const person = await request('users', 'POST', { name, role, access });
    fresh = { name: person.name, code: person.code };
    el('u-name').value = '';
    return person;
  }, 'Added. Give them the address and the code, then choose what they can open.');
};
function codeCard({ code }) {
  const card = node('div', '', 'well list');
  const copy = button(
    'Copy',
    async () => {
      try {
        await navigator.clipboard.writeText(code);
        copy.textContent = 'Copied';
      } catch {
        say('Copying is not allowed here. Select the code instead.', true);
      }
    },
    'quiet'
  );
  card.append(
    row(node('strong', 'Personal code'), node('code', code), copy),
    node('p', 'Address: ' + address),
    node('small', 'Note the code now. It is not shown again, but you can make a new one.')
  );
  return card;
}
function read(person) {
  const role = node('select', '');
  role.id = 'u-change-role';
  for (const [key, name] of Object.entries(roles)) role.add(new Option(name, key));
  role.value = person.role;
  const roleLabel = node('label', 'Role');
  roleLabel.htmlFor = role.id;

  const list = node('fieldset', '', 'checks');
  const warning = node('p', '', 'warning');
  const boxes = new Map();
  list.append(node('legend', 'Can open'));
  for (const [key, name, hint] of parts) {
    const line = node('label', '');
    const box = node('input', '');
    box.type = 'checkbox';
    box.checked = person.access.includes(key);
    box.onchange = update;
    boxes.set(key, box);
    const text = node('span', name);
    if (hint) text.append(node('small', hint));
    line.append(box, text);
    list.append(line);
  }
  const chosen = () => [...boxes].filter(([, box]) => box.checked).map(([key]) => key);
  /** An admin always has every part of the lab, so those boxes are fixed. */
  function update() {
    for (const [key, box] of boxes)
      if (!personal.includes(key)) {
        box.disabled = role.value === 'admin';
        if (box.disabled) box.checked = true;
      }
    const risky = chosen().filter((key) => !harmless.includes(key));
    const judges = personal.some((key) => boxes.get(key).checked);
    warning.hidden = !judges || !risky.length;
    warning.textContent =
      'This person judges questions or answers. ' +
      (role.value === 'admin' ? 'An admin also sees' : 'They would also see') +
      ' how the versions work or the draft answers (' +
      risky.map(label).join(', ') +
      '). That can influence the ratings, so wait until all ratings are finished.';
  }
  role.onchange = () => {
    if (role.value === 'dentist')
      for (const [key, box] of boxes)
        box.checked = person.role === 'dentist' && person.access.includes(key);
    update();
  };
  update();

  const actions = node('div', '', 'actions');
  actions.append(
    button(
      'Save access',
      () => {
        const change = { role: role.value, access: chosen() };
        return act(() => request(path(person), 'PUT', change), 'Access saved.');
      },
      'main'
    ),
    button('New code', () => replace(person), 'quiet')
  );
  if (!person.has_data) actions.append(button('Remove', () => remove(person), 'quiet'));
  const top = [row(node('h2', person.name), actions)];
  if (fresh?.name === person.name) top.push(codeCard(fresh));
  return [
    ...top,
    roleLabel,
    role,
    warning,
    list,
    node(
      'small',
      'An admin can always look at the review and rating pages. Tick them only if what the admin decides should count.'
    ),
    person.has_data
      ? facts('Has saved reviews or ratings, so the person cannot be removed')
      : node('small', 'Nothing is saved under this name yet.'),
  ];
}
async function replace(person) {
  const sure = await dialog(
    'Make a new code for ' + person.name + '?',
    'The old code stops working at once, and the person has to sign in again. Nothing they saved is lost.',
    'New code'
  );
  if (sure)
    await act(
      async () => (fresh = await request(path(person) + '/code', 'POST')),
      'New code made.'
    );
}
async function remove(person) {
  const sure = await dialog(
    'Remove ' + person.name + '?',
    'The personal code stops working at once.',
    'Remove'
  );
  if (sure) await act(() => request(path(person), 'DELETE'), 'Removed.');
}
Object.assign(errors, {
  USER_EXISTS: 'This name is already in use.',
  UNKNOWN_USER: 'This person was removed in the meantime. Reload the page.',
  RATERS_COMPLETE: 'Both places for rating are taken. Take “Rate answers” from someone else first.',
  USER_HAS_RATINGS: 'This person has saved reviews or ratings. Take away their access instead.',
});
