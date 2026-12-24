// The bridge to shorts-engine, the new engine (an optional npm dependency).
// The only file that knows its field names, which are in Spanish: everything that
// goes in or comes out of here uses ShortForge's own.
//
// To teach it a new layer, add it to LAYERS: the fields it takes and what it puts
// in the scene ("shot") that is sent. Whatever is not there is refused by name.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { INSTALLATION } from './docs.mjs';
import { binary, fingerprint, inside } from './engine.mjs';
import { sha256, sha256File } from './hash.mjs';

export const SHORTS_ENGINE = 'shorts-engine';
/** The name on the command line of ShortForge's own engine, which no plan writes. */
export const BUILT_IN = 'built-in';

const RATE = 48000;
const PAUSE = 0.3 * RATE; // after each scene's voice, as the built-in engine leaves
const WORDS = 3; // per caption
const LOUDNESS = { min: -24, max: -12 }; // what "audio.lufs" takes there
const LANGUAGES = ['en', 'es']; // of the few words it can draw by itself
// A card there always has a heading. Without a label it gets this line, not words
// nobody wrote.
const NO_LABEL = '—';

const LAYERS = {
  background: { fields: [], put: () => {} },
  image: { fields: ['asset'], put: (shot, scene, layer) => { shot.asset = layer.asset; } },
  text: { fields: [], put: (shot, scene) => { shot.title = scene.onScreen; } },
  label: { fields: [], put: (shot, scene) => { shot.label = scene.label; } },
  caption: { fields: [], put: (shot) => { shot.captions = true; } },
};

// The settings of the plan's "music", and their names there. What a plan leaves
// out is left out, so the engine uses its own value.
const MUSIC = { volume: 'volumen', rise: 'subida', start: 'desde' };

const wayOut = (id, music) => `To draw it as it is, use the usual engine: shortforge render ${id} --engine ${BUILT_IN}${music ? ' (it has no music: take "music" out of render-plan.json first)' : ''}`;
const takeOf = (index) => `scene-${index + 1}`;
const imageOf = (index) => `image-${index + 1}`;

function readScene(scene, layers, problem) {
  const shot = {};
  const seen = new Set();
  for (const layer of layers) {
    const known = Object.hasOwn(LAYERS, layer.type) ? LAYERS[layer.type] : null;
    if (!known) {
      problem(layer.type, 'shorts-engine does not draw this layer');
      continue;
    }
    if (seen.has(layer.type)) problem(layer.type, 'shorts-engine draws only one per scene');
    seen.add(layer.type);
    for (const field of Object.keys(layer)) {
      if (field !== 'type' && !known.fields.includes(field)) problem(layer.type, `shorts-engine has no "${field}" setting`);
    }
    known.put(shot, scene, layer);
  }
  if (!shot.captions) problem('caption', 'it is missing, and shorts-engine cannot leave the captions out');
  if (shot.asset && shot.label) problem('label', 'shorts-engine has no place for it over a picture');
  if (!shot.asset && !shot.title) problem('text', 'a scene with no picture is a card, which needs this layer and the "onScreen" text of the script');
  return shot;
}

/**
 * What shorts-engine is asked for, from the script and the layers of each scene.
 * Draws and reads nothing. Throws one line per thing it cannot do.
 */
