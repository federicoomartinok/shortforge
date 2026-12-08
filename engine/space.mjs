// Procedural space layers: glow, parallax starfield, planet, orbits and rain.
// Everything is drawn from a seed and the time, with no image files.
import { createCanvas } from '@napi-rs/canvas';
import { clamp, ease } from './motion.mjs';
import { fbm, random } from './noise.mjs';

const TEXTURE_W = 1024;
const TEXTURE_H = 512;
const SPHERE = 800; // internal diameter; drawn scaled to the planet radius
const LIGHT = [-0.55, 0.45, 0.7];

export const rgb = (hex) => {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) throw new Error(`colors must look like #rrggbb, not "${hex}"`);
  const n = parseInt(match[1], 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const rgba = (hex, alpha) => `rgba(${rgb(hex).join(',')},${alpha})`;

/** A soft round light. */
export function drawGlow(ctx, x, y, radius, color, strength = 0.5) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, rgba(color, strength));
  gradient.addColorStop(0.5, rgba(color, strength * 0.4));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

/**
 * Stars at three depths: near ones drift faster. `zoom` is the length in
 * seconds of an opening dive, during which stars stream out from the center.
 */
export function drawStars(ctx, { seed = 1, count = 420, zoom = 0 }, time, local) {
  const { width, height } = ctx.canvas;
  const next = random(seed);
  const dive = zoom ? 1 - ease(local / zoom) : 0;
  for (let i = 0; i < count; i += 1) {
    const depth = 1 + (i % 3);
    const [bx, by, phase, shade] = [next(), next(), next(), next()];
    let x = ((((bx * width - time * depth * depth * 3) % width) + width) % width);
    let y = by * height;
    const size = depth * 0.7 + shade * 1.2;
    const alpha = clamp(0.35 + 0.2 * depth + 0.2 * Math.sin(time * 2 + phase * 6.283));
    const color = shade > 0.9 ? '#f9a8d4' : shade > 0.8 ? '#a5f3fc' : '#ffffff';
    const scale = 1 + dive * depth * 0.5;
    x = width / 2 + (x - width / 2) * scale;
    y = height / 2 + (y - height / 2) * scale;
    ctx.fillStyle = rgba(color, alpha);
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
    if (dive > 0.02) {
      ctx.strokeStyle = rgba(color, alpha * dive);
      ctx.lineWidth = size;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - (x - width / 2) * dive * depth * 0.09, y - (y - height / 2) * dive * depth * 0.09);
      ctx.stroke();
    }
  }
}

const textures = new Map();

