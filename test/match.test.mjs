import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyQuote } from '../lib/match.mjs';
import { parseCues, parseJson3, toLines } from '../lib/transcript.mjs';

const words = 'so um the thing is you know if you are actually reading all of the code you are writing right now you are behind and that is fine'
  .split(' ').map((w, i) => ({ w, s: i * 0.4, e: i * 0.4 + 0.35 }));

test('exact quote verifies with timestamps', () => {
  const v = verifyQuote('If you are actually reading all of the code you are writing right now, you are behind.', 5, words);
  assert.equal(v.verified, true);
  assert.equal(v.coverage, 1);
  assert.equal(v.start, words[7].s);
  assert.match(v.text, /^If you are actually reading/);
});

test('model-invented words are dropped and flagged', () => {
  const v = verifyQuote('If you are actually reading every single line of the code you are writing, you are behind', 5, words);
  assert.ok(!/every|single|line/.test(v.text));
  assert.equal(v.verified, false);
});

test('a skipped "um" is fine, a skipped "you know" is not', () => {
  const ok = verifyQuote('So the thing is', 0, words);
  assert.equal(ok.verified, true);
  assert.ok(ok.text.startsWith('So'));
  const cut = verifyQuote('the thing is if you are actually reading', 0, words);
  assert.equal(cut.verified, false);
  assert.deepEqual(cut.skipped, ['you', 'know']);
});

test('leaving out a meaningful word is never verbatim', () => {
  const ws = 'honestly we do not recommend this to anyone at all'.split(' ').map((w, i) => ({ w, s: i, e: i + 0.5 }));
  const v = verifyQuote('We do recommend this to anyone', 2, ws);
  assert.equal(v.verified, false);
  assert.deepEqual(v.skipped, ['not']);
  assert.match(v.text, /do … recommend/);
});

test('vocal fillers may be dropped without an ellipsis', () => {
  const ws = 'so we um uh ship it every day'.split(' ').map((w, i) => ({ w, s: i, e: i + 0.5 }));
  const v = verifyQuote('So we ship it every day', 1, ws);
  assert.equal(v.verified, true);
  assert.equal(v.text.includes('…'), false);
});

const toWords = (text) => text.split(' ').map((w, i) => ({ w, s: i, e: i + 0.5 }));

test('cutting across abbreviations is not verbatim', () => {
  const v = verifyQuote('The U.S. should adopt the new rules.', 0, toWords('The U.S. disagrees that the U.K. should adopt the new rules.'));
  assert.equal(v.verified, false);
});

test('"you know" can carry meaning and may not be cut', () => {
  const v = verifyQuote('I said the answer was wrong.', 0, toWords('I said you know the answer was wrong.'));
  assert.equal(v.verified, false);
});

test('numbers keep their decimal point', () => {
  const v = verifyQuote('Our sales grew 15 percent in the last year.', 0, toWords('Our sales grew 1.5 percent in the last year.'));
  assert.equal(v.verified, false);
  assert.equal(verifyQuote('Our sales grew 1.5 percent', 0, toWords('Our sales grew 1.5 percent in the last year.')).verified, true);
});

test('wrong timestamp still finds the quote', () => {
  const many = Array.from({ length: 3000 }, (_, i) => ({ w: 'filler' + (i % 50), s: i, e: i + 0.5 }));
  const all = [...many, ...words.map((w) => ({ ...w, s: w.s + 4000, e: w.e + 4000 }))];
  const v = verifyQuote('you are behind and that is fine', 10, all);
  assert.equal(v.verified, true);
  assert.ok(v.start > 4000);
});

test('json3 parsing yields word timings', () => {
  const j = JSON.stringify({ events: [{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Hi,' }, { utf8: ' I\'m', tOffsetMs: 300 }, { utf8: ' Sam', tOffsetMs: 600 }] }, { tStartMs: 2000, segs: [{ utf8: '\n' }] }] });
  const w = parseJson3(j);
  assert.deepEqual(w.map((x) => x.w), ['Hi,', "I'm", 'Sam']);
  assert.equal(w[1].s, 1.3);
});

test('vtt parsing de-duplicates rolling captions', () => {
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nhello there\n\n00:00:02.000 --> 00:00:03.000\nhello there general kenobi\n';
  assert.deepEqual(parseCues(vtt).map((w) => w.w), ['hello', 'there', 'general', 'kenobi']);
});

test('toLines groups sentences', () => {
  const lines = toLines(words);
  assert.ok(lines.length >= 1);
  assert.equal(lines.map((l) => l.text).join(' '), words.map((w) => w.w).join(' '));
});

test('cutting a sentence from the middle is not verbatim', () => {
  const t = 'This release is fast. It also took us two years longer than we promised. It just feels instant.'
    .split(' ').map((w, i) => ({ w, s: i, e: i + 0.5 }));
  const v = verifyQuote('This release is fast. It just feels instant.', 0, t);
  assert.equal(v.verified, false);
  assert.match(v.text, /fast\. … It just/);
});

test('words scattered across a long stretch are not verified', () => {
  const t = Array.from({ length: 400 }, (_, i) => ({ w: ['the', 'model', 'is', 'perfect', 'never', 'wrong'][i % 97] || 'x' + i, s: i, e: i + 0.5 }));
  const v = verifyQuote('the model is perfect never wrong the model is perfect', 0, t);
  assert.equal(v?.verified ?? false, false);
});
