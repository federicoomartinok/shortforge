// Timing helpers shared by the animated layers.

export const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));

/** Eases in and out: calm starts and landings, no overshoot. */
export const ease = (t) => {
  const c = clamp(t);
  return c * c * (3 - 2 * c);
};
