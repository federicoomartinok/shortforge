// The bridge to shorts-engine, the new engine (an optional npm dependency).
// The only file that knows its field names, which are in Spanish: everything that
// goes in or comes out of here uses ShortForge's own.
//
// To teach it a new layer, add it to LAYERS: the fields it takes and what it puts
// in the scene ("shot") that is sent. Whatever is not there is refused by name.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { INSTALLATION } from './docs.mjs';
import { binary, fingerprint, inside } from './engine.mjs';
import { sha256, sha256File } from './hash.mjs';
import { styleFor } from './style.mjs';

export const SHORTS_ENGINE = 'shorts-engine';
/** The name on the command line of ShortForge's own engine, which no plan writes. */
export const BUILT_IN = 'built-in';

const RATE = 48000;
const PAUSE = 0.3; // seconds after each scene's voice, as the built-in engine leaves
const WORDS = 3; // in each caption when the plan only gives lines: the engine asks for both, and this is its own count
const LOUDNESS = { min: -24, max: -12 }; // what "audio.lufs" takes there
const LANGUAGES = ['en', 'es']; // of the few words it can draw by itself
// A card there always has a heading. Without a label it gets this line, not words
// nobody wrote.
const NO_LABEL = '—';

// Pictures and clips are the shots of a scene, one after another in the order of
// the plan. The settings only shorts-engine has, and what each one becomes there.
const MOVES = { in: 'acercar', out: 'alejar', left: 'izquierda', right: 'derecha', up: 'arriba', down: 'abajo' };
const part = ({ x, y, width, height }) => ({ x, y, ancho: width, alto: height });
const FRAMING = {
  fit: (value) => ({ modo: value === 'fill' ? 'llena' : 'entera' }),
  crop: (value) => ({ recorte: part(value) }),
  protect: (value) => ({ proteger: part(value) }),
  center: (value) => ({ centro: value }),
  transition: () => ({ transicion: 'golpe' }), // "punch", the only one
  at: (value) => ({ en: typeof value === 'string' ? value.replace(/^end/, 'fin') : value }),
};
const PICTURE = {
  move: ({ type, speed }) => ({ movimiento: { tipo: MOVES[type], ...(speed === undefined ? {} : { velocidad: speed }) } }),
};
const CLIP = {
  start: (value) => ({ inicio: value }),
  speed: (value) => ({ velocidad: value }),
  freeze: (value) => (value ? { final: 'congelar' } : {}),
};
const SETTINGS = { ...FRAMING, ...PICTURE, ...CLIP };
// The settings of the texts only shorts-engine has.
const TEXTS = ['highlight', 'words', 'lines'];
const isShot = ({ type }) => type === 'image' || type === 'clip';

const LAYERS = {
  background: { fields: [], put: () => {} },
  image: { fields: ['asset', ...Object.keys(FRAMING), ...Object.keys(PICTURE)], put: (shot, scene, layer) => { shot.shots.push(layer); } },
  clip: { fields: ['asset', ...Object.keys(FRAMING), ...Object.keys(CLIP)], put: (shot, scene, layer) => { shot.shots.push(layer); } },
  text: { fields: ['highlight'], put: (shot, scene, { highlight }) => { shot.title = scene.onScreen; shot.highlight = highlight; } },
  label: { fields: [], put: (shot, scene) => { shot.label = scene.label; } },
  caption: { fields: ['words', 'lines'], put: (shot, scene, { type, ...settings }) => { shot.captions = settings; } },
  note: { fields: [], put: (shot, scene) => { shot.note = scene.note; shot.credited = true; } },
  number: { fields: ['at'], put: (shot, scene, { at }) => { shot.number = { ...scene.number, at }; } },
};

// The settings of the plan's "music", and their names there. What a plan leaves
// out is left out, so the engine uses its own value.
const MUSIC = { volume: 'volumen', rise: 'subida', start: 'desde' };

// What a plan says once for the whole video, and only shorts-engine has.
const WHOLE = ['captions', 'title', 'countUp'];
/** Those settings of a plan. */
export const lookOf = (plan) => Object.fromEntries(WHOLE.filter((name) => plan?.[name] !== undefined).map((name) => [name, plan[name]]));

// The channel's style: the settings no plan has, and what each one becomes there.
const COLORS = { text: 'texto', outline: 'contorno', highlight: 'resaltado', background: 'fondo' };
const STYLE = {
  size: (value) => ({ tamano: { small: 'chico', normal: 'normal', large: 'grande' }[value] }),
  colors: (value) => (Object.keys(value).length ? { colores: Object.fromEntries(Object.entries(value).map(([name, color]) => [COLORS[name], color])) } : {}),
  entrance: (value) => ({ entrada: { punch: 'golpe', soft: 'suave' }[value] }),
  highlightSpoken: (value) => ({ resaltar: value }),
};

/** What a plan asks for that the built-in engine would leave out: a line and a name each. */
function onlyHere({ scenes, music, ...look }) {
  const found = [];
  if (music) found.push(['music', `render-plan.json asks for music (${music.asset}), and the built-in engine has none`]);
  for (const name of Object.keys(lookOf(look))) found.push([name, `render-plan.json has "${name}", and the built-in engine has no such setting`]);
  for (const { scene, layers, pauseAfter } of scenes) {
    if (pauseAfter !== undefined) found.push(['pauseAfter', `scene ${scene}: the built-in engine has no "pauseAfter" setting`]);
    for (const layer of layers) {
      if (layer.type === 'clip' || layer.type === 'number') found.push([layer.type, `scene ${scene}, layer ${layer.type}: the built-in engine does not draw this layer`]);
      else for (const name of [...Object.keys(SETTINGS), ...TEXTS]) if (name in layer) found.push([name, `scene ${scene}, layer ${layer.type}: the built-in engine has no "${name}" setting`]);
    }
  }
  return { lines: found.map(([, line]) => line), names: [...new Set(found.map(([name]) => name))] };
}

