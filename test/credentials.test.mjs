// "check" rejects a credential pasted into the project, by the shape of the
// value, and leaves alone the hex fingerprints ShortForge writes itself.
// Credential-shaped values are built at run time, so none sits in this file.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logAction } from '../cli/lib/actions.mjs';
import { checkWork, credentialIn } from '../cli/lib/check.mjs';
import { actionKey, transition } from '../cli/lib/external.mjs';
import { seal } from '../cli/lib/seal.mjs';

const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-cred-'))) - 1];
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const hex = (bytes) => randomBytes(bytes).toString('hex');
const sha256 = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const sha1 = () => createHash('sha1').update(randomBytes(16)).digest('hex');
// Real tokens mix in digits; the check relies on that to tell them from words,
// so a generated one always has one (else about 1 run in 1,400 has none).
const withDigit = (value) => `${value.slice(0, -1)}${randomBytes(1)[0] % 10}`;
const b64 = (bytes) => withDigit(randomBytes(bytes).toString('base64url'));
const alnum = (length) => withDigit(randomBytes(length * 2).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, length));
const pem = (kind) => `-----BEGIN ${kind}PRIVATE KEY-----\n${randomBytes(96).toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${kind}PRIVATE KEY-----\n`;

// Each shape: what check must report, and look-alikes it must not.
// Random lowercase letters, without x and y so a run can never spell a
// placeholder such as xxx or your.
const lower = (length) => [...randomBytes(length)].map((b) => 'abcdefghijklmnopqrstuvwz'[b % 24]).join('');

const shapes = {
  'lowercase-only letters after a secret-like key': {
    flagged: [
      `client_secret: ${String.fromCharCode(...Array.from({ length: 24 }, (_, i) => 97 + i))}`, `client_secret: ${lower(24)}`, `token=${lower(32)}`, `"password": "${lower(20)}"`,
      `API_KEY=${lower(12)}${hex(6)}`, `auth: ${lower(28)}`,
    ],
    passed: [
      'client_secret: your-secret-here', 'client_secret: <your client secret here>', 'client_secret: xxxxxxxxxxxxxxxxxxxxxxxx',
      'client_secret: changemechangemechangeme', 'client_secret: exampleclientsecretvalue', 'client_secret: requiredfordesktopclients',
      'client_secret: redactedredactedredacted', 'client_secret: ************************', 'token: kept-in-the-system-keychain',
      'token: stored_in_the_os_keychain_only', `secret: ${'abc'.repeat(8)}`, `client_secret: ${lower(12)}`, `sha256: ${lower(24)}`,
      `checksum: ${lower(24)}`, 'refresh_token: yourrefreshtokengoeshere',
    ],
  },
  'a URL-encoded refresh token': {
    flagged: [`refresh_token=1%2F%2F0${b64(40)}`, `body: grant_type=refresh_token&refresh_token=1%2f%2f0${b64(40)}`, `x%3D1%2F%2F0${b64(40)}`],
    passed: ['refresh tokens start with 1%2F%2F when URL-encoded', `page=1%2F%2F${'a'.repeat(4)}`, `path=21%2F%2F0${b64(40)}`],
  },
  'lowercase hex after a secret-like key': {
    flagged: [
      `client_secret: ${hex(16)}`, `API_KEY=${hex(20)}`, `"apikey": "${hex(16)}"`, `password=${hex(16)}`,
      `aws_secret_access_key = ${hex(20)}`, `"access_key": "${hex(16)}"`, `auth: ${hex(16)}`, `token=${hex(32)}`, `secret: ${hex(16)}`,
    ],
    passed: [
      `sha256: ${sha256()}`, `sha1: ${sha1()}`, `"videoSha256": "${sha256()}"`, `hash: ${sha256()}`, `digest=${sha256()}`,
      `checksum: ${sha256()}`, `etag: "${hex(16)}"`, sha256(), `commit ${sha1()}`, `token: ${'a'.repeat(40)}`, `secret: ${'0'.repeat(32)}`,
    ],
  },
  'a GitHub token': {
    flagged: [`ghp_${alnum(36)}`, `gho_${alnum(36)}`, `ghs_${alnum(36)}`, `github_pat_${alnum(22)}_${alnum(59)}`],
    passed: ['ghp_ tokens are classic GitHub tokens', 'gho_short', 'my_github_pat_note: see docs', 'a ghs_ token expires in an hour'],
  },
  'an sk- API key': {
    flagged: [`sk-${alnum(48)}`, `OPENAI_API_KEY=sk-proj-${b64(60)}`, `sk-ant-api03-${b64(70)}`],
    passed: [`sk-${'your-key-goes-here-this-is-only-a-placeholder'}`, `sk-${alnum(10)}`, `task-sk-${'abcdef'.repeat(6)}`, 'risk-assessment-and-mitigation-strategy-notes'],
  },
  'a PEM private key': {
    flagged: [pem(''), pem('RSA '), pem('EC '), pem('OPENSSH ')],
    passed: [`A PEM file starts with ${pem('').split('\n')[0]} and must stay out of the project.`, `-----BEGIN PUBLIC KEY-----\n${randomBytes(96).toString('base64')}\n`],
  },
  'a bearer token': {
    flagged: [`Authorization: Bearer ${b64(32)}`, `curl -H "authorization: bearer ${b64(40)}"`, `Bearer ${b64(20)}.${b64(40)}.${b64(32)}`],
    passed: ['Authorization: Bearer <token>', 'Authorization: Bearer $TOKEN', 'Bearer your-access-token-goes-here-now', 'the bearer of bad news'],
  },
};

