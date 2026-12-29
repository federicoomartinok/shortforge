// What "render" with shorts-engine would refuse after making the voice, asked of
// the engine's own check stage before there is one. It makes no video, but with
// nothing to refuse the engine draws every frame in memory and reads each clip,
// so it takes a while. Kept from its answer: anchors and protected regions.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_LAYERS, RATE } from './engine.mjs';
import { itemIds, readJson } from './items.mjs';
import { selectProfile } from './platforms.mjs';
import { loadValidators } from './schemas.mjs';
import { describe, loadShortsEngine, locate, lookOf, refuseBuiltIn, regionShot, SHORTS_ENGINE, sourceHash, tools, translate } from './shorts-engine.mjs';
import { loadLoudness } from './source.mjs';
import { loadStyle } from './style.mjs';

const REFUSED = ['ANCLA_INVALIDA', 'ANCLA_NO_ENCONTRADA', 'REGION_INVALIDA', 'REGION_FUERA'];
// Where the captions break depends on how long the words last, and with it how wide
// they are: what covers a region with our timing may not with the real voice.
const DOUBTFUL = ['REGION_TAPADA'];
const DOUBT = ' This depends on how long the words of the real voice last, so "render" may take it.';
// Seconds for each word of the stand-in timing, a little faster than a voice: a
// picture that moves grows with its seconds. That covers a zoom, not every pan: the
// engine can refuse a region of a panned picture that it takes in a longer scene.
const WORD = 0.25;
// How far a side of a region is pulled in to find one the engine takes, in
// fractions of the picture: from under a pixel up.
const STEPS = [0.0001, 0.001, 0.01, 0.03];
const NAMES = { x: 'x', y: 'y', ancho: 'width', alto: 'height' };
const round = (value) => Math.round(value * 10000) / 10000;
const nameOf = (shot) => shot?.clip ?? shot?.imagen;

/** The request and files for a video not rendered yet, or nothing when there is nothing to ask. */
function asking(projectDir, id, validators) {
  const dir = join(projectDir, 'work', id);
  const read = (name) => {
    const data = readJson(join(dir, `${name}.json`));
    return data && validators[name](data) ? data : null;
  };
  const script = read('script');
  const plan = read('render-plan');
  if (!script || !plan || existsSync(join(dir, 'approval.json'))) return null;
  let shorts = plan.engine === SHORTS_ENGINE;
  if (!shorts) {
    try {
      refuseBuiltIn(plan);
    } catch {
      shorts = true; // it asks for something only shorts-engine draws
    }
  }
  if (!shorts) return null;
  // A video already made from these same files has been through the whole check.
  if (existsSync(join(dir, 'out', 'video.mp4')) && readJson(join(dir, 'out', 'engine-report.json'))?.sourceSha256 === sourceHash(plan, script, projectDir)) return null;
  const of = (scene) => plan.scenes.find((s) => s.scene === scene.id);
  const asked = translate({
    id, script, layers: script.scenes.map((s) => of(s)?.layers ?? DEFAULT_LAYERS), pauses: script.scenes.map((s) => of(s)?.pauseAfter),
    order: plan.scenes.map((s) => s.scene), fps: plan.fps ?? 30, safeArea: selectProfile(projectDir, read('idea')).safeArea,
    lufs: loadLoudness(projectDir), voice: 'file', music: plan.music, look: lookOf(plan), style: loadStyle(projectDir),
  });
  return { script, asked, files: locate(asked, projectDir, id) };
}

