// What "render" with shorts-engine would refuse, before there is a voice: what
// ShortForge itself refuses, and what the engine's own check stage says of the
// plan. It makes no video. Kept from the engine's answer: what does not depend on
// the voice, and needs the size of a clip and not what it shows, so each clip goes
// as a blank picture of that size.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { DEFAULT_LAYERS, ffmpeg, inside, RATE } from './engine.mjs';
import { itemIds, readJson } from './items.mjs';
import { selectProfile } from './platforms.mjs';
import { loadValidators } from './schemas.mjs';
import { describe, licensed, loadShortsEngine, lookOf, refuseBuiltIn, regionShot, SHORTS_ENGINE, sourceHash, tools, translate } from './shorts-engine.mjs';
import { loadLoudness } from './source.mjs';
import { loadStyle } from './style.mjs';

const REFUSED = [
  'ANCLA_INVALIDA', 'ANCLA_NO_ENCONTRADA', 'REGION_INVALIDA', 'REGION_FUERA', 'RECORTE_INVALIDO', 'IMAGEN_CHICA', 'CLIP_CHICO',
  'IMAGEN_ILEGIBLE', 'IMAGEN_GRANDE', 'GLIFO_FALTA', 'COLOR_SIN_CONTRASTE', 'COLOR_IGUAL',
];
// A picture that moves goes further, and needs more pixels, the longer its scene is.
const BY_LENGTH = ['REGION_FUERA', 'IMAGEN_CHICA'];
// Which side of the frame each change to a region pulls in, and its margin in the engine's words.
const SIDES = { right: 'derecha', left: 'izquierda', bottom: 'abajo', top: 'arriba' };
// Where the captions break depends on how long the words last, and with it how wide
// they are: what covers a region with our timing may not with the real voice.
const DOUBTFUL = ['REGION_TAPADA'];
const DOUBT = ' This depends on how long the words of the real voice last, so "render" may take it.';
// A picture that moves goes further the longer its scene is, so its region is judged by the voice.
const MOVING = ' This depends on how long the voice makes the scene, so "render" may take it.';
// Seconds for each word of the stand-in timing, a little faster than a voice.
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
  return { script, asked };
}

/**
 * The files of a translation. One that cannot be used is "missing", and the rest
 * of the plan is still asked about. A missing license or a path outside the
 * project is said by the rest of "check"; a file that is not there, here.
 */
function filesOf({ images, clips, music, font, request }, projectDir, id) {
  const missing = new Set();
  const absent = [];
  const find = (name, asset) => {
    try {
      return licensed(projectDir, asset, id);
    } catch (error) {
      missing.add(name);
      if (error.message.startsWith('no such file')) absent.push(asset);
      return null;
    }
  };
  const all = (assets) => Object.fromEntries(Object.entries(assets).flatMap(([name, asset]) => {
    const file = find(name, asset);
    return file ? [[name, file]] : [];
  }));
  const track = music ? find('music', music) : null;
  // Its settings without the file would stop the engine before it looks at the rest.
  if (!track) delete request.audio.musica;
  return { pictures: all(images), films: all(clips), track, letter: font ? inside(projectDir, font) : null, missing, absent };
}

/** A picture of the size of the frame for each missing file, so the engine can be asked about the rest. */
function standIns(missing, dir) {
  const file = join(dir, 'missing.png');
  writeFileSync(file, createCanvas(1080, 1920).toBuffer('image/png'));
  return Object.fromEntries([...missing].filter((name) => name !== 'music').map((name) => [name, file]));
}

// The first frame of a clip, painted over, at the size it is seen: FFmpeg turns a
// rotated clip, and pixels that are not square are stretched as the engine does.
const BLANK = "scale=w='if(gt(sar,1),round(iw*sar),iw)':h='if(gt(sar,0)*lt(sar,1),round(ih/sar),ih)',setsar=1,drawbox=color=black:t=fill";

