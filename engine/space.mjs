// Flat space layers: stars, faint nebulae, a banded planet, an orbit and a mark. Everything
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

/** Still dots in three sizes and brightnesses; a few of them twinkle gently. */
export function drawStars(ctx, { seed = 1, count = 60 }, time = 0) {
  const next = random(seed);
  for (let i = 0; i < count; i += 1) {
    const [x, y, kind, phase] = [next() * ctx.canvas.width, next() * ctx.canvas.height, next(), next() * Math.PI * 2];
    const [size, alpha] = kind > 0.93 ? [3.4, 0.7] : kind > 0.7 ? [2.3, 0.45] : [1.4, 0.28];
    const twinkle = i % 7 === 0 ? 1 + 0.45 * Math.sin(time * 2.2 + phase) : 1;
    disc(ctx, x, y, size, `rgba(224,242,254,${(alpha * twinkle).toFixed(3)})`);
  }
}

/** A faint distant cloud of light. */
export function drawNebula(ctx, { x = 0.5, y = 0.5, radius = 700, color = '#1d4ed8', strength = 0.14 }) {
  const [cx, cy] = [x * ctx.canvas.width, y * ctx.canvas.height];
  const cloud = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  for (let i = 0; i <= 8; i += 1) cloud.addColorStop(i / 8, rgba(color, +(strength * (1 - ease(i / 8))).toFixed(3)));
  disc(ctx, cx, cy, radius, cloud);
}

/** The channel mark: a path that draws itself around a dot, then its satellite. */
export function drawLogo(ctx, { x = 0.5, y = 0.5, radius = 200, color = '#22d3ee', seconds = 1.3 }, local) {
  const [cx, cy] = [x * ctx.canvas.width, y * ctx.canvas.height];
  const drawn = ease(local / seconds);
  const [start, tilt] = [Math.PI * 0.8, -0.38];
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.ellipse(cx, cy, radius, radius * 0.46, tilt, start, start + drawn * Math.PI * 2);
  ctx.stroke();
  disc(ctx, cx, cy, radius * 0.27 * ease(local / (seconds * 0.6)), color);
  const angle = start + drawn * Math.PI * 2;
  const [ex, ey] = [radius * Math.cos(angle), radius * 0.46 * Math.sin(angle)];
  disc(ctx, cx + ex * Math.cos(tilt) - ey * Math.sin(tilt), cy + ex * Math.sin(tilt) + ey * Math.cos(tilt), radius * 0.075, color);
}

/** Where something is `local` seconds into its scene, moving from `from` if given. */
export function place({ x = 0.5, y = 0.5, radius = 280, from, seconds = 1.2 }, width, height, local) {
  const t = from ? ease(local / seconds) : 1;
  const mix = (a, b) => (a ?? b) + (b - (a ?? b)) * t;
  return { x: mix(from?.x, x) * width, y: mix(from?.y, y) * height, radius: mix(from?.radius, radius) };
}

// Under this radius the blurs take most of the time a planet takes to draw. Measured
// on white and on the default colors, leaving them out moves no channel by more than
// 3 of 255 (4 at radius 1) without the camera; under its 5 % a few values move up to 14.
const BLUR_FROM = 24;
const blur = (radius, sigma) => (radius < BLUR_FROM || !sigma ? 'none' : `blur(${sigma.toFixed(1)}px)`);

/** Whether nothing a planet paints can reach the frame, the camera included. */
function outside(ctx, x, y, radius) {
  const { a, b, c, d, e, f } = ctx.getTransform();
  const scale = Math.max(Math.hypot(a, b), Math.hypot(c, d));
  // The atmosphere reaches furthest: its stroke ends within 1.04 radii and its blur
  // within 0.09 more, which the camera may not scale. Two pixels for smooth edges.
  const reach = radius * (1.04 * scale + 0.09 * Math.max(1, scale)) + 2;
  const [px, py] = [a * x + c * y + e, b * x + d * y + f];
  return px + reach < 0 || px - reach > ctx.canvas.width || py + reach < 0 || py - reach > ctx.canvas.height;
}

// Where the light comes from: up and to the left.
const LIT = -Math.PI * 0.75;

const BANDS = 7;

/**
 * Soft cloud bands that turn with the planet. Each edge is a gentle wave in
 * longitude, so it drifts and bunches up towards the limb like on a sphere.
 */