/** What the engine says of a request, with a stand-in timing for its words. */
async function problemsOf(engine, request, { pictures, films, track, letter }, script) {
  const words = Object.fromEntries(script.scenes.map((scene, i) => [
    request.escenas[i].voz[0].toma,
    scene.narration.split(/\s+/).filter(Boolean).map((palabra, k) => ({ palabra, inicio: Math.round(k * WORD * RATE), fin: Math.round((k + 0.9) * WORD * RATE) })),
  ]));
  try {
    await engine.chequear(letter ? { ...request, estilo: { ...request.estilo, letra: letter } } : request, {
      palabras: words, imagenes: pictures, ...(Object.keys(films).length ? { clips: films } : {}), ...(track ? { musica: track } : {}), ...tools(),
    });
    return [];
  } catch (error) {
    if (!error.codigo) throw error;
    return error.errores ?? [error];
  }
}

/** A side of the "protect" region pulled in until the engine takes it, said as what to write. */
async function smaller(engine, problem, { script, asked, files }) {
  const name = problem.clip ?? problem.imagen;
  const scene = asked.request.escenas.findIndex((e) => e.id === problem.escena);
  const { parametros } = asked.request.escenas[scene] ?? {};
  const shots = parametros?.planos ?? [parametros];
  const shot = regionShot(shots, name);
  const region = shots[shot]?.proteger;
  // A picture that moves grows with its seconds: a size that passes our timing may not pass the voice's.
  if (!region || shots[shot].movimiento) return '';
  const still = (p) => p.codigo.startsWith('REGION_') && p.escena === problem.escena && (p.clip ?? p.imagen) === name;
  for (const step of STEPS) {
    const narrow = round(region.ancho - step);
    const low = round(region.alto - step);
    for (const change of [{ ancho: narrow }, { x: round(region.x + step), ancho: narrow }, { alto: low }, { y: round(region.y + step), alto: low }]) {
      const request = structuredClone(asked.request);
      const theirs = request.escenas[scene].parametros;
      (theirs.planos ? theirs.planos[shot] : theirs).proteger = { ...region, ...change };
      if ((await problemsOf(engine, request, files, script)).some(still)) continue;
      const written = Object.entries(change).map(([key, value]) => `"${NAMES[key]}": ${value}`).join(' and ');
      return ` It is too ${'ancho' in change ? 'wide' : 'tall'}: the engine takes it with ${written}.`;
    }
  }
  return '';
}

/**
 * The errors and notes "check" adds for the videos not rendered yet. What stops
 * the engine from being asked is left to the rest of "check" and to "render".
 * "say" gets a line before a wait that can be long.
 */
export async function preflight(projectDir, { load, say = () => {} } = {}) {
  const errors = [];
  const notes = [];
  let engine;
  const validators = loadValidators();
  for (const id of itemIds(projectDir)) {
    let job;
    try {
      job = asking(projectDir, id, validators);
    } catch {
      continue;
    }
    if (!job) continue;
    try {
      engine ??= await loadShortsEngine(load);
      if (Object.keys(job.files.films).length) say(`work/${id}: asking shorts-engine about the plan; it reads every clip, so this can take a while`);
      const found = (await problemsOf(engine, job.asked.request, job.files, job.script)).filter((p) => [...REFUSED, ...DOUBTFUL].includes(p.codigo));
      const lines = new Map();
      for (const problem of found) {
        // The same region can be crossed once for each caption: one line says it.
        const what = problem.codigo.startsWith('REGION_') ? problem.clip ?? problem.imagen ?? '' : problem.campo;
        const key = [problem.codigo, problem.escena, what].join(' ');
        if (lines.has(key)) continue;
        const more = problem.codigo === 'REGION_FUERA' ? await smaller(engine, problem, job) : DOUBTFUL.includes(problem.codigo) ? DOUBT : '';
        lines.set(key, { to: DOUBTFUL.includes(problem.codigo) ? notes : errors, line: describe(problem, job.script, job.asked) + more });
      }
      for (const { to, line } of lines.values()) to.push(`work/${id}/render-plan.json: ${line}`);
    } catch (error) {
      notes.push(`work/${id}: shorts-engine could not be asked whether "render" would take the plan (${error.message})`);
    }
  }
  return { errors, notes };
}
