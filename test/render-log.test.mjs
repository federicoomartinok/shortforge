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
import { NOT_MEASURED } from '../cli/lib/composition.mjs';
import { ffmpeg } from '../cli/lib/engine.mjs';
import { sha256 } from '../cli/lib/hash.mjs';
import { outcome, readLog, warningLines } from '../cli/lib/render-log.mjs';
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
  const said = []; // the summary of the last render that worked
  return {
    root, item, scenes, said,
    log: () => readLog(join(item, 'out', 'render-log.json')),
    attempt: () => readLog(join(item, 'out', 'render-attempt.json')),
    notes: () => checkWork(root, { id: 'glass-rain' }).notes.filter((n) => /render-log|render-attempt|warned/.test(n)),
    make: (play) => renderItem(root, 'glass-rain', { engine: 'shorts-engine', tts: 'tone', load: async () => engine(play), onEnd: (lines) => said.splice(0, said.length, ...lines) }),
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
  const said = t.mock.method(console, 'warn', () => {});
  const p = project();
  const [first, second] = p.scenes;
  const made = await p.make(async (warn) => {
    await warn(aviso('VOZ_SIN_SUBTITULO', { salida: 'vertical', escena: second, dicho: 'some words' })); // the engine leaves the scene in the text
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
  const short = [
    `scene ${second}: the title is on screen while the voice says other words, so the captions show too. To show only the title, write those words in "onScreen", or shorten "title.seconds". [VOZ_SIN_SUBTITULO]`,
    `scene ${first}: Something else. [NEW_CODE]`,
  ];
  assert.deepEqual(notes, short.map((line) => `work/glass-rain: shorts-engine warned: ${line}`));
  assert.match(log.warnings[0].message, /The voice says “some words” while the title is on screen/, 'the log has it whole');
  // The render says the same, at the end and not as they come.
  assert.deepEqual(said.mock.calls, []);
  // This engine does not report where things are: see composition.test.mjs.
  assert.deepEqual(p.said.slice(0, -1), [...short.map((line) => `warning: ${line}`), `problem: ${NOT_MEASURED}: the shorts-engine that made it does not report it, or not in a way this version of ShortForge reads`]);
  assert.match(p.said.at(-1), /^Rendered in [\d.]+ s: pictures [\d.]+ s, voice [\d.]+ s, check [\d.]+ s, render [\d.]+ s, verify [\d.]+ s, stills [\d.]+ s\. Full log: work\/glass-rain\/out\/render-log\.json$/);
});

test('a time is rounded before it is split into minutes', () => {
  const said = (seconds) => /^Rendered in (.*?): /.exec(outcome({ status: 'finished', seconds, stages: [] }, 'log'))[1];
  assert.deepEqual([0, 59.9, 59.95, 60, 119.4, 119.7, 120, 125].map(said), ['0 s', '59.9 s', '1 min 0 s', '1 min 0 s', '1 min 59 s', '2 min 0 s', '2 min 0 s', '2 min 5 s']);
});

test('equal warnings are one line, and the ones that do not fit are counted', async () => {
  const p = project();
  const scenes = p.scenes;
  await p.make(async (warn) => {
    for (const escena of scenes) for (const dicho of ['one', 'two']) await warn(aviso('VOZ_SIN_SUBTITULO', { salida: 'vertical', escena, dicho }));
    await warn(aviso('ORDEN_SIN_VERIFICAR', { salida: 'vertical', ciegos: [], dudosos: [{ desde: 1, hasta: 2, tope: 0.5 }], total: 1, escenas: scenes.slice(0, 2) }));
    for (const codigo of ['A_CODE', 'B_CODE']) await warn({ codigo, ingles: 'Once.' });
  });
  const log = p.log();
  assert.equal(log.warnings.length, scenes.length * 2 + 3, 'none is lost');
  assert.deepEqual(log.warnings.find((w) => w.code === 'ORDEN_SIN_VERIFICAR').scenes, scenes.slice(0, 2));
  const lines = warningLines(log, 'the-log');
  assert.equal(lines.length, 4);
  assert.ok(lines[0].startsWith(`${scenes.length} scenes (${scenes.join(', ')}): the title is on screen`), lines[0]);
  assert.equal(lines[1], `2 scenes (${scenes.slice(0, 2).join(', ')}): the image changes too little to know whether it froze from 1.00 s to 2.00 s. Watch those parts of the video before publishing it. [ORDEN_SIN_VERIFICAR]`);
  const more = { warnings: [...log.warnings, { code: 'C_CODE', todo: 'x' }, { code: 'C_CODE', todo: 'x' }] };
  assert.equal(warningLines(more, 'the-log').length, 4);
  assert.equal(warningLines(more, 'the-log').at(-1), '3 more warnings of 2 other kinds: see the-log');
  assert.equal(warningLines(more).length, 5, 'with no log to send to, all of them');
  // The same code with other advice is another line.
  const two = { warnings: [{ code: 'A_CODE', scene: 'a', todo: 'Cut it.' }, { code: 'A_CODE', scene: 'b', todo: 'Move it.' }, { code: 'A_CODE', scene: 'c', todo: 'Cut it.' }] };
  assert.deepEqual(warningLines(two, 'the-log'), ['2 scenes (a, c): Cut it. [A_CODE]', 'scene b: Move it. [A_CODE]']);
});

test('the summary has the seconds to watch, in order, and how many parts it leaves out', async () => {
  const p = project();
  const part = (desde) => ({ desde, hasta: desde + 0.5, mas: true, segundos: 1 });
  await p.make((warn) => warn(aviso('ORDEN_SIN_VERIFICAR', { salida: 'vertical', ciegos: [part(9)], dudosos: [1, 3, 5, 7, 8].map(part), total: 3, escenas: p.scenes.slice(0, 1) })));
  assert.equal(p.said[0], `warning: scene ${p.scenes[0]}: the image changes too little to know whether it froze from 1.00 s to 1.50 s, from 3.00 s to 3.50 s, from 5.00 s to 5.50 s, from 9.00 s to 9.50 s and in 2 more parts. Watch those parts of the video before publishing it. [ORDEN_SIN_VERIFICAR]`);
});

test('music that repeats too often is one short line, with what to do', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const p = project();
  await p.make((warn) => warn(aviso('MUSICA_REPITE_MUCHO', { cada: '1.0', veces: 9, dura: '2.0', minimo: 6 })));
  assert.equal(p.said[0], 'warning: the music is short for the video, so the same part repeats too often. Use at least 6 s of music: a longer file or a lower "start". [MUSICA_REPITE_MUCHO]');
});

