// Gaps left in the guards: a script that moves a whole protected folder, players
// behind a second command, a nested shell or a pipe, and a list's own "remove".
// The hooks are only evaluated; no command here is run.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check as media } from '../hooks/block-media.mjs';
import { check as protect } from '../hooks/protect-files.mjs';
import { evaluate, toNeutral } from '../hooks/run.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-gaps-'));
after(() => rmSync(root, { recursive: true, force: true }));
for (const path of ['work/a/out/video.mp4', 'work/c/approval.json', 'work/d/script.json', 'channel/policy.yaml', 'channel/profile.md', 'memory/actions.log', 'docs/a.md', 'build/x.tmp']) {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), '{}');
}
// As the hook reads them, from both tools.
const expect = (decision, commands, check = evaluate) => {
  for (const command of commands) for (const tool of ['Bash', 'PowerShell']) {
    assert.equal(check(toNeutral({ tool_name: tool, tool_input: { command }, cwd: root }, 'pre', 'claude')).decision, decision, `${tool}: ${command}`);
  }
};
const python = (code) => `python -c "${code}"`;
const node = (code) => `node -e "${code}"`;

test('a script that moves or renames a whole protected folder is refused', () => {
  for (const folder of ['work', './work', 'work/a', 'memory', 'channel', 'channel/']) {
    expect('block', [
      python(`import os; os.rename('${folder}', 'x2')`), python(`import os; os.replace('${folder}','x2')`), python(`import shutil; shutil.move('${folder}', 'x2')`),
      node(`require('fs').renameSync('${folder}','x2')`), node(`fs.rename('${folder}','x2',()=>{})`), node(`require('fs').promises.rename('${folder}', 'x2')`),
      python(`from pathlib import Path; Path('${folder}').rename('x2')`), python(`from shutil import move; move('${folder}','x2')`),
    ]);
  }
  expect('block', [
    `python -c 'import os; os.rename("work","w2")'`, `node -e 'fs.renameSync("channel","c2")'`, `cd docs && ${python("import os; os.rename('../work','w2')")}`,
    python("import shutil as s; s.move('memory','m2')"), python("from os import replace as r; r('work','w2')"), python("import os; os.rename(os.path.abspath('work'),'w2')"),
    python("import os; p='work'; os.rename(p,'w2')"), python("import shutil\nfor d in ['docs', 'memory']: shutil.move(d, 'old')"), python("from pathlib import Path; p=Path('channel'); p.replace('c2')"),
    // The move that would put a file in the place of a protected one.
    python("import os; os.replace('build/x.tmp','work/c/approval.json')"), python("import shutil; shutil.move('build/x.tmp','channel/policy.yaml')"),
  ]);
});

test('moves of other files, and texts that name a folder, pass', () => {
  expect('allow', [
    python("import os; os.rename('build','b2')"), python("import shutil; shutil.move('build/x.tmp','docs')"), node("fs.renameSync('build/x.tmp','work/d/x.tmp')"),
    python("import os; os.rename('work/d','work/e')"), python("import os; os.rename('docs/a.md','docs/work')"), python("import shutil; shutil.move('build/x.tmp','work')"),
    python("print('a work'.replace('work','job'))"), node("console.log('work'.replace('work','job'))"), python("s=open('docs/a.md').read().replace('channel','c'); print(s)"),
    python("s='work'; print(s.replace('w','W'))"), python("import os; print(os.listdir('work'))"), node("console.log(fs.readdirSync('channel'))"),
    python("import os; p='build'; os.rename(p,'work2'); print('work')"), python("df=df.rename(columns={'work':'job'})"), node("list.move('work', 2)"),
  ]);
});

