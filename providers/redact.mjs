// Masks anything that looks like a credential before it reaches a message: a
// mis-pasted token can surface as a header, a file name, a flag or a cell.
const SHAPES = [
  /ya29\.[\w.-]+/g, // Google access token
  /1\/\/[\w-]{20,}/g, // Google refresh token
  /AIza[\w-]{10,}/g, // Google API key
  /GOCSPX-[\w-]+/g,
  /\bEAA[A-Za-z0-9]{20,}/g, // Meta
  /\b(?:gh[pousr]_|github_pat_|sk-|xox[abprs]-|hf_|act\.)[\w-]{16,}/g,
  /\beyJ[\w-]{8,}(?:\.[\w-]+){1,2}/g, // JWT
  /(?<=\bBearer\s+)[^\s"']{8,}/gi,
  // Any long run mixing upper case, lower case and digits. Hashes and work ids do
  // not, and neither does the name of a data or media file.
  /(?<![\w-])(?![\w-]+\.(?:csv|tsv|json|ya?ml|md|txt|log|srt|vtt|png|jpe?g|webp|mp4|mov|wav|mp3|m4a)(?![\w.-]))(?=[\w-]*[a-z])(?=[\w-]*[A-Z])(?=[\w-]*\d)[\w-]{32,}/g,
];
const SECRETS = ['SHORTFORGE_YOUTUBE_TOKEN', 'SHORTFORGE_YOUTUBE_API_KEY'];

const mask = (value) => `${value.slice(0, 4)}…(len ${value.length})`;

// Secrets seen at run time (tokens, codes, client secrets), whatever their shape.
const seen = new Set();
export function conceal(...values) {
  for (const value of values) if (typeof value === 'string' && value.length >= 6) seen.add(value);
}

// Where trusted text (an installation path) is kept whole while the rest of the
// message is still masked: a placeholder the shapes cannot match, restored after.
const HELD = /\u0000keep(\d+)\u0000/g;

export function redact(text, env = process.env, { keep = [] } = {}) {
  // Your own credentials, whatever their shape, also when a wrapped paste split them.
  const own = SECRETS.flatMap((name) => String(env[name] ?? '').split(/\s+/))
    .filter((part) => part.length >= 8)
    .concat([...seen])
    .sort((a, b) => b.length - a.length);
  const masked = own.reduce((value, secret) => value.replaceAll(secret, mask(secret)), String(text));
  // The kept text is set aside only now, so a secret never hides inside it.
  const held = [];
  const out = keep
    .filter((literal) => typeof literal === 'string' && literal)
    .sort((a, b) => b.length - a.length)
    .reduce((value, literal) => value.replaceAll(literal, () => `\u0000keep${held.push(literal) - 1}\u0000`), masked);
  return SHAPES.reduce((value, shape) => value.replace(shape, mask), out)
    .replace(HELD, (_, at) => held[Number(at)]);
}

/** A provider whose errors carry no credential, and no original cause that might. */
export const guarded = (provider) => ({
  name: provider.name,
  async fetch(options = {}) {
    try {
      return await provider.fetch(options);
    } catch (error) {
      throw new Error(redact(error.message, options.env));
    }
  },
});
