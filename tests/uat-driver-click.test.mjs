// #1320: the UAT driver clicks where an element is when it clicks, as a person aims at what they see, and a Save that
// didn't take fails the step. A stand-in page answers the driver’s expressions and records its mouse events; node:test’s
// mock timers stand in for the driver’s waits.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { driver } from '../tools/uat/driver.mjs';
import { placePersona } from '../tools/uat/driver-hosts.mjs';
import { newProbes, recordInput } from '../tools/uat/probes.mjs';
import { POINTER_CHECKS } from '../tools/uat/room-checks-pointer.mjs';
import { byText } from '../tools/uat/selectors.mjs';

/**
 * A page whose element is at each of `centers` in turn, one per measurement, staying at the last; and that answers
 * anything else with `other(expr)`.
 * @param {{ x: number, y: number }[]} centers @param {(expr: string) => any} [other]
 */
function standIn(centers, other = () => true) {
  const clicks = [];
  let measured = 0;
  const page = {
    evaluate: async (/** @type {string} */ expr) => {
      if (expr.includes('getBoundingClientRect')) return centers[Math.min(measured++, centers.length - 1)];
      return other(expr);
    },
    frameOf: async () => null,
    send: async (method, params) => {
      if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') clicks.push({ x: params.x, y: params.y });
      return { data: '' };
    },
  };
  return { page, clicks };
}

/** Runs fn with the driver’s sleeps run at once. @param {import('node:test').TestContext} t */
async function fast(t, fn) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let done = false;
  const run = fn().finally(() => {
    done = true;
  });
  // Handled now, though the caller reads it only once the loop ends: a rejection unhandled meanwhile fails the test.
  run.catch(() => {});
  while (!done) {
    await new Promise((r) => setImmediate(r));
    t.mock.timers.runAll();
  }
  return run;
}

test('#1320 clickAt clicks where a button is after its pause, not where it was when it aimed', async (t) => {
  // Save moved 16.8 px down while the Model field’s help went from one line to two.
  const { page, clicks } = standIn([
    { x: 364.5, y: 1066.3 },
    { x: 364.5, y: 1083.1 },
    { x: 364.5, y: 1083.1 },
  ]);
  await fast(t, () => driver(page).clickAt(`document.querySelector('#save')`, 'Save'));
  assert.deepEqual(clicks, [{ x: 364.5, y: 1083.1 }]);
});

test('#1320 clickAt waits for a button that keeps moving to hold still before it clicks', async (t) => {
  const { page, clicks } = standIn([
    { x: 10, y: 100 },
    { x: 10, y: 110 },
    { x: 10, y: 120 },
    { x: 10, y: 120 },
  ]);
  await fast(t, () => driver(page).clickAt(`document.querySelector('#save')`, 'Save'));
  assert.deepEqual(clicks, [{ x: 10, y: 120 }]);
});

test('#1320 placePersona fails, saying so, when Save didn’t close the editor', async (t) => {
  // Every element is there, and the editor never closes: Save didn’t take.
  const { page } = standIn([{ x: 10, y: 10 }], (expr) => (expr.includes("getElementById('pe-where-err')") ? null : true));
  const { kit } = driver(page);
  await assert.rejects(
    fast(t, () => placePersona(kit, 'coder', 'ho_1')),
    /@coder’s editor is still open after Save/,
  );
});

