#!/usr/bin/env node
// Turns each spec in assets/diagrams/src/ into animated SVGs, one per language
// and color theme. No dependencies. Animation is SMIL and CSS only.
//
//   npm run diagrams             write the files
//   npm run diagrams -- --check  exit 1 if a committed file differs
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const OUT = new URL('../../assets/diagrams/', import.meta.url);
const SRC = new URL('src/', OUT);
const ICONS = JSON.parse(readFileSync(new URL('icons.json', import.meta.url), 'utf8'));
export const LANGUAGES = ['en', 'es'];
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';

// Color tokens. "platform": thin blue lines. "cards": magenta card grid.
const TOKENS = {
  platform: {
    light: { bg: '#fbfdff', panel: '#ffffff', border: '#b9d0ec', group: '#7da7da', line: '#3b82d6', idle: '#c3cedb', text: '#16283c', muted: '#55677d', accent: '#1d6bc4', gate: '#9a6200', gatebg: '#fff4d6', ok: '#1a7f37', p: ['#1d6bc4', '#0f9d8a', '#d9731f'] },
    dark: { bg: '#0b111c', panel: '#121b2a', border: '#2b4566', group: '#3f628d', line: '#4f93e6', idle: '#334154', text: '#e6edf6', muted: '#95a5bb', accent: '#6aaaf5', gate: '#e0a82e', gatebg: '#2a2110', ok: '#3fb950', p: ['#6aaaf5', '#2dd4bf', '#fb9a4b'] },
  },
  cards: {
    light: { bg: '#fdf7fb', panel: '#ffffff', border: '#f0c3dd', group: '#d98abc', line: '#c9a3bd', idle: '#e3d6de', text: '#2a1424', muted: '#6f5568', accent: '#be1869', gate: '#9a6200', gatebg: '#fff4d6', ok: '#1a7f37', p: ['#db2777', '#a21caf', '#0e8aa8'] },
    dark: { bg: '#0d0a13', panel: '#181221', border: '#3d2748', group: '#6d3f78', line: '#5b4469', idle: '#32263b', text: '#f8eef6', muted: '#b39db3', accent: '#f472b6', gate: '#fbbf24', gatebg: '#2b2011', ok: '#3fb950', p: ['#f472b6', '#e879f9', '#22d3ee'] },
  },
};

const style = (c, large) => [
  `text{font-family:${SANS};fill:${c.text};text-anchor:middle}`,
  `.h{font-size:18px;font-weight:700}.t{font-size:14px;font-weight:600}.s{font-size:12px;fill:${c.muted}}`,
  `.m{font-family:${MONO};font-size:11px;fill:${c.accent}}.g{font-size:12px;font-weight:600;fill:${c.accent}}.l{text-anchor:start}`,
  `.box{fill:${c.panel};stroke:${c.border};stroke-width:1.2}.gate{fill:${c.gatebg};stroke:${c.gate};stroke-width:1.8}`,
  `.later{fill:none;stroke:${c.idle};stroke-width:1.2;stroke-dasharray:4 4}`,
  `.group{fill:none;stroke:${c.group};stroke-width:1;stroke-dasharray:6 4}`,
  `.i{fill:none;stroke:${c.accent};stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}.ig{stroke:${c.gate}}.io{stroke:${c.muted}}`,
  `.e{fill:none;stroke:${c.line};stroke-width:1.2;stroke-dasharray:5 5;animation:march 1s linear infinite}`,
  `.x{stroke:${c.idle};animation:none}.a{fill:${c.line}}.ax{fill:${c.idle}}`,
  '@keyframes march{to{stroke-dashoffset:-10}}',
  // For diagrams that must stay readable: nothing under 16px.
  large ? '.h{font-size:21px}.t{font-size:18px}.s,.g,.m{font-size:16px}' : '',
].join('');

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const round = (n) => +n.toFixed(4);

