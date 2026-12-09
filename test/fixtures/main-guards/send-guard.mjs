// Spots attempts to publish or reply: an invented shortforge command, or an HTTP
// client writing to a platform API. Two layers, and either one blocks:
//   1. a floor of plain patterns over the whole line;
//   2. a reading of the command token by token, for the forms patterns miss.
// A line that could send and cannot be read is blocked. A guardrail only: a
// script of one's own gets around it.
import { COMMAND } from './lib.mjs';

const PLATFORM = /(?:youtube\.googleapis\.com|googleapis\.com\/(?:upload\/)?youtube|(?:graph|graph-video)\.(?:facebook|instagram)\.com|rupload\.facebook\.com|open(?:-upload)?\.tiktokapis\.com)/i;
// A method held in a variable cannot be read, so it counts as a write.
const WRITE_METHOD = /^(?:post|put|patch|delete)$|\$/i;
const CLIENTS = /^(?:curl|wget|http|https|invoke-restmethod|invoke-webrequest|irm|iwr)$/;
const SHELLS = /^(?:bash|sh|zsh|pwsh|powershell|cmd)$/;
const EVALS = /^(?:eval|iex|invoke-expression)$/;
const WRAPPERS = /^(?:sudo|nohup|env|exec|call|npx|time|then|do|else|!|\.|-exec)$/;
// curl's short options that take a value, so the rest of a cluster is that value.
const CURL_VALUE = 'XdFTHoDuAbcemxwCEKPQrtUyYz';

class Unreadable extends Error {}

