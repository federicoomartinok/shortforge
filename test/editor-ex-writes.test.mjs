// Review of #51, minor items: ex commands that write on another file, and the options a read-only editor must not carry.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check as protect } from '../hooks/protect-files.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-ex-writes-'));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'work', 'a'), { recursive: true });
writeFileSync(join(root, 'work', 'a', 'approval.json'), '{}');
const decision = (command) => protect({ event: 'pre-shell', cwd: root, command }).decision;

test('ex commands that write on a protected file are refused, whatever file is opened', () => {
  for (const editor of ['vim', 'vi', 'nvim', 'ex', 'view', 'vim -R']) for (const target of ['channel/policy.yaml', 'work/a/approval.json', 'memory/actions.log']) {
    for (const ex of [`w! ${target}`, `w ${target}`, `write! ${target}`, `w >> ${target}`, `saveas ${target}`, `sav! ${target}`, `up ${target}`, `wq ${target}`, `%w! ${target}`, `1,3w ${target}`, `set nu | w! ${target}`]) {
      for (const command of [`${editor} -c '${ex}' README.md`, `${editor} +'${ex}' README.md`, `${editor} --cmd '${ex}' README.md`, `${editor} -c '${ex}' -c q README.md`]) {
        assert.equal(decision(command), 'block', command);
        assert.equal(decision(`tmux send-keys "${command.replace(/"/g, '')}" Enter`), 'block', command);
      }
    }
  }
});

test('ex commands that do not write elsewhere are allowed on other files', () => {
  for (const command of ["vim -c 'w! notes.txt' README.md", "vim -c 'set nu' README.md", "vim -c '%s/a/b/g' -c wq README.md", "nvim +'w out.txt' README.md", "vim -c 'w !cat' README.md"]) {
    assert.equal(decision(command), 'allow', command);
  }
});

test('with -R, -w -W -V -i and --remote-send are judged as a normal editor', () => {
  for (const editor of ['vim -R', 'vi -R', 'nvim -R', 'view', 'rview']) for (const option of ['-w keys.out', '-W keys.out', '-V9log.txt', '-i viminfo', '--remote-send keys']) {
    assert.equal(decision(`${editor} ${option} work/a/approval.json`), 'block', `${editor} ${option}`);
    assert.equal(decision(`${editor} ${option} README.md`), 'allow', `${editor} ${option}`);
  }
});

test('view +5 goes to a line without running anything', () => {
  for (const command of ['view +5 work/a/approval.json', 'vim -R +12 channel/policy.yaml', 'view + memory/actions.log', 'view +/needle channel/policy.yaml']) {
    assert.equal(decision(command), 'allow', command);
  }
  assert.equal(decision('vim +5 channel/policy.yaml'), 'block');
});

test('view +/text chained with another ex command is judged by what it chains', () => {
  for (const target of ['work/a/approval.json', 'channel/policy.yaml']) {
    for (const command of [String.raw`view +/x/\|wq! ${target}`,`view '+/x/|wq!' ${target}`, `view '+/x/|w! ${target}' README.md`, `vim -R '+/x/|w >> ${target}' README.md`, `view '+/x/|set nu|w! ${target}' README.md`]) {
      assert.equal(decision(command), 'block', command);
    }
  }
  for (const command of ["view '+/x/|set nu' README.md", "view '+/x/|w! notes.txt' README.md", 'view +/needle README.md']) {
    assert.equal(decision(command), 'allow', command);
  }
});
