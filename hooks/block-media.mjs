// Blocks commands that would play audio or video on the computer.
import { ALLOW, block, runIfMain } from './lib.mjs';
import { LITERAL_DOLLAR, parse, Unreadable } from './parse.mjs';

const PLAYERS = 'ffplay|vlc|cvlc|mpv|mplayer|afplay|aplay|paplay|mpg123|wmplayer';
// A player only counts in command position, so searching for its name is fine.
const COMMAND = '(?:^\\s*|[;&|\\n({`]\\s*|\\b(?:sudo|nohup|exec|xargs|call)\\s+|\\bstart\\s+(?:""\\s+|/\\w+\\s+)*)';
const MEDIA = '\\.(?:mp4|mov|mkv|webm|avi|wav|mp3|m4a|flac|ogg|opus)\\b';

const RULES = [
  new RegExp(`${COMMAND}(?:["']?(?:[^\\s"';&|]*[\\\\/])?)(?:${PLAYERS})(?:\\.exe)?["']?(?=\\s|$|[;&|)])`, 'i'),
  new RegExp(`${COMMAND}(?:start|open|xdg-open|explorer(?:\\.exe)?|Invoke-Item|ii|Start-Process)\\s[^;&|\\n]*${MEDIA}`, 'i'),
  /Media\.SoundPlayer|(?:^|[;&|]\s*)say\s+["']/i,
  // Speaking, also through an object an earlier command of the same shell made.
  /\.\s*Speak(?:Ssml)?(?:Async)?\s*\(|SetOutputToDefaultAudioDevice/i,
  // Opening a file through the shell's own handler, from a script or rundll32.
  /\bstartfile\s*\(|\brundll32(?:\.exe)?\b[^;&|\n]*(?:FileProtocolHandler|ShellExec_RunDLL)/i,
  // ffmpeg writing to a sound card or a window is playing.
  /\bffmpeg(?:\.exe)?["']?\s[^;&|\n]*-f\s+(?:sdl2?|opengl|xv|caca|audiotoolbox|alsa|pulse|oss)\b/i,
];

// Naming a media file as the command opens it in the default player.
const MEDIA_FILE = new RegExp(`${MEDIA}$`, 'i');
// Words that run whatever follows them.
const PREFIX = /^(?:sudo|nohup|exec|call|env|time|then|do|else|if|while|!|\.|-exec)$/;
// A line ending in " \" or " `" goes on in bash or PowerShell.
const CONTINUED = /[ \t][`\\]\r?\n/g;
// A quoted media path is a string (PowerShell prints it) unless "&", "." or a
// wrapper runs it, also from parentheses, or it is the end of a longer path.
// The prefix of a Python string ("f'a.wav'") is not a path: in a call, a list or an
// assignment, or where no "/" follows that would make it a folder's name.
const RUN = '(?:(?:&|(?:^|[\\s;|({])\\.)\\s*(?:\\(\\s*)*|\\b(?:sudo|nohup|exec|call|env|time)(?:\\s+(?:\\(\\s*)+|\\s*))';
const START = '(?:(?<![\\w.\\\\/~-])|(?<=(?<![\\w.\\\\/~$-])[rbuf]{1,2})(?!["\'][\\\\/])|(?<=(?:[\\w\\])]\\(|[\\[,=+])\\s*[rbuf]{1,2}))';
const QUOTED_DATA = new RegExp(`${START}(?<!${RUN}[rbuf]{0,2})(["'])[^"'\\n]*${MEDIA}\\1`, 'gi');

function program(words) {
  let i = 0;
  while (PREFIX.test(words[i] ?? '') || /^[A-Za-z_]\w*=/.test(words[i] ?? '')) i += 1;
  // "timeout -k 1 5 name": its options and the time.
  if (/^timeout$/.test(words[i] ?? '')) do i += 1; while (/^(?:-.*|[\d.]+[smhd]?)$/.test(words[i] ?? ''));
  const word = words[i] ?? '';
  // "$video = 'a.mp4'" assigns; it opens nothing.
  return /^\$[\w:]+\+?=/.test(word) || /^\+?=$/.test(words[i + 1] ?? '') ? '' : word;
}

// Read as bash, or as PowerShell when bash cannot read it.
function opensFile(line) {
  const text = line.replace(CONTINUED, ' ').replace(QUOTED_DATA, '""');
  for (const powershell of [false, true]) {
    try {
      return parse(text, powershell).segments.some((words) => MEDIA_FILE.test(program(words)));
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
    }
  }
  return false;
}

// What a shell is handed with -c, /c or -Command is a command line of its own.
const INNER = /(?:^|\s)(?:-[A-Za-z]*c|-command|\/[ck])\s+(?:(["'])([\s\S]*?)\1|([^\n]*))/gi;
// Only these direct invocations use -c for data. Keep unknown launchers conservative.
const DATA_OPTION = /(?:^|[;&|\n(\x60{])\s*(?:grep|rg|sort|git)(?:\.exe)?\s*$/i;
function lines(command) {
  const found = [command];
  for (const match of command.matchAll(INNER)) {
    if (/^\s*-c\s/i.test(match[0]) && DATA_OPTION.test(command.slice(0, match.index))) continue;
    found.push(match[2] ?? match[3]);
  }
  return found;
}

const unquoted = (word) => word.replaceAll(LITERAL_DOLLAR, '$');
const base = (word) => word.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
const PLAYER = new RegExp(`^(?:${PLAYERS})$`);
const OPENER = /^(?:start|open|xdg-open|explorer|invoke-item|ii|start-process|saps)$/;
const EACH = /^(?:%|foreach|foreach-object)$/i;

// A media file handed to an opener through a pipe: "'a.mp4' | ii", also as "$_"
// in a ForEach-Object block.
function pipedToOpener(segments) {
  const outer = [];
  let media = false;
  let each = false;
  let loops = false;
  let held = false;
  for (const { words, before, open, close, brace } of segments) {
    if (open || brace > 0) {
      outer.push([media, each]);
      each ||= media && loops;
      media = false;
    } else if (close || brace < 0) {
      held = media;
      [media, each] = outer.pop() ?? [false, false];
    } else {
      const fed = before === '|' && media;
      if (OPENER.test(base(program(words))) && (fed || (each && words.some((word) => /^\$(?:_|PSItem)\b/i.test(word))))) return true;
      media = fed || words.some((word) => MEDIA_FILE.test(word)) || (held && words.some((word) => word.includes('$()')));
      loops = EACH.test(words[0] ?? '');
    }
  }
  return false;
}

// The command line a shell is given in these words, or undefined.
const SHELL = /^(?:bash|sh|zsh|dash|ksh|su|pwsh|powershell|cmd)$/;
const PRINTS = /^(?:echo|printf|write-output|write-host|grep|rg|git)$/;
function given(words) {
  const name = base(program(words));
  if (PRINTS.test(name)) return undefined;
  if (/^(?:eval|iex|invoke-expression)$/.test(name)) return words.slice(words.findIndex((word) => base(word) === name) + 1).join(' ');
  const at = words.findIndex((word) => SHELL.test(base(word)));
  if (at < 0) return undefined;
  const shell = base(words[at]);
  const option = shell === 'cmd' ? /^\/{1,2}[ck]$/i : /^(?:pwsh|powershell)$/.test(shell) ? /^-c(?:o(?:m(?:m(?:a(?:nd?)?)?)?)?)?$/i : /^-[a-z]*c$/i;
  let i = words.findIndex((word, j) => j > at && option.test(word)) + 1;
  if (!i) return undefined;
  if (shell === 'cmd' || /^p/.test(shell)) return words.slice(i).join(' ');
  while (/^-/.test(words[i] ?? '')) i += 1;
  return words[i];
}

// Read word by word, as bash and as PowerShell: every command of the line, and
// what each shell in it is given, a few levels deep.
function plays(line, speaks, depth = 0) {
  for (const powershell of [false, true]) {
    let segments;
    try {
      ({ segments } = parse(line.replace(CONTINUED, ' ').replace(/(%|\bforeach(?:-object)?)\{/gi, '$1 {'), powershell, { marks: true }));
    } catch (error) {
      if (error instanceof Unreadable) continue;
      throw error;
    }
    segments = segments.map((segment) => (segment.words ? { ...segment, words: segment.words.map(unquoted) } : segment));
    if (pipedToOpener(segments)) return true;
    for (const { words } of segments) {
      if (!words) continue;
      if (PLAYER.test(base(program(words)))) return true;
      const inner = depth < 4 ? given(words) : undefined;
      if (inner && (judged(inner, speaks) || plays(inner, speaks, depth + 1))) return true;
    }
  }
  return false;
}

// Anything from the speech library counts as speaking, except a command that
// lists the installed voices and is made of these words alone. An allow list: a
// name built from pieces, another method or another program does not fit it.
const SPEECH = /System\.Speech|SpeechSynthesizer/i;
const LISTING = new RegExp(`^(?:${[
  '\\s+', '\\$\\w+', '\\d+', '[()|;{}.,=%"\'-]',
  '\\[System\\.Speech\\.Synthesis\\.SpeechSynthesizer\\]::new(?=\\()',
  `(?:${[
    'powershell(?:\\.exe)?', '-NoProfile', '-NonInteractive', '-Command', '-c',
    'Add-Type', '-AssemblyName', 'System\\.Speech(?:\\.Synthesis\\.SpeechSynthesizer)?', 'New-Object',
    'GetInstalledVoices', 'VoiceInfo', 'Name', 'Culture', 'Gender', 'Age', 'Description', 'Enabled', 'Dispose',
    'ForEach-Object', 'foreach', 'in', 'Where-Object', 'Select-Object', 'select', '-ExpandProperty', '-Property',
    'Format-Table', 'Format-List', 'ft', 'fl', '-AutoSize', 'Out-String', '-f',
  ].join('|')})(?![\\w-])`,
].join('|')})*$`, 'i');
// A member or a command chosen by a value could be any: not a listing either.
// "foreach" is also that alias, and a method: only a block or "($v in" follows it.
const BY_VALUE = /\.\s*[$("']|(?:%|ForEach-Object)(?!\s*\{)|foreach(?!-Object|\s*(?:\(\s*)?\{|\s*\(\s*\$\w+\s+in(?![\w-]))/i;
const listsVoices = (command) => /GetInstalledVoices/i.test(command) && LISTING.test(command) && !BY_VALUE.test(command);

// A note written to a text file runs nothing, so what it quotes between
// backticks is prose. Only a command made of such writes alone counts, and only
// in a form the guard and bash cannot read differently: the Bash tool, a quoted
// delimiter, no backslash inside double quotes, no control characters.
const NOTE = '(?:"[^"$\\x60\\\\\\n]+\\.(?:md|txt)"|\'[^\'\\n]+\\.(?:md|txt)\'|[\\w./~-]+\\.(?:md|txt))';
const FOLDER = '(?:"[^"$\\x60\\\\\\n]*"|\'[^\'\\n]*\'|[\\w./~-]+)';
const HEREDOC = new RegExp(`^[ \\t\\n]*(?:(?:cd|mkdir -p) ${FOLDER} *&& *)*cat (?:>>? *${NOTE} *<<'(\\w+)'|<<'(\\w+)' *>>? *${NOTE}) *\\n`);
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/;
const prose = (text) => text.replace(/`[^`\n]*`/g, '``');

function withoutNoteQuotes(command, shell) {
  if (shell !== 'bash' || CONTROL.test(command)) return command;
  let rest = command;
  let read = '';
  while (!/^[ \t\n]*$/.test(rest)) {
    const header = rest.match(HEREDOC);
    if (!header) return command;
    const after = rest.slice(header[0].length - 1);
    // The line the shell ends the text at: the delimiter alone.
    const end = after.match(new RegExp(`\\n${header[1] ?? header[2]}(?=\\n|$)`));
    if (!end) return command;
    read += header[0] + prose(after.slice(1, end.index)) + end[0];
    rest = after.slice(end.index + end[0].length);
  }
  return read;
}

const judged = (line, speaks) => RULES.some((re) => re.test(line)) || (speaks && SPEECH.test(line)) || opensFile(line);

export function check({ event, command = '', shell }) {
  if (event !== 'pre-shell') return ALLOW;
  const text = withoutNoteQuotes(command, shell);
  const speaks = !listsVoices(command);
  if (lines(text).some((line) => judged(line, speaks)) || plays(text, speaks)) {
    return block('Playing audio or video on this computer is not allowed. Inspect the file with ffprobe or a contact sheet.');
  }
  return ALLOW;
}

await runIfMain(import.meta.url, check);