for (const [name, { flagged, passed }] of Object.entries(shapes)) {
  test(`check finds ${name}`, () => {
    for (const text of flagged) assert.ok(credentialIn(text), `not flagged: ${text.slice(0, 24)}...`);
  });
  test(`check does not mistake look-alikes for ${name}`, () => {
    for (const text of passed) assert.equal(credentialIn(text), null, text.slice(0, 60));
  });
}

test('check reports the new shapes in a project without repeating them', () => {
  const root = temp();
  const values = {
    'memory/notes.md': `client_secret: ${hex(16)}\n`,
    'channel/deploy.md': `ghp_${alnum(36)}\n`,
    'work/a/notes/keys.txt': `sk-proj-${b64(60)}\n`,
    'memory/id_rsa.bak': pem('RSA '),
    'work/a/curl.sh': `curl -H "Authorization: Bearer ${b64(32)}"\n`,
  };
  for (const [path, text] of Object.entries(values)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const errors = checkWork(root).errors.filter((e) => /looks like/.test(e));
  for (const file of Object.keys(values)) assert.ok(errors.some((e) => e.startsWith(`${file}: `)), `${file} not flagged:\n${errors.join('\n')}`);
  for (const text of Object.values(values)) {
    for (const piece of text.match(/[\w+/=-]{20,}/g)) assert.ok(!errors.join('\n').includes(piece), 'the value is never repeated');
  }
});

test("ShortForge's own hex fingerprints are never flagged", () => {
  const root = temp();
  const env = { SHORTFORGE_HOME: temp() };
  const item = join(root, 'work', 'demo');
  mkdirSync(join(item, 'out'), { recursive: true });
  mkdirSync(join(root, 'memory'), { recursive: true });
  mkdirSync(join(root, 'channel'), { recursive: true });
  const videoSha256 = sha256();
  const write = (path, value) => writeFileSync(join(root, path), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);

  // approval.json as "shortforge approve" writes it: hashes plus an HMAC seal.
  write('work/demo/approval.json', seal({
    id: 'demo', approvedBy: 'Human', approvedAt: '2026-01-01T00:00:00Z', video: 'out/video.mp4', videoSha256, platforms: ['youtube'], publishPlanSha256: sha256(),
  }, env));
  write('work/demo/qa-report.json', { id: 'demo', videoSha256, verdict: 'pass', reviewer: 'blind-qa' });
  write('work/demo/out/boxes.json', { sourceSha256: sha256(), boxes: [] });
  write('work/demo/publication.json', { id: 'demo', videoSha256, network: 'youtube', url: 'https://youtu.be/abc' });
  // actions.log lines carry the action key (sf- plus hex) and the video hash.
  const key = actionKey({ id: 'demo', videoSha256, network: 'youtube' });
  transition(root, { who: 'scheduler', action: 'publish', network: 'youtube', id: 'demo', key, videoSha256, state: 'planned' });
  logAction(root, { who: 'scheduler', action: 'publish', network: 'youtube', id: 'demo', key, videoSha256, result: 'ok' });
  // Docs and notes that quote git SHAs and checksums.
  write('memory/decisions.md', `- 2026-01-01: merged at ${sha1()} (short ${sha1().slice(0, 7)}).\n- sha256sum video.mp4: ${sha256()}\n- ETag: "${hex(16)}"\n`);
  write('channel/profile.md', `Logo checksum: ${sha256()}\nFonts digest=${sha256()}\n`);

  const errors = checkWork(root).errors.filter((e) => /looks like/.test(e));
  assert.deepEqual(errors, []);
});