test('taking an element out of a list is not a removal of files', () => {
  expect('allow', [
    python("l=['work']; l.remove('work')"), `python -c 'l=["memory"]; l.remove("memory")'`, python("s={'channel','x'}; s.remove('channel'); print(s)"),
    python("import os; l=os.listdir('.'); l.remove('work'); print(l)"), python("l=['work','a']\nif 'work' in l: l.remove('work')\nprint(len(l))"),
  ]);
});

test('a name that may be more than a list, and a real removal beside one, stay refused', () => {
  expect('block', [
    python("import os; os.remove('work')"), python("from os import remove; remove('work/c')"), python("import os as l; l.remove('work/c')"),
    python("import os; l=['work']; l=os; l.remove('work/c')"), python("import os; l=[os][0]; l.remove('work/c')"), python("import os; l=[1]; l, x = os, 1; l.remove('work/c')"),
    python("import os; l=[1]; (l) = os; l.remove('work/c')"), python("l=[1]\nimport os as l\nl.remove('work/c')"), python("import os\nl=[1]\nfor l in [os]: l.remove('work/c')"),
    python("import os; l=[os]; l[0].remove('work/c')"), python("import os; l=[1]; print(l:=os); l.remove('work/c')"), python("import os; l=[1]; exec('l=os'); l.remove('work/c')"),
    python("l=['work']; l.remove('work'); import shutil; shutil.rmtree('work')"), python("import os; l=['work/c']; [os.remove(x) for x in l]; l.remove('work/c')"),
    python("l.remove('work')"), python("import os; d=['work/c']; d.remove('work/c'); os.unlink('work/c')"),
  ]);
});

test('media: a shell after another "-c", or inside another shell, is read', () => {
  expect('block', [
    'bash -c "ffplay a.mp4"', 'grep -c foo x; bash -c "ffplay a.mp4"', "grep -c foo x && sh -c 'mpv a.mp4'", 'wc -c x | bash -c "vlc a.mp4"', 'git -c a=b log; pwsh -Command "ffplay a.mp4"',
    'cmd /c dir & cmd /c "ffplay a.mp4"', `bash -c "bash -c 'ffplay a.mp4'"`, 'bash -c "\\"ffplay\\" a.mp4"', 'bash -c -- "ffplay a.mp4"', 'bash -c "  ffplay a.mp4"', 'X=$(grep -c a x; bash -c "ffplay a.mp4")',
    'eval "ffplay a.mp4"', 'iex "ffplay a.mp4"', 'timeout 5 ffplay a.mp4', 'timeout -k 1 5s mpv a.mp4', 'env A=1 ffplay a.mp4', '  ffplay a.mp4', 'grep -c foo x; powershell -c "ii a.mp4"',
  ], media);
  expect('allow', [
    'grep -c ffplay x; ls', 'grep -c foo x; bash -c "ffprobe a.mp4"', 'grep -c foo x; bash -c "grep -c \'vlc\' notes.txt"', `bash -c "grep 'ffplay' docs/a.md"`,
    'echo bash ffplay', 'grep -rn "bash -c" docs; grep -c "mpv" x', 'which ffplay', 'command -v ffplay', 'timeout 5 ffprobe a.mp4', 'for p in vlc mpv; do which $p; done',
    'git commit -m "bash -c now reads a player"', 'npm test -- -c x; node a.mjs', 'eval "ffprobe a.mp4"', 'bash -c "wc -c a.mp4"',
  ], media);
});