/** A blank picture in "dir" for each clip, by the clip's name, and the names of the clips that give none. */
function blanks(films, dir) {
  const pictures = {};
  const broken = [];
  Object.entries(films).forEach(([name, file], i) => {
    const blank = join(dir, `${i}.png`);
    try {
      ffmpeg(['-y', '-i', file, '-frames:v', '1', '-vf', BLANK, blank]);
      pictures[name] = blank;
    } catch {
      broken.push(name);
    }
  });
  return { pictures, broken };
}

/** Whether a clip's color data is one the engine refuses as HDR. */
function hdr(file) {
  try {
    return /bt2020|smpte2084|arib-std-b67/.test(execFileSync(tools().ffprobe, [
      '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=color_space,color_transfer,color_primaries', '-of', 'csv=p=0', file,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return false;
  }
}

/** Whether FFmpeg can draw and write a picture of its own in "dir". */
function draws(dir) {
  try {
    ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=s=16x16', '-frames:v', '1', join(dir, 'own.png')]);
    return true;
  } catch {
    return false;
  }
}

// The engine's decoder fails on a clip that is cut short and on an FFmpeg that
// does not work, with one text for both: about the installation, with the path of
// the program on this computer. Only when FFmpeg works is it the clip's fault.
function failed(problem, clip, dir) {
  if (problem.codigo !== 'PROCESO_FALLIDO') return problem;
  if (!draws(dir)) return { ...problem, ingles: problem.ingles.replace(problem.programa, 'FFmpeg') };
  return { codigo: 'CLIP_ILEGIBLE', ingles: 'Its picture could not be read: the file may be cut short. Download or export it again.', escena: problem.escena, clip };
}

/** What the engine says of one clip, asked about it alone, a line for each scene that uses it. */
async function alone(engine, name, { script, asked, files }) {
  const { version, fps, total, salidas, audio: { lufs }, escenas } = asked.request;
  const shotsOf = ({ parametros }) => parametros.planos ?? [parametros];
  const scenes = escenas.filter((e) => shotsOf(e).some((s) => s.clip === name)).map(({ id, voz: [{ toma }] }) => ({
    id, anim: 'imagen', parametros: { clip: name, modo: 'entera', final: 'congelar' }, voz: [{ toma, frase: 'a' }],
  }));
  try {
    await engine.chequear({ version, fps, total, salidas, audio: { lufs }, escenas: scenes }, {
      palabras: Object.fromEntries(scenes.map(({ voz: [{ toma }] }) => [toma, [{ palabra: 'a', inicio: 0, fin: RATE }]])),
      clips: { [name]: files.films[name] }, ...tools(),
    });
    return [];
  } catch (error) {
    if (!error.codigo) throw error;
    return (error.errores ?? [error]).filter((p) => p.clip === name).map((problem) => {
      const place = asked.places[problem.escena];
      const shot = shotsOf(escenas.find((e) => e.id === problem.escena)).findIndex((s) => s.clip === name);
      const field = place?.scene >= 0 ? ` In render-plan.json: scenes[${place.scene}].layers[${place.shots[shot]}].asset.` : '';
      return describe(failed(problem, name, files.dir), script, asked) + field;
    });
  }
}

/** A shot of a clip as one of a picture, framed the same. */
function asPicture(shot) {
  if (!shot.clip) return shot;
  const { clip, inicio, velocidad, final, ...rest } = shot;
  const uncentered = rest.modo === 'llena' && !rest.proteger && !rest.centro;
  return { ...rest, imagen: clip, ...(uncentered ? { centro: {} } : {}) };
}

function withoutClips(request) {
  const escenas = request.escenas.map((e) => (e.parametros.planos
    ? { ...e, parametros: { ...e.parametros, planos: e.parametros.planos.map(asPicture) } }
    : { ...e, parametros: asPicture(e.parametros) }));
  return { ...request, escenas };
}

/** The line, with the side before the field it is about. */
const withEdge = (line, edge) => (line.includes(' In render-plan.json: ') ? line.replace(' In render-plan.json: ', () => `${edge} In render-plan.json: `) : line + edge);

/** What the engine says of a request, with a stand-in timing for its words. */
async function problemsOf(engine, request, { pictures, track, letter }, script) {
  const words = Object.fromEntries(script.scenes.map((scene, i) => [
    request.escenas[i].voz[0].toma,
    scene.narration.split(/\s+/).filter(Boolean).map((palabra, k) => ({ palabra, inicio: Math.round(k * WORD * RATE), fin: Math.round((k + 0.9) * WORD * RATE) })),
  ]));
  try {
    const sent = withoutClips(request);
    await engine.chequear(letter ? { ...sent, estilo: { ...sent.estilo, letra: letter } } : sent, {
      palabras: words, imagenes: pictures, ...(track ? { musica: track } : {}), ...tools(),
    });
    return [];
  } catch (error) {
    if (!error.codigo) throw error;
    return error.errores ?? [error];
  }
}

const about = (problem) => problem.clip ?? problem.imagen;
const outside = (problem) => (p) => p.codigo === 'REGION_FUERA' && p.escena === problem.escena && about(p) === about(problem);

/**
 * The side of the frame a region goes past, and by how much, found by asking the
 * engine with that margin moved out. "first" is the side to try before the others.
 */
async function past(engine, problem, { script, asked, files }, first) {
  const takes = async (side, pixels) => {
    const request = structuredClone(asked.request);
    request.salidas[0].zonas[0][SIDES[side]] -= pixels;
    return !(await problemsOf(engine, request, files, script)).some(outside(problem));
  };
  for (const side of new Set([first, ...Object.keys(SIDES)].filter(Boolean))) {
    let high = asked.request.salidas[0].zonas[0][SIDES[side]];
    if (!high || !await takes(side, high)) continue;
    let low = 0;
    while (high - low > 1) {
      const middle = high - low > 32 ? low + 16 : Math.floor((low + high) / 2);
      if (await takes(side, middle)) high = middle;
      else low = middle;
    }
    return ` It goes past the ${side} margin by ${high} px or less.`;
  }
  return '';
}

/** Which side a region goes past, and a side of it pulled in until the engine takes it, said as what to write. */
async function smaller(engine, problem, job) {
  const { script, asked, files } = job;
  const name = about(problem);
  const scene = asked.request.escenas.findIndex((e) => e.id === problem.escena);
  const { parametros } = asked.request.escenas[scene] ?? {};
  const shots = parametros?.planos ?? [parametros];
  const shot = regionShot(shots, name);
  const region = shots[shot]?.proteger;
  if (!region) return { edge: '', fix: '' };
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
      const side = 'ancho' in change ? ('x' in change ? 'left' : 'right') : ('y' in change ? 'top' : 'bottom');
      return { edge: await past(engine, problem, job, side), fix: ` It is too ${'ancho' in change ? 'wide' : 'tall'}: the engine takes it with ${written}.` };
    }
  }
  return { edge: await past(engine, problem, job), fix: '' };
}

/** Whether a problem is of a picture that moves, so it is judged by how long its scene is. */
function moves(problem, { asked }) {
  const { parametros } = asked.request.escenas.find((e) => e.id === problem.escena) ?? {};
  return (parametros?.planos ?? [parametros]).some((s) => nameOf(s) === about(problem) && s.movimiento);
}

/**
 * The engine puts a title clear of the region and of the captions on screen with
 * it, and the voice says which those are: how long the title stays and when each
 * caption comes in. With a move or more pictures, where each one is also depends
 * on how long the scene is.
 */
function titleDoubt(problem, { asked }) {
  const { parametros } = asked.request.escenas.find((e) => e.id === problem.escena);
  const shots = parametros.planos ?? [parametros];
  const length = shots.length > 1 || shots[0].movimiento ? ', and on how long it makes the scene' : '';
  return ` This depends on which captions the voice puts on screen with the title${length}, so "render" may take it.`;
}

/** A clip goes to the engine as a picture: what it says of one is said of the clip. */
function ofClip(problem, { asked }) {
  if (problem.codigo !== 'IMAGEN_CHICA' || !(problem.imagen in asked.clips)) return problem;
  return { ...problem, codigo: 'CLIP_CHICO', ingles: problem.ingles.replace('Image is ', 'Clip is ') };
}

/**
 * The errors and notes "check" adds for the videos not rendered yet. What stops
 * the engine from being asked is left to the rest of "check" and to "render".
 */
export async function preflight(projectDir, { load } = {}) {
  const errors = [];
  const notes = [];
  let engine;
  const validators = loadValidators();
  for (const id of itemIds(projectDir)) {
    let job;
    try {
      job = asking(projectDir, id, validators);
    } catch (error) {
      // "render" reads the same things the same way, so it stops here too.
      for (const line of error.problems ?? [error.message]) errors.push(`work/${id}/render-plan.json: ${line}`);
      continue;
    }
    if (!job) continue;
    let stills;
    try {
      engine ??= await loadShortsEngine(load);
      stills = mkdtempSync(join(tmpdir(), 'shortforge-check-'));
      job.files = { ...filesOf(job.asked, projectDir, id), dir: stills };
      for (const asset of job.files.absent) notes.push(`work/${id}/render-plan.json: no such file: ${asset}. "render" will refuse the video until it is there; the rest of the plan was checked without it.`);
      const { pictures, broken } = blanks(job.files.films, stills);
      for (const name of broken) {
        const said = await alone(engine, name, job);
        errors.push(...said.map((line) => `work/${id}/render-plan.json: ${line}`));
        if (!said.length) notes.push(`work/${id}/render-plan.json: no frame of ${job.asked.clips[name]} could be read; the rest of the plan was checked without it.`);
        job.files.missing.add(name);
      }
      // It gives a picture, so the rest is checked with it, but "render" refuses it.
      for (const name of Object.keys(pictures).filter((n) => hdr(job.files.films[n]))) {
        errors.push(...(await alone(engine, name, job)).map((line) => `work/${id}/render-plan.json: ${line}`));
      }
      job.files.pictures = { ...job.files.pictures, ...pictures, ...standIns(job.files.missing, stills) };
      const found = (await problemsOf(engine, job.asked.request, job.files, job.script))
        .filter((p) => [...REFUSED, ...DOUBTFUL].includes(p.codigo) && !job.files.missing.has(about(p)))
        .map((p) => ofClip(p, job));
      const lines = new Map();
      for (const problem of found) {
        // The same region can be crossed once for each caption: one line says it.
        // A title is apart, as what to change for it is not what to change for them.
        const what = about(problem) ?? problem.campo;
        const key = [problem.codigo, problem.escena, what, problem.id === 'titulo'].join(' ');
        if (lines.has(key)) continue;
        const moving = BY_LENGTH.includes(problem.codigo) && moves(problem, job);
        const doubt = DOUBTFUL.includes(problem.codigo) ? (problem.id === 'titulo' ? titleDoubt(problem, job) : DOUBT) : moving ? MOVING : '';
        const { edge, fix } = !doubt && problem.codigo === 'REGION_FUERA' ? await smaller(engine, problem, job) : { edge: '', fix: doubt };
        lines.set(key, { to: doubt ? notes : errors, line: withEdge(describe(problem, job.script, job.asked), edge) + fix });
      }
      for (const { to, line } of lines.values()) to.push(`work/${id}/render-plan.json: ${line}`);
    } catch (error) {
      notes.push(`work/${id}: shorts-engine could not be asked whether "render" would take the plan (${error.message})`);
    } finally {
      if (stills) rmSync(stills, { recursive: true, force: true });
    }
  }
  return { errors, notes };
}
