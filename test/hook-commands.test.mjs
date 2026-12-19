// The hooks against what agents are told to run: every command named by the
// skills and by the help, opening media files and cleaning the temporary folder.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, toNeutral } from '../hooks/run.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const base = mkdtempSync(join(tmpdir(), 'sf-commands-'));
// A stand-in for the system temporary folder, with the project next to it.
const temp = join(base, 'temp');
const root = join(base, 'project');
const saved = Object.fromEntries(['TEMP', 'TMP', 'TMPDIR'].map((name) => [name, process.env[name]]));
for (const name of Object.keys(saved)) process.env[name] = temp;
after(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(base, { recursive: true, force: true });
});

const make = (path) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, '{}');
};
for (const path of ['work/v1/out/video.mp4', 'work/v1/approval.json', 'channel/policy.yaml']) make(join(root, path));
make(join(temp, 'x.txt'));

const decide = (command, cwd = root, tool = 'Bash') => evaluate(toNeutral({ tool_name: tool, tool_input: { command }, cwd }, 'pre', 'claude')).decision;
const expect = (decision, commands, cwd) => {
  for (const command of commands) assert.equal(decide(command, cwd), decision, command);
};

// Every command an agent may read about, spelled as it would run it.
const COMMANDS = {
  init: ['allow', 'init --tool claude'],
  sync: ['allow', 'sync --tool claude --check'],
  doctor: ['allow', 'doctor --json'],
  render: ['allow', 'render v1 --tts silent'],
  'qa-prep': ['allow', 'qa-prep v1'],
  check: ['allow', 'check'],
  approve: ['allow', 'approve v1 --by owner'],
  'publish-plan': ['allow', 'publish-plan v1 --assist tiktok'],
  'publish-log': ['allow', 'publish-log v1 --network tiktok --state confirmed --url https://example.org/v1'],
  connect: ['block', 'connect youtube --allow publish'],
  connections: ['allow', 'connections'],
  disconnect: ['block', 'disconnect youtube --force'],
  schedule: ['allow', 'schedule v1 --at 2030-01-01T10:00:00Z --network youtube'],
  'schedule run': ['block', 'schedule run'],
  reply: ['block', 'reply v1 --network youtube'],
  'metrics import': ['allow', 'metrics import export.csv'],
  'metrics learn': ['allow', 'metrics learn v1'],
  report: ['allow', 'report'],
  'comments triage': ['allow', 'comments triage comments.csv'],
  audit: ['allow', 'audit --json'],
  status: ['allow', 'status'],
  estado: ['allow', 'estado'],
  eval: ['allow', 'eval --offline'],
  'eval new': ['allow', 'eval new --from-lesson 1 --summary "Opening lines need a figure."'],
};

const WITH_SUBCOMMAND = /^(?:schedule run|metrics (?:import|learn)|comments triage|eval new)$/;
const key = (verb, sub) => (WITH_SUBCOMMAND.test(`${verb} ${sub}`) ? `${verb} ${sub}` : verb);

test('every command named by the skills and the help has an expected result', () => {
  const named = new Set();
  const skills = join(repo, '.agents', 'skills');
  for (const skill of readdirSync(skills)) {
    const text = readFileSync(join(skills, skill, 'SKILL.md'), 'utf8');
    for (const [, verb, sub] of text.matchAll(/shortforge ([a-z][a-z-]*)(?: ([a-z]+))?/g)) named.add(key(verb, sub));
  }
  const help = spawnSync(process.execPath, [join(repo, 'cli', 'index.mjs'), '--help'], { encoding: 'utf8' }).stdout;
  for (const [, verb, sub] of help.matchAll(/^ {2}([a-z][a-z-]*)(?: ([a-z]+))?/gm)) named.add(key(verb, sub));
  assert.ok(named.has('publish-plan') && named.has('schedule run'), 'the commands were not read');
  assert.deepEqual([...named].filter((name) => !COMMANDS[name]), [], 'add these to COMMANDS');
});

test('each named command is allowed or blocked as expected', () => {
  for (const [expected, args] of Object.values(COMMANDS)) {
    expect(expected, [`shortforge ${args}`, `node cli/index.mjs ${args}`]);
  }
});

test('commands that publish or send stay blocked', () => {
  expect('block', [
    'shortforge publish v1', 'node cli/index.mjs publish v1', 'shortforge reply v1', 'shortforge send v1', 'shortforge comments reply 1',
    'cd out && shortforge publish; echo done', 'npx shortforge publish "v1"',
  ]);
});

