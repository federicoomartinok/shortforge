// Seeded randomness and value noise. Only integer mixing and basic arithmetic,
// so a seed gives the same values on every machine.

const mix = (h) => {
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
};

/** A repeatable stream of numbers in [0, 1). */
export function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    return mix(state) / 4294967296;
  };
}

const lattice = (x, y, z, seed) => mix(mix(mix(x + seed) + y) + z) / 4294967296;
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

/** 3D value noise in [0, 1). */
export function noise(x, y, z, seed) {
  const [ix, iy, iz] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [smooth(x - ix), smooth(y - iy), smooth(z - iz)];
  const plane = (k) => lerp(
    lerp(lattice(ix, iy, k, seed), lattice(ix + 1, iy, k, seed), u),
    lerp(lattice(ix, iy + 1, k, seed), lattice(ix + 1, iy + 1, k, seed), u),
    v,
  );
  return lerp(plane(iz), plane(iz + 1), w);
}

/** Fractal noise: octaves of halving size and weight, in [0, 1). */
export function fbm(x, y, z, seed, octaves = 5) {
  let sum = 0;
  let weight = 0.5;
  let total = 0;
  for (let i = 0; i < octaves; i += 1) {
    const f = 2 ** i;
    sum += weight * noise(x * f, y * f, z * f, seed + i);
    total += weight;
    weight /= 2;
  }
  return sum / total;
}