/** Stops a plan the built-in engine would draw with something missing. */
export function refuseBuiltIn(plan) {
  const { lines, names } = onlyHere(plan);
  if (lines.length) throw new Error(`${lines.join('\n')}: render with --engine ${SHORTS_ENGINE}, or take ${quoted(names)} out of the plan`);
}

const quoted = (names) => names.map((name) => `"${name}"`).join(', ').replace(/, (?=[^,]*$)/, ' and ');
const wayOut = (id, names) => `To draw it as it is, use the usual engine: shortforge render ${id} --engine ${BUILT_IN}${names.length ? ` (it does not have ${quoted(names)}: take ${names.length > 1 ? 'them' : 'it'} out of render-plan.json first)` : ''}`;
const takeOf = (index) => `scene-${index + 1}`;
/** The engine's name for a file: the scene and the shot that use it first. */
const nameOf = (type, scene, shot) => `${type}-${scene + 1}${shot ? `-${shot + 1}` : ''}`;

/** Whether some whole words are in a text, one after another. Capitals do not matter: a title is drawn in them. */
function includes(text, some) {
  const [all, part] = [text, some].map((t) => t.toLocaleUpperCase('es').split(/\s+/).filter(Boolean).join(' '));
  return part !== '' && ` ${all} `.includes(` ${part} `);
}

const DECIMALS = 3; // the most it draws
/** How many decimals a value has, or nothing when they are more than it draws. */
const decimalsOf = (value) => Array.from({ length: DECIMALS + 1 }, (_, n) => n).find((n) => Number(value.toFixed(n)) === value);

/** The words of a text as they are written there, when "some" differs from them only by punctuation. */
function asWritten(text, some) {
  const words = (t) => t.split(/\s+/).filter(Boolean);
  const bare = (w) => w.toLocaleUpperCase('es').replace(/^\p{P}+|\p{P}+$/gu, '');
  const all = words(text);
  const part = words(some).map(bare);
  const from = part.length ? all.findIndex((_, i) => part.every((w, k) => w && all[i + k] !== undefined && bare(all[i + k]) === w)) : -1;
  return from < 0 ? null : all.slice(from, from + part.length).join(' ');
}

/** What to write in a "highlight" that is not in its title. */
function rewrite(title, highlight) {
  const meant = asWritten(title, highlight);
  if (meant) return `Punctuation is part of the word: write "${meant}".`;
  return title ? `"onScreen" says "${title}": copy the words from there, or take "highlight" out.` : 'The scene has no "onScreen" text: add it in script.json, or take "highlight" out.';
}

function readScene(scene, layers, problem, mistyped) {
  const shot = { shots: [] };
  const seen = new Set();
  for (const layer of layers) {
    const known = Object.hasOwn(LAYERS, layer.type) ? LAYERS[layer.type] : null;
    if (!known) {
      problem(layer.type, 'shorts-engine does not draw this layer');
      continue;
    }
    if (seen.has(layer.type) && !isShot(layer)) problem(layer.type, 'shorts-engine draws only one per scene');
    seen.add(layer.type);
    for (const field of Object.keys(layer)) {
      if (field !== 'type' && !known.fields.includes(field)) problem(layer.type, `shorts-engine has no "${field}" setting`);
    }
    known.put(shot, scene, layer);
  }
  if (!shot.captions) problem('caption', 'it is missing, and shorts-engine cannot leave the captions out');
  const { shots, number, highlight } = shot;
  if (highlight !== undefined) {
    if (number) problem('text', '"highlight" is for a title, and with a number this text goes small below it');
    else if (!includes(shot.title ?? '', highlight)) mistyped(`"highlight" must be words of the "onScreen" text, in the same order: "${highlight}" is not in it. ${rewrite(shot.title ?? '', highlight)}`);
  }
  if (number) {
    if (number.value === undefined) problem('number', 'the scene has no "number" in script.json');
    else if (number.decimals === undefined && decimalsOf(number.value) === undefined) problem('number', `shorts-engine draws up to ${DECIMALS} decimals, and ${number.value} has more: write the "value" as it must be seen, or give "decimals" to round it`);
    if (!shot.label) problem('number', 'it needs a "label" layer, with the "label" text of the script, to say what it is');
    if (!shots.length) problem('number', 'it needs an "image" or a "clip" behind it');
  } else if (shots.length && shot.label) problem('label', 'shorts-engine has no place for it over a picture or a clip');
  for (const { type, fit, center, protect, move } of shots) {
    if (type === 'image' && fit === 'fill' && !center && !protect) problem(type, '"fit": "fill" cuts the picture, so give "center", the point to keep in the middle, or "protect", the part that must be seen');
    if (center && fit !== 'fill') problem(type, '"center" needs "fit": "fill": the whole of it is always in the middle');
    if (type === 'image' && move && fit !== 'fill') problem(type, '"move" needs "fit": "fill"');
  }
  if (shots.length && 'at' in shots[0]) problem(shots[0].type, 'the first one starts with the scene, so it takes no "at"');
  const timed = shots.slice(1).filter((s) => 'at' in s).length;
  if (timed && timed < shots.length - 1) problem(shots.slice(1).find((s) => !('at' in s)).type, 'give "at" to every picture and clip after the first, or to none');
  if (shot.credited && !shot.note) problem('note', 'the scene has no "note" in script.json');
  if (!shots.length && shot.credited) problem('note', 'shorts-engine has no place for it on a card: it goes over an "image" or a "clip"');
  if (!shots.length && !shot.title && !number) problem('text', 'a scene with no picture is a card, which needs this layer and the "onScreen" text of the script');
  return shot;
}

