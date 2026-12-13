// web/persistence.mjs: asking the browser to keep the site's storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { requestPersistence } from '../web/persistence.mjs';

// A navigator.storage whose answers the test gives: `kept`, what
// persisted() says, and `answer`, what persist() says (a promise, or a
// function returning one, called on each request).
function storage({ kept = false, answer = true } = {}) {
  const s = { asked: 0, checked: 0 };
  s.persisted = () => { s.checked++; return typeof kept === 'function' ? kept() : Promise.resolve(kept); };
  s.persist = () => { s.asked++; return typeof answer === 'function' ? answer() : Promise.resolve(answer); };
  return s;
}

test('storage not yet kept: the browser is asked, and its answer reported', async () => {
  const yes = storage({ answer: true });
  assert.equal(await requestPersistence(yes), 'granted');
  assert.equal(yes.asked, 1);
  const no = storage({ answer: false });
  assert.equal(await requestPersistence(no), 'refused');
  assert.equal(no.asked, 1);
});

test('storage already kept: the browser is not asked again', async () => {
  const s = storage({ kept: true });
  assert.equal(await requestPersistence(s), 'kept');
  assert.equal(s.asked, 0);
});

test('a browser without the Storage API, or without persist(), is no error', async () => {
  assert.equal(await requestPersistence(undefined), 'unsupported');
  assert.equal(await requestPersistence({}), 'unsupported');
  assert.equal(await requestPersistence({ persisted: () => Promise.resolve(false) }), 'unsupported');
});

test('a failing browser is reported, not thrown', async () => {
  assert.equal(await requestPersistence(storage({ kept: () => Promise.reject(new Error('no')) })), 'failed');
  assert.equal(await requestPersistence(storage({ answer: () => Promise.reject(new Error('no')) })), 'failed');
  const s = storage();
  s.persist = () => { throw new TypeError('not allowed'); };
  assert.equal(await requestPersistence(s), 'failed');
});

test('while the player has yet to answer, another request asks nothing new', async () => {
  let answer;
  const s = storage({ answer: () => new Promise((resolve) => { answer = resolve; }) });
  const first = requestPersistence(s);
  const second = requestPersistence(s);
  assert.equal(first, second);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(s.asked, 1);
  answer(false);
  assert.equal(await first, 'refused');
  // Answered, the next request asks again: Chrome's and Safari's answers
  // change as the site is used, and Firefox remembers a refusal itself.
  const third = requestPersistence(s);
  assert.notEqual(third, first);
  await new Promise((resolve) => setImmediate(resolve));
  answer(true);
  assert.equal(await third, 'granted');
  assert.equal(s.asked, 2);
});
