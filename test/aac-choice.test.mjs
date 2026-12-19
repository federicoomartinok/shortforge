// The audio arguments follow what the installed FFmpeg says its AAC encoder knows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioEncoding } from '../engine/index.mjs';

// Lines of "ffmpeg -h encoder=aac", from 9.1 and from 8.0.1.
const coder = '  -aac_coder         <int>        E...A...... Coding algorithm\n';
const rate = '  -aac_rc            <int>        E...A...... Rate-control mode (NMR coder)\n     abr             1\n';

test('an FFmpeg that knows aac_rc encodes at an average bitrate', () => {
  assert.deepEqual(audioEncoding(coder + rate), ['-c:a', 'aac', '-aac_rc', 'abr', '-b:a', '192k']);
});

test('an FFmpeg without aac_rc gets its default coder', () => {
  assert.deepEqual(audioEncoding(coder), ['-c:a', 'aac', '-b:a', '192k']);
});
