/**
 * The app's own system instructions reach the model; the generic
 * research-assistant line is used only when nothing else is given.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeMockDb } = require('./mockDb');

const dbPath = require.resolve('../db');
require.cache[dbPath] = { exports: makeMockDb(), loaded: true, id: dbPath, filename: dbPath };
const { chatSystemPrompt } = require('../routes/literature-ai');

const GENERIC = 'You are a research assistant helping analyze academic literature.';

test('the app’s instructions are kept', () => {
  const body = { messages: [{ role: 'system', content: 'Answer with JSON only.' }, { role: 'user', content: 'Hi' }] };
  assert.equal(chatSystemPrompt(body, GENERIC), 'Answer with JSON only.');
});

test('papers come first, then the app’s instructions', () => {
  const body = { paperId: 'p1', messages: [{ role: 'system', content: 'Be brief.' }] };
  assert.equal(chatSystemPrompt(body, 'PAPER CONTEXT'), 'PAPER CONTEXT\n\nBe brief.');
});

test('with nothing given, the generic line', () => {
  assert.equal(chatSystemPrompt({ messages: [{ role: 'user', content: 'Hi' }] }, GENERIC), GENERIC);
});
