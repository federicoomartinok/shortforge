// What a first user's agent was refused though it makes no sound, and the forms
// close to it that do, which stay refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check as media } from '../hooks/block-media.mjs';
import { pathReason } from '../hooks/commands.mjs';

const decide = (command, shell) => media({ event: 'pre-shell', command, shell }).decision;
const expect = (decision, commands, shell) => {
  for (const command of commands) assert.equal(decide(command, shell), decision, command);
};

const SYNTH = 'Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer';
const LIST = 'Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { "{0} | {1} | {2}" -f $_.VoiceInfo.Name, $_.VoiceInfo.Culture, $_.VoiceInfo.Gender }';

test('media: the installed voices can be listed', () => {
  expect('allow', [
    LIST,
    `${SYNTH}; $s.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }`,
    `${SYNTH}; $s.GetInstalledVoices().VoiceInfo | Select-Object Name, Culture | Format-Table -AutoSize; $s.Dispose()`,
    `powershell -NoProfile -Command "${SYNTH}; $s.GetInstalledVoices().VoiceInfo.Name"`,
    '[System.Speech.Synthesis.SpeechSynthesizer]::new().GetInstalledVoices().VoiceInfo.Name',
  ], 'powershell');
});

test('media: speaking stays refused, listing first or not', () => {
  const after = (rest) => `${SYNTH}; $s.GetInstalledVoices(); ${rest}`;
  expect('block', [
    after("$s.Speak('hi')"), after("$s.SpeakAsync('hi')"), after("$s.SpeakSsml('<speak/>')"), after("$s.SpeakSsmlAsync('<speak/>')"),
    after('$s.SetOutputToDefaultAudioDevice()'), after("$s.speak ('hi')"), after("$s.'Speak'('hi')"),
    after("$s.('Spe' + 'ak')('hi')"), after("$s.('{0}{1}' -f 'Spe','ak')('hi')"), after("$s | ForEach-Object Speak 'hi'"),
    after("$s | ForEach-Object -MemberName Sp* -ArgumentList 'hi'"), after('Invoke-Expression $env:LINE'), after('$s.($env:M)("hi")'),
    after('& $x'), after('.\\say.ps1'), `${LIST}\n$s.Speak('hi')`,
    // Not a listing: nothing says what it goes on to do.
    SYNTH, 'Add-Type -AssemblyName System.Speech',
    // An object made by an earlier command of the same shell.
    "$s.Speak('hi')", "$s.SpeakAsync('hi')",
  ], 'powershell');
  expect('block', [`echo "Speak" | powershell -Command "${LIST}"`, `powershell -Command "${SYNTH}; $s.Speak('hi')"`]);
});

const note = (body, path = 'channel/request.md') => `cat > ${path} <<'EOF'\n${body}\nEOF`;
const QUOTING = 'The media guard was tried and refused `ffplay -version`.\nVoices come from `System.Speech`.';

test('media: a text file may quote a sound command between backticks', () => {
  expect('allow', [
    note(QUOTING),
    `cd /c/some/channel && ${note(QUOTING)}\n${note('- never `vlc a.mp4`', 'channel/profile.md')}\n`,
    `mkdir -p notes && cat <<'END' >> "my notes/a.txt"\n\`afplay a.wav\`\nEND`,
  ], 'bash');
  // Only as the Bash tool reads it: another shell may end the text elsewhere.
  expect('block', [note(QUOTING), "@'\nRefused `ffplay -version`.\n'@ | Set-Content -Path channel/request.md"], 'powershell');
  expect('block', [note(QUOTING)]);
});

