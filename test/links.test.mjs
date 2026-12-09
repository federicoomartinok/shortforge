import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = [
  'README.md', 'README.es.md', 'CONTRIBUTING.md', 'THIRD_PARTY.md',
  ...readdirSync(resolve(root, 'docs'), { recursive: true }).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`),
];
const prose = (file) => readFileSync(file, 'utf8').replace(/^```[\s\S]*?^```/gm, '');
// The anchor GitHub gives a heading.
const slugs = (file) => [...prose(file).matchAll(/^#+ (.+)$/gm)]
  .map(([, title]) => title.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-'));

test('relative links and images in the docs exist', () => {
  const broken = [];
  for (const file of files) {
    const text = prose(resolve(root, file)).replace(/`[^`\n]*`/g, '');
    for (const [, markdown, html] of text.matchAll(/\]\(([^)\s]+)\)|(?:src|srcset|href)="([^"]+)"/g)) {
      const link = markdown ?? html;
      if (/^[a-z]+:/i.test(link)) continue;
      // From a top-level README, GitHub resolves "../../" to the repository's own
      // pages (Actions, releases), which are not files.
      if (!file.includes('/') && /^\.\.\/\.\.\/(actions|releases)\//.test(link)) continue;
      const [path, anchor] = link.split('#');
      const target = path ? resolve(root, dirname(file), path) : resolve(root, file);
      if (!existsSync(target)) broken.push(`${file}: ${link}`);
      else if (anchor && target.endsWith('.md') && !slugs(target).includes(decodeURIComponent(anchor))) broken.push(`${file}: ${link}`);
    }
  }
  assert.deepEqual(broken, []);
});
