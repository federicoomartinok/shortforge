// Follow-ups of the December 2026 audit review (PR #36): two false positives and
// three gaps in the guards added there.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check as media } from '../hooks/block-media.mjs';
import { check as protect } from '../hooks/protect-files.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-followups-'));
after(() => rmSync(root, { recursive: true, force: true }));
for (const path of ['work/a/out/video.mp4', 'work/c/approval.json', 'channel/policy.yaml', 'memory/actions.log', 'docs/a.md']) {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), '{}');
}
const decision = (hook, command) => hook({ event: 'pre-shell', cwd: root, command }).decision;

test('script removals use the same folder checks as shell removals', () => {
  for (const folder of ['work', 'work/a', 'memory', 'channel']) {
    assert.equal(decision(protect, `python -c "import shutil; shutil.rmtree('${folder}')"`), 'block', folder);
    assert.equal(decision(protect, `node -e "require('fs').rmSync('${folder}',{recursive:true})"`), 'block', folder);
    assert.equal(decision(protect, `node -e "require('fs').readdirSync('${folder}')"`), 'allow', folder);
  }
  assert.equal(decision(protect, `python -c "import shutil; shutil.rmtree('docs')"`), 'allow');
  assert.equal(decision(protect, `python -c "print(open('channel/policy.yaml').read())"`), 'allow');
});

test('tar checks archive output paths when creating an archive', () => {
  for (const options of ['-cf work/c/approval.json', 'czf memory/actions.log', '--create --file=channel/policy.yaml', '-cfchannel/policy.yaml']) {
    assert.equal(decision(protect, `tar ${options} docs`), 'block', options);
  }
});

test('media: an option named -c of another program is not a shell script', () => {
  for (const command of ['grep -c vlc notes.txt', 'git -c core.pager=cat log', 'rg -c mpv docs', 'sort -c a.txt']) {
    assert.equal(decision(media, command), 'allow', command);
  }
});

test('media: script options still work after shell flags and their values', () => {
  for (const command of [
    'powershell -ExecutionPolicy Bypass -Command "vlc a.mkv"',
    'pwsh -ep bypass -c "mpv a.mp4"',
    'powershell -WindowStyle Hidden -c "vlc a.mkv"',
    'bash --login -c "mpv a.mp4"',
    'bash --norc -c "vlc a.mkv"',
    'bash -o pipefail -c "mpv a.mp4"',
    'su -c "mpv a.mp4"',
  ]) assert.equal(decision(media, command), 'block', command);
  for (const tool of ['grep', 'rg', 'sort', 'git']) {
    assert.equal(decision(media, `${tool} -c vlc notes`), 'allow', tool);
  }
});

test('media: a player after a brace or a call operator inside a shell is refused', () => {
  for (const command of ['pwsh -NoProfile -Command "& { mpv a.mp4 }"', 'powershell -c "{ vlc a.mkv }"', 'bash -c "{ mpv a.mp4; }"']) {
    assert.equal(decision(media, command), 'block', command);
  }
});

test('tar: creating or listing an archive is fine, extracting over protected files is not', () => {
  for (const command of ['tar -czf out.tgz docs', 'tar czf out.tgz docs', 'tar --create -f out.tar docs', 'tar -tf a.tar']) {
    assert.equal(decision(protect, command), 'allow', command);
  }
  for (const command of ['tar -xf a.tar', 'tar xzf a.tar', 'tar --extract -f a.tar -C work/a', 'tar -xzf a.tgz -C work/a']) {
    assert.equal(decision(protect, command), 'block', command);
  }
});

test('git stash: the value of -m is a message, not a path', () => {
  for (const command of ['git stash push -m x -u', 'git stash push --message x -u', 'git stash save -u "set aside"', 'git stash push -u -m x']) {
    assert.equal(decision(protect, command), 'block', command);
  }
  assert.equal(decision(protect, 'git stash push -m x docs/a.md'), 'allow');
});

test('rsync: a remote destination is not a local path', () => {
  assert.equal(decision(protect, 'rsync -a --delete docs/ host:work/'), 'allow');
  assert.equal(decision(protect, 'rsync -a --delete docs/ ci@example.com:work/a/'), 'allow');
  assert.equal(decision(protect, 'rsync -a --delete docs/ work/a/'), 'block');
});
