// Which characters the video's font can draw, read from its character map.
// Without this a missing one shows as an empty box, or as whatever font the
// computer that renders happens to have.
import { readFileSync } from 'node:fs';

export const FONT_FILE = new URL('./fonts/Inter-Variable.ttf', import.meta.url);

/** The layers "render" gives a scene that has none yet. */
export const DEFAULT_LAYERS = [{ type: 'background' }, { type: 'text' }, { type: 'caption' }];

// Each text of a scene and the layer that shows it.
const SHOWN = { narration: 'caption', onScreen: 'text', note: 'note', label: 'label' };
// Spaces and marks that only steer their neighbours have no drawing of their own.
const NOT_DRAWN = /[\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}]/u;
// Writings whose letters change shape or merge with their neighbours.
const JOINING = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Nko}\p{Script=Mongolian}\p{Script=Adlam}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** The code points a TrueType or OpenType font maps to a glyph. */
export function codePoints(font) {
  const found = new Set();
  let cmap;
  for (let i = 0; i < font.readUInt16BE(4); i += 1) {
    const record = 12 + i * 16;
    if (font.toString('latin1', record, record + 4) === 'cmap') cmap = font.readUInt32BE(record + 8);
  }
  for (let i = 0; i < font.readUInt16BE(cmap + 2); i += 1) {
    const record = cmap + 4 + i * 8;
    const platform = font.readUInt16BE(record);
    if (platform !== 0 && !(platform === 3 && [1, 10].includes(font.readUInt16BE(record + 2)))) continue;
    const table = cmap + font.readUInt32BE(record + 4);
    const format = font.readUInt16BE(table);
    if (format === 12) {
      for (let g = 0; g < font.readUInt32BE(table + 12); g += 1) {
        const at = table + 16 + g * 12;
        const [start, end, glyph] = [0, 4, 8].map((n) => font.readUInt32BE(at + n));
        for (let code = start; code <= end; code += 1) if (glyph + code - start) found.add(code);
      }
    } else if (format === 4) {
      const segments = font.readUInt16BE(table + 6) / 2;
      const ends = table + 14;
      const starts = ends + segments * 2 + 2;
      const deltas = starts + segments * 2;
      const offsets = deltas + segments * 2;
      for (let s = 0; s < segments; s += 1) {
        const [start, end] = [font.readUInt16BE(starts + s * 2), font.readUInt16BE(ends + s * 2)];
        const delta = font.readUInt16BE(deltas + s * 2);
        const offset = font.readUInt16BE(offsets + s * 2);
        for (let code = start; code <= end && code !== 0xffff; code += 1) {
          let glyph = offset ? font.readUInt16BE(offsets + s * 2 + offset + (code - start) * 2) : code;
          if (glyph) glyph = (glyph + delta) & 0xffff;
          if (glyph) found.add(code);
        }
      }
    }
  }
  return found;
}

let drawable;

// The texts a scene shows, by the layers it has or is about to be given.
function shown(scene, plan) {
  const layers = plan?.scenes.find((s) => s.scene === scene.id)?.layers ?? DEFAULT_LAYERS;
  return Object.entries(SHOWN)
    .filter(([field, layer]) => scene[field] && layers.some((l) => l.type === layer))
    .map(([field]) => [field, scene[field].normalize('NFC')]);
}

/** One message per scene, text and character the font has no drawing for. */
export function undrawable(script, plan) {
  drawable ??= codePoints(readFileSync(FONT_FILE));
  return script.scenes.flatMap((scene) => shown(scene, plan).flatMap(([field, text]) => [...new Set(text)]
    .filter((char) => !NOT_DRAWN.test(char) && !drawable.has(char.codePointAt(0)))
    .map((char) => `scene ${scene.id}: the font has no drawing for "${char}" (U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}) in ${field}: replace it`)));
}

/** The scenes that show a writing whose letters join. */
export function joined(script, plan) {
  return script.scenes.filter((scene) => shown(scene, plan).some(([, text]) => JOINING.test(text))).map((scene) => scene.id);
}