const marked = (highlight) => (highlight === undefined ? {} : { destacado: highlight });

/** The texts over the pictures of a scene: a title, or a number with its label and an optional line below. */
function textsOf({ title, highlight, note, label, number }, countUp) {
  const credit = note ? { fuente: note } : {};
  if (!number) return { anim: 'imagen', texts: { ...(title ? { titulo: title } : {}), ...marked(highlight), ...credit } };
  const { value, prefix, suffix, says, at } = number;
  // Left out, the engine would round the value to a whole number and say nothing.
  const decimals = number.decimals ?? (value === undefined ? undefined : decimalsOf(value) || undefined);
  const set = { prefijo: prefix, sufijo: suffix, decimales: decimals, dice: says, contar: countUp, detalle: title, ...(at === undefined ? {} : FRAMING.at(at)) };
  return { anim: 'dato', texts: { etiqueta: label, valor: value, ...Object.fromEntries(Object.entries(set).filter(([, v]) => v !== undefined)), ...credit } };
}

/**
 * What shorts-engine is asked for, from the script and the layers of each scene.
 * "look" is what the plan says for the whole video, which wins over the channel's "style".
 * "order" has the ids of the plan's scenes, to name a field where the person wrote it.
 * Draws and reads nothing. Throws one line per thing it cannot do.
 */
export function translate({ id, script, layers, fps, safeArea, lufs, voice, music, look = {}, style = {}, pauses = [], order = [] }) {
  const problems = [];
  const typos = new Set(); // mistakes that no other engine would get around
  if (voice === 'silent') problems.push('voice "silent": shorts-engine needs a real voice, so give --audio <file> or --tts <voice>');
  if (!(lufs >= LOUDNESS.min && lufs <= LOUDNESS.max)) {
    problems.push(`audio.lufs is ${lufs} in shortforge.config.yaml: shorts-engine takes ${LOUDNESS.min} to ${LOUDNESS.max}`);
  }
  const channel = styleFor(style, look);
  const { position, ...captions } = { ...channel.captions, ...look.captions };
  const { title, countUp } = { ...channel, ...look };
  const files = { image: {}, clip: {} };
  const scenes = script.scenes.map((scene, i) => {
    const say = (layer, message) => problems.push(`scene ${scene.id}, layer ${layer}: ${message}`);
    const shot = readScene(scene, layers[i], say, (message) => {
      const at = order.indexOf(scene.id);
      say('text', at < 0 ? message : `${message} In render-plan.json: scenes[${at}].layers[${layers[i].findIndex((l) => l.highlight !== undefined)}].highlight.`);
      typos.add(problems.at(-1));
    });
    const shots = shot.shots.map(({ type, asset, ...settings }, k) => {
      const known = files[type];
      const name = Object.keys(known).find((n) => known[n] === asset) ?? nameOf(type, i, k);
      known[name] = asset;
      return Object.entries(settings).reduce((made, [field, value]) => ({ ...made, ...SETTINGS[field]?.(value) }), { [type === 'clip' ? 'clip' : 'imagen']: name, modo: 'entera' });
    });
    const { anim, texts } = textsOf(shot, countUp);
    const { words = WORDS, lines } = { ...captions, ...shot.captions };
    const counted = Object.keys({ ...captions, ...shot.captions }).length > 0; // without it, the engine shares out the words
    return {
      id: scene.id,
      ...(shots.length
        ? { anim, parametros: { ...(shots.length > 1 ? { planos: shots } : shots[0]), ...texts } }
        : { anim: 'tarjeta', parametros: { rotulo: shot.label ?? NO_LABEL, texto: shot.title, ...marked(shot.highlight) } }),
      voz: [{ toma: takeOf(i), frase: scene.narration, pausa: Math.round((pauses[i] ?? PAUSE) * RATE) }],
      ...(counted ? { subtitulos: { palabras: words, ...(lines === undefined ? {} : { renglones: lines }) } } : {}),
    };
  });
  const { names } = onlyHere({ music, ...look, scenes: script.scenes.map((scene, i) => ({ scene: scene.id, layers: layers[i], pauseAfter: pauses[i] })) });
  if (problems.length) {
    const said = problems.every((line) => typos.has(line)) ? problems : [...problems, wayOut(id, names)];
    throw Object.assign(new Error(said.join('\n')), { problems });
  }
  const language = script.language.toLowerCase().split(/[-_]/)[0];
  const { top, right, bottom, left } = safeArea;
  const drawn = {
    ...Object.entries(STYLE).reduce((made, [name, put]) => ({ ...made, ...(channel[name] === undefined ? {} : put(channel[name])) }), {}),
    ...(position === undefined ? {} : { lugar: position }),
    ...(title ? { titulo: { dura: title.seconds === 'scene' ? 'escena' : title.seconds } } : {}),
  };
  const tuned = Object.entries(MUSIC).filter(([name]) => music?.[name] !== undefined).map(([name, theirs]) => [theirs, music[name]]);
  // Where each shot and number is in render-plan.json: the engine counts its own way.
  const places = Object.fromEntries(script.scenes.map(({ id: scene }, i) => [scene, {
    scene: order.indexOf(scene),
    shots: layers[i].flatMap((layer, j) => (isShot(layer) ? [j] : [])),
    number: layers[i].findIndex(({ type }) => type === 'number'),
  }]));
  return {
    places,
    images: files.image,
    clips: files.clip,
    onlyHere: names,
    ...(music ? { music: music.asset } : {}),
    ...(channel.font ? { font: channel.font } : {}),
    // For the messages: what came from the channel, and the scenes with their own words per caption.
    channel,
    ownWords: script.scenes.filter((_, i) => layers[i].some((l) => l.type === 'caption' && l.words !== undefined)).map((s) => s.id),
    request: {
      version: 1,
      fps,
      ...(LANGUAGES.includes(language) ? { idioma: language } : {}),
      audio: { lufs, ...(tuned.length ? { musica: Object.fromEntries(tuned) } : {}) },
      ...(Object.keys(drawn).length ? { estilo: drawn } : {}), // the font goes with the files, in renderShorts
      total: 0, // verdicts, which ShortForge has none of
      salidas: [{ id: 'vertical', formato: 'vertical', zonas: [{ nombre: 'platform', arriba: top, derecha: right, abajo: bottom, izquierda: left }] }],
      escenas: scenes,
    },
  };
}