function drawBands(ctx, x, y, radius, { seed = 1, colors = ['#a5f3fc', '#1d6fb8', '#164e8a'] }, turn) {
  const next = random(seed);
  const edge = (latitude, wave) => Array.from({ length: 49 }, (_, i) => {
    const longitude = (i / 48 - 0.5) * Math.PI;
    const height = latitude + wave.size * Math.sin(wave.count * (longitude + turn) + wave.phase);
    const across = Math.sqrt(Math.max(0, 1 - height * height));
    // Latitude lines sag a little, as seen from slightly above.
    return [x + radius * 1.04 * across * Math.sin(longitude), y + radius * (height + 0.1 * across * Math.cos(longitude))];
  });
  ctx.filter = blur(radius, radius * 0.016);
  for (let i = 0; i < BANDS; i += 1) {
    const latitude = -0.82 + i * 0.26 + (next() - 0.5) * 0.08;
    const thickness = 0.055 + next() * 0.075;
    const wave = () => ({ size: 0.012 + next() * 0.022, count: 2 + Math.floor(next() * 3), phase: next() * Math.PI * 2 });
    const points = [...edge(latitude, wave()), ...edge(latitude + thickness, wave()).reverse()];
    ctx.fillStyle = rgba(colors[i % colors.length], 0.3 + next() * 0.2);
    ctx.beginPath();
    points.forEach(([px, py], n) => (n ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.fill();
  }
  ctx.filter = 'none';
}

/** One quiet oval storm, carried round with the bands. */
function drawStorm(ctx, x, y, radius, turn) {
  const longitude = turn - 0.55;
  const facing = Math.cos(longitude);
  if (facing <= 0) return;
  const [cx, cy] = [x + radius * 0.9 * Math.sin(longitude), y + radius * (0.3 + 0.09 * facing)];
  ctx.filter = blur(radius, radius * 0.014);
  for (const [size, color] of [[1, 'rgba(165,243,252,0.3)'], [0.5, 'rgba(236,253,255,0.35)']]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(cx, cy, radius * 0.13 * size * facing, radius * 0.065 * size, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.filter = 'none';
}

/**
 * A flat illustrated planet: banded disc, darkened limb, soft night side and a
 * thin atmosphere on the lit edge. `time` turns it once every `period`.
 */
export function drawPlanet(ctx, layer, local, time = local) {
  const { x, y, radius } = place(layer, ctx.canvas.width, ctx.canvas.height, local);
  const color = layer.color ?? '#22d3ee';
  // A bad color fails on the first frame, also while the planet is still outside.
  rgb(color);
  if (layer.colors !== undefined) {
    for (let i = 0; i < BANDS; i += 1) rgb(layer.colors[i % layer.colors.length]);
  }
  if (outside(ctx, x, y, radius)) return;
  const turn = ((time / (layer.period ?? 40)) % 1) * Math.PI * 2;

  // The atmosphere goes first, so the disc covers its inner half.
  const air = ctx.createLinearGradient(x + radius * Math.cos(LIT), y + radius * Math.sin(LIT), x, y);
  air.addColorStop(0, 'rgba(165,243,252,0.5)');
  air.addColorStop(1, 'rgba(165,243,252,0)');
  ctx.strokeStyle = air;
  for (const [width, sigma] of [[radius * 0.05, radius * 0.03], [radius * 0.011, 0]]) {
    ctx.filter = blur(radius, sigma);
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(x, y, radius + width / 4, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.filter = 'none';

  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.clip();
  const day = ctx.createLinearGradient(x - radius, y - radius, x + radius, y + radius);
  day.addColorStop(0, color);
  day.addColorStop(1, shade(color, 0.4));
  disc(ctx, x, y, radius, day);
  drawBands(ctx, x, y, radius, layer, turn);
  if (layer.storm) drawStorm(ctx, x, y, radius, turn);

  const limb = ctx.createRadialGradient(x, y, radius * 0.55, x, y, radius);
  limb.addColorStop(0, 'rgba(3,6,18,0)');
  limb.addColorStop(0.6, 'rgba(3,6,18,0.12)');
  limb.addColorStop(1, 'rgba(3,6,18,0.42)');
  disc(ctx, x, y, radius, limb);

  const [lx, ly] = [x + radius * 0.65 * Math.cos(LIT), y + radius * 0.65 * Math.sin(LIT)];
  const night = ctx.createRadialGradient(lx, ly, 0, lx, ly, radius * 1.8);
  // Many small steps, so the terminator shows no edge.
  for (let i = 0; i <= 10; i += 1) night.addColorStop(i / 10, `rgba(3,6,18,${(0.88 * ease((i / 10 - 0.35) / 0.55)).toFixed(3)})`);
  disc(ctx, x, y, radius, night);
  ctx.restore();
}

/**
 * A thin path around a glowing star with a fine scale, and a dot that goes
 * round once every `period`, leaving a fading trail.
 */
export function drawOrbit(ctx, { x = 0.5, y = 0.5, radius = 320, flatten = 1, period = 3, color = '#22d3ee' }, local) {
  const [cx, cy] = [x * ctx.canvas.width, y * ctx.canvas.height];
  const point = (angle, scale = 1) => [cx + radius * scale * Math.cos(angle), cy + radius * flatten * scale * Math.sin(angle)];
  const line = (from, to, style, width) => {
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(...from);
    ctx.lineTo(...to);
    ctx.stroke();
  };
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.ellipse(cx, cy, radius, radius * flatten, 0, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < 48; i += 1) {
    const angle = (i / 48) * Math.PI * 2 - Math.PI / 2;
    const major = i % 12 === 0;
    line(point(angle, 1.07), point(angle, major ? 1.15 : 1.1), `rgba(255,255,255,${major ? 0.75 : 0.38})`, 2.5);
  }

  // The star: a soft halo fading into a bright core.
  const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 0.46);
  for (const [at, alpha] of [[0, 1], [0.26, 1], [0.34, 0.42], [0.55, 0.14], [1, 0]]) halo.addColorStop(at, `rgba(236,253,255,${alpha})`);
  disc(ctx, cx, cy, radius * 0.46, halo);

  const now = (local / period) * Math.PI * 2 - Math.PI / 2;
  const trail = Math.min((local / period) * Math.PI * 2, Math.PI * 1.1);
  for (let i = 0; i < 40; i += 1) {
    const [a, b] = [now - trail * (1 - i / 40), now - trail * (1 - (i + 1) / 40)];
    line(point(a), point(b), rgba(color, +(0.9 * (i / 40) ** 1.5).toFixed(3)), 5);
  }
  disc(ctx, ...point(now), radius * 0.1, rgba(color, 0.18));
  disc(ctx, ...point(now), radius * 0.065, color);
}
