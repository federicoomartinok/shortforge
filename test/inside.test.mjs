// A file of the project is really in it: not outside, and not through a link either.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { inside } from '../cli/lib/engine.mjs';
import { licensed } from '../cli/lib/shorts-engine.mjs';
import { loadStyle } from '../cli/lib/style.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-inside-'));
after(() => rmSync(root, { recursive: true, force: true }));
const [project, outside] = ['project', 'outside'].map((name) => join(root, name));
for (const dir of [join(project, 'art'), outside]) {
  mkdirSync(dir, { recursive: true });
  for (const name of ['a.png', 'a.ttf']) writeFileSync(join(dir, name), 'x');
  writeFileSync(join(dir, 'a.png.license.json'), '{}');
}
// A junction needs no permission on Windows; elsewhere it is an ordinary link.
const link = (target, path) => symlinkSync(target, path, 'junction');
link(outside, join(project, 'away'));
link(join(project, 'art'), join(project, 'same'));
link(project, join(root, 'shortcut'));

test('a file reached through a link to another folder is refused, and so is one not there yet', () => {
  const refused = /path leaves the project: .*goes through a link to another folder/;
  for (const path of ['away/a.png', 'away/none.png', 'away/new/none.png']) assert.throws(() => inside(project, path), refused, path);
  assert.throws(() => licensed(project, 'away/a.png'), refused);
  writeFileSync(join(project, 'shortforge.config.yaml'), 'style: { font: away/a.ttf }');
  assert.throws(() => loadStyle(project), refused);
  assert.throws(() => inside(project, '../outside/a.png'), /path leaves the project/);
});

test('a link that stays in the project works, and so does a project that is itself a link', () => {
  for (const base of [project, join(root, 'shortcut')]) {
    for (const path of ['art/a.png', 'same/a.png', 'art/none.png', 'new/folder/none.png']) assert.equal(inside(base, path), resolve(base, path));
    assert.throws(() => inside(base, 'away/a.png'), /goes through a link/);
  }
  assert.equal(licensed(join(root, 'shortcut'), 'same/a.png'), join(root, 'shortcut', 'same', 'a.png'));
});
