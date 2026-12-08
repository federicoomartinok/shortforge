// Flat space layers: a few still dots, a shaded planet and an orbit. Everything
// is drawn from the plan and the time, with no image files.
import { ease } from './motion.mjs';

const rgb = (hex) => {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) throw new Error(`colors must look like #rrggbb, not "${hex}"`);
  const n = parseInt(match[1], 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const rgba = (hex, alpha) => `rgba(${rgb(hex).join(',')},${alpha})`;
/** The color darkened towards black: 0 keeps it, 1 is black. */
const shade = (hex, amount) => `rgb(${rgb(hex).map((c) => Math.round(c * (1 - amount))).join(',')})`;

/** A repeatable stream of numbers in [0, 1). */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let h = Math.imul(state ^ (state >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
}

const disc = (ctx, x, y, radius, fill) => {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
};

/** A few faint dots that do not move. */
export function drawStars(ctx, { seed = 1, count = 40 }) {
  const next = random(seed);
  for (let i = 0; i < count; i += 1) {
    disc(ctx, next() * ctx.canvas.width, next() * ctx.canvas.height, 1.5 + next() * 1.5, `rgba(255,255,255,${0.15 + next() * 0.25})`);
  }
}

/** Where something is `local` seconds into its scene, moving from `from` if given. */
export function place({ x = 0.5, y = 0.5, radius = 280, from, seconds = 1.2 }, width, height, local) {
  const t = from ? ease(local / seconds) : 1;
  const mix = (a, b) => (a ?? b) + (b - (a ?? b)) * t;
  return { x: mix(from?.x, x) * width, y: mix(from?.y, y) * height, radius: mix(from?.radius, radius) };
}

/** A clean disc: a gentle gradient and a soft shadow for the night side. */
export function drawPlanet(ctx, layer, local) {
  const { x, y, radius } = place(layer, ctx.canvas.width, ctx.canvas.height, local);
  const color = layer.color ?? '#22d3ee';
  const day = ctx.createLinearGradient(x - radius, y - radius, x + radius, y + radius);
  day.addColorStop(0, color);
  day.addColorStop(1, shade(color, 0.5));
  disc(ctx, x, y, radius, day);
  const [lx, ly] = [x - radius * 0.45, y - radius * 0.45];
  const night = ctx.createRadialGradient(lx, ly, 0, lx, ly, radius * 1.75);
  // Many small steps, so the terminator shows no edge.
  for (let i = 0; i <= 10; i += 1) night.addColorStop(i / 10, `rgba(3,6,18,${(0.85 * ease((i / 10 - 0.25) / 0.7)).toFixed(3)})`);
  disc(ctx, x, y, radius, night);
}

/** A thin path around a star, with a dot that goes round once every `period`. */
export function drawOrbit(ctx, { x = 0.5, y = 0.5, radius = 320, flatten = 1, period = 3, color = '#22d3ee' }, local) {
  const [cx, cy] = [x * ctx.canvas.width, y * ctx.canvas.height];
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(cx, cy, radius, radius * flatten, 0, 0, Math.PI * 2);
  ctx.stroke();
  disc(ctx, cx, cy, radius * 0.17, '#ffffff');
  const angle = (local / period) * Math.PI * 2 - Math.PI / 2;
  const [px, py] = [cx + radius * Math.cos(angle), cy + radius * flatten * Math.sin(angle)];
  disc(ctx, px, py, radius * 0.1, rgba(color, 0.18));
  disc(ctx, px, py, radius * 0.065, color);
}
