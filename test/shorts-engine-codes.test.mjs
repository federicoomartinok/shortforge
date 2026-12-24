// Every error and warning shorts-engine can give reads with ShortForge's names. The
// codes and the names of the fields come from the installed engine, so a new version
// with another code, another text or another field fails here until it is looked at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describe } from '../cli/lib/shorts-engine.mjs';

const inEngine = (file) => import(new URL(file, import.meta.resolve('shorts-engine')).href);
const { catalogo, diagnostico } = await inEngine('./errores.mjs');
const { MODULOS } = await inEngine('./modulos.mjs');

// The fields of a scene, from the engine's own schemas, and those of the whole script,
// which it does not export. Some are also English words, or a number's name.
const ENGLISH = ['x', 'y', 'final', 'vertical', 'horizontal', 'total', 'version', 'fps', 'audio', 'id', 'clip'];
const SCRIPT = ['anim', 'bloques', 'colores', 'contorno', 'dura', 'enfasis', 'entrada', 'escenas', 'estilo', 'formato',
  'frase', 'idioma', 'imagenes', 'letra', 'musica', 'palabra', 'palabras', 'parametros', 'pausa', 'placa', 'recortarVoz', 'renglones',
  'resaltado', 'resaltar', 'salidas', 'subtitulos', 'tamano', 'toma', 'trabajo', 'ventana', 'veredicto', 'voces', 'voz', 'zonas'];
function fieldsOf(schema) {
  if (!schema || typeof schema !== 'object') return [];
  return Object.entries(schema).flatMap(([key, value]) => [
    ...(key === 'properties' ? Object.keys(value) : key === 'enum' ? value : []), ...fieldsOf(value),
  ]);
}
const fields = [...new Set([...Object.values(MODULOS).flatMap((m) => fieldsOf(m.esquema)), ...SCRIPT])].filter((name) => !ENGLISH.includes(name));
const FIELD = new RegExp(`(?<![\\p{L}\\p{N}])(?:${fields.join('|')})(?![\\p{L}\\p{N}])`, 'u');

// The texts that depend on the case, besides the one each code has in the catalog.
const caption = { id: 'subtitulo-2' };
const CASES = [
  ['REGION_FUERA', { modo: 'llena', movimiento: 'acercar' }], ['REGION_FUERA', { modo: 'llena' }],
  ['REGION_TAPADA', { modo: 'llena', movimiento: 'acercar' }], ['REGION_TAPADA', caption],
  ['SOLAPE', { id: 'titulo', con: 'subtitulo-2' }], ['SOLAPE', { ...caption, con: 'titulo', letras: 40, entran: 20, bajar: true }],
  ['BLOQUE_NO_ENTRA', { ...caption, letras: 40, entran: 20, bajar: true }], ['IMAGEN_DETALLE', { movimiento: 'acercar' }],
  ['CLIP_CORTO', { segundos: 9, ultimo: 5 }], ['CLIP_CORTO', { segundos: 9, duracion: 5 }],
  ['GLIFO_FALTA', { letra: 'mine.ttf', faltan: ['x'] }], ['CAMPO_DESCONOCIDO', { additionalProperty: 'placa' }],
  ['ESTRUCTURA_INVALIDA', { alternativas: true }],
];
const texts = [
  ...Object.entries(catalogo).map(([codigo, ingles]) => ({ codigo, ingles })),
  ...CASES.map(([codigo, data]) => ({ codigo, ingles: diagnostico(codigo, data, '').ingles.split(' — ').at(-1) })),
].map(({ codigo, ingles }) => ({ codigo, ingles: ingles.replace(/\{\w+\}/g, '…') })); // what each one fills in

// Codes that name a field and that no plan of ShortForge can cause, with the reason.
const NOT_HERE = {
  'ShortForge sends no fixed length for a scene': ['VENTANA_CORTA', 'VENTANA_FALTA', 'PAUSA_CON_VENTANA', 'RECORTE_SIN_VENTANA'],
  'ShortForge sends no font or colors': ['LETRA_FALTA', 'COLOR_SIN_CONTRASTE', 'GLIFO_FALTA', 'CAMPO_DESCONOCIDO'],
  'ShortForge writes that part of the request itself': ['ESTRUCTURA_INVALIDA', 'SUBTITULOS_SIN_VOZ', 'TRABAJO_FALTA', 'ZONA_FALTA', 'GRABACION_SIN_FRASES', 'GRABACION_SIN_USO', 'TOMA_DESCONOCIDA'],
  'ShortForge gives no times for the words': ['TIEMPOS_SIN_ORIGEN', 'TIEMPOS_GRABACION', 'FRASE_EQUIVOCADA'],
  'ShortForge does not choose the height of the captions': ['LUGAR_FUERA'],
  'a picture is always whole, still and alone': ['REGION_FALTA', 'REGION_INVALIDA', 'REGION_FUERA', 'REGION_TAPADA', 'RECORTE_INVALIDO', 'MOVIMIENTO_SIN_LLENA', 'MOVIMIENTO_EN_CLIP', 'IMAGEN_DETALLE', 'PLANOS_DESORDENADOS'],
  'there are no clips': ['CLIP_CORTO'],
  'the settings of the music always go with its file': ['MUSICA_FALTA'],
  'there is no number layer': ['CUENTA_SIN_LUGAR', 'DICE_NO_ENCONTRADO', 'DICE_REPETIDO', 'NUMERO_SIN_RECONOCER'],
};
const unreachable = new Set(Object.values(NOT_HERE).flat());

test('every message of the engine names only fields of ShortForge', () => {
  const left = texts.filter(({ codigo, ingles }) => !unreachable.has(codigo) && FIELD.test(describe({ codigo, ingles }, { scenes: [] }).replace(codigo, '')));
  assert.deepEqual(left, []);
});

test('each code left out is one of the engine, and still names a field', () => {
  for (const codigo of unreachable) assert.ok(texts.some((t) => t.codigo === codigo && FIELD.test(t.ingles)), codigo);
});