test('an audio or video file is not opened as a command', () => {
  expect('block', [
    '.\\work\\v1\\out\\video.mp4', '& "work/v1/out/video.mp4"', '& .\\work\\v1\\out\\video.mp4', '& "C:\\my videos\\a.mp4"', './work/v1/out/video.mp4',
    'work/v1/out/video.mp4', '& "out/a voice.wav"', 'cd out; .\\video.mp4', 'cd out && ./a.MP3', 'cmd /c work\\v1\\out\\video.mp4', 'powershell -Command "& \'.\\a.mov\'"',
    '. .\\a.webm',
  ]);
  expect('allow', [
    'ffprobe work/v1/out/video.mp4', 'ffmpeg -i in.mp4 \\\n  -vn out.wav', 'ffmpeg -i in.mp4 `\n  "out.wav"', 'ls *.mp4',
    '$video = "work/v1/out/video.mp4"', '$video="a.mp4"; Get-Item $video', 'VIDEO=a.mp4 ffprobe "$VIDEO"', '$clips = @(\n  "a.mp4",\n  "b.mp4"\n)',
    'for f in a.mp4 b.mp4; do ffprobe "$f"; done', 'echo "(video.mp4)"', 'grep -E "x|y.mp4" notes.txt', 'git commit -m "add\nvideo.mp4"',
    'cat <<EOF > list.txt\nwork/a.mp4\nEOF', 'Test-Path .\\work\\v1\\out\\video.mp4',
    // A quoted path is a string in PowerShell.
    '"out/video.mp4" | Split-Path -Leaf', '"a.mp4","b.mp4" | ForEach-Object { ffprobe $_ }', "if (Test-Path a.mp4) { 'a.mp4' }",
    '$name = \'video\'; "$name.mp4"', 'switch ($ext) { ".mp4" { 1 } }', '$p = if ($x) { "a.mp4" } else { "b.mp4" }',
  ]);
});

test('files in the temporary folder can be deleted', () => {
  expect('allow', [
    'Remove-Item $env:TEMP\\x.txt', 'Remove-Item -Recurse -Force "$env:TMP\\made\\deep"', 'Remove-Item ${env:TEMP}\\x.txt', 'Remove-Item $env:Temp\\x.txt', 'del %TEMP%\\x.txt',
    'rm "$TMPDIR/x"', 'rm -rf ${TEMP}/made', 'rm -f $TMP/*.txt', 'rm "$TMPDIR/x.txt" && echo ok',
  ]);
});

test('a variable without "env:" is not followed in PowerShell, where it is empty', () => {
  for (const command of ['Remove-Item -Recurse $TEMP/x.txt', 'rm $TMP/x.txt', 'rm "$TMPDIR/x.txt"']) {
    assert.equal(decide(command, root, 'PowerShell'), 'block', command);
  }
  assert.equal(decide('Remove-Item $env:TEMP\\x.txt', root, 'PowerShell'), 'allow');
});

test('the temporary variables open no way to delete the project', () => {
  const up = '$TMPDIR/../project';
  expect('block', [
    // The folder itself, or out of it.
    'rm -rf "$TMPDIR"', 'rm -rf $TEMP/', 'rm -rf $TMP/.', `rm -rf "${up}/work"`, `rm -rf ${up}`, 'rm -rf $TMPDIR/*/..', 'Remove-Item -Recurse $env:TEMP\\..\\project\\work',
    'rm -rf $TMPDIR$X/a', 'rm -rf "${TMPDIR:-.}/work"',
    // The command gives the variable another value.
    'TMPDIR=.; rm -rf "$TMPDIR/work"', 'export TEMP=$PWD && rm -rf $TEMP/work', '$env:TEMP = "."; Remove-Item -Recurse $env:TEMP\\work',
    '$TEMP="."; rm -r $TEMP/work', '$env:TEMP, $x = ".", 1; Remove-Item $env:TEMP\\work', 'rm -rf $temp/x', 'set TEMP=. & del %TEMP%\\work', 'for TMP in work; do rm -rf "$TMP"/*; done; rm -rf $TMP/v1', 'read -r TMPDIR <<< . && rm -rf "$TMPDIR/work"',
    'unset TMPDIR; rm -rf "$TMPDIR/work"', 'Set-Item Env:\\TEMP .; Remove-Item -Recurse $env:TEMP\\work', ': ${TMPDIR:=.}; rm -rf $TMPDIR/work',
    '[Environment]::SetEnvironmentVariable("TEMP", "."); Remove-Item $env:TEMP\\work',
    '. ./env.sh; rm -rf $TMPDIR/work', 'source env.sh && rm -rf $TMPDIR/work', 'Set-Item Env:\\\\TEMP .; Remove-Item $env:TEMP\\work',
    '$env:TEMP <# c #> = "."; Remove-Item $env:TEMP\\work',
  ]);
});

test('a project inside the temporary folder gets no exception', () => {
  const inside = join(temp, 'project');
  make(join(inside, 'channel', 'profile.md'));
  expect('block', ['rm -rf $TMPDIR/project', 'rm -rf "$TEMP/project/channel"', 'Remove-Item $env:TEMP\\x.txt'], inside);
  expect('block', ['rm -rf $TMPDIR/project'], join(inside, 'channel'));
});

test('a temporary variable that holds the project is not followed', () => {
  process.env.TMPDIR = base;
  try {
    expect('block', ['rm -rf "$TMPDIR/project/channel"', 'rm "$TMPDIR/temp/x.txt"']);
  } finally {
    process.env.TMPDIR = temp;
  }
});