test('media: a here-document that runs, or may, is still read whole', () => {
  const body = '`ffplay a.mp4`';
  expect('block', [
    `bash <<'EOF'\n${body}\nEOF`, `cat <<'EOF' | sh\n${body}\nEOF`, `cat > n.md <<EOF\n${body}\nEOF`, note(body, 'run.sh'),
    `${note(body)}\nbash channel/request.md`, `${note(body)} && sh channel/request.md`, `${note('ok')}\n${body}`,
    `cat > a.md <<'EOF' | bash\n${body}\nEOF`, `bash -c x && ${note(body)}`, note('ffplay a.mp4'), note('```\nvlc a.mp4\n```'),
  ], 'bash');
  expect('block', [
    "@'\n`ffplay a.mp4`\n'@ | Invoke-Expression", "@'\n`ffplay a.mp4`\n'@ | Set-Content a.ps1",
    "@'\nx\n'@ | Set-Content a.md; ffplay a.mp4", "@'\nx\n\u2019@; ffplay a.mp4\n'@ | Set-Content a.md",
  ], 'powershell');
});

test('the refusal of a script names the protected file it saw', () => {
  const reason = pathReason(`node -e 'require("fs").writeFileSync("work/a/state.json", JSON.stringify({ ref: "approval.json" }))'`, process.cwd(), 'bash');
  assert.match(reason, /names "approval\.json", which is protected/);
});

// Forms the guard would read as a note while the shell runs what they quote.
test('media: a note the shell may read differently is refused', () => {
  expect('block', [
    'cd "x\\" && cat > n.md <<\'EOF\'\n`ffplay a.mp4`\n"\nEOF',
    'cat > "n\\" <<\'EOF\'.md\n`ffplay a.mp4`\nEOF',
    note('`ffplay a.mp4`').replaceAll('\n', '\r\n'),
    'cat > n.md <<\'EOF\'\n`ffplay a.mp4`\nEOF\r\n`vlc a.mp4`\nEOF',
    'cat > n.md <<\'EOF\'\nE\0OF\n`ffplay a.mp4`\nEOF',
  ], 'bash');
  expect('block', ["@'\nx\n'@; `mplayer a.mp4 #`\n@'\ny\n'@ | Set-Content a.md"], 'powershell');
});

test('media: a voice listing that picks a method by a value is refused', () => {
  expect('block', [
    `${SYNTH}; $s.GetInstalledVoices(); $s.$x("hi")`, `${SYNTH}; $s.GetInstalledVoices(); $s | % $x "hi"`,
    `${SYNTH}; $s.GetInstalledVoices(); $s | ForEach-Object $x "hi"`, `${SYNTH}; $s.GetInstalledVoices(); . $x`,
  ], 'powershell');
});

// "foreach" is also the alias of ForEach-Object, and a method that takes a name.
test('media: a voice listing that picks a method through foreach is refused', () => {
  const after = (rest) => `${SYNTH}; $s.GetInstalledVoices(); ${rest}`;
  expect('block', [
    after('$s | foreach $x $y'), after('$s | FOREACH   $x $y'), after('$s |\nforeach\n$x $y'), after('$s | foreach Speak "hi"'),
    after('$s | foreach ($x) $y'), after('$s | foreach($x) $y'), after('foreach -in $s $x $y'), after('. foreach ($x) -in $s'),
    after('$s.ForEach($x, $y)'), after('$s.ForEach("Speak", "hi")'),
  ], 'powershell');
});

test('media: a voice listing may still loop with foreach', () => {
  expect('allow', [
    `${SYNTH}; foreach ($v in $s.GetInstalledVoices()) { $v.VoiceInfo.Name }`,
    `${SYNTH}; FOREACH($v IN $s.GetInstalledVoices()){ $v.VoiceInfo.Name }`,
    `${SYNTH}; foreach\n(\n$v in $s.GetInstalledVoices()\n)\n{ $v.VoiceInfo.Name }`,
    `${SYNTH}; $s.GetInstalledVoices() | foreach { $_.VoiceInfo.Name }`,
    `${SYNTH}; $s.GetInstalledVoices() | foreach{ $_.VoiceInfo.Name }`,
    `${SYNTH}; $s.GetInstalledVoices().ForEach({ $_.VoiceInfo.Name })`,
  ], 'powershell');
});