// The layer behind a text or a field the engine names in an error.
const layerOf = (name = '') => ({ etiqueta: 'label', rotulo: 'label', texto: 'text', titulo: 'text', destacado: 'text', detalle: 'text', valor: 'number', dice: 'number', fuente: 'note' }[name]
  ?? (name.startsWith('subtitulo') ? 'caption' : name.startsWith('numero') ? 'number' : null));

const REGION = [
  ['proteger region', '"protect" region'], ['a lower velocidad, another tipo', 'a lower "speed" or another "type" of "move"'],
  ['change estilo.lugar', 'change "captions.position"'],
  ['modo "entera" without movimiento', '"fit": "whole" without "move"'], ['modo "entera"', '"fit": "whole"'],
];
// The engine advises moving a text, and no title can be moved here.
const TITLE_COVERS = [['The text covers', 'The title covers'], ['Move or shorten the text', 'Shorten "onScreen"']];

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
  MUSICA_REPITE_MUCHO: [['audio.musica.desde', '"start"']],
  TIEMPOS_GRABACION: [['Remove this entry from palabras.json or correct its times', 'Correct the word times your voice module gives']],
  FRASE_EQUIVOCADA: [['Match frase to the words in palabras', 'Make the words your voice module gives those of the narration']],
  CLIP_CORTO: [['final to "congelar"', '"freeze" to true'], ['lower velocidad', 'lower "speed"'], ['Set inicio to', 'Set "start" to']],
  PLANOS_DESORDENADOS: [['Give en to', 'Give "at" to']],
  RECORTE_INVALIDO: [['recorte must', '"crop" must'], ['ancho', 'width'], ['alto', 'height']],
  REGION_INVALIDA: [['proteger region', '"protect" region'], ['ancho', 'width'], ['alto', 'height']],
  REGION_FUERA: REGION,
  REGION_TAPADA: REGION,
  SOLAPE: [['Lower subtitulos.palabras.', 'Lower "words".'], ['change estilo.lugar', 'change "captions.position"']],
  LUGAR_FUERA: [['Set estilo.lugar', 'Set "captions.position"']],
  DICE_NO_ENCONTRADO: [['Copy the words exactly as they appear in frase, or move en earlier', 'Copy the words into "says" exactly as they appear in "narration", or move "at" earlier']],
  VOZ_SIN_SUBTITULO: [['Write those words in titulo, or shorten estilo.titulo.dura', 'To show only the title, write those words in "onScreen", or shorten "title.seconds"']],
  TITULO_CON_SUBTITULOS: [['remove estilo.titulo to let', 'remove "title" from render-plan.json to let']],
  DECIMALES_DE_MAS: [['Round valor, or set decimales (0 to 3)', 'Round "value", or set "decimals" (0 to 3)']],
  DICE_REPETIDO: [['say it into dice, such', 'say it into "says", such']],
  NUMERO_SIN_RECONOCER: [['Copy those words into dice, for example', 'Copy those words into "says", for example']],
  NUMERO_CON_SUBTITULOS: [['Check that both can be read, or give the number its own sentence', 'Give the number its own sentence in "narration"']],
  TEXTO_SOBRE_BORDE: [['Let the picture fill the frame (modo llena), crop it with recorte so it is taller, or move the text with lugar or estilo.lugar', 'Give the picture "fit": "fill", or a "crop" that leaves it taller, or move the captions with "captions.position"']],
  CUENTA_SIN_LUGAR: [['Move en earlier or remove contar', 'Move "at" earlier or remove "countUp"']],
  IMAGEN_DETALLE: [['another velocidad, another tipo of movimiento', 'another "speed" or "type" of "move"']],
  BLOQUE_NO_ENTRA: [['Lower subtitulos.palabras.', 'Lower "words".']],
  COLOR_SIN_CONTRASTE: [['or change contorno', 'or change "style.colors.outline"']],
  GLIFO_FALTA: [['another font in estilo.letra', 'another "style.font" in shortforge.config.yaml']],
  LETRA_FALTA: [['Put it next to escenas.json or correct estilo.letra', 'Put it in the project or correct "style.font"']],
};