// Segments of tokens, as bash or PowerShell would split them: the two disagree
// on backslash and backtick, so each line is read both ways. What a substitution
// or parentheses hold becomes segments of its own, and the outer command keeps
// its remaining arguments.
function parse(text, powershell) {
  const found = [];
  let i = 0;
  let substitutions = 0;

  const inner = (close, depth) => {
    if (depth > 6) throw new Unreadable('nested too deeply');
    substitutions += 1;
    read(close, depth + 1);
    return '$()';
  };

  // Reads commands up to the closing character (null for the end of the line).
  function read(close, depth) {
    let tokens = [];
    let token = '';
    let started = false;
    let braces = 0;
    let groups = 0;
    const heredocs = [];
    const add = (value) => { token += value; started = true; };
    const end = () => { if (started) tokens.push(token); token = ''; started = false; };
    const split = () => { end(); if (tokens.length) found.push(tokens); tokens = []; };

    for (; i < text.length; i += 1) {
      const c = text[i];
      const next = text[i + 1];
      if (c === close && !(close === '}' && braces)) { split(); return; }
      if ((c === '\\' && !powershell) || (c === '`' && powershell)) {
        if (next === undefined) throw new Unreadable('ends in an escape');
        i += 1;
        if (next === '\r' && text[i + 1] === '\n') i += 1;
        else if (next !== '\n') add(next);
      } else if (c === '\\' && (next === '\n' || next === '\r')) end();
      else if (c === '@' && powershell && (next === '"' || next === "'") && /^\r?\n/.test(text.slice(i + 2))) {
        const stop = text.indexOf(`\n${next}@`, i + 2);
        if (stop < 0) throw new Unreadable('unterminated here-string');
        add(text.slice(i + 2, stop));
        i = stop + 2;
      } else if (c === "'") {
        const stop = text.indexOf("'", i + 1);
        if (stop < 0) throw new Unreadable('unterminated quote');
        add(text.slice(i + 1, stop));
        i = stop;
      } else if (c === '"') {
        add(quoted(depth));
      } else if (c === '#' && !started) {
        while (i + 1 < text.length && text[i + 1] !== '\n') i += 1;
      } else if (c === '<' && next === '#' && powershell) {
        const stop = text.indexOf('#>', i + 2);
        if (stop < 0) throw new Unreadable('unterminated comment');
        i = stop + 1;
      } else if (c === '$' && next === '{') {
        const stop = text.indexOf('}', i + 2);
        if (stop < 0) throw new Unreadable('unbalanced ${');
        add(text.slice(i, stop + 1));
        i = stop;
      } else if (c === '(') {
        i += 1;
        add(inner(')', depth));
      } else if (c === ')') throw new Unreadable('unbalanced parenthesis');
      else if (c === '`') {
        i += 1;
        add(inner('`', depth));
      } else if (c === '@' && next === '{') {
        braces += 1;
        add('@{');
        i += 1;
      } else if (c === '{' && !started) { groups += 1; split(); } else if (c === '}' && braces) { braces -= 1; add(c); } else if (c === '}' && (groups || !started)) { groups -= 1; split(); }
      else if ((c === '>' || c === '<') && next === '&') { add(c + next); i += 1; } else if (c === '&' && next === '>') add(c);
      else if (c === '<' && next === '<' && !powershell && text[i + 2] !== '<' && text[i - 1] !== '<') {
        const word = text.slice(i).match(/^<<-?[ \t]*(['"]?)([\w-]+)\1/);
        if (!word) throw new Unreadable('unknown here-document');
        heredocs.push(word[2]);
        i += word[0].length - 1;
      } else if (c === '\n' && heredocs.length) {
        split();
        // The body is data: skip it. The floor still sees plain commands in it.
        for (const word of heredocs.splice(0)) {
          const body = text.slice(i + 1).match(new RegExp(`(?:^|\\n)[ \\t]*${word}[ \\t]*(?=\\r?\\n|$)`));
          if (!body) throw new Unreadable('unterminated here-document');
          i += body.index + body[0].length;
        }
      } else if (braces && /[;\n]/.test(c)) end();
      else if (/[;&|\n]/.test(c)) split();
      else if (/\s/.test(c)) end();
      else add(c);
    }
    if (close) throw new Unreadable(`missing ${close}`);
    split();
  }

  // The inside of double quotes; commands substituted there still run.
  function quoted(depth) {
    let value = '';
    for (i += 1; i < text.length; i += 1) {
      const c = text[i];
      if (c === '"') return value;
      if ((c === '\\' && !powershell && /["\\$`\n]/.test(text[i + 1] ?? '')) || (c === '`' && powershell)) value += text[i += 1] ?? '';
      else if (c === '$' && text[i + 1] === '(') {
        i += 2;
        value += inner(')', depth);
      } else if (c === '`') {
        i += 1;
        value += inner('`', depth);
      } else value += c;
    }
    throw new Unreadable('unterminated quote');
  }

  read(null, 0);
  return { segments: found, substitutions };
}

const base = (token) => token.replace(/^\$[\w:]+\+?=/, '').split(/[\\/]/).pop().toLowerCase().replace(/\.(?:exe|cmd|ps1)$/, '');

// Index of the program being run, past assignments, wrappers and their flags.
function programAt(tokens) {
  if (tokens.some((t) => base(t) === 'xargs')) return tokens.findIndex((t) => CLIENTS.test(base(t)) || base(t) === 'shortforge');
  let i = 0;
  let wrapped = false;
  while (i < tokens.length - 1) {
    const t = tokens[i];
    if (/^\$[\w:]+$/.test(t) && /^\+?=$/.test(tokens[i + 1])) i += 2;
    else if (/^\$[\w:]+\+?=$/.test(t) || /^[A-Za-z_]\w*=/.test(t)) i += 1;
    else if (WRAPPERS.test(t.toLowerCase())) { i += 1; wrapped = true; } else if (wrapped && t.startsWith('-')) i += 1;
    else break;
  }
  return i;
}

function curlSends(args) {
  let data = false;
  let asQuery = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const long = arg.match(/^--([\w-]+)(?:=(.*))?$/);
    if (long) {
      const name = long[1].toLowerCase();
      if (name === 'request' && WRITE_METHOD.test(long[2] ?? args[i + 1] ?? '')) return true;
      if (name.startsWith('data')) data = true;
      if (name.startsWith('form') || name === 'json' || name === 'upload-file') return true;
      if (name === 'get') asQuery = true;
    } else if (/^-[A-Za-z#]/.test(arg)) {
      for (let j = 1; j < arg.length; j += 1) {
        const flag = arg[j];
        // Short flags are case-sensitive: -D saves headers and -f only fails early.
        if (flag === 'G') asQuery = true;
        if (flag === 'F' || flag === 'T') return true;
        if (flag === 'd') data = true;
        if (flag === 'X' && WRITE_METHOD.test(arg.slice(j + 1) || args[i + 1] || '')) return true;
        if (CURL_VALUE.includes(flag)) break;
      }
    }
  }
  // With -G the data becomes the query string of a GET.
  return data && !asQuery;
}

function wgetSends(args) {
  return args.some((arg, i) => /^--(?:post|body)-(?:data|file)\b/i.test(arg)
    || (/^--method(?:=|$)/i.test(arg) && WRITE_METHOD.test(arg.split('=')[1] ?? args[i + 1] ?? '')));
}

// PowerShell parameters ignore case, may be shortened and accept "-Name:value".
function powershellSends(args) {
  return args.some((arg, i) => {
    const match = arg.match(/^-([A-Za-z]+)(?::(.*))?$/);
    if (!match) return false;
    const name = match[1].toLowerCase();
    if (name.length >= 2 && ('method'.startsWith(name) || 'custommethod'.startsWith(name))) {
      return WRITE_METHOD.test(match[2] || args[i + 1] || '');
    }
    return ['body', 'infile', 'form'].some((full) => name.length >= 3 && full.startsWith(name));
  });
}

const httpieSends = (args) => args.some((arg) => WRITE_METHOD.test(arg) || /^[\w-]+(?::=|=(?!=)|@)/.test(arg));

function sends(client, args) {
  if (client === 'wget') return wgetSends(args) || powershellSends(args);
  if (client === 'http' || client === 'https') return httpieSends(args);
  if (client === 'curl') {
    // In Windows PowerShell "curl" is also Invoke-WebRequest.
    const named = args.filter((a) => /^-(?:method|custommethod|body|infile)(?::|$)/i.test(a));
    return named.length ? powershellSends(args) : curlSends(args);
  }
  return powershellSends(args);
}

function shortforgeSends(program, args) {
  let rest = args;
  if (program === 'node') {
    if (!/index\.mjs$/i.test(rest[0] ?? '')) return false;
    rest = rest.slice(1);
  } else if (!/^shortforge(?:@[\w.-]+)?$/.test(program)) return false;
  const words = [];
  for (let i = 0; i < rest.length; i += 1) {
    if (!rest[i].startsWith('-')) words.push(rest[i].toLowerCase());
    // A flag's value is not a subcommand.
    else if (/^--(?:dir|id|platform|provider)$/i.test(rest[i])) i += 1;
  }
  return /^(?:publish|reply|send)$/.test(words[0] ?? '')
    || (/^(?:comments|replies)$/.test(words[0] ?? '') && /^(?:send|reply|post|publish|delete|hide|approve)$/.test(words[1] ?? ''));
}

// The floor: plain patterns over the whole line. It does not depend on reading
// the command right, so no parser change can loosen what it blocks.
const SHELL_SEND = new RegExp(`${COMMAND}(?:node\\s+["']?[^\\s"';&|]*index\\.mjs["']?|["']?[^\\s"';&|]*shortforge(?:\\.cmd)?["']?)\\s+(?:publish|reply|send|(?:comments|replies)\\s+(?:send|reply|post|publish|delete|hide|approve))\\b`, 'i');
const HTTP_CLIENT = new RegExp(`${COMMAND}(?:curl|wget|http|https|Invoke-RestMethod|Invoke-WebRequest|irm|iwr)(?:\\.exe)?\\s`, 'i');
const SENDS = [
  // "-Method" ends in a d without being curl's data flag; its value is judged below.
  /\s(?:-(?!(?:Custom)?Method\b)[a-zA-Z]*[dFT](?=[\s"'@{=]|$)|--(?:data|form|json|upload-file|post-data|post-file)[\w-]*)/,
  /(?:-X\s*|--request[\s=]+|--method[\s=]+|-Method\s+)["']?(?:POST|PUT|PATCH|DELETE)\b/i,
  /\s-Body\b/i,
];
const floor = (command) => SHELL_SEND.test(command)
  || (HTTP_CLIENT.test(command) && PLATFORM.test(command) && SENDS.some((re) => re.test(command)));

// The other false positive: "curl -G -d" is a GET. Excused only when
// the whole line is that single command, so nothing can ride along with it.
function plainQueryRead({ segments, substitutions }) {
  if (substitutions || segments.length !== 1) return false;
  const [program, ...args] = segments[0];
  return base(program) === 'curl' && args.some((a) => a === '--get' || /^-[sSfvkL]*G/.test(a))
    && !curlSends(args) && !powershellSends(args);
}

// Whether an unreadable line could be a send at all.
const COULD_SEND = new RegExp(`(?:^|[\\s;&|(\`{"'\\\\/])(?:curl|wget|irm|iwr|invoke-restmethod|invoke-webrequest|https?|shortforge)(?:\\.exe|\\.cmd)?(?=[\\s"'])|index\\.mjs|${PLATFORM.source}`, 'i');

function segmentSends(tokens, command, depth) {
  const at = programAt(tokens);
  if (at < 0) return false;
  const program = base(tokens[at] ?? '');
  const args = tokens.slice(at + 1);
  if (SHELLS.test(program)) {
    const flag = args.findIndex((a) => /^(?:-\w*c|-command|\/c)$/i.test(a));
    return flag >= 0 && reads(args.slice(flag + 1).join(' '), depth + 1);
  }
  if (EVALS.test(program)) return reads(args.join(' '), depth + 1);
  if (shortforgeSends(program, args)) return true;
  // A program named by a variable or a substitution could be any client.
  const unnamed = (tokens[at] ?? '').startsWith('$');
  if (!CLIENTS.test(program) && !unnamed) return false;
  // The address may sit in a variable or a substitution set elsewhere in the line.
  const platform = args.some((a) => PLATFORM.test(a)) || (args.some((a) => a.includes('$')) && PLATFORM.test(command));
  if (!platform) return false;
  return unnamed ? curlSends(args) || wgetSends(args) || powershellSends(args) : sends(program, args);
}

function readings(command) {
  return [false, true].flatMap((powershell) => {
    try {
      return [{ powershell, ...parse(command, powershell) }];
    } catch (error) {
      if (error instanceof Unreadable) return [];
      throw error;
    }
  });
}

// Reads the line both ways; either reading that sends is enough.
function reads(command, depth) {
  if (depth > 3) return COULD_SEND.test(command);
  return readings(command).some(({ segments }) => segments.some((tokens) => segmentSends(tokens, command, depth)));
}

/** null when the line may run, otherwise why not. */
export function sendReason(command) {
  const parsed = readings(command);
  if (!parsed.length && COULD_SEND.test(command)) return 'unreadable';
  if (reads(command, 0)) return 'send';
  const bash = parsed.find((p) => !p.powershell);
  return floor(command) && !(bash && plainQueryRead(bash)) ? 'send' : null;
}
