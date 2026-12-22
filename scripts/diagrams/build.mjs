#!/usr/bin/env node
// Turns each spec in assets/diagrams/src/ into animated SVGs, one per language.
// One dark theme: the README shows the same dark card on light and dark pages.
// No dependencies. Animation is SMIL and CSS only.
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
// The timeline's air at the sides and at the bottom.
const MARGIN = 19;

// Color tokens: thin blue lines. Amber is only for a human gate, green for a pass.
const COLORS = { bg: '#0b111c', panel: '#121b2a', border: '#2b4566', group: '#3f628d', line: '#4f93e6', idle: '#334154', text: '#e6edf6', muted: '#95a5bb', accent: '#6aaaf5', gate: '#e0a82e', gatebg: '#2a2110', ok: '#3fb950' };

// fonts: sizes per class, in px of the viewBox. A spec drawn 720 wide shows
// them at that size in the README.
const style = (c, large, fonts = {}) => [
  `text{font-family:${SANS};fill:${c.text};text-anchor:middle}`,
  `.h{font-size:18px;font-weight:700}.t{font-size:14px;font-weight:600}.s{font-size:12px;fill:${c.muted}}`,
  `.m{font-family:${MONO};font-size:11px;fill:${c.accent}}.g{font-size:12px;font-weight:600;fill:${c.accent}}.l{text-anchor:start}`,
  `.box{fill:${c.panel};stroke:${c.border};stroke-width:1.2}.gate{fill:${c.gatebg};stroke:${c.gate};stroke-width:1.8}`,
  `.later{fill:${c.panel};stroke:${c.border};stroke-width:1.2}`,
  `.group{fill:none;stroke:${c.group};stroke-width:1;stroke-dasharray:6 4}`,
  `.i{fill:none;stroke:${c.accent};stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}.ig{stroke:${c.gate}}.io{stroke:${c.muted}}`,
  `.e{fill:none;stroke:${c.line};stroke-width:1.2;stroke-dasharray:5 5;animation:march 1s linear infinite}`,
  `.x{stroke:${c.idle};animation:none}.a{fill:${c.line}}.ax{fill:${c.idle}}`,
  '@keyframes march{to{stroke-dashoffset:-10}}',
  // For diagrams that must stay readable: nothing under 16px.
  large ? '.h{font-size:21px}.t{font-size:18px}.s,.g,.m{font-size:16px}' : '',
  Object.entries(fonts).map(([cls, px]) => `.${cls}{font-size:${px}px}`).join(''),
].join('');

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const round = (n) => +n.toFixed(4);

