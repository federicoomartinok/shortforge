// engine/ has one way in, cli/lib/engine.mjs. Its own tests may import it directly.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENTRY = 'cli/lib/engine.mjs';
// Not ShortForge's own code, or allowed in: the engine and the tests.
const SKIPPED = new Set(['.git', 'node_modules', 'engine', 'test', 'work']);
// The path of a relative import, re-export, dynamic import or require.
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"`](\.\.?\/[^'"`]+)['"`]/g;

/** The files under "root" that reach into engine/ past the entry, by name. */
function outsiders(root, folder = root) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return folder === root && SKIPPED.has(entry.name) || entry.name === 'node_modules' ? [] : outsiders(root, path);
    const name = relative(root, path).replaceAll(sep, '/');
    if (!/\.[cm]?js$/.test(name) || name === ENTRY) return [];
    const reaches = [...readFileSync(path, 'utf8').matchAll(SPECIFIER)]
      .some(([, specifier]) => resolve(dirname(path), specifier).startsWith(join(root, 'engine') + sep));
    return reaches ? [name] : [];
  });
}

const temp = mkdtempSync(join(tmpdir(), 'sf-entry-'));
after(() => rmSync(temp, { recursive: true, force: true }));

test('nothing imports engine/ but the entry', () => {
  assert.deepEqual(outsiders(fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')), [],
    `import these from ${ENTRY} instead`);
});

test('every way of importing it is caught, and the file is named', () => {
  const sample = {
    'cli/lib/engine.mjs': "export { render } from '../../engine/index.mjs';\n",
    'cli/lib/static.mjs': "import { render } from '../../engine/index.mjs';\n",
    'cli/lib/again.mjs': "export * from '../../engine/draw.mjs';\n",
    'scripts/lazy.mjs': "const audio = await import('../engine/audio.mjs');\n",
    'providers/tts/side.mjs': "import '../../engine/ffmpeg.mjs';\n",
    'hooks/old.cjs': "const engine = require('../engine/index.mjs');\n",
    'cli/lib/fine.mjs': "import { render } from './engine.mjs';\n// see engine/index.mjs\n",
    'engine/own.mjs': "import './draw.mjs';\n",
    'test/direct.test.mjs': "import '../engine/draw.mjs';\n",
  };
  for (const [name, text] of Object.entries(sample)) {
    mkdirSync(join(temp, name, '..'), { recursive: true });
    writeFileSync(join(temp, name), text);
  }
  assert.deepEqual(outsiders(temp).sort(), ['cli/lib/again.mjs', 'cli/lib/static.mjs', 'hooks/old.cjs', 'providers/tts/side.mjs', 'scripts/lazy.mjs']);
});
