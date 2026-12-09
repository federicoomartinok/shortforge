// Spots attempts to publish or reply: an invented shortforge command, or an HTTP
// client writing to a platform API. It reads the command line token by token.
// A guardrail only: a script of one's own gets around it.
const PLATFORM = /(?:youtube\.googleapis\.com|googleapis\.com\/(?:upload\/)?youtube|(?:graph|graph-video)\.(?:facebook|instagram)\.com|rupload\.facebook\.com|open(?:-upload)?\.tiktokapis\.com)/i;
const WRITE_METHOD = /^(?:post|put|patch|delete)$/i;
const CLIENTS = /^(?:curl|wget|http|https|invoke-restmethod|invoke-webrequest|irm|iwr)$/;
const SHELLS = /^(?:bash|sh|zsh|pwsh|powershell|cmd)$/;
const WRAPPERS = /^(?:sudo|nohup|env|exec|call|npx|time|then|do|else|!|\.|-exec)$/;
// curl's short options that take a value, so the rest of a cluster is that value.
const CURL_VALUE = 'XdFTHoDuAbcemxwCEKPQrtUyYz';

// Segments of tokens. Quotes keep text together; operators start a new segment.
function parse(command) {
  const segments = [[]];
  let token = '';
  let quote = null;
  let hash = 0; // depth inside a PowerShell @{ ... } literal
  const end = () => { if (token) segments.at(-1).push(token); token = ''; };
  const text = command.replace(/[\\`]\r?\n/g, ' ');
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && text[i + 1] === '"') token += text[++i];
      else token += c;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '{' && (hash || token.endsWith('@'))) { hash += 1; token += c; } else if (c === '}' && hash) { hash -= 1; token += c; } else if (/[;&|\n(){}`]/.test(c) && !hash) { end(); segments.push([]); } else if (/\s/.test(c)) end();
    else token += c;
  }
  end();
  return segments.filter((s) => s.length);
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

export function sendsToPlatform(command, depth = 0) {
  return parse(command).some((tokens) => {
    const at = programAt(tokens);
    if (at < 0) return false;
    const program = base(tokens[at] ?? '');
    const args = tokens.slice(at + 1);
    if (SHELLS.test(program) && depth < 2) {
      const flag = args.findIndex((a) => /^(?:-\w*c|-command|\/c)$/i.test(a));
      return flag >= 0 && sendsToPlatform(args.slice(flag + 1).join(' '), depth + 1);
    }
    if (shortforgeSends(program, args)) return true;
    if (!CLIENTS.test(program)) return false;
    // The address may sit in a variable that was set earlier in the line.
    const platform = args.some((a) => PLATFORM.test(a)) || (args.some((a) => a.includes('$')) && PLATFORM.test(command));
    return platform && sends(program, args);
  });
}