test('a log that cannot be replaced does not cost the video, and the summary is said all the same', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const p = project();
  await p.make();
  const file = join(p.item, 'out', 'render-log.json');
  const old = readFileSync(file, 'utf8');
  // On Windows, another program has it open. Elsewhere that stops nothing, so there is a folder in its place.
  let release = () => {};
  if (process.platform === 'win32') {
    const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$f = [IO.File]::Open('${file}', 'Open', 'Read', 'Read'); 'open'; [Console]::In.ReadLine(); $f.Close()`], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    await once(holder.stdout, 'data');
    release = async () => {
      holder.stdin.end('\n');
      await once(holder, 'close');
    };
  } else {
    rmSync(file);
    mkdirSync(join(file, 'x'), { recursive: true });
  }
  let made;
  try {
    made = await p.make((warn) => warn({ codigo: 'NEW_CODE', ingles: 'Look at this.' }));
  } finally {
    await release();
  }
  const { videoSha256 } = JSON.parse(readFileSync(join(p.item, 'out', 'engine-report.json'), 'utf8'));
  assert.equal(sha256(readFileSync(made.mp4)), videoSha256, 'the new video is in place');
  assert.equal(p.said[0], 'warning: Look at this. [NEW_CODE]');
  assert.match(p.said.at(-1), /^Rendered in .*\. Its log could not be written\.$/);
  assert.equal(p.attempt(), null);
  assert.ok(console.warn.mock.calls.some(({ arguments: [line] }) => /could not write .*render-log\.json/.test(line)));
  if (process.platform === 'win32') assert.equal(readFileSync(file, 'utf8'), old);
});

test('what was thrown is told whole, also when its message cannot be changed', async () => {
  const p = project();
  await p.make();
  const frozen = Object.freeze(Object.assign(new Error('frozen cause'), { codigo: undefined, extra: 7 }));
  const signal = AbortSignal.timeout(1);
  while (!signal.aborted) await wait(5); // its own timer does not keep Node running
  const late = signal.reason;
  for (const [thrown, message] of [[late, late.message], [frozen, 'frozen cause'], ['only a text', 'only a text']]) {
    PROVIDERS.broken = { synthesize: () => { throw thrown; } };
    const error = await renderItem(p.root, 'glass-rain', { engine: 'shorts-engine', tts: 'broken', load: async () => engine() }).then(() => assert.fail('it was made'), (e) => e);
    assert.ok(error instanceof Error);
    assert.equal(error.message.split('\n')[0], message);
    assert.match(error.message, /\nThe render failed in stage "voice", scene .*\n.*still the previous video/);
    assert.equal(error.cause, thrown);
    assert.equal(p.attempt().error, message);
    if (thrown === frozen) assert.equal(error.extra, 7, 'what others read of it is kept');
  }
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
  assert.match(p.notes().join(), /warned: Old news\. \[NEW_CODE\]/);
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
  await assert.rejects(p.make(async (warn) => { await warn({ codigo: 'LATE_CODE', ingles: 'Before it failed.' }); await wait(150); throw broken(); }),
    ({ message, scenes }) => {
      assert.deepEqual(scenes, [scene]);
      assert.match(message, /\nwarning: Before it failed\. \[LATE_CODE\]\n/);
      assert.ok(message.includes(`scene ${scene}, layer clip (art/rain.mp4): PROCESO_FALLIDO: `), message);
      assert.equal(message.split('PROCESO_FALLIDO').length, 2, 'the error is said once');
      const [last, still] = message.split('\n').slice(-2);
      assert.match(last, new RegExp(`^The render failed in stage "check", scene ${scene}, after [\\d.]+ s \\(pictures [\\d.]+ s, voice [\\d.]+ s, check [\\d.]+ s\\)\\. Full log: work/glass-rain/out/render-attempt\\.json$`));
      assert.match(still, /video\.mp4 is still the previous video/);
      return true;
    });
  const attempt = p.attempt();
  assert.equal(attempt.status, 'failed');
  assert.deepEqual(attempt.stages.map((s) => [s.stage, s.status]), [['pictures', 'done'], ['voice', 'done'], ['check', 'stopped']]);
  assert.ok(attempt.stages[2].seconds >= 0.1);
  assert.match(attempt.error, /PROCESO_FALLIDO/);
  assert.doesNotMatch(attempt.error, /Full log/);
  assert.equal(attempt.scene, scene);
  assert.deepEqual(p.log(), good, 'the video there keeps its own log');
  const notes = p.notes();
  assert.equal(notes.length, 2);
  assert.match(notes[0], /The render failed in stage "check", scene .*\nout\/video\.mp4 is from an earlier render\.\n/);
  assert.ok(notes[0].endsWith(`${attempt.error}\nshorts-engine warned: Before it failed. [LATE_CODE]`), 'the whole error, and what the engine warned before it');
  assert.match(notes[1], /Of the good video/);
  // One that works takes the attempt away.
  await p.make();
  assert.deepEqual([p.attempt(), p.notes()], [null, []]);
});

test('a render cut between its video and its log is not told as an earlier one', async () => {
  const p = project();
  await p.make();
  const cut = { ...p.log(), status: 'running', pid: 0 };
  writeFileSync(join(p.item, 'out', 'render-attempt.json'), JSON.stringify(cut));
  assert.match(p.notes()[0], /The last render was cut short.*\nout\/video\.mp4 is from an earlier render\./, 'the video there has its own log');
  // The log there is still the one of the video before.
  writeFileSync(join(p.item, 'out', 'render-log.json'), JSON.stringify({ ...p.log(), videoSha256: '0'.repeat(64) }));
  assert.match(p.notes()[0], /The last render was cut short/);
  assert.doesNotMatch(p.notes()[0], /earlier render/);
});

test('a first render that fails is told by check, with no video there', async () => {
  const p = project();
  PROVIDERS.mute = { synthesize: () => { throw new Error(`no voice today, token ya29.${'aB3_'.repeat(20)}`); } };
  await assert.rejects(renderItem(p.root, 'glass-rain', { engine: 'shorts-engine', tts: 'mute', load: async () => engine() }), /no voice today/);
  assert.match(p.notes().join(), new RegExp(`The render failed in stage "voice", scene ${p.scenes[0]}, after [\\s\\S]*no voice today`));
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
    assert.match(p.notes().join(), /A render has not finished, and is in stage "voice", scene /);
  } finally {
    child.kill('SIGKILL');
    await once(child, 'exit');
  }
  assert.equal(p.attempt().status, 'running');
  assert.match(p.notes().join(), /The last render was cut short in stage "voice", scene .*, after [\d.]+ s/);
});
