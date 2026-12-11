// Review of #52, minor items: ex prefixes and commands that write, `-i NONE`, emacs --eval, and $'...' newlines.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check as protect } from '../hooks/protect-files.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-ex-minors-'));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'work', 'a'), { recursive: true });
mkdirSync(join(root, 'channel'), { recursive: true });
writeFileSync(join(root, 'work', 'a', 'approval.json'), '{}');
writeFileSync(join(root, 'channel', 'policy.yaml'), 'a: 1\n');
writeFileSync(join(root, 'memory-actions.log'), '');
const decision = (command) => protect({ event: 'pre-shell', cwd: root, command }).decision;
const TARGETS = ['channel/policy.yaml', 'work/a/approval.json'];

test('ex prefixes and wrappers do not hide a write on a protected file', () => {
  for (const target of TARGETS) {
    for (const ex of [`silent w ${target}`, `silent! w! ${target}`, `sil keepj w ${target}`, `noautocmd w ${target}`, `verbose w ${target}`, `g/x/w ${target}`, `g!/x/w >> ${target}`, `v#x#w ${target}`, `windo w ${target}`, `bufdo! w ${target}`, `argdo w ${target}`, `file ${target}`, `f! ${target}`, `execute 'w ${target}'`, `silent g/x/w ${target}`]) {
      for (const editor of ['vim', 'view', 'nvim', 'vim -R']) {
        assert.equal(decision(`${editor} -c '${ex}' README.md`), 'block', `${editor} ${ex}`);
      }
    }
  }
});

test('writefile() and scripts run by the editor are judged', () => {
  for (const target of TARGETS) {
    for (const ex of [`call writefile([], '${target}')`, `call writefile(['x'], "${target}", 'a')`, `py3 open('${target}', 'w').write('x')`, `python3 open('${target}','a')`, `lua io.open('${target}', 'w')`, `perl open(F, '>${target}')`]) {
      const quote = ex.includes('"') ? "'" : '"';
      assert.equal(decision(`vim -c ${quote}${ex}${quote} README.md`), 'block', ex);
    }
  }
  assert.equal(decision(`vim -c "call writefile([], g:name)" README.md`), 'block', 'a path computed at run time');
  assert.equal(decision(`vim -c "call writefile([], 'notes.txt')" README.md`), 'allow');
  assert.equal(decision(`vim -c "py3 print(1)" README.md`), 'allow');
});

test('those ex commands stay allowed when they touch nothing protected', () => {
  for (const command of ["vim -c 'silent w notes.txt' README.md", "vim -c 'g/x/s//y/' -c wq README.md", "vim -c 'windo set nu' README.md", "vim -c 'silent! keepj %s/a/b/ge' -c wq README.md", "vim -c 'file notes.txt' README.md", "vim -c 'g/x/w notes.txt' README.md"]) {
    assert.equal(decision(command), 'allow', command);
  }
});

test('-i NONE writes no viminfo: a read-only editor stays read-only', () => {
  for (const target of [...TARGETS, 'README.md']) {
    for (const command of [`view -i NONE ${target}`, `vim -R -i NONE ${target}`, `view -i NONE +5 ${target}`]) {
      assert.equal(decision(command), 'allow', command);
    }
  }
  assert.equal(decision('view -i other.info work/a/approval.json'), 'block');
  assert.equal(decision('view -i NONE -w keys.out work/a/approval.json'), 'block');
  assert.equal(decision("view -i NONE -c 'w! channel/policy.yaml' README.md"), 'block');
});

test('emacs --eval is judged by the files it names', () => {
  for (const target of TARGETS) {
    for (const command of [`emacs --eval '(write-region "x" nil "${target}")' README.md`, `emacs --batch --eval='(write-file "${target}")'`, `emacsclient --eval '(append-to-file 1 2 "${target}")'`, `emacs -nw --eval '(shell-command "echo x > ${target}")' README.md`]) {
      assert.equal(decision(command), 'block', command);
    }
  }
  assert.equal(decision(`emacs --eval '(write-region "x" nil (concat "work/a/" "approval.json"))' README.md`), 'block', 'a path computed at run time');
  assert.equal(decision(`emacs --eval '(write-region "x" nil "notes.txt")' README.md`), 'allow');
  assert.equal(decision(`emacs --eval '(message "hi")' README.md`), 'allow');
});

test("view with $'...' and a newline written \\n or \\x0a runs the chained command", () => {
  for (const target of TARGETS) {
    for (const command of [`view $'+/x/\\nwq!' ${target}`, `view $'+/x/\\x7cwq!' ${target}`, `view $'+/x/\\174wq!' ${target}`, `view $'+/x/\\x0awq!' ${target}`, `view $'+/x/\\rwq!' ${target}`, `view $'+/x/\\nw! ${target}' README.md`, `vim -R $'+/x/\\x7cw >> ${target}' README.md`, `view $'+set nu\\nw! ${target}' README.md`, `view +/x/\\\\nwq! ${target}`]) {
      assert.equal(decision(command), 'block', command);
    }
    assert.equal(decision(`view $'+5' ${target}`), 'allow');
  }
  assert.equal(decision(`view $'+/x/\\nw! notes.txt' README.md`), 'allow');
  assert.equal(decision(`view $'+/x/\\nset nu' README.md`), 'allow');
});
