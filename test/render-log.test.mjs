// The log each render keeps: its stages and the engine's warnings, also when it
// fails or is killed, and never taken for the log of another video.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkWork } from '../cli/lib/check.mjs';
import { ffmpeg } from '../cli/lib/engine.mjs';
import { sha256 } from '../cli/lib/hash.mjs';
import { readLog } from '../cli/lib/render-log.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';

const { aviso, conjunto, diagnostico } = await import(new URL('./errores.mjs', import.meta.resolve('shorts-engine')).href);
const temps = [];
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });

const film = join(temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-log-film-'))) - 1], 'film.mp4');
ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=red:s=1080x1920:r=30:d=0.4', '-pix_fmt', 'yuv420p', film]);
PROVIDERS.tone = { synthesize: () => ({ samples: new Float32Array(2400), sampleRate: 24000 }) };

function project() {
  const root = temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-log-'))) - 1];
  cpSync(fileURLToPath(new URL('../examples/demo-channel', import.meta.url)), root, { recursive: true, filter: (path) => !/[\\/](out|qa-input|tall-tree|venus-day)$/.test(path) });
  const item = join(root, 'work', 'glass-rain');
  const plan = JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8'));
  mkdirSync(join(root, 'art'));
  writeFileSync(join(root, 'art', 'rain.mp4'), 'a clip');
  writeFileSync(join(root, 'art', 'rain.mp4.license.json'), '{"license":"CC0-1.0","source":"drawn by this test"}');
  writeFileSync(join(item, 'render-plan.json'), JSON.stringify({ ...plan, scenes: plan.scenes.map((s) => ({ ...s, layers: [{ type: 'clip', asset: 'art/rain.mp4' }, { type: 'caption' }] })) }));
  const scenes = plan.scenes.map((s) => s.scene);
  return {
    root, item, scenes,
    log: () => readLog(join(item, 'out', 'render-log.json')),
    attempt: () => readLog(join(item, 'out', 'render-attempt.json')),
    notes: () => checkWork(root, { id: 'glass-rain' }).notes.filter((n) => /render-log|render-attempt|warned/.test(n)),
    make: (play) => renderItem(root, 'glass-rain', { engine: 'shorts-engine', tts: 'tone', load: async () => engine(play) }),
  };
}

// An engine that says what the real one does while it works, and copies a video.
const engine = (play = () => {}) => ({
  chequear: async () => [],
  async renderizar({ escenas }, { trabajo, alAvanzar, alAvisar }) {
    await alAvanzar({ etapa: 'chequeo', id: 'vertical' });
    await play(alAvisar);
    for (const etapa of ['salida', 'loudnorm', 'CODIFICADOR', 'firmas', 'mezcla']) await alAvanzar({ etapa });
    mkdirSync(trabajo, { recursive: true });
    cpSync(film, join(trabajo, 'salida.mp4'));
    writeFileSync(join(trabajo, 'linea.json'), JSON.stringify({ escenas: escenas.map((_, i) => ({ inicio: i, fin: i + 1, subtitulos: [] })) }));
    return { version: '9.9.9', salidas: [{ mp4: join(trabajo, 'salida.mp4') }] };
  },
});

test('a render logs its stages and the warnings, with their scene, and check shows them', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const p = project();
  const [first, second] = p.scenes;
  const made = await p.make(async (warn) => {
    await warn(aviso('VOZ_SIN_SUBTITULO', { salida: 'vertical', escena: second, dicho: 'some words' })); // 0.2.0 leaves the scene in the text
    await warn({ codigo: 'NEW_CODE', escena: first, ingles: 'Something else.' });
    await wait(150);
  });
  assert.ok(existsSync(made.mp4));
  const log = p.log();
  assert.deepEqual([log.id, log.engine, log.engineVersion, log.status], ['glass-rain', 'shorts-engine', '9.9.9', 'finished']);
  assert.equal(log.videoSha256, sha256(readFileSync(made.mp4)));
  assert.deepEqual(log.stages.map((s) => [s.stage, s.status]), ['pictures', 'voice', 'check', 'render', 'verify', 'stills'].map((stage) => [stage, 'done']));
  assert.ok(log.stages[2].seconds >= 0.1, 'the check waited');
  assert.ok(log.seconds >= log.stages[2].seconds);
  assert.deepEqual(log.warnings.map((w) => [w.code, w.scene]), [['VOZ_SIN_SUBTITULO', second], ['NEW_CODE', first]]);
  assert.equal(p.attempt(), null, 'nothing is left of the attempt');
  const notes = p.notes();
  assert.equal(notes.length, 2);
  assert.match(notes[0], new RegExp(`shorts-engine warned: .*VOZ_SIN_SUBTITULO: .*Scene ${second} `));
  assert.match(notes[1], new RegExp(`shorts-engine warned: scene ${first}: NEW_CODE: Something else\\.`));
});

