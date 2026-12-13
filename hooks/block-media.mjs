// Blocks commands that would play audio or video on the computer.
import { ALLOW, block, runIfMain } from './lib.mjs';
import { parse, Unreadable } from './parse.mjs';

const PLAYERS = 'ffplay|vlc|cvlc|mpv|mplayer|afplay|aplay|paplay|mpg123|wmplayer';
// A player only counts in command position, so searching for its name is fine.
const COMMAND = '(?:^|[;&|\\n({`]\\s*|\\b(?:sudo|nohup|exec|xargs|call)\\s+|\\bstart\\s+(?:""\\s+|/\\w+\\s+)*)';
const MEDIA = '\\.(?:mp4|mov|mkv|webm|avi|wav|mp3|m4a|flac|ogg|opus)\\b';

const RULES = [
  new RegExp(`${COMMAND}(?:["']?(?:[^\\s"';&|]*[\\\\/])?)(?:${PLAYERS})(?:\\.exe)?["']?(?=\\s|$|[;&|)])`, 'i'),
  new RegExp(`${COMMAND}(?:start|open|xdg-open|explorer(?:\\.exe)?|Invoke-Item|ii|Start-Process)\\s[^;&|\\n]*${MEDIA}`, 'i'),
  /Media\.SoundPlayer|System\.Speech|SpeechSynthesizer|(?:^|[;&|]\s*)say\s+["']/i,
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
// wrapper runs it.
const QUOTED_DATA = new RegExp(`(?<!(?:&|(?:^|[\\s;|({])\\.|\\b(?:sudo|nohup|exec|call|env|time))\\s*)(["'])[^"'\\n]*${MEDIA}\\1`, 'gi');

function program(words) {
  let i = 0;
  while (PREFIX.test(words[i] ?? '') || /^[A-Za-z_]\w*=/.test(words[i] ?? '')) i += 1;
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

export function check({ event, command = '' }) {
  if (event === 'pre-shell' && lines(command).some((line) => RULES.some((re) => re.test(line)) || opensFile(line))) {
    return block('Playing audio or video on this computer is not allowed. Inspect the file with ffprobe or a contact sheet.');
  }
  return ALLOW;
}

await runIfMain(import.meta.url, check);