// The same names when the value is the channel's and not the plan's.
const IN_CHANNEL = [
  [({ captions }) => captions?.position !== undefined, [['"captions.position"', '"style.captions.position" in shortforge.config.yaml']]],
  [({ captions }, own) => captions?.words !== undefined && !own, [['Lower "words"', 'Lower "style.captions.words" in shortforge.config.yaml']]],
  [({ title }) => title, [['"title" from render-plan.json', '"style.title" from shortforge.config.yaml'], ['"title.seconds"', '"style.title.seconds" in shortforge.config.yaml']]],
  [({ countUp }) => countUp, [['"countUp" out of render-plan.json', '"style.countUp" out of shortforge.config.yaml'], ['remove "countUp"', 'remove "style.countUp" from shortforge.config.yaml']]],
];
const swap = (text, pairs) => pairs.reduce((said, [from, to]) => said.replaceAll(from, () => to), text);

// The settings of the style the engine names as the place of an error.
const IN_STYLE = { 'estilo/letra': 'font', ...Object.fromEntries(Object.entries(COLORS).map(([ours, theirs]) => [`estilo/colores/${theirs}`, `colors.${ours}`])) };

// The layer of the codes that come with no field.
const LAYER = { VOZ_SIN_SUBTITULO: 'text', TITULO_CON_SUBTITULOS: 'text', NUMERO_SIN_RECONOCER: 'number', NUMERO_CON_SUBTITULOS: 'number' };

const COUNTING = ' While it counts up, a number can be wider than its final value: taking "countUp" out of render-plan.json may be enough.';

const IN_PLAN = /^(REGION_|DESTACADO_NO_ENCONTRADO$)/;
// A picture or a clip that is too small.
const SMALL = ['IMAGEN_CHICA', 'CLIP_CHICO'];
const CROPPED = ' That is the part "crop" keeps.';
// The engine moves a picture shown whole away from the texts, unless a shot of the scene has a region.
const HELD = ' "protect" also keeps the picture in the middle: without it in the scene, the engine places the picture clear of the texts.';
// A known fault of the engine: its issue 89.
const STILL = ' If it fails again, give the picture that enters with "punch" a "move", which needs "fit": "fill", or take its "transition" out.';

const shotsOf = (request, scene) => request?.escenas.filter((e) => e.id === scene).flatMap(({ parametros }) => parametros.planos ?? [parametros]) ?? [];

/**
 * The shot of a scene a region comes from, or -1. The engine only names the file,
 * so with two "protect" on the same one there is no telling which it was.
 */
export function regionShot(shots, name) {
  const found = shots.flatMap((s, k) => ((s.clip ?? s.imagen) === name && s.proteger ? [k] : []));
  return found.length === 1 ? found[0] : -1;
}

/**
 * The field of render-plan.json an anchor or a region comes from, as the person
 * wrote it, with the layer's type and, of an anchor, its value. Nothing for the rest.
 */
function fieldOf({ codigo, campo = '', imagen, clip }, scene, { places, request }) {
  const place = places?.[scene];
  if (!place || place.scene < 0) return null;
  const { parametros } = request.escenas.find((e) => e.id === scene);
  const shots = parametros.planos ?? [parametros];
  const anchor = codigo.startsWith('ANCLA_') ? /(?:^|\/)parametros[/.](?:planos[/.](\d+)[/.])?en$/.exec(campo) : null;
  const region = codigo.startsWith('REGION_') ? regionShot(shots, clip ?? imagen) : -1;
  if (!anchor && region < 0) return null;
  const shot = anchor ? anchor[1] : region;
  const layer = shot === undefined ? place.number : place.shots[shot];
  if (!(layer >= 0)) return null;
  const type = shot === undefined ? 'number' : shots[shot].clip ? 'clip' : 'image';
  const value = anchor ? (shot === undefined ? parametros : shots[shot]).en : undefined;
  return { type, value, path: `scenes[${place.scene}].layers[${layer}].${anchor ? 'at' : 'protect'}` };
}