/** Equirectangular RGB surface. Noise is sampled on the sphere, so it has no seam. */
export function planetTexture({ seed = 1, style = 'bands', colors = ['#0b1e6b', '#1d4ed8', '#22d3ee', '#1e3a8a', '#f472b6'] }) {
  const key = JSON.stringify([seed, style, colors]);
  if (textures.has(key)) return textures.get(key);
  const ramp = colors.map(rgb);
  const at = (t) => {
    const p = clamp(t) * (ramp.length - 1);
    const i = Math.min(ramp.length - 2, Math.floor(p));
    return ramp[i].map((c, k) => c + (ramp[i + 1][k] - c) * (p - i));
  };
  const data = new Uint8Array(TEXTURE_W * TEXTURE_H * 3);
  for (let row = 0; row < TEXTURE_H; row += 1) {
    const lat = (row / (TEXTURE_H - 1) - 0.5) * Math.PI;
    for (let col = 0; col < TEXTURE_W; col += 1) {
      const lon = (col / TEXTURE_W) * Math.PI * 2;
      const [x, y, z] = [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
      let t;
      let detail = 0;
      if (style === 'continents') {
        const h = fbm(x * 2.2, y * 2.2, z * 2.2, seed, 6);
        t = h < 0.52 ? h * 0.5 : 0.45 + (h - 0.52) * 2.5;
      } else {
        const warp = fbm(x * 2.5, y * 6, z * 2.5, seed, 5) - 0.5;
        const band = (y + warp * 0.55) * 3.2;
        t = Math.abs((((band % 2) + 2) % 2) - 1);
        detail = (fbm(x * 7, y * 22, z * 7, seed + 40, 4) - 0.5) * 90;
      }
      const color = at(t);
      const i = (row * TEXTURE_W + col) * 3;
      for (let k = 0; k < 3; k += 1) data[i + k] = clamp(color[k] + detail, 0, 255);
    }
  }
  textures.set(key, data);
  return data;
}

let projection;

/** For each pixel of the disc: where it reads the texture and how lit it is. */
function project() {
  if (projection) return projection;
  const [lx, ly, lz] = LIGHT.map((v) => v / Math.hypot(...LIGHT));
  const half = SPHERE / 2;
  const pixels = [];
  for (let py = 0; py < SPHERE; py += 1) {
    for (let px = 0; px < SPHERE; px += 1) {
      const x = (px + 0.5 - half) / half;
      const y = (half - py - 0.5) / half;
      const d = Math.hypot(x, y);
      if (d >= 1) continue;
      const z = Math.sqrt(1 - d * d);
      const tilt = -0.32; // axis tilt, radians
      const tx = x * Math.cos(tilt) - y * Math.sin(tilt);
      const ty = x * Math.sin(tilt) + y * Math.cos(tilt);
      const u = (Math.atan2(tx, z) / (Math.PI * 2) + 1) * TEXTURE_W;
      const v = Math.round((Math.asin(clamp(ty, -1, 1)) / Math.PI + 0.5) * (TEXTURE_H - 1));
      const lit = clamp((x * lx + y * ly + z * lz + 0.18) / 1.18);
      const rim = (1 - z) ** 2.4 * clamp(lit * 1.6 + 0.12);
      pixels.push({
        at: (py * SPHERE + px) * 4,
        u: Math.round(u),
        row: v * TEXTURE_W,
        light: 0.07 + 1.15 * lit,
        rim,
        alpha: clamp((1 - d) * half) * 255,
      });
    }
  }
  projection = pixels;
  return pixels;
}

let sphere;

function paintSphere(layer, time) {
  const texture = planetTexture(layer);
  sphere ??= createCanvas(SPHERE, SPHERE);
  const ctx = sphere.getContext('2d');
  const image = ctx.createImageData(SPHERE, SPHERE);
  const out = image.data;
  const air = rgb(layer.atmosphere ?? '#22d3ee');
  const turn = (time / (layer.period ?? 24)) * TEXTURE_W;
  for (const p of project()) {
    const i = (p.row + (Math.floor(p.u + turn) % TEXTURE_W)) * 3;
    for (let k = 0; k < 3; k += 1) out[p.at + k] = texture[i + k] * p.light * (1 - p.rim) + air[k] * p.rim * 1.2;
    out[p.at + 3] = p.alpha;
  }
  ctx.putImageData(image, 0, 0);
  return sphere;
}

/** Where the planet is `local` seconds into its scene, moving from `from` if given. */
export function planetPlace({ x = 0.5, y = 0.5, radius = 320, from, seconds = 1 }, width, height, local) {
  const t = from ? ease(local / seconds) : 1;
  const mix = (a, b) => (a ?? b) + (b - (a ?? b)) * t;
  return { x: mix(from?.x, x) * width, y: mix(from?.y, y) * height, radius: mix(from?.radius, radius) };
}

/** Half of a ring or moon orbit: `front` selects the half nearer the viewer. */
function drawOrbit(ctx, { body = 'moon', distance = 1.6, size = 0.12, flatten = 0.26, tilt = -0.32, period = 8, phase = 0, color }, place, time, front) {
  ctx.save();
  ctx.translate(place.x, place.y);
  ctx.rotate(tilt);
  const rx = place.radius * distance;
  const ry = rx * flatten;
  if (body === 'ring') {
    const [start, end] = front ? [0, Math.PI] : [Math.PI, Math.PI * 2];
    for (const [offset, width, alpha] of [[0, 0.14, 0.55], [0.12, 0.05, 0.85], [-0.12, 0.03, 0.4]]) {
      ctx.strokeStyle = rgba(color ?? '#f472b6', alpha);
      ctx.lineWidth = place.radius * width;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx + place.radius * offset, (rx + place.radius * offset) * flatten, 0, start, end);
      ctx.stroke();
    }
  } else {
    const angle = ((time / period + phase) % 1) * Math.PI * 2;
    if ((Math.sin(angle) >= 0) === front) {
      const [x, y, r] = [rx * Math.cos(angle), ry * Math.sin(angle), place.radius * size * (1 + 0.2 * Math.sin(angle))];
      const shade = ctx.createRadialGradient(x - r * 0.4, y - r * 0.4, r * 0.1, x, y, r);
      shade.addColorStop(0, '#ffffff');
      shade.addColorStop(0.35, color ?? '#e879f9');
      shade.addColorStop(1, '#1b0f3a');
      ctx.fillStyle = shade;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** A lit, rotating sphere with atmosphere, plus the orbits around it. */
export function drawPlanet(ctx, layer, orbits, time, local) {
  const place = planetPlace(layer, ctx.canvas.width, ctx.canvas.height, local);
  const { x, y, radius } = place;
  const air = layer.atmosphere ?? '#22d3ee';
  const halo = ctx.createRadialGradient(x, y, radius * 0.96, x, y, radius * 1.45);
  halo.addColorStop(0, rgba(air, 0.6));
  halo.addColorStop(0.25, rgba(air, 0.22));
  halo.addColorStop(1, rgba(air, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, radius * 1.45, 0, Math.PI * 2);
  ctx.fill();
  for (const orbit of orbits) drawOrbit(ctx, orbit, place, time, false);
  ctx.drawImage(paintSphere(layer, time), x - radius, y - radius, radius * 2, radius * 2);
  for (const orbit of orbits) drawOrbit(ctx, orbit, place, time, true);
}

/** Shards blown sideways across the frame. */
export function drawRain(ctx, { seed = 1, count = 150, color = '#a5f3fc', slope = 0.16 }, time) {
  const { width, height } = ctx.canvas;
  const next = random(seed);
  const span = width + 400;
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i += 1) {
    const [bx, by, speed, size] = [next(), next(), next(), next()];
    const travel = bx * span + time * (900 + speed * 1500);
    const x = (travel % span) - 200;
    const y = by * height + ((travel % span) - span / 2) * slope;
    const length = 30 + size * 90;
    ctx.strokeStyle = rgba(i % 7 === 0 ? '#f9a8d4' : color, 0.2 + size * 0.5);
    ctx.lineWidth = 1.5 + size * 3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - length, y - length * slope);
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
}