export function translate({ id, script, layers, fps, safeArea, lufs, voice, music }) {
  const problems = [];
  if (voice === 'silent') problems.push('voice "silent": shorts-engine needs a real voice, so give --audio <file> or --tts <voice>');
  if (!(lufs >= LOUDNESS.min && lufs <= LOUDNESS.max)) {
    problems.push(`audio.lufs is ${lufs} in shortforge.config.yaml: shorts-engine takes ${LOUDNESS.min} to ${LOUDNESS.max}`);
  }
  const images = {};
  const scenes = script.scenes.map((scene, i) => {
    const shot = readScene(scene, layers[i], (layer, message) => problems.push(`scene ${scene.id}, layer ${layer}: ${message}`));
    if (shot.asset) images[imageOf(i)] = shot.asset;
    return {
      id: scene.id,
      ...(shot.asset
        ? { anim: 'imagen', parametros: { imagen: imageOf(i), modo: 'entera', ...(shot.title ? { titulo: shot.title } : {}) } }
        : { anim: 'tarjeta', parametros: { rotulo: shot.label ?? NO_LABEL, texto: shot.title } }),
      voz: [{ toma: takeOf(i), frase: scene.narration, pausa: PAUSE }],
      subtitulos: { palabras: WORDS },
    };
  });
  if (problems.length) throw new Error([...problems, wayOut(id, music)].join('\n'));
  const language = script.language.toLowerCase().split(/[-_]/)[0];
  const { top, right, bottom, left } = safeArea;
  const tuned = Object.entries(MUSIC).filter(([name]) => music?.[name] !== undefined).map(([name, theirs]) => [theirs, music[name]]);
  return {
    images,
    ...(music ? { music: music.asset } : {}),
    request: {
      version: 1,
      fps,
      ...(LANGUAGES.includes(language) ? { idioma: language } : {}),
      audio: { lufs, ...(tuned.length ? { musica: Object.fromEntries(tuned) } : {}) },
      // The channel's style (font, colors, captions) goes here once the engine takes it.
      total: 0, // verdicts, which ShortForge has none of
      salidas: [{ id: 'vertical', formato: 'vertical', zonas: [{ nombre: 'platform', arriba: top, derecha: right, abajo: bottom, izquierda: left }] }],
      escenas: scenes,
    },
  };
}

// The layer behind a text or a field the engine names in an error.
const layerOf = (name = '') => ({ etiqueta: 'label', rotulo: 'label', texto: 'text', titulo: 'text' }[name] ?? (name.startsWith('subtitulo') ? 'caption' : null));

// Where its English texts name a field of its own, by code: the words of a script
// could be the same. test/shorts-engine-codes.test.mjs goes through every code.
const ONE_FILE = [['use one file per take in voz/', 'use a voice module (--tts), which gives one file per scene']];
const SAYS = {
  FRASES_JUNTAS: ONE_FILE,
  FRASE_PARTIDA: ONE_FILE,
  RITMOS_DISTINTOS: ONE_FILE,
  CORTES_DUDOSOS: ONE_FILE,
  RITMO_DUDOSO: [['The frase has', 'The narration has'], ['says this frase', 'says this narration']],
  MUSICA_MUDA: [['audio.musica.desde', '"start"']],
  MUSICA_CORTA: [['audio.musica.desde', '"start"']],
  BLOQUE_NO_ENTRA: [['Lower subtitulos.palabras.', 'Use shorter words.']],
  SOLAPE: [['Lower subtitulos.palabras.', 'Use shorter words.'], ['Shorten it, change estilo.lugar or', 'Shorten it or']],
  VOZ_SIN_SUBTITULO: [['Write those words in titulo, or shorten estilo.titulo.dura', 'To show only the title, write those words in "onScreen"']],
  TITULO_CON_SUBTITULOS: [[', or remove estilo.titulo to let the title leave before the first caption', '']],
};

// The layer of the codes that come with no field.
const LAYER = { VOZ_SIN_SUBTITULO: 'text', TITULO_CON_SUBTITULOS: 'text' };

/** An engine error or warning as a line: its scene here, its code and its English text. */
export function describe({ codigo, ingles, escena, toma, id, campo, imagen }, script) {
  const scene = escena ?? script.scenes.find((_, i) => takeOf(i) === toma)?.id;
  const layer = imagen ? 'image' : LAYER[codigo] ?? layerOf(id ?? campo?.split('/').at(-1));
  const where = codigo.startsWith('MUSICA_') ? 'music' : [scene && `scene ${scene}`, layer && `layer ${layer}`].filter(Boolean).join(', ');
  const text = (SAYS[codigo] ?? []).reduce((said, [theirs, ours]) => said.replaceAll(theirs, ours), ingles);
  return `${where ? `${where}: ` : ''}${codigo}: ${text}`;
}

