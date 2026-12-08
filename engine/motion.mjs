// Timing helpers shared by the animated layers.

export const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));

/** Fast start, soft landing, no overshoot (overshoot would leave the safe area). */
export const ease = (t) => 1 - (1 - clamp(t)) ** 3;

/**
 * The first number in `text` (one line), counted up to its real value. The final text is
 * returned unchanged, so a counter can never end on a figure the script lacks.
 */
export function count(text, progress) {
  if (progress >= 1) return text;
  return text.replace(/\d[\d,]*(\.\d+)?/, (found, decimals) => {
    const digits = decimals ? decimals.length - 1 : 0;
    const value = Number(found.replaceAll(',', '')) * ease(progress);
    return value.toLocaleString('en-US', {
      minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: found.includes(','),
    });
  });
}
