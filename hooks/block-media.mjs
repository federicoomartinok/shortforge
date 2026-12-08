// Blocks commands that would play audio or video on the computer.
import { ALLOW, block, runIfMain } from './lib.mjs';

const PLAYERS = 'ffplay|vlc|cvlc|mpv|mplayer|afplay|aplay|paplay|mpg123|wmplayer';
// A player only counts in command position, so searching for its name is fine.
const COMMAND = '(?:^|[;&|\\n(`]\\s*|\\b(?:sudo|nohup|exec|xargs|call)\\s+|\\bstart\\s+(?:""\\s+|/\\w+\\s+)*)';
const MEDIA = '\\.(?:mp4|mov|mkv|webm|avi|wav|mp3|m4a|flac|ogg|opus)\\b';

const RULES = [
  new RegExp(`${COMMAND}(?:["']?(?:[^\\s"';&|]*[\\\\/])?)(?:${PLAYERS})(?:\\.exe)?["']?(?=\\s|$|[;&|)])`, 'i'),
  new RegExp(`${COMMAND}(?:start|open|xdg-open|explorer(?:\\.exe)?|Invoke-Item|ii|Start-Process)\\s[^;&|\\n]*${MEDIA}`, 'i'),
  /Media\.SoundPlayer|System\.Speech|SpeechSynthesizer|(?:^|[;&|]\s*)say\s+["']/i,
];

export function check({ event, command = '' }) {
  if (event === 'pre-shell' && RULES.some((re) => re.test(command))) {
    return block('Playing audio or video on this computer is not allowed. Inspect the file with ffprobe or a contact sheet.');
  }
  return ALLOW;
}

await runIfMain(import.meta.url, check);