test('media: PowerShell forms that open a quoted file are refused, and plain strings pass', () => {
  expect('block', [
    '"a.mp4" | ii', "'a.mp4' | Invoke-Item", '"a.mp4","b.mp4" | ii', '"a.mp4" | & ii', 'Get-Item a.mp4 | Invoke-Item', '(Get-Item a.mp4) | ii', 'ls *.mp4 | select -First 1 | ii',
    '"a.mp4" | % { ii $_ }', '"a.mp4" | %{ii $_}', '"a.mp4" | ForEach-Object { Start-Process $_ }', `powershell -c "'a.mp4' | ii"`,
    '.\\"my video.mp4"', './"my video.mp4"', 'out\\"my video.mp4"', '& ("out\\video.mp4")', "&('a.mp4')", '& (("a.mp4"))', '. ("a.mp4")', `powershell -c '& ("a.mp4")'`,
  ], media);
  expect('allow', [
    '"out/video.mp4" | Split-Path -Leaf', '"a.mp4" | % { ffprobe $_ }', '"a.mp4" | Test-Path; ii README.md', '"a.mp4" | Out-File list.txt', 'ls *.mp4 | select Name', '"a.png" | ii',
    '("a.mp4")', 'Get-Item ("a.mp4")', '$x = ("a.mp4")', '& ffprobe ("a.mp4")', '& "ffprobe" "a.mp4"', 'ffprobe .\\"my video.mp4"', 'ls ./"my video.mp4"',
    'git commit -m "a.mp4 | ii"', '"see a.mp4 | ii" | Out-File n.txt', '"a.mp4" | % { $_ }; Get-Item README.md | % { ii $_ }',
  ], media);
});

test('a long script is read in time', () => {
  const start = Date.now();
  for (const filler of ['a'.repeat(100000), "x.replace('a','b');".repeat(2000), 'l.remove(1);'.repeat(1000)]) for (const hook of [media, protect]) expect('allow', [python(filler)], hook);
  assert.ok(Date.now() - start < 8000, `${Date.now() - start} ms`);
});

test('media: a Python string with a prefix is data, and a path glued to a quote is not', () => {
  expect('allow', [
    python("import wave; w=wave.open(f'out/{i}.wav')"), python("import wave; w=wave.open(r'out/a.wav')"), python("print(f'{n}.wav')"), python("print(r'/tmp/a.wav')"),
    `python -c 'import wave; print(wave.open(rb"a.wav").getnframes())'`, python("for p in [f'a.wav']: print(p)"), python("p = r'\\out\\a.wav'; print(p)"),
    python("for p in (r'a.wav'): print(p)"), "python -c \"files=[\n  f'a.wav'\n]\nprint(files)\"", python("log.time('a.wav')"),
  ], media);
  expect('block', [
    'out"/a.mp4"', './"my video.mp4"', 'f"/my video.mp4"', 'r"\\my video.mp4"', '& f"my video.mp4"', '& (r"my video.mp4")', '$(f"/a.mp4")', 'cd out; b"/a.mp4"',
    'sudo f"a.mp4"', 'sudo ("a.mp4")', '. r"a.mp4"',
  ], media);
});

test('a list name that is set in parentheses, or made by a renamed "list", keeps the refusal', () => {
  expect('block', [
    python("import os\nl=[1]\nfor (l) in [os]: l.remove('work/c')"), python("import os\nl=[1]\nfor(l) in [os]: l.remove('work/c')"), python("import os; l=[1]; (l), x = os, 1; l.remove('work/c')"),
    python("l=[1]\nwith open('x') as(l): l.remove('work/c')"), python("from importlib import import_module as list; l=list('os'); l.remove('work/c')"),
    python("from importlib import import_module as sorted; l=sorted('os'); l.remove('work/c')"), python("from importlib import import_module; list=import_module; l=list('os'); l.remove('work/c')"),
    python("import os, importlib; os.listdir=importlib.import_module; l=os.listdir('os'); l.remove('work/c')"), python("import fake as os; l=os.listdir('os'); l.remove('work/c')"),
    python("from names import *; l=list('os'); l.remove('work/c')"),
  ]);
  expect('allow', [
    python("l=['work']; l.remove('work'); print(len(l))"), python("l=list(('work','a')[:1]); print(1)"), python("l=list('ab'); l.remove('a'); print('work')"),
    python("import sys, os; l=os.listdir('.'); l.remove('work'); print(sorted(l))"), python("l=set(['work']); l.remove('work')"),
  ]);
});
