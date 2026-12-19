// Cases found by the December 2026 security audit (security/AUDIT-2026-12.md).
// Each list holds commands the guard let through before, and the ordinary ones
// that must keep working.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check as media } from '../hooks/block-media.mjs';
import { check as protect } from '../hooks/protect-files.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-audit-'));
after(() => rmSync(root, { recursive: true, force: true }));
for (const path of ['work/a/out/video.mp4', 'work/c/approval.json', 'channel/policy.yaml', 'memory/actions.log', 'work/d/script.json']) {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), '{}');
}

const shell = (command) => ({ event: 'pre-shell', cwd: root, command });
const protectedFrom = (command) => protect(shell(command)).decision;

test('approval.json cannot be written by hand through a wrapper, a terminal or a script', () => {
  for (const command of [
    'sh -c "echo {} > work/a/approval.json"',
    'bash -lc "cp x work/a/approval.json"',
    'cmd /c copy x work\\a\\approval.json',
    'powershell -c "Set-Content work/a/approval.json {}"',
    'echo {} > work/a/approval.json',
    `python -c "open('work/a/approval.json','w').write('{}')"`,
  ]) assert.equal(protectedFrom(command), 'block', command);
});

test('the approve command itself is not refused: the owner says OK and the orchestrator runs it', () => {
  for (const command of [
    'shortforge approve a --by owner',
    'node cli/index.mjs approve a --by owner --platforms youtube',
    'node cli/index.mjs --dir . approve a --by owner',
  ]) assert.equal(protectedFrom(command), 'allow', command);
});

test('naming the approve command in text that only reads or prints it is fine', () => {
  for (const command of [
    'grep -rn "shortforge approve" docs',
    'git commit -m "docs: shortforge approve is the human step"',
    'echo "run shortforge approve yourself"',
    'git log --oneline',
    'node cli/index.mjs status',
    'shortforge render a',
  ]) assert.equal(protectedFrom(command), 'allow', command);
});

test('media: a player started through a wrapper, a handler or an output device is refused', () => {
  for (const command of [
    'cmd /c start x.mp4',
    'powershell -c "Start-Process x.mp4"',
    'powershell -Command "ii a.wav"',
    'bash -c "vlc x.mp4"',
    "sh -c 'mpv a.mp3'",
    `python -c "import os;os.startfile('x.mp4')"`,
    'rundll32 url.dll,FileProtocolHandler x.mp4',
    'ffmpeg -i x.mp4 -f sdl2 -',
    'ffmpeg -i x.wav -f alsa default',
    'ffmpeg -i x.wav -f pulse default',
    'ffmpeg -i x.wav -f audiotoolbox -',
  ]) assert.equal(media(shell(command)).decision, 'block', command);
});

test('media: ordinary ffmpeg and shell work still passes', () => {
  for (const command of [
    'ffmpeg -i x.mp4 -f mp4 out.mp4', 'ffmpeg -i x.mp4 -f null -', 'ffmpeg -i a.wav -f wav b.wav', 'bash -c "ls"',
    'cmd /c dir', 'powershell -c "Get-Item x.mp4"', 'node -e "console.log(1)"',
  ]) assert.equal(media(shell(command)).decision, 'allow', command);
});

test('a folder that holds protected files is not overwritten by rsync, tar, unzip, 7z, awk or a stash', () => {
  for (const command of [
    'rsync -a --delete empty/ work/a/',
    'rsync -a --delete empty/ work/a/out/',
    'rsync -a x.json work/c/approval.json',
    'tar -xf a.tar -C work/a',
    'tar -C work/a -xf a.tar',
    'unzip -o a.zip -d work/a',
    '7z x a.7z -owork/a',
    'awk -i inplace 1 channel/policy.yaml',
    'git stash -u',
    'git stash push --include-untracked',
  ]) assert.equal(protectedFrom(command), 'block', command);
});

test('the same tools on files that hold nothing protected, or only listing, pass', () => {
  for (const command of [
    'rsync -a src/ build/', 'tar -xf a.tar -C build', 'tar -tf a.tar', 'unzip -l a.zip', '7z l a.7z',
    'awk 1 work/d/script.json', 'git stash list', 'git stash',
  ]) assert.equal(protectedFrom(command), 'allow', command);
});

test('the list of keychain entries is private to the user, like the files beside it', { skip: process.platform === 'win32' && 'file modes do not apply on Windows' }, async () => {
  const { statSync } = await import('node:fs');
  const { tokenStore } = await import('../providers/social/store.mjs');
  const home = mkdtempSync(join(tmpdir(), 'sf-audit-home-'));
  after(() => rmSync(home, { recursive: true, force: true }));
  const memory = new Map();
  const keyring = async () => ({ get: (a) => memory.get(a) ?? null, set: (a, b) => memory.set(a, b), delete: (a) => memory.delete(a) });
  const store = tokenStore({ env: { SHORTFORGE_HOME: home }, projectDir: root, keyring, warn: () => {} });
  assert.equal(await store.save('youtube', { refreshToken: 'r', clientId: 'c' }), 'keychain');
  assert.equal(statSync(join(home, 'keychain.json')).mode & 0o077, 0);
});