/** Renders one spec for one language and theme. */
export function render(spec, language, theme) {
  const c = TOKENS[spec.style][theme];
  const say = (v) => (v && typeof v === 'object' ? v[language] : v) ?? '';
  const used = new Set();
  const text = (x, y, cls, value) => `<text x="${x}" y="${y}" class="${cls}">${escape(say(value))}</text>`;
  const icon = (name, x, y, size = 24, cls = '') => {
    if (!ICONS[name]) throw new Error(`unknown icon "${name}"`);
    used.add(name);
    return `<use href="#i-${name}" x="${x - size / 2}" y="${y - size / 2}" width="${size}" height="${size}" class="i ${cls}"/>`;
  };
  const rect = (x, y, w, h, cls, rx = 8) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" class="${cls}"/>`;

  const wires = [];
  const packets = [];
  const nodes = [];
  const steps = 1 + Math.max(-1, ...(spec.edges ?? []).flatMap((e) => e.steps ?? []));
  let paths = 0;

  const dot = (id, color, timing, { motion = '', fade = '', hidden = false } = {}) => `<g class="packet"${hidden ? ' opacity="0"' : ''}>`
    + `<circle r="7" fill="${c.p[color]}" opacity=".25"/><circle r="3.5" fill="${c.p[color]}"/>`
    + `<animateMotion ${timing}${motion}><mpath href="#${id}"/></animateMotion>${fade}</g>`;

  // steps: the packet moves only in those slots of the cycle. repeat: it loops.
  function edge({ points, idle, arrow = true, steps: slots, repeat, color = 0, offset = 0 }) {
    const id = `e${paths += 1}`;
    const d = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
    wires.push(`<path id="${id}" d="${d}" class="e${idle ? ' x' : ''}"/>`);
    if (arrow) {
      const [[ax, ay], [bx, by]] = points.slice(-2);
      const angle = Math.round((Math.atan2(by - ay, bx - ax) * 180) / Math.PI);
      wires.push(`<path d="M0 0-7-4-7 4Z" class="${idle ? 'ax' : 'a'}" transform="translate(${bx} ${by})rotate(${angle})"/>`);
    }
    if (repeat) packets.push(dot(id, color, `dur="${repeat}s" begin="-${offset}s" repeatCount="indefinite"`));
    for (const slot of slots ?? []) {
      const from = round(slot / steps);
      const to = round((slot + 1) / steps);
      const timing = `dur="${spec.seconds}s" repeatCount="indefinite"`;
      let shown = `values="0;1;0" keyTimes="0;${from};${to}"`;
      if (from === 0) shown = `values="1;0" keyTimes="0;${to}"`;
      else if (to === 1) shown = `values="0;1" keyTimes="0;${from}"`;
      packets.push(dot(id, color, timing, {
        motion: ` calcMode="linear" keyPoints="0;0;1;1" keyTimes="0;${from};${to};1"`,
        fade: `<animate attributeName="opacity" calcMode="discrete" ${timing} ${shown}/>`,
        hidden: true,
      }));
    }
  }

  const draw = {
    // Icon on top, then title, lines and an optional file name.
    box({ x, y, w, h, icon: name, title, text: body = [], file, list = [] }, cls = 'box') {
      const cx = x + w / 2;
      nodes.push(rect(x, y, w, h, cls));
      nodes.push(icon(name, cx, y + 24, 24, cls === 'gate' ? 'ig' : ''));
      nodes.push(text(cx, y + 56, 't', title));
      body.forEach((line, i) => nodes.push(text(cx, y + (spec.large ? 80 + i * 20 : 75 + i * 16), 's', line)));
      list.forEach((item, i) => nodes.push(
        `<circle cx="${x + 40}" cy="${y + 78 + i * 21}" r="3.5" fill="${c.ok}"/>`,
        text(x + 52, y + 82 + i * 21, 'm l', item),
      ));
      if (file) nodes.push(text(cx, y + h - 12, 'm', file));
    },
    gate(node) { draw.box(node, 'gate'); },
    dashed(node) { draw.box(node, 'later'); },
    // A titled list. A row may have a file-like term, a green dot or just text.
    panel({ x, y, w, h, icon: name, title, rows }) {
      nodes.push(rect(x, y, w, h, 'box'), icon(name, x + 28, y + 28, 26), text(x + 50, y + 34, 't l', title));
      rows.forEach((row, i) => {
        const top = y + 72 + i * 30;
        if (row.term) nodes.push(text(x + 18, top, 'm l', row.term), text(x + 128, top, 's l', row.text));
        else if (row.ok) nodes.push(`<circle cx="${x + 24}" cy="${top - 5}" r="4" fill="${c.ok}"/>`, text(x + 38, top, 't l', row.text));
        else nodes.push(text(x + 18, top, row.head ? 'g l' : 's l', row.text));
      });
    },
    // Icon on the left.
    row({ x, y, w, h, icon: name, title, sub }, cls = 'box') {
      nodes.push(rect(x, y, w, h, cls));
      nodes.push(icon(name, x + 22, y + h / 2, 22, cls === 'later' ? 'io' : ''));
      nodes.push(text(x + 42, y + (sub ? h / 2 - 3 : h / 2 + 5), 't l', title));
      if (sub) nodes.push(text(x + 42, y + h / 2 + 14, 's l', sub));
    },
    later(node) { draw.row(node, 'later'); },
    // A card with a title, one line and a small scene of icons joined by wires.
    card({ x, y, w, h, title, sub, scene, planned, human, color = 0 }) {
      const frame = planned ? 'later' : (human && 'gate') || 'box';
      nodes.push(rect(x, y, w, h, frame, 12));
      nodes.push(text(x + 18, y + 32, 'h l', title), text(x + 18, y + 54, 's l', sub));
      const cy = y + 122;
      const at = scene.map((_, i) => x + 48 + (i * (w - 96)) / (scene.length - 1));
      scene.forEach((item, i) => {
        const tint = planned ? 'io' : (human && i === 1 && 'ig') || '';
        nodes.push(icon(item.icon, at[i], cy, 40, tint));
        nodes.push(text(at[i], cy + 44, 's', item.label));
        if (!i) return;
        edge({
          points: [[at[i - 1] + 28, cy], [at[i] - 28, cy]],
          arrow: false,
          idle: planned,
          repeat: planned ? 0 : 1.25,
          color: (color + i - 1) % 3,
          offset: i === 1 ? 0 : 0.6,
        });
      });
    },
  };

  for (const e of spec.edges ?? []) edge(e);
  for (const node of spec.nodes) draw[node.kind ?? 'box'](node);

  const groups = (spec.groups ?? []).flatMap((g) => [rect(g.x, g.y, g.w, g.h, 'group', 10), text(g.x + 12, g.y + 20, 'g l', g.label)]);
  const notes = (spec.notes ?? []).map((n) => text(n.x, n.y, n.left ? 's l' : 's', n.text));
  const symbols = [...used].map((name) => `<symbol id="i-${name}" viewBox="0 0 24 24">${ICONS[name]}</symbol>`);
  const { width: w, height: h } = spec;
  const title = escape(say(spec.title));
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${title}">`,
    `<title>${title}</title><style>${style(c, spec.large)}</style>`,
    `<defs>${symbols.join('')}</defs>`,
    `<rect width="${w}" height="${h}" rx="12" fill="${c.bg}"/>`,
    text(w / 2, 34, 'h', spec.title),
    ...groups, ...wires, ...nodes, ...notes, ...packets,
    '</svg>',
    '',
  ].join('\n');
}

export const specs = () => readdirSync(SRC).filter((f) => f.endsWith('.json')).sort()
  .map((f) => ({ name: f.slice(0, -5), ...JSON.parse(readFileSync(new URL(f, SRC), 'utf8')) }));

export const fileName = (name, language, theme) =>
  `${name}${language === 'en' ? '' : `.${language}`}${theme === 'dark' ? '.dark' : ''}.svg`;

export function diagrams() {
  const files = {};
  for (const spec of specs()) {
    for (const language of LANGUAGES) {
      for (const theme of ['light', 'dark']) files[fileName(spec.name, language, theme)] = render(spec, language, theme);
    }
  }
  return files;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const [name, content] of Object.entries(diagrams())) {
    const file = fileURLToPath(new URL(name, OUT));
    if (!check) writeFileSync(file, content);
    else if (!existsSync(file) || readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== content) {
      stale += 1;
      console.log(`outdated assets/diagrams/${name}: run "npm run diagrams"`);
      continue;
    }
    console.log(`${check ? 'ok   ' : 'wrote'} assets/diagrams/${name} (${Buffer.byteLength(content)} bytes)`);
  }
  if (stale) process.exitCode = 1;
}