/** Renders one spec for one language. */
export function render(spec, language) {
  const c = COLORS;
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

  const ball = `<circle r="7" fill="${c.accent}" opacity=".25"/><circle r="3.5" fill="${c.accent}"/>`;
  const dot = (id, timing, { motion = '', fade = '', hidden = false } = {}) => `<g class="packet"${hidden ? ' opacity="0"' : ''}>${ball}`
    + `<animateMotion ${timing}${motion}><mpath href="#${id}"/></animateMotion>${fade}</g>`;

  // steps: the packet moves only in those slots of the cycle. repeat: it loops.
  function edge({ points, idle, arrow = true, steps: slots, repeat, offset = 0 }) {
    const id = `e${paths += 1}`;
    const d = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
    wires.push(`<path id="${id}" d="${d}" class="e${idle ? ' x' : ''}"/>`);
    if (arrow) {
      const [[ax, ay], [bx, by]] = points.slice(-2);
      const angle = Math.round((Math.atan2(by - ay, bx - ax) * 180) / Math.PI);
      wires.push(`<path d="M0 0-7-4-7 4Z" class="${idle ? 'ax' : 'a'}" transform="translate(${bx} ${by})rotate(${angle})"/>`);
    }
    if (repeat) packets.push(dot(id, `dur="${repeat}s" begin="-${offset}s" repeatCount="indefinite"`));
    for (const slot of slots ?? []) {
      const from = round(slot / steps);
      const to = round((slot + 1) / steps);
      const timing = `dur="${spec.seconds}s" repeatCount="indefinite"`;
      let shown = `values="0;1;0" keyTimes="0;${from};${to}"`;
      if (from === 0) shown = `values="1;0" keyTimes="0;${to}"`;
      else if (to === 1) shown = `values="0;1" keyTimes="0;${from}"`;
      packets.push(dot(id, timing, {
        motion: ` calcMode="linear" keyPoints="0;0;1;1" keyTimes="0;${from};${to};1"`,
        fade: `<animate attributeName="opacity" calcMode="discrete" ${timing} ${shown}/>`,
        hidden: true,
      }));
    }
  }


  // Numbered steps in a snake of `columns` per row. One packet walks the
  // connectors and each step lights up when it arrives. A gate step holds the
  // packet for `hold` seconds; with `done`, its icon (a lock) turns into that
  // one. CSS only. The motion is gentle and never flashes, so it also runs
  // under reduced motion: Windows reports that whenever animation effects are off.
  function flow() {
    const { columns = 3, card: [w, h] = [200, 140], gap: [gx, gy] = [44, 40], top = 58 } = spec;
    const { icon: [iy, size] = [46, 36], title: ty = 98, sub: sy = 121, file: fy = 0 } = spec.layout ?? {};
    const T = spec.seconds;
    const left = (spec.width - columns * w - (columns - 1) * gx) / 2;
    const at = spec.steps.map((_, i) => {
      const row = Math.floor(i / columns);
      const col = row % 2 ? columns - 1 - (i % columns) : i % columns;
      return { x: left + col * (w + gx), y: top + row * (h + gy), row };
    });
    // Timeline in seconds: when each step lights, and when the packet leaves.
    const travel = 0.5;
    const lit = [0.2];
    spec.steps.slice(0, -1).forEach((s, i) => lit.push(lit[i] + (s.hold ?? 0.4) + travel));
    const reset = T - 0.6;
    const pct = (t) => `${round((t / T) * 100)}%`;
    const keys = (name, frames) => `@keyframes ${name}{${frames.map(([t, css]) => `${pct(t)}{${css}}`).join('')}}`;
    const css = [
      `.on{animation:${T}s linear infinite}.n{font-size:13px;font-weight:700;fill:${c.muted}}.on .n{fill:${c.bg}}`,
      `.soon{font-size:13px;fill:${c.muted}}.pill{fill:none;stroke:${c.border};stroke-width:1.2}`,
      `.badge{fill:${c.panel};stroke:${c.border};stroke-width:1.2}.on .badge{fill:${c.accent};stroke:${c.accent}}`,
      `.gidle{fill:${c.panel};stroke:${c.gate};stroke-width:1.2}.lit{fill:${c.panel};stroke:${c.accent};stroke-width:1.6}.gate{stroke-width:1.6}.on .gate{fill:${c.gatebg}}.on .gb{fill:${c.gate};stroke:${c.gate}}`,
      `.big{stroke-width:${round(1.8 * 24 / size)}}.ik{stroke:${c.ok}}.pk{animation:pk ${T}s linear infinite;opacity:0}`,
    ];
    const lines = [];
    spec.steps.forEach((step, i) => {
      const { x, y } = at[i];
      const cx = x + w / 2;
      const name = `l${i}`;
      const badge = (cls) => `<circle cx="${x + 22}" cy="${y + 22}" r="11" class="badge ${cls}"/>`
        + `<text x="${x + 22}" y="${y + 26.5}" class="n">${i + 1}</text>`;
      const glyph = (id, cls) => icon(id, cx, y + iy, size, `big ${cls}`);
      nodes.push(rect(x, y, w, h, step.gate ? 'gidle' : 'box', 10), glyph(step.icon, 'io'), badge(''));
      // The lit layer covers the idle one and fades in on arrival.
      const layer = [rect(x, y, w, h, step.gate ? 'gate' : 'lit', 10), badge(step.gate ? 'gb' : '')];
      if (step.done) {
        const done = lit[i] + step.hold * 0.6;
        layer.push(`<g class="lk${i}">${glyph(step.icon, 'ig')}</g>`, `<g class="ck${i}">${glyph(step.done, 'ik')}</g>`);
        css.push(keys(`lk${i}`, [[0, 'opacity:1'], [done, 'opacity:1'], [done + 0.2, 'opacity:0'], [reset + 0.3, 'opacity:0'], [reset + 0.31, 'opacity:1']]));
        css.push(keys(`ck${i}`, [[0, 'opacity:0'], [done, 'opacity:0'], [done + 0.2, 'opacity:1'], [reset + 0.3, 'opacity:1'], [reset + 0.31, 'opacity:0']]));
        css.push(`.lk${i}{opacity:0;animation:lk${i} ${T}s linear infinite}.ck${i}{animation:ck${i} ${T}s linear infinite}`);
      } else layer.push(glyph(step.icon, (step.soon && 'io') || (step.gate && 'ig') || ''));
      nodes.push(`<g class="on ${name}">${layer.join('')}</g>`);
      css.push(keys(name, [[0, 'opacity:0'], [lit[i], 'opacity:0'], [lit[i] + 0.15, 'opacity:1'], [reset, 'opacity:1'], [reset + 0.3, 'opacity:0'], [T, 'opacity:0']]));
      css.push(`.${name}{animation-name:${name}}`);
      nodes.push(text(cx, y + ty, 't', step.title));
      // A step that is not built yet shows a label instead of its lines.
      if (!step.soon) [step.sub].flat().forEach((line, j) => nodes.push(text(cx, y + sy + j * 18, 's', line)));
      else {
        const pw = spec.pill[language];
        nodes.push(rect(cx - pw / 2, y + sy - 16, pw, 22, 'pill', 11), text(cx, y + sy - 0.5, 'soon', step.soon));
      }
      if (step.file) nodes.push(text(cx, y + fy, 'm', step.file));
      // The connector to the next step: across, or down at the row's end.
      const next = at[i + 1];
      if (!next) return;
      const cy = y + h / 2;
      let points;
      if (next.row !== at[i].row) points = [[cx, y + h], [cx, next.y]];
      else if (next.x > x) points = [[x + w, cy], [next.x, cy]];
      else points = [[x, cy], [next.x + w, cy]];
      edge({ points });
      lines.push({ points, start: lit[i + 1] - travel, end: lit[i + 1] });
    });
    // The packet: hidden between connectors, fades at each end.
    const frames = [[0, 'opacity:0']];
    const go = ([ax, ay], [bx, by], f) => `transform:translate(${round(ax + (bx - ax) * f)}px,${round(ay + (by - ay) * f)}px)`;
    for (const { points: [a, b], start, end } of lines) {
      const fade = 0.08;
      frames.push([start, `opacity:0;${go(a, b, 0)}`], [start + fade, `opacity:1;${go(a, b, fade / travel)}`],
        [end - fade, `opacity:1;${go(a, b, 1 - fade / travel)}`], [end, `opacity:0;${go(a, b, 1)}`]);
    }
    css.push(keys('pk', frames));
    packets.push(`<g class="pk">${ball}</g>`);
    return css.join('');
  }

  // Numbered steps in one narrow column, for reading on a phone. All of them are
  // always there; one more lights up every `each` seconds and stays lit until
  // the loop ends, so the last frame equals the first. A `you` step is a decision
  // of the person's, in the second color.
  function timeline() {
    const { seconds: T, each, top = 90, row = 68 } = spec;
    const [x, tx, r] = [MARGIN + 17, MARGIN + 49, 17];
    const reset = T - 0.6;
    const pct = (t) => `${round((t / T) * 100)}%`;
    const css = [
      '.h{font-size:24px;text-anchor:start}',
      `.tt,.ts{text-anchor:start}.tt{font-size:21px;font-weight:600;fill:${c.muted}}.ts{font-size:16px;fill:${c.muted}}.n{font-size:16px;font-weight:700;fill:${c.muted}}`,
      `.dot{fill:${c.bg};stroke:${c.muted};stroke-width:1.5}.rail{stroke:${c.border};stroke-width:1.5}.you .dot{stroke:${c.gate}}.you .n{fill:${c.gate}}`,
      `.on{opacity:0;animation:${T}s linear infinite}.on .tt{fill:${c.text}}.on .dot{fill:${c.text};stroke:${c.text}}.on .n{fill:${c.bg}}.on .rail{stroke:${c.text}}`,
      `.on.you .tt{fill:${c.gate}}.on.you .dot{fill:${c.gate};stroke:${c.gate}}.on.you .n{fill:${c.bg}}`,
    ];
    spec.steps.forEach((step, i) => {
      const y = top + i * row;
      const at = 0.3 + i * each;
      const marks = [
        i ? `<path d="M${x} ${y - row + r}V${y - r}" class="rail"/>` : '',
        `<circle cx="${x}" cy="${y}" r="${r}" class="dot"/>`,
        text(x, y + 5.5, 'n', String(i + 1)),
        text(tx, y - 1, 'tt', step.title),
      ].join('');
      const you = step.you ? ' you' : '';
      nodes.push(`<g class="step${you}">${marks}${text(tx, y + 22, 'ts', step.sub)}</g>`);
      // The lit layer repeats only what changes color.
      nodes.push(`<g class="on l${i}${you}">${marks}</g>`);
      css.push(`@keyframes l${i}{0%,${pct(at)}{opacity:0}${pct(at + 0.3)},${pct(reset)}{opacity:1}${pct(reset + 0.3)},100%{opacity:0}}.l${i}{animation-name:l${i}}`);
    });
    return css.join('');
  }

  const draw = {
    // Icon on top, then title, lines and an optional file name.
    box({ x, y, w, h, icon: name, title, text: body = [], file, list = [] }, cls = 'box') {
      const cx = x + w / 2;
      nodes.push(rect(x, y, w, h, cls));
      nodes.push(icon(name, cx, y + 24, 24, cls === 'gate' ? 'ig' : ''));
      nodes.push(text(cx, y + 56, 't', title));
      const lead = spec.fonts ? [78, 19] : (spec.large && [80, 20]) || [75, 16];
      body.forEach((line, i) => nodes.push(text(cx, y + lead[0] + i * lead[1], 's', line)));
      const indent = spec.fonts ? 22 : 40;
      list.forEach((item, i) => nodes.push(
        `<circle cx="${x + indent}" cy="${y + 78 + i * 21}" r="3.5" fill="${c.ok}"/>`,
        text(x + indent + 12, y + 82 + i * 21, 'm l', item),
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
  };

  let extra = '';
  if (spec.style === 'flow') extra = flow();
  if (spec.style === 'timeline') extra = timeline();
  for (const e of spec.edges ?? []) edge(e);
  for (const node of spec.nodes ?? []) draw[node.kind ?? 'box'](node);

  const groups = (spec.groups ?? []).flatMap((g) => [rect(g.x, g.y, g.w, g.h, 'group', 10), text(g.x + 12, g.y + 20, 'g l', g.label)]);
  const notes = (spec.notes ?? []).map((n) => text(n.x, n.y, n.left ? 's l' : 's', n.text));
  const symbols = [...used].map((name) => `<symbol id="i-${name}" viewBox="0 0 24 24">${ICONS[name]}</symbol>`);
  const { width: w, height: h } = spec;
  const title = escape(say(spec.title));
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${title}">`,
    `<title>${title}</title><style>${style(c, spec.large, spec.fonts)}${extra}</style>`,
    `<defs>${symbols.join('')}</defs>`,
    `<rect width="${w}" height="${h}" rx="${spec.rx ?? 12}" fill="${c.bg}"/>`,
    spec.style === 'timeline' ? text(MARGIN, 40, 'h', spec.title) : text(w / 2, 34, 'h', spec.title),
    ...groups, ...wires, ...nodes, ...notes, ...packets,
    '</svg>',
    '',
  ].join('\n');
}

export const specs = () => readdirSync(SRC).filter((f) => f.endsWith('.json')).sort()
  .map((f) => ({ name: f.slice(0, -5), ...JSON.parse(readFileSync(new URL(f, SRC), 'utf8')) }));

export const fileName = (name, language) => `${name}${language === 'en' ? '' : `.${language}`}.svg`;

export function diagrams() {
  const files = {};
  for (const spec of specs()) {
    // A spec may declare fewer languages; its other files are left as they are.
    for (const language of spec.languages ?? LANGUAGES) files[fileName(spec.name, language)] = render(spec, language);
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
