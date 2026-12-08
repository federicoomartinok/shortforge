import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speakAll, split } from '../providers/tts/kokoro.mjs';

// Behaves like kokoro-js: it asks its tokenizer to truncate, and speaks only
// what survives. One token per character, "audio" is one sample per character.
function fakeModel(tokensPerChar = 1) {
  const model = {
    spoken: [],
    tokenizer(text, { truncation }) {
      const length = truncation ? Math.min(text.length * tokensPerChar, 512) : text.length * tokensPerChar;
      return { text: text.slice(0, length / tokensPerChar), input_ids: { dims: [1, length] } };
    },
    async generate(text) {
      const kept = this.tokenizer(text, { truncation: true }).text;
      this.spoken.push(kept);
      return { audio: new Float32Array(kept.length), sampling_rate: 24000 };
    },
  };
  return model;
}
const words = (text) => text.split(/\s+/).join(' ');

test('long narration is spoken whole, never truncated', async () => {
  const long = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' '); // no punctuation
  const model = fakeModel();
  await speakAll(model, long);
  assert.ok(model.spoken.length > 1);
  assert.equal(words(model.spoken.join(' ')), long);
});

test('text that expands into many tokens is split further', async () => {
  const text = 'Numbers like 123456 expand a lot. '.repeat(8).trim();
  const model = fakeModel(8);
  await speakAll(model, text);
  assert.equal(words(model.spoken.join(' ')), text);
});

test('fails loudly when it cannot split or cannot verify', async () => {
  await assert.rejects(speakAll(fakeModel(), 'a'.repeat(600)), /too long to speak/);
  const blind = { tokenizer: () => {}, generate: async () => ({ audio: new Float32Array(1), sampling_rate: 24000 }) };
  await assert.rejects(speakAll(blind, 'hello'), /cannot verify/);
});

test('split keeps every word', () => {
  const text = 'One. Two! Three? Four; five: six.';
  assert.equal(split(text, 12).join(' '), text);
});