// A number or a symbol after "@" goes in single quotes. Offered only for one word
// that is not quoted yet and has something other than letters.
function quotedAnchor(value) {
  const [, take = '', word, rest] = /^@((?:[a-z0-9-]+:)?)(.*?)((?:#\d+|\$)?(?:[+-]\d+(?:\.\d+)?)?)$/.exec(value ?? '') ?? [];
  return word && !word.startsWith("'") && !/\s/.test(word) && /[^\p{L}\p{M}'’]/u.test(word) ? `@${take}'${word}'${rest}` : null;
}

/** An engine error or warning as a line: its scene and file here, its code and its English text. */
export function describe(problem, script, { images = {}, clips = {}, request, places, channel = {}, ownWords = [] } = {}) {
  const { codigo, ingles, escena, toma, id, campo, imagen, clip } = problem;
  const scene = escena ?? script.scenes.find((_, i) => takeOf(i) === toma)?.id;
  const film = clip ?? (imagen in clips ? imagen : undefined); // A region names a clip as "imagen" too.
  const field = fieldOf(problem, scene, { places, request });
  const layer = field ? field.type : film ? 'clip' : imagen ? 'image' : /^parametros[/.]en$/.test(campo) ? 'number' : LAYER[codigo] ?? layerOf(id ?? campo?.split(/[/.]/).at(-1));
  const file = clips[film] ?? images[imagen];
  const where = IN_STYLE[campo] ? `shortforge.config.yaml, style.${IN_STYLE[campo]}` : codigo.startsWith('MUSICA_') ? 'music' : [scene && `scene ${scene}`, layer && `layer ${layer}${file ? ` (${file})` : ''}`].filter(Boolean).join(', ');
  const inChannel = IN_CHANNEL.filter(([its]) => its(channel, ownWords.includes(scene))).flatMap(([, pairs]) => pairs);
  // Before the dash the engine names the place its own way: here it goes in "where".
  const said = ingles.replace(/^Field estilo\S+ — /, '').replace(/, Field estilo\S+ — /, ' — ')
    .replace(/Field \S*parametros[/.]\S+/, (theirs) => (field ? `Field ${field.path}` : theirs));
  const titled = codigo === 'REGION_TAPADA' && id === 'titulo' ? TITLE_COVERS : [];
  const text = swap(said, [...titled, ...(SAYS[codigo] ?? []).map(([theirs, ours]) => [theirs, swap(ours, inChannel)])]);
  const cropped = SMALL.includes(codigo) && shotsOf(request, scene).some((s) => s.recorte && (s.clip ?? s.imagen) === (film ?? imagen));
  const counts = codigo === 'TEXTO_DESBORDA' && layer === 'number' && request?.escenas.find((e) => e.id === scene)?.parametros.contar;
  const held = codigo === 'TEXTO_SOBRE_BORDE' && shotsOf(request, scene).some((s) => s.proteger);
  const still = codigo === 'IMAGEN_ORDEN' && shotsOf(request, scene).some((s) => s.imagen && s.transicion && !s.movimiento);
  const fixed = codigo === 'ANCLA_INVALIDA' ? quotedAnchor(field?.value) : null;
  // The path is already in the text when the engine named its own.
  const named = !field || text.includes(field.path) ? '' : ` In render-plan.json: ${field.path}.`;
  const at = `${named}${fixed ? ` It says "${field.value}": write "${fixed}".` : ''}`;
  return `${where ? `${where}: ` : ''}${codigo}: ${text}${at}${cropped ? CROPPED : ''}${held ? HELD : ''}${still ? STILL : ''}${counts ? swap(COUNTING, inChannel) : ''}`;
}

/** The scenes a warning is about. The engine only names them in its text: "Output vertical, Scene s2 — ...", "in scenes s1, s2.". */
export function scenesOf({ escena, toma, ingles = '' }, script) {
  if (escena !== undefined) return [escena];
  const [place, ...rest] = ingles.split(' — ');
  const named = [...place.split(', ').filter((p) => p.startsWith('Scene ')).map((p) => p.slice(6)), ...(rest.join(' — ').match(/\bin scenes? ([^.]+)\./)?.[1].split(', ') ?? [])];
  return script.scenes.filter((s, i) => takeOf(i) === toma || named.includes(s.id)).map((s) => s.id);
}

/** The seconds a warning names, in order, and how many more parts it only counts. */
function partsOf(text) {
  const parts = [...text.matchAll(/from ([\d.]+) s to ([\d.]+) s/g)].sort((a, b) => a[1] - b[1]).map(([part]) => part);
  const more = [...text.matchAll(/and others: (\d+)/g)].reduce((sum, [, n]) => sum + Number(n), 0);
  if (!parts.length) return 'in some parts';
  return `${parts.join(', ')}${more ? ` and in ${more} more part${more > 1 ? 's' : ''}` : ''}`;
}

// What each warning a plan can cause is about, in a few words. One that is not here says it itself.
const ABOUT = {
  VOZ_SIN_SUBTITULO: 'the title is on screen while the voice says other words, so the captions show too',
  TITULO_CON_SUBTITULOS: 'the title and the captions are on screen at once',
  NUMERO_SIN_RECONOCER: 'nothing says which spoken words are the number, so their caption stays',
  DICE_REPETIDO: 'the words of the number are said more than once, so their caption stays',
  NUMERO_CON_SUBTITULOS: 'the voice goes on before the number can be read, so the captions show too',
  CUENTA_SIN_LUGAR: 'the voice says the number too soon for it to count up',
  ORDEN_SIN_VERIFICAR: (text) => `the image changes too little to know whether it froze ${partsOf(text)}`,
  MUSICA_REPITE_MUCHO: 'the music is short for the video, so the same part repeats too often',
  RITMO_DUDOSO: 'the voice goes too fast or too slow for its text',
  VERSION_NO_PROBADA: 'shorts-engine is not tested with this version of FFmpeg',
};
/** The short version of a warning. The last sentence of the ones above is what to do. */
function brief(code, message) {
  const text = message.slice(message.indexOf(`${code}: `) + code.length + 2).replace(/^Output [^—]* — /, '');
  const about = ABOUT[code];
  return about ? { problem: typeof about === 'function' ? about(text) : about, todo: text.split(/(?<=[.!?]) (?=\p{Lu})/u).at(-1) } : { todo: text };
}

/** The scene of a frame of the video the engine has just refused, from the times it leaves beside it, or undefined. */
function sceneAt(frame, workDir) {
  const runs = join(workDir, 'vertical', 'corridas');
  try {
    const [run, ...others] = readdirSync(runs);
    if (others.length) return undefined;
    return JSON.parse(readFileSync(join(runs, run, 'linea.json'), 'utf8')).escenas.find((e) => e.inicio <= frame && frame < e.fin)?.id;
  } catch {
    return undefined; // without the times, the error is said as it came
  }
}

function failure(error, id, script, asked, workDir) {
  if (!error.codigo) return error;
  // It gives this one with its frame only.
  const errors = (error.errores ?? [error]).map((e) => (e.codigo === 'IMAGEN_ORDEN' && e.escena === undefined && workDir ? { ...e, escena: sceneAt(e.cuadro, workDir) } : e));
  const lines = errors.map((e) => describe(e, script, asked));
  let advice = wayOut(id, asked.onlyHere);
  if (errors.some((e) => SMALL.includes(e.codigo))) advice = `Use a larger picture or clip${lines.some((line) => line.endsWith(CROPPED)) ? ', or a "crop" that keeps more of it' : ''}.`;
  // A number to correct in the plan: another engine is no way out of it.
  else if (errors.every((e) => IN_PLAN.test(e.codigo))) advice = '';
  const detail = error.detalle ? `\n${error.detalle}` : '';
  return Object.assign(new Error(`shorts-engine could not make the video:\n${lines.join('\n')}${detail}${advice && `\n${advice}`}`), { cause: error, scenes: [...new Set(errors.flatMap((e) => scenesOf(e, script)))] });
}

/**
 * What a video was made from, as one hash. The built-in engine's covers the
 * script, the plan and the images; the numbers of the script and the bytes of the
 * music and the clips are added to it here.
 */
export function sourceHash(plan, script, projectDir) {
  const base = fingerprint(plan, script, projectDir);
  const files = [...new Set([...(plan.music ? [plan.music.asset] : []), ...clipsOf(plan)])];
  const numbers = script.scenes.some((s) => s.number) ? [JSON.stringify(script.scenes.map(({ number: n }) => n && [n.value, n.prefix, n.suffix, n.decimals, n.says]))] : [];
  const more = [...files.map((asset) => hashOf(projectDir, asset)), ...numbers];
  return more.length ? sha256([base, ...more].join('\n')) : base;
}

function hashOf(projectDir, asset) {
  const file = resolve(projectDir, asset); // "check" reports one outside the project
  return statSync(file, { throwIfNoEntry: false })?.isFile() ? sha256File(file) : 'missing';
}

/** Every file a plan uses, with its hash now. */
export function hashFiles({ scenes, music, font }, projectDir) {
  const assets = scenes.flatMap((s) => s.layers.filter((l) => l.asset).map((l) => l.asset));
  return new Map([...assets, ...(music ? [music.asset] : []), ...(font ? [font] : [])].map((asset) => [asset, hashOf(projectDir, asset)]));
}

/** The path of a picture, a clip or the music of a video. One outside the project is refused, saying where to put it. */
export function assetFile(projectDir, asset, id) {
  try {
    return inside(projectDir, asset);
  } catch (error) {
    const home = `work/${id}/assets`;
    let linked = false;
    try {
      inside(projectDir, `${home}/file`);
    } catch {
      linked = true; // a copy there would be outside as well
    }
    throw new Error(`${error.message}. ${linked ? `${home}/ is behind a link too: keep the real folder inside the project` : `Copy the file to ${home}/ with its .license.json, and write that path in render-plan.json`}`);
  }
}

/** A file of the project that is there, with its license beside it. */
export function licensed(projectDir, asset, id) {
  const file = assetFile(projectDir, asset, id);
  if (!existsSync(`${file}.license.json`)) throw new Error(`no license file for ${asset} (expected ${asset}.license.json)`);
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`no such file: ${asset}`);
  return file;
}

/** The files of a translation, by the engine's names. */
export function locate({ images, clips, music, font }, projectDir, id) {
  const all = (assets) => Object.fromEntries(Object.entries(assets).map(([name, asset]) => [name, licensed(projectDir, asset, id)]));
  return { pictures: all(images), films: all(clips), track: music ? licensed(projectDir, music, id) : null, letter: font ? inside(projectDir, font) : null };
}

const clipsOf = (plan) => plan.scenes.flatMap((s) => s.layers.filter((l) => l.type === 'clip').map((l) => l.asset));

/** What "sourceHash" covers, for a message about a video that is out of date. */
export function sourcesOf(plan) {
  const names = ['script', 'plan', 'images', ...(clipsOf(plan).length ? ['clips'] : []), ...(plan.music ? ['music'] : [])];
  return `the ${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

// The words of its report of where it drew everything.
const KINDS = {
  titulo: 'title', numero: 'number', etiqueta: 'label', detalle: 'detail', subtitulo: 'caption', credito: 'credit', marcador: 'marker', sello: 'stamp', texto: 'card',
};
const boxOf = ({ x, y, ancho, alto }) => ({ x, y, width: ancho, height: alto });

/** Its report of a video, in ShortForge's names, or nothing from a version that gives none. */
export function compositionOf(report, script, asked = {}) {
  if (report.version !== 1) throw new Error(`version ${report.version} of the report is not known`);
  const { cuadro, zona, colores, escenas, avisos = [] } = report;
  return {
    frame: { width: cuadro.ancho, height: cuadro.alto, fps: cuadro.fps, frames: cuadro.cuadros },
    safeArea: { left: zona.x0, top: zona.y0, right: zona.x1, bottom: zona.y1 },
    colors: { text: colores.texto, highlight: colores.resaltado, outline: colores.contorno },
    warnings: avisos.map((a) => ({ code: a.codigo, ...(a.escena === undefined ? {} : { scene: a.escena }), message: describe(a, script, asked) })),
    scenes: escenas.map(({ id, desde, hasta, textos, imagenes }) => ({
      id, start: desde, end: hasta,
      texts: textos.map((t) => ({
        id: t.id, kind: KINDS[t.clase] ?? t.clase, block: t.bloque === 'principal' ? 'main' : KINDS[t.bloque] ?? t.bloque, text: t.texto, start: t.desde, end: t.hasta, still: t.quieto,
        size: t.letra, lines: t.renglones, outline: t.contorno, box: boxOf(t.caja),
      })),
      pictures: imagenes.map((p) => ({
        source: asked.clips?.[p.fuente] ?? asked.images?.[p.fuente] ?? p.fuente, type: p.tipo === 'clip' ? 'clip' : 'image',
        ...(p.modo === undefined ? {} : { fit: p.modo === 'llena' ? 'fill' : 'whole' }), start: p.desde, end: p.hasta,
        ...(p.velocidad === undefined ? {} : { speed: p.velocidad }), band: p.relleno, box: boxOf(p.caja),
      })),
    })),
  };
}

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
export function tools() {
  const ffmpeg = binary();
  const ffprobe = join(dirname(ffmpeg), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
  return { ffmpeg, ffprobe: existsSync(ffprobe) ? ffprobe : 'ffprobe' };
}

/**
 * Has the engine check the pictures and clips before any voice is made: that it
 * can read them and that they are large enough. It gets them bare, for a moment
 * each. The rest depends on the voice, so the render checks it.
 */
export async function checkShots(engine, asked, { id, script, projectDir }) {
  const { version, fps, total, salidas, audio: { lufs }, escenas } = asked.request;
  const bare = ({ clip, imagen, modo, recorte }) => ({
    ...(clip ? { clip, final: 'congelar' } : { imagen }), modo, ...(recorte ? { recorte } : {}), ...(modo === 'llena' ? { centro: {} } : {}),
  });
  const scenes = escenas.filter((e) => e.anim !== 'tarjeta').map(({ id: scene, parametros, voz: [{ toma }] }) => ({
    id: scene, anim: 'imagen', parametros: { planos: (parametros.planos ?? [parametros]).map(bare) }, voz: [{ toma, frase: 'a' }],
  }));
  if (!scenes.length) return;
  const { pictures, films } = locate(asked, projectDir, id);
  const words = Object.fromEntries(scenes.map(({ parametros, voz: [{ toma }] }) => [toma, [{ palabra: 'a', inicio: 0, fin: parametros.planos.length * RATE * 0.2 }]]));
  try {
    await engine.chequear({ version, fps, total, salidas, audio: { lufs }, escenas: scenes }, {
      palabras: words, imagenes: pictures, ...(Object.keys(films).length ? { clips: films } : {}), ...tools(),
    });
  } catch (error) {
    throw failure(error, id, script, asked);
  }
}

/** The moments a voice module gives for the words of a scene, in seconds, as the engine takes them. */
function timesOf(words, scene) {
  const fine = Array.isArray(words) && words.length && words.every((w) => typeof w?.word === 'string' && Number.isFinite(w.start) && Number.isFinite(w.end) && w.start >= 0 && w.end > w.start);
  if (!fine) throw new Error(`scene ${scene.id}: the "words" your voice module gives must be a list of { word, start, end }, in seconds from the start of the scene's audio`);
  return words.map(({ word, start, end }) => ({ palabra: word, inicio: Math.round(start * RATE), fin: Math.round(end * RATE) }));
}

/**
 * Makes the video in "workDir". The voice is "recording" (one file) or "takes"
 * (a file per scene); "words" has, for the takes that came with them, when each
 * word is said. The engine works out the others. Returns the mp4, the engine's version and, in frames, where
 * each scene and caption ended up, and where a title leaves before its scene ends.
 * "log" gets the stages and the warnings as they come. "composition" is where
 * everything was drawn, when the engine says it.
 */
export async function renderShorts(engine, asked, { id, script, projectDir, workDir, recording, takes, words = [], log }) {
  const { request } = asked;
  const { pictures, films, track, letter } = locate(asked, projectDir, id);
  const times = Object.fromEntries(script.scenes.flatMap((scene, i) => (words[i] === undefined ? [] : [[takeOf(i), timesOf(words[i], scene)]])));
  // The engine checks everything, draws while it encodes, and then reads the file back.
  let encoding = false;
  const follow = ({ etapa }) => {
    if (etapa === 'salida') log?.stage('render');
    else if (etapa === 'CODIFICADOR') encoding = true;
    else if (encoding) log?.stage('verify');
  };
  const told = new Set();
  const keyOf = (warning) => [warning.codigo, ...scenesOf(warning, script)].join(' ');
  const warn = (warning) => {
    const message = describe(warning, script, asked);
    log?.warning({ code: warning.codigo, scenes: scenesOf(warning, script), ...brief(warning.codigo, message), message });
    told.add(keyOf(warning));
  };
  log?.stage('check');
  try {
    const { version, salidas: [output] } = await engine.renderizar(letter ? { ...request, estilo: { ...request.estilo, letra: letter } } : request, {
      trabajo: workDir,
      imagenes: pictures,
      ...(Object.keys(films).length ? { clips: films } : {}),
      ...(track ? { musica: track } : {}),
      ...(recording ? { grabacion: recording } : { voces: Object.fromEntries(takes.map((file, i) => [takeOf(i), file])) }),
      ...(Object.keys(times).length ? { palabras: times } : {}),
      ...tools(),
      alAvanzar: follow,
      alAvisar: warn,
    });
    const line = JSON.parse(readFileSync(join(dirname(output.mp4), 'linea.json'), 'utf8'));
    // The video is made: a report that cannot be read is as good as none, and does not cost it.
    const report = output.informe?.composicion;
    let composition;
    try {
      composition = report && compositionOf(report, script, asked);
      // It says these again here: only the ones it had not said go in the log.
      (report?.avisos ?? []).filter((warning) => !told.has(keyOf(warning))).forEach(warn);
    } catch (error) {
      console.warn(`warning: could not read what shorts-engine reports of the composition (${error.message})`);
    }
    return {
      version,
      mp4: output.mp4,
      ...(composition ? { composition } : {}),
      scenes: line.escenas.map((scene) => ({
        start: scene.inicio, end: scene.fin, ...(scene.parametros?.titulo && scene.tiempos ? { titleEnd: scene.tiempos.titulo } : {}), captions: scene.subtitulos.map((c) => ({ start: c.inicio, end: c.fin })),
      })),
    };
  } catch (error) {
    throw failure(error, id, script, asked, workDir);
  }
}