test('#1320 a button that moved between aiming and clicking is recorded, and the run’s checks report it', async (t) => {
  const facts = { probes: newProbes() };
  const logged = [];
  const input = recordInput(
    facts.probes,
    () => 7,
    (line) => logged.push(line),
  );
  const { page, clicks } = standIn([
    { x: 364.5, y: 1066.3 },
    { x: 364.5, y: 1083.1 },
    { x: 364.5, y: 1083.1 },
  ]);
  await fast(t, () => driver(page, { input }).clickAt(`document.querySelector('#save')`, 'Save'));
  assert.deepEqual(clicks, [{ x: 364.5, y: 1083.1 }], 'it still clicks Save, so the run goes on');
  assert.deepEqual(
    facts.probes.targetMoved.map(({ step, kind, what, from, to }) => ({ step, kind, what, from, to })),
    [{ step: 7, kind: 'target-moved', what: 'Save', from: { x: 364.5, y: 1066.3 }, to: { x: 364.5, y: 1083.1 } }],
  );
  assert.deepEqual(
    facts.probes.inputs.map((x) => x.kind),
    ['runner-click'],
    'a move isn’t an input: nothing the run did moved it, so it excuses no view move',
  );
  assert.match(logged.join('\n'), /Save moved between the runner aiming and clicking/);
  const findings = POINTER_CHECKS[0].run(facts);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].title, 'A button moved under the pointer');
  assert.match(findings[0].evidence, /^At step 7, Save moved from \(364\.5, 1066\.3\) to \(364\.5, 1083\.1\)/);
});

test('#1320 a button that held still, or moved 1 px or less, is no finding', async (t) => {
  const facts = { probes: newProbes() };
  const input = recordInput(
    facts.probes,
    () => 1,
    () => {},
  );
  const { page } = standIn([
    { x: 10, y: 10 },
    { x: 10.5, y: 11 },
    { x: 10.5, y: 11 },
  ]);
  await fast(t, () => driver(page, { input }).clickAt(`document.querySelector('#save')`, 'Save'));
  assert.deepEqual(facts.probes.targetMoved, []);
  assert.deepEqual(POINTER_CHECKS[0].run(facts), []);
});

/**
 * What byText finds among controls, each with the parts its text is in, as a menu’s row has its label and its time, and
 * its aria-label. @param {string} name @param {{ parts: string[], label?: string }[]} controls
 */
function found(name, controls) {
  const els = controls.map(({ parts, label }) => ({
    textContent: parts.join(''),
    childNodes: parts.map((data) => ({ nodeType: 1, childNodes: [{ nodeType: 3, data }] })),
    offsetParent: {},
    getAttribute: () => label ?? null,
  }));
  return new Function('at', `return ${byText('at', 'button', name)}`)({ querySelectorAll: () => els })?.textContent;
}

test('a name that ends in a number finds that number, never a longer one that starts with it', () => {
  const rows = [
    { parts: ['Revision 12 · 2 resolved', 'just now'] },
    { parts: ['Revision 11', 'just now'] },
    { parts: ['Revision 1 · 4 resolved', '2 min ago'] },
  ];
  assert.equal(found('Revision 1', rows), 'Revision 1 · 4 resolved2 min ago');
  assert.equal(found('critic’s thread on line 1', [{ parts: ['Reply'], label: 'Reply in critic’s thread on line 13' }]), undefined);
  // Anything else still matches by part, whatever signs it holds, and a word drawn in two parts is one word.
  assert.equal(found('delete (2 files)?', [{ parts: ['Delete (2 files)? Yes'] }]), 'Delete (2 files)? Yes');
  assert.equal(found('Postbox', [{ parts: ['Post', 'box'] }]), 'Postbox');
});

test('a revision’s row is found once its time starts with a digit', () => {
  const rows = [{ parts: ['Revision 12', 'just now'] }, { parts: ['Revision 1', '2 min ago'] }];
  assert.equal(found('Revision 1', rows), 'Revision 12 min ago');
});

test('act presses the button, then the row of the menu it opens', async (t) => {
  /** @type {string[]} */
  const asked = [];
  const { page, clicks } = standIn([{ x: 10, y: 10 }], (expr) => asked.push(expr) > 0);
  const evaluate = page.evaluate;
  page.evaluate = async (expr) => {
    asked.push(expr);
    return evaluate(expr);
  };
  await fast(t, () => driver(page).act('it_a', { button: 'Revision 5', pick: 'Revision 1' }));
  assert.equal(clicks.length, 2);
  const at = (/** @type {string} */ part) => asked.findIndex((e) => e.includes(part));
  assert.ok(at('revision 5') > -1 && at('.menu .mi') > at('revision 5'), 'the menu’s row after the button');
});