test('an approved video gets one line, with no advice to render again', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const p = project();
  await p.make((warn) => warn({ codigo: 'NEW_CODE', ingles: 'Change this.' }));
  const publication = { id: 'glass-rain', results: [{ platform: 'youtube', status: 'published', videoSha256: p.log().videoSha256, at: '2026-01-15T12:00:00Z', url: 'https://example.com/v' }] };
  writeFileSync(join(p.item, 'publication.json'), JSON.stringify(publication));
  assert.deepEqual(checkWork(p.root, { id: 'glass-rain' }).errors.filter((e) => /publication\.json: \//.test(e)), [], 'the fixture is valid');
  assert.deepEqual(p.notes(), ['work/glass-rain: shorts-engine gave 1 warning(s) for this video: see out/render-log.json']);
});

test('the log of another render is not taken for the one of this video', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const p = project();
  const made = await p.make((warn) => warn({ codigo: 'NEW_CODE', ingles: 'Old news.' }));
  const file = join(p.item, 'out', 'render-log.json');
  const own = readFileSync(file);
  writeFileSync(made.mp4, Buffer.concat([readFileSync(made.mp4), Buffer.from('x')]));
  assert.deepEqual(p.notes(), ['work/glass-rain: out/render-log.json is of another render: its times and warnings are not of this video']);
  cpSync(film, made.mp4);
  assert.match(p.notes().join(), /warned: NEW_CODE: Old news/);
  writeFileSync(file, own.subarray(0, 40));
  assert.deepEqual(p.notes(), ['work/glass-rain: out/render-log.json cannot be read, so what the engine warned about is not known']);
  rmSync(file);
  assert.match(p.notes().join(), /there is no out\/render-log\.json, so what the engine warned about is not known/);
});

test('a render that fails keeps its times and its error, naming the clip and the scene the engine gives', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const p = project();
  await p.make((warn) => warn({ codigo: 'NEW_CODE', ingles: 'Of the good video.' }));
  const good = p.log();
  const scene = p.scenes[1];
  const broken = () => conjunto([diagnostico('PROCESO_FALLIDO', { programa: 'ffmpeg', paso: 'clip decoding', etapa: 'clip', escena: scene, clip: 'clip-1' }, 'x')]);
  await assert.rejects(p.make(async () => { await wait(150); throw broken(); }),
    (error) => error.message.includes(`scene ${scene}, layer clip (art/rain.mp4): PROCESO_FALLIDO: `));
  const attempt = p.attempt();
  assert.equal(attempt.status, 'failed');
  assert.deepEqual(attempt.stages.map((s) => [s.stage, s.status]), [['pictures', 'done'], ['voice', 'done'], ['check', 'stopped']]);
  assert.ok(attempt.stages[2].seconds >= 0.1);
  assert.match(attempt.error, /PROCESO_FALLIDO/);
  assert.deepEqual(p.log(), good, 'the video there keeps its own log');
  const notes = p.notes();
  assert.equal(notes.length, 2);
  assert.match(notes[0], /the last render failed in stage "check", [\d.]+ s into it and [\d.]+ s in all \(pictures [\d.]+ s, voice [\d.]+ s, check [\d.]+ s\): .*PROCESO_FALLIDO.* \(out\/render-attempt\.json\)\. out\/video\.mp4 is from an earlier render/);
  assert.match(notes[1], /Of the good video/);
  // One that works takes the attempt away.
  await p.make();
  assert.deepEqual([p.attempt(), p.notes()], [null, []]);
});

test('a first render that fails is told by check, with no video there', async () => {
  const p = project();
  PROVIDERS.mute = { synthesize: () => { throw new Error(`no voice today, token ya29.${'aB3_'.repeat(20)}`); } };
  await assert.rejects(renderItem(p.root, 'glass-rain', { engine: 'shorts-engine', tts: 'mute', load: async () => engine() }), /no voice today/);
  assert.match(p.notes().join(), /the last render failed in stage "voice", .*no voice today/);
  assert.doesNotMatch(readFileSync(join(p.item, 'out', 'render-attempt.json'), 'utf8'), /aB3_aB3_/, 'a credential is not written');
});

test('a render that is killed leaves the stage it was in and for how long', { timeout: 60000 }, async () => {
  const p = project();
  mkdirSync(join(p.root, 'tts'), { recursive: true });
  writeFileSync(join(p.root, 'tts', 'slow.mjs'), 'export const synthesize = () => new Promise(() => setInterval(() => {}, 1000));');
  const script = join(p.root, 'run.mjs');
  const lib = (name) => pathToFileURL(fileURLToPath(new URL(`../cli/lib/${name}.mjs`, import.meta.url))).href;
  writeFileSync(script, `import { renderItem } from '${lib('render')}';
await renderItem(process.argv[2], 'glass-rain', { engine: 'shorts-engine', tts: 'slow', load: async () => ({ chequear: async () => [] }) });`);
  const child = spawn(process.execPath, [script, p.root], { stdio: 'ignore', windowsHide: true });
  try {
    // Until the first beat: the time of the stage is kept with nothing new to tell.
    const limit = Date.now() + 25000;
    while (!(p.attempt()?.stages.at(-1)?.seconds > 1)) {
      assert.ok(Date.now() < limit, 'the time of a stage going on is never written');
      assert.equal(child.exitCode, null, 'the render is still going');
      await wait(100);
    }
    assert.match(p.notes().join(), /a render has not finished: in stage "voice"/);
  } finally {
    child.kill('SIGKILL');
    await once(child, 'exit');
  }
  assert.equal(p.attempt().status, 'running');
  assert.match(p.notes().join(), /the last render was cut short in stage "voice", [\d.]+ s into it/);
});