function failure(error, id, script, music) {
  if (!error.codigo) return error;
  const lines = (error.errores ?? [error]).map((e) => describe(e, script));
  const detail = error.detalle ? `\n${error.detalle}` : '';
  return Object.assign(new Error(`shorts-engine could not make the video:\n${lines.join('\n')}${detail}\n${wayOut(id, music)}`), { cause: error });
}

/**
 * What a video was made from, as one hash. The built-in engine's covers the
 * script, the plan and the images; the bytes of the music are added to it here.
 */
export function sourceHash(plan, script, projectDir) {
  const base = fingerprint(plan, script, projectDir);
  return plan.music ? sha256(`${base}\n${hashOf(projectDir, plan.music.asset)}`) : base;
}

function hashOf(projectDir, asset) {
  const file = resolve(projectDir, asset); // "check" reports one outside the project
  return statSync(file, { throwIfNoEntry: false })?.isFile() ? sha256File(file) : 'missing';
}

/** Every file a plan uses, with its hash now. */
export function hashFiles({ scenes, music }, projectDir) {
  const assets = scenes.flatMap((s) => s.layers.filter((l) => l.asset).map((l) => l.asset));
  return new Map([...assets, ...(music ? [music.asset] : [])].map((asset) => [asset, hashOf(projectDir, asset)]));
}

/** A file of the project that is there, with its license beside it. */
export function licensed(projectDir, asset) {
  const file = inside(projectDir, asset);
  if (!existsSync(`${file}.license.json`)) throw new Error(`no license file for ${asset} (expected ${asset}.license.json)`);
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`no such file: ${asset}`);
  return file;
}

/** The files of a translation, by the engine's names. */
export function locate({ images, music }, projectDir) {
  return {
    pictures: Object.fromEntries(Object.entries(images).map(([name, asset]) => [name, licensed(projectDir, asset)])),
    track: music ? licensed(projectDir, music) : null,
  };
}

/** What "sourceHash" covers, for a message about a video that is out of date. */
export const sourcesOf = (plan) => (plan.music ? 'the script, plan, images or music' : 'the script, plan or images');

/** Loaded only when it is chosen, so the usual engine works without it. */
export async function loadShortsEngine(load = () => import('shorts-engine')) {
  try {
    return await load();
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    throw new Error(`shorts-engine is not installed: run "npm ci" in ${INSTALLATION}`);
  }
}

// It also needs FFprobe, which comes in the same folder as FFmpeg.
function tools() {
  const ffmpeg = binary();
  const ffprobe = join(dirname(ffmpeg), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
  return { ffmpeg, ffprobe: existsSync(ffprobe) ? ffprobe : 'ffprobe' };
}

/**
 * Makes the video in "workDir". The voice is "recording" (one file) or "takes"
 * (a file per scene). Returns the mp4, the engine's version and, in frames, where
 * each scene and caption ended up.
 */
export async function renderShorts(engine, asked, { id, script, projectDir, workDir, recording, takes, warn = console.warn }) {
  const { request, music } = asked;
  const { pictures, track } = locate(asked, projectDir);
  try {
    const { version, salidas: [output] } = await engine.renderizar(request, {
      trabajo: workDir,
      imagenes: pictures,
      ...(track ? { musica: track } : {}),
      ...(recording ? { grabacion: recording } : { voces: Object.fromEntries(takes.map((file, i) => [takeOf(i), file])) }),
      ...tools(),
      alAvisar: (warning) => warn(`warning: shorts-engine: ${describe(warning, script)}`),
    });
    const line = JSON.parse(readFileSync(join(dirname(output.mp4), 'linea.json'), 'utf8'));
    return {
      version,
      mp4: output.mp4,
      scenes: line.escenas.map((scene) => ({
        start: scene.inicio, end: scene.fin, captions: scene.subtitulos.map((c) => ({ start: c.inicio, end: c.fin })),
      })),
    };
  } catch (error) {
    throw failure(error, id, script, music);
  }
}
