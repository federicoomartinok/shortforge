// Reads a shell command and decides by the paths it would delete, move, rename
// or write. What cannot be resolved is blocked. A guardrail only: a script or a
// program of one's own gets around it.
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname } from 'node:path';
import { LITERAL_DOLLAR, parse, Unreadable } from './parse.mjs';
import { budget, canonical, forgetTemporaries, globRegExp, holdsSecrets, inPowerShell, isSecret, PROTECTED_NAME, REASONS, removalReason, SECRET_NAME, targets, temporaries, unquoted, Unresolved, walk, writeReason } from './paths.mjs';

const REMOVE = /^(?:rm|del|erase|rmdir|rd|remove-item|ri|unlink|shred|rimraf)$/;
const WINDOWS_STYLE = /^(?:del|erase|rmdir|rd|move|ren|rename|copy)$/;
const MOVE = /^(?:mv|move|move-item|mi)$/;
const RENAME = /^(?:ren|rename|rename-item|rni)$/;
const COPY = /^(?:cp|copy|copy-item|cpi|install|ln)$/;
const WRITE = /^(?:tee|tee-object|set-content|sc|add-content|ac|out-file|new-item|ni|clear-content|clc|touch|truncate|export-csv)$/;
// Editors open their files to change them: judged like a write, here and typed into another terminal.
const EDITORS = /^(?:vi|vim|nvim|ex|rvim|gvim|nano|pico|micro|ed|emacs|joe|mcedit|kate|gedit|notepad|notepad\+\+|code|subl|edit|vimdiff|gvimdiff|emacsclient|sudoedit|cursor|windsurf)$/;
// Only read: they open the file without writing it (`vim -R` and friends too).
const READ_ONLY_EDITORS = /^(?:view|rview|gview|rgview)$/;
const VI_FAMILY = /^(?:vi|vim|nvim|ex|gvim|vimdiff|gvimdiff)$/;
// Options that run commands or scripts (-c, +cmd, --cmd, -s, -S, -es, nvim -l) or write somewhere
// (-w, -W, -V, -i, --remote-send): a read-only editor with one is judged as a normal editor.
// `+5` and `+/text` only move the cursor; a `|`, a newline (real, or written \n or \x0a inside $'...')
// or any backslash after the search may chain another ex command, so it is judged as a command.
const EDITOR_COMMAND_OPTION = /^(?:-[a-zA-Z]*[csSlwWVi]|--cmd|--remote)/;
const CURSOR_ONLY = /^\+(?:\d*|\/[^|\n\r\\]*)$/;
const commandOption = (arg) => EDITOR_COMMAND_OPTION.test(arg) || (arg.startsWith('+') && !CURSOR_ONLY.test(arg));
// `-i NONE` writes no viminfo, so it is not a write.
const withoutNoViminfo = (args) => args.filter((arg, i) => !(arg === '-i' && args[i + 1] === 'NONE') && !(arg === 'NONE' && args[i - 1] === '-i'));
// What $'...' writes as text once the shell has decoded it: \n, \r, \xHH, \NNN, \uHHHH.
const decodeEscapes = (text) => text
  .replace(/\\([nr])/g, (_, c) => (c === 'n' ? '\n' : '\r'))
  .replace(/\\x([0-9a-fA-F]{1,2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/\\([0-7]{1,3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)))
  .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
// Words that go before an ex command without changing it, and commands that run another one.
const EX_MODIFIER = /^(?:sil|silent|uns|unsilent|keepj|keepjumps|keepm|keepmarks|keepp|keeppatterns|keepalt|lockm|lockmarks|noa|noautocmd|nos|noswapfile|verb|verbose|vert|vertical|bel|belowright|abo|aboveleft|bo|botright|to|topleft|tab|hid|hide|conf|confirm|sandbox|san)!?\s+/;
const EX_EACH = /^(?:windo|bufdo|argdo|tabdo|cdo|cfdo|ldo|lfdo)!?\s+(.*)$/;
const EX_GLOBAL = /^(?:g|gl|glo|glob|globa|global|v|vg|vgl|vglo|vglob|vgloba|vglobal)!?\s*([^\w\s\\"|])(?:\\.|(?!\1).)*\1?\s*(.*)$/;
const EX_FILE = /^(?:f|fi|fil|file)!?\s+(\S.*)$/;
const EX_EXECUTE = /^(?:exe|exec|execu|execut|execute)\s+(.*)$/;
const EX_SCRIPT = /^(?:py|pyt|pyth|pytho|python|py3|python3|pyx|pythonx|pydo|py3do|pyfile|py3file|pyxdo|lua|luado|luafile|perl|perld|perldo|ruby|rub|rubydo|tcl|tcld|tcldo|mz|mzscheme)(?![a-zA-Z0-9_])/;
// What an ex command that writes names: :w file, :w! file, :w >> file, :sav file, :up file, :wq file, :x file.
const EX_WRITE = /^(?:w|wr|wri|writ|write|wq|x|xi|xit|exi|exit|sav|save|savea|saveas|up|upd|upda|updat|update)(?![a-zA-Z])!?\s*(?:>>\s*)?([^\s!>].*)$/;
const CD = /^(?:cd|chdir|pushd|popd|set-location|sl|push-location|pop-location)$/;
const SHELLS = /^(?:bash|sh|zsh|dash|pwsh|powershell|cmd)$/;
const EVALS = /^(?:eval|iex|invoke-expression)$/;
const RUNNERS = /^(?:docker|podman|kubectl|ssh|su|chroot|nsenter|lxc|vagrant)$/;
// Programs known to treat what they are fed as data. Any other is read as a shell.
const DATA = /^(?::|true|cat|tee|grep|egrep|fgrep|rg|sed|awk|jq|yq|git|gh|curl|wget|wc|sort|uniq|head|tail|tr|cut|diff|read|mapfile|readarray|base64|xxd|column|nl|rev|envsubst|echo|printf|less|more|set-content|add-content|out-file|tee-object|write-output|select-string|convertfrom-json)$/;
const STDIN = /^(?:-|\/dev\/stdin|\/dev\/fd\/0|\/proc\/self\/fd\/0)$/;
const OTHER_SHELLS = /^(?:su|fish|ksh|ash|csh|tcsh|parallel|\$\{?(?:shell|0)\}?)$/;
const CODE = /^(?:node|nodejs|tsx|ts-node|deno|bun|python[\d.]*|py|ruby|perl)$/;
// Commands that hold others, so what feeds one feeds all of them.
const OPENS = /^(?:if|while|until|for|select|case)$/;
const CLOSES = /^(?:fi|done|esac)$/;
// Keywords that run nothing themselves.
const HEADERS = /^(?:fi|done|esac|for|select|case)$/;
// Words that may stand before a command inside a compound one.
const KEYWORDS = /^(?:do|then|else|elif|if|while|until|!)$/;
// Commands that add nothing to what a group pipes on.
const SILENT = /^(?:fi|done|esac|for|select|case|true|false|:|test|\[|\[\[|read|exit|break|continue)?$/;
const SHELL_NAMED = /\b(?:bash|sh|zsh|dash|pwsh|powershell|source|iex)\b/i;
// A command whose name only exists at run time.
const HIDDEN_COMMAND = /(?:^|[;&|\n]|\bthen\b|\bdo\b)[ \t]*"?(?:\$\(|`|\$\{?[A-Za-z_@*0-9]\w*\}?(?![\w}])(?![ \t]*[-+*/]?=|[.[:]))/;
// Code for node, python and the like that could change files or run programs.
const CODE_CHANGES = /writeFile|appendFile|createWriteStream|truncate|unlink|rmSync|rmdir|rmtree|renameSync|\.rename\(|copyFile|cpSync|write_text|write_bytes|child_process|subprocess|shutil|\bos\.(?:remove|replace|rename|system|popen|exec\w*|spawn\w*)|\bopen\s*\([^)\n]*,\s*(?:mode\s*=\s*)?['"][^'"]*[wax+]|__import__|\b(?:eval|exec|execSync|spawnSync|spawn)\s*\(|\bfs\.(?:rm|rename|cp|write|open)\b|File\.(?:delete|write|rename)|(?:^|[;&|\n])[ \t]*(?:rm|del|rmdir|mv|remove-item|move-item)[ \t]/i;
const WRAPPERS = /^(?:wsl|stdbuf|setsid|chronic|bunx|--|sudo|doas|nohup|env|exec|call|npx|time|timeout|nice|busybox|command|builtin|then|do|else|elif|if|while|until|!|&)$/;
// The options of each wrapper that take the next word as their value.
const WRAPPER_VALUES = { sudo: /^-[ugpCrtU]$/, doas: /^-[uC]$/, nice: /^-n$/, timeout: /^-[sk]$/, xargs: /^-[InPLdEas]$/, env: /^-[uC]$/ };
const DOTNET = /^(?:\$[\w:]+=)?\[(?:System\.)?IO\.(?:File|Directory)\]::(?:Delete|Move|Replace|Write|Append|Create|Copy|Open)/i;
// Cmdlets and aliases only PowerShell has: no POSIX reading for them.
const CMDLET = /-|^(?:ri|mi|cpi|rni|sc|ac|ni|clc)$/;
const FILE_API = /(?:write|append|unlink|remove|rename|rm|rmdir|truncate)(?:File)?(?:Sync)?\s*\(|rmtree|\bos\.replace\s*\(|\bshutil\.move\s*\(|::(?:Delete|Move|Replace|WriteAll\w*|AppendAll\w*|Create)\s*\(/i;
const SENSITIVE = /approval\.json|policy\.yaml|actions\.lo(?:g|ck)|work[\\/][^\\/"'\s]+[\\/](?:out|qa-input)/i;
// PowerShell parameters whose value is not a file to act on.
const OTHER_VALUE = ['include', 'exclude', 'filter', 'erroraction', 'warningaction', 'credential', 'value', 'encoding', 'itemtype', 'inputobject', 'stream', 'delimiter', 'width'];
const NULL_DEVICE = /^(?:\/dev\/(?:null|stdout|stderr|tty)|nul|\$null)$/i;
const PS_DRIVE = /^(?:env|variable|function|alias|hklm|hkcu|cert):/i;

const base = (word) => unquoted(word).split(/[\\/]/).pop().toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, '');

class Blocked extends Error {}
const refuse = (reason) => { if (reason) throw new Blocked(reason); };
const unknown = (why) => new Blocked(`Blocked because the guard cannot tell what this would change: ${why}. Write the paths out in full.`);

const resolved = (word, cwds) => {
  try {
    return targets(word, cwds);
  } catch (error) {
    if (error instanceof Unresolved) throw unknown(error.message);
    if (error instanceof RangeError) throw new Blocked(error.message);
    throw error;
  }
};

// A word that is about to be deleted, moved or renamed.
function remove(word, cwds) {
  if (!word || PS_DRIVE.test(word)) return;
  for (const path of resolved(word, cwds)) refuse(removalReason(path));
}

// A word that is about to be written. An unknown folder is let through only when
// the file name is plain and cannot be one of the protected ones.
// The ex commands an editor is told to run (-c, --cmd, +cmd) may write on another file.
function exWrites(args, cwds) {
  const commands = [];
  args.forEach((arg, i) => {
    let m;
    if ((m = /^-[a-zA-Z]*?c(.*)$/.exec(arg))) commands.push(m[1] || args[i + 1] || '');
    else if (arg === '--cmd') commands.push(args[i + 1] || '');
    else if ((m = /^\+(.+)$/.exec(arg))) commands.push(m[1]);
  });
  for (const command of commands) exCommand(command, cwds);
}

function exCommand(command, cwds) {
  for (const part of decodeEscapes(command).split(/[|\n\r]/)) exPart(part, cwds);
}

const quoted = (text) => [...text.matchAll(/(['"])((?:\\.|(?!\1).)*)\1/g)].map((found) => found[2]);

// A path built from several strings ('work/a/' . 'approval.json', (concat "work/" "a")): the pieces are joined
// and judged as one; a piece that is not a literal (a variable, a call) cannot be joined, so it is refused.
const JOINING = /\.|[+%]|\b(?:concat|format|expand-file-name|file-name-concat|file-name-as-directory|string-join|mapconcat|join|printf|sprintf|fnamemodify|simplify|replace-regexp-in-string|replace-in-string|string-replace|substitute|subst-char-in-string|substring|substitute-in-file-name)\b/i;
const KNOWN_WORD = /^(?:call|writefile|concat|write-region|append-to-file|nil|t|exe|exec|execute|expand-file-name|file-name-concat|string-join)$/i;
function pieces(text, why) {
  const strings = quoted(text);
  const rest = text.replace(/(['"])(?:\\.|(?!\1).)*\1/g, ' ');
  if (strings.length && JOINING.test(rest)) {
    if ((rest.match(/[A-Za-z_][\w:.-]*/g) ?? []).some((word) => !KNOWN_WORD.test(word))) throw unknown(why + ' is assembled from strings and something computed at run time');
    return [strings.join(''), ...strings];
  }
  return strings;
}

function exPart(part, cwds) {
  let ex = part.replace(/^[:\s]*(?:[\d.,;%$+-]|'.|\/[^/]*\/)*\s*/, '');
  while (EX_MODIFIER.test(ex)) ex = ex.replace(EX_MODIFIER, '').replace(/^[\d.,;%$+-]*\s*/, '');
  let m;
  if ((m = EX_EACH.exec(ex))) return exCommand(m[1], cwds);
  if ((m = EX_GLOBAL.exec(ex))) return exCommand(m[2], cwds);
  if ((m = EX_EXECUTE.exec(ex))) { for (const text of pieces(m[1], 'a Vim execute')) exCommand(text, cwds); return; }
  if ((m = EX_FILE.exec(ex))) return write(m[1].trim().replace(/^(['"])(.*)$/, '$2'), cwds);
  if (/\bwritefile\s*\(/.test(ex)) {
    const names = pieces(ex, 'a Vim writefile() path');
    if (!names.length) throw unknown('a Vim writefile() with a path computed at run time');
    for (const name of names) write(name, cwds);
    return;
  }
  if (EX_SCRIPT.test(ex)) {
    if (CODE_CHANGES.test(ex) || FILE_API.test(ex) || SENSITIVE.test(ex)) throw unknown('a script run by the editor could change files');
    return;
  }
  if ((m = EX_WRITE.exec(ex))) write(m[1].trim().replace(/^(['"])(.*)$/, '$2'), cwds);
}

// emacs --eval '(write-region ...)': the strings in what it evaluates are judged like paths it writes.
function emacsWrites(program, args, cwds) {
  args.forEach((arg, i) => {
    const m = /^--?(?:eval|execute|funcall|insert)(?:=(.*))?$/.exec(arg);
    // emacsclient -e / --eval takes no value: what it evaluates are the words that follow.
    const client = program === 'emacsclient' ? /^(?:-e|--?eval)$/.test(arg) : arg === '-e';
    if (!m && !client) return;
    const text = client ? args.slice(i + 1).filter((word) => !word.startsWith('-')).join(' ') : m[1] ?? args[i + 1] ?? '';
    if (SENSITIVE.test(text)) throw unknown('what emacs evaluates names a protected file');
    const names = pieces(text, 'what emacs evaluates').filter(Boolean);
    for (const file of names) write(file, cwds);
    if (!names.length && /write|append|save|delete|rename|copy|shell|process|insert-file/i.test(text)) throw unknown('what emacs evaluates changes a file whose name is computed at run time');
  });
}

function write(word, cwds) {
  if (!word || NULL_DEVICE.test(word) || PS_DRIVE.test(word)) return;
  let paths;
  try {
    paths = targets(word, cwds);
  } catch (error) {
    if (!(error instanceof Unresolved) && !(error instanceof RangeError)) throw error;
    const name = word.replaceAll('\\', '/').split('/').pop();
    if (/[$%*?[{]/.test(name) || PROTECTED_NAME.test(word) || /(?:^|[\\/])(?:out|qa-input)(?:[\\/]|$)/i.test(word)) {
      throw unknown(error.message);
    }
    return;
  }
  for (const path of paths) refuse(writeReason(path));
}

// Splits arguments into plain words, named PowerShell values and flags.
function options(name, args, powershell) {
  const result = { plain: [], flags: [], path: [], destination: [], newname: [], name: [], other: [] };
  let literal = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (literal) result.plain.push(arg);
    else if (arg === '--') literal = true;
    else if (WINDOWS_STYLE.test(name) && /^\/[a-z?](?::\w*)?$/i.test(arg)) result.flags.push(arg.toLowerCase());
    else if (/^--target-directory(?:=|$)/.test(arg)) result.destination.push(arg.split('=')[1] ?? args[i += 1]);
    else if (!powershell && /^-[A-Za-z]*t$/.test(arg) && /^(?:mv|cp|install|ln)$/.test(name)) result.destination.push(args[i += 1]);
    else if (arg.startsWith('-') && arg.length > 1 && !powershell) result.flags.push(arg);
    else if (arg.startsWith('-') && arg.length > 1) {
      const [, key = '', value] = arg.match(/^-([A-Za-z]+)(?::(.*))?$/) ?? [];
      const full = key.toLowerCase();
      const starts = (parameter) => full.length > 1 && parameter.startsWith(full);
      const take = () => value || args[i += 1];
      if (['path', 'literalpath', 'filepath', 'lp', 'pspath'].some(starts)) result.path.push(take());
      else if (starts('destination')) result.destination.push(take());
      else if (starts('newname')) result.newname.push(take());
      else if (full === 'name') result.name.push(take());
      else if (OTHER_VALUE.some((parameter) => full.length > 2 && parameter.startsWith(full))) result.other.push(take());
      else result.flags.push(arg);
    } else result.plain.push(arg);
  }
  return result;
}

// "rm", "cp" or "mv" may be the POSIX tool or a PowerShell alias: "-fi" is two
// flags in one and "-FilePath" in the other, so both readings are judged.
const dialects = (name, args) => (CMDLET.test(name) ? [options(name, args, true)] : [options(name, args, false), options(name, args, true)]);

// What is acted on and where it goes.
function split(found, key) {
  const plain = [...found.plain];
  let destination = found[key][0];
  if (!destination && plain.length && plain.length + found.path.length > 1) destination = plain.pop();
  return { sources: [...found.path, ...plain], destination };
}

// "a, b" is a list in PowerShell.
const listed = (words) => words.flatMap((word) => (word ? [...new Set([word, ...word.split(',')])] : [])).filter(Boolean);

// Where a file lands: inside the destination when that is a folder.
function landing(destination, source, cwds) {
  write(destination, cwds);
  for (const path of resolved(destination, cwds)) {
    if (source && existsSync(path) && statSync(path).isDirectory()) refuse(writeReason(`${path}/${basename(unquoted(source).replaceAll('\\', '/'))}`));
  }
}

function removing(name, args, cwds, piped) {
  for (const found of dialects(name, args)) {
    let words = listed([...found.plain, ...found.path]);
    // "del *.*" takes everything, names without a dot too.
    if (/^(?:del|erase|rd|rmdir)$/.test(name)) words = words.map((word) => word.replace(/(^|[\\/])\*\.\*$/, '$1*'));
    if (!words.length && piped) throw unknown(`"${name}" takes its targets from a pipe`);
    for (const word of words) {
      remove(word, cwds);
      if (!found.flags.includes('/s')) continue;
      // "del /s" repeats the name in every folder below.
      const parts = word.replaceAll('\\', '/').split('/');
      const pattern = parts.pop();
      matching(parts.join('/') || '.', [pattern], cwds);
    }
  }
}

function moving(name, args, cwds, piped) {
  const renaming = RENAME.test(name);
  for (const found of dialects(name, args)) {
    const { sources, destination } = split(found, renaming ? 'newname' : 'destination');
    if (!sources.length && piped) throw unknown(`"${name}" takes its sources from a pipe`);
    for (const source of listed(sources)) remove(source, cwds);
    if (!destination) continue;
    if (!renaming) landing(destination, sources[0], cwds);
    // A new name is relative to the folder of the thing renamed.
    else for (const source of sources) for (const path of resolved(source, cwds)) write(destination, [dirname(path)]);
  }
}

function copying(name, args, cwds) {
  for (const found of dialects(name, args)) {
    const { sources, destination } = split(found, 'destination');
    if (destination) landing(destination, sources[0], cwds);
  }
}

function writing(name, args, cwds) {
  for (const found of dialects(name, args)) {
    const words = listed([...found.plain, ...found.path]);
    const folders = found.path.length ? found.path : found.plain.slice(0, 1);
    for (const word of words) write(word, cwds);
    for (const file of found.name) for (const folder of folders.length ? folders : ['.']) write(`${folder}/${file}`, cwds);
  }
}

// Everything below "root" whose name matches all the patterns is a target.
function matching(root, patterns, cwds, anyCase) {
  const wanted = patterns.map((pattern) => {
    try {
      return globRegExp(unquoted(pattern), anyCase);
    } catch (error) {
      throw unknown(error.message);
    }
  });
  const fits = (path) => wanted.every((pattern) => pattern.test(basename(path)));
  for (const folder of resolved(root, cwds)) {
    try {
      if (fits(folder)) refuse(removalReason(folder));
      for (const [path] of walk(folder)) if (fits(path)) refuse(removalReason(path));
    } catch (error) {
      if (error instanceof RangeError) throw new Blocked(error.message);
      throw error;
    }
  }
}

// "tar -t" and "unzip -l" only list.
const listingArchive = (name, args) => (name === 'tar' || name === 'bsdtar'
  ? args.some((arg) => /^-[a-zA-Z]*t/.test(arg) || arg === '--list') && !args.some((arg) => /^-[a-zA-Z]*x|^--extract|^--get/.test(arg))
  : args.some((arg) => /^-[a-zA-Z]*[lvZ]$/.test(arg) && name === 'unzip') || (/^7z/.test(name) && /^[lt]$/.test(args[0] ?? '')));

function extracting(name, args, cwds, context) {
  // Recognize simple creation forms only. For other forms keep the conservative
  // extraction check. The archive itself is a write, even when its inputs are safe.
  if (name === 'tar' || name === 'bsdtar') {
    const options = args[0] ?? '';
    const short = /^-?[zjJv]*c[zjJv]*f(.*)$/.exec(options);
    let output;
    let inputs;
    if (short) {
      output = short[1] || args[1];
      inputs = args.slice(short[1] ? 1 : 2);
    } else if (options === '--create' || /^-?c[zjJv]*$/.test(options)) {
      const separate = /^(?:-f|--file)$/.test(args[1]);
      output = separate ? args[2] : /^--file=(.+)$/.exec(args[1])?.[1];
      inputs = args.slice(separate ? 3 : 2);
    }
    if (output && !inputs.some((arg) => arg.startsWith('-'))) {
      write(output, cwds);
      return;
    }
  }
  if (name === 'rsync') {
    const words = args.filter((arg) => !arg.startsWith('-'));
    const deleting = args.some((arg) => /^--(?:delete|remove-source-files|del)/.test(arg));
    const destination = words.at(-1);
    if (destination && !/^(?![a-z]:[\\/])(?:[\w.-]+@)?[\w.-]+:/i.test(destination)) {
      if (deleting) remove(destination, cwds);
      else write(destination, cwds);
    }
    if (args.some((arg) => /^--remove-source-files/.test(arg))) for (const source of words.slice(0, -1)) remove(source, cwds);
    return;
  }
  // Where the files land: -C, --directory, -d, -o<dir>; otherwise right here.
  const targetsOf = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (/^(?:-C|--directory|-d)$/.test(arg)) targetsOf.push(args[i + 1]);
    else if (/^--directory=/.test(arg)) targetsOf.push(arg.slice(12));
    else if (/^-o./.test(arg) && /^7z/.test(name)) targetsOf.push(arg.slice(2));
    else if (/^-[a-zA-Z]*C.+/.test(arg) && name !== 'unzip' && !/^-[a-zA-Z]*[Cc]$/.test(arg)) targetsOf.push(arg.replace(/^-[a-zA-Z]*C/, ''));
  }
  for (const folder of targetsOf.length ? targetsOf : ['.']) remove(folder, cwds);
}

function finding(args, cwds, context) {
  let i = 0;
  while (/^-[HLP]$/.test(args[i] ?? '')) i += 1;
  const roots = [];
  while (i < args.length && !/^(?:-|!$|\(|\$\(\)$)/.test(args[i])) roots.push(args[i++]);
  const expression = args.slice(i);
  const runs = expression.flatMap((word, at) => (/^-(?:exec|execdir|ok|okdir)$/.test(word) ? [expression.slice(at + 1)] : []));
  let destroys = expression.includes('-delete');
  for (const run of runs) {
    const stop = run.findIndex((word) => word === ';' || word === '+');
    const words = stop < 0 ? run : run.slice(0, stop);
    const program = base(words[0] ?? '');
    if (REMOVE.test(program) || MOVE.test(program) || RENAME.test(program)) destroys = true;
    else command(words, cwds, context);
  }
  if (!destroys) return;
  // A name filter narrows the targets only when nothing widens the expression.
  const narrowed = !expression.some((word) => /^(?:-o|-or|!|-not|,)$/.test(word));
  const names = narrowed ? expression.flatMap((word, at) => (/^-i?name$/.test(word) ? [expression[at + 1] ?? ''] : [])) : [];
  for (const root of roots.length ? roots : ['.']) {
    // "-iname" ignores case; judging "-name" that way too only blocks more.
    if (names.length) matching(root, names, cwds, true);
    else remove(root, cwds);
  }
}

// A folder that is restored brings back the policy and logs below it.
function restoring(path, cwds) {
  if (PROTECTED_NAME.test(path)) {
    write(path, cwds);
    return;
  }
  // ":/" and ":(top)" start at the top of the repository, wherever that is.
  const top = /^:(?:\/|\(top\))/.test(path);
  const covered = (folder) => ['channel/policy.yaml', 'memory/actions.log', 'memory/actions.lock'].some((file) => existsSync(`${folder}/${file}`))
    || (/\/channel$/i.test(folder) && existsSync(`${folder}/policy.yaml`))
    || (/\/memory$/i.test(folder) && ['actions.log', 'actions.lock'].some((file) => existsSync(`${folder}/${file}`)));
  for (let folder of resolved(top ? '.' : path, cwds)) {
    folder = folder.replace(/\/$/, '');
    for (;;) {
      if (covered(folder)) throw new Blocked(REASONS.policy);
      if (!top || folder === dirname(folder)) break;
      folder = dirname(folder);
    }
  }
}

function git(args, cwds, context) {
  let i = 0;
  let where = cwds;
  while (i < args.length && args[i].startsWith('-')) {
    if (args[i] === '-C') where = resolved(args[i + 1] ?? '.', where);
    i += /^-(?:C|c)$|^--(?:git-dir|work-tree|namespace)$/.test(args[i]) ? 2 : 1;
  }
  const verb = args[i];
  const rest = args.slice(i + 1);
  const paths = [];
  for (let j = 0; j < rest.length; j += 1) {
    if (rest[j] === '--') { paths.push(...rest.slice(j + 1)); break; }
    if (verb === 'clean' && /^(?:-e|--exclude)$/.test(rest[j])) j += 1;
    else if (verb === 'stash' && /^(?:-m|--message)$/.test(rest[j])) j += 1;
    else if (!rest[j].startsWith('-')) paths.push(rest[j]);
  }
  const has = (long, short) => rest.some((word) => word === long || (short && new RegExp(`^-[a-zA-Z]*${short}`).test(word)));
  // Both bring back another version of files, which is a write. "--staged" alone
  // only touches the index.
  if (verb === 'checkout' || (verb === 'restore' && !(has('--staged', 'S') && !has('--worktree', 'W')))) {
    for (const path of paths) restoring(path, where);
  }
  if (verb === 'rm' && !has('--cached') && !has('--dry-run', 'n')) removing('git rm', ['--', ...paths], where, context.piped);
  if (verb === 'mv' && !has('--dry-run', 'n')) moving('git mv', ['--', ...paths], where, context.piped);
  if (verb === 'clean' && !has('--dry-run', 'n')) for (const path of paths.length ? paths : ['.']) remove(path, where);
  // Sets untracked (or ignored) files aside, which is where an approval or a log lives.
  if (verb === 'stash' && (has('--include-untracked', 'u') || has('--all', 'a')) && !/^(?:list|show|apply|branch|drop|clear)$/.test(rest[0] ?? '')) {
    const named = rest[0] === 'save' ? [] : rest[0] === 'push' ? paths.slice(1) : paths;
    for (const path of named.length ? named : ['.']) remove(path, where);
  }
}

// A script handed to another shell is read too, one level deep.
// "surely" is false when the program is not known to be a shell at all.
function script(text, cwds, context, surely = true) {
  if (surely && HIDDEN_COMMAND.test(unquoted(text))) throw unknown('what it runs is only known at run time');
  if (context.depth >= 1) {
    if (/\b(?:rm|del|erase|rmdir|rd|ri|mi|mv|move|ren|remove-item|move-item|rename-item|find|git|shortforge)\b|index\.mjs|>/i.test(text)) {
      throw unknown('shells are nested more than one level');
    }
    return;
  }
  inspect(unquoted(text), cwds, context.depth + 1);
}

// What a command pipes on, when it is fully written out in the line itself. A
// group carries the text already worked out.
function written(source) {
  if (!source.words) return source.text;
  const { heredoc } = source;
  let { words } = source;
  while (KEYWORDS.test(words[0] ?? '')) words = words.slice(1);
  const name = base(words[0] ?? '');
  if (heredoc !== undefined) return name === 'cat' && words.length === 1 ? heredoc : null;
  let text;
  if (/^(?:echo|printf|write-output)$/.test(name)) text = words.slice(1).filter((word) => !/^-[neE]+$/.test(word)).join(' ').replaceAll('\\n', '\n');
  // In PowerShell a quoted string on its own is passed along.
  else if (words.length === 1 && /\s/.test(words[0])) [text] = words;
  else return null;
  // A variable, a substitution, a format or an escape is only known at run time.
  if (text.includes('$') || /\\[0-7xucU]/.test(text) || (name === 'printf' && /%[^%]/.test(words[1] ?? ''))) return null;
  return text;
}

// The text a command is fed on standard input: a string, null when it cannot be
// read, or undefined when nothing is fed.
function input(context) {
  const here = context.redirects.find((redirect) => redirect.op === '<<<');
  if (here) return here.target.includes('$') ? null : here.target;
  if (context.heredoc !== undefined) return context.heredoc;
  if (context.redirects.some((redirect) => redirect.op === '<')) return null;
  if (context.piped) return context.upstream ? written(context.upstream) : null;
  return undefined;
}

// Written into the line itself, so it is fed whatever the arguments say.
const inline = (context) => context.heredoc !== undefined || context.redirects.some((redirect) => redirect.op === '<<<');

// A shell that takes its commands from standard input: read them, or refuse.
function fromInput(name, cwds, context) {
  const text = input(context);
  if (text === null) throw unknown(`"${name}" reads its commands from a file, a download or another program`);
  if (text !== undefined) script(text, cwds, context);
}

function shell(name, args, cwds, context) {
  const cmd = name === 'cmd';
  const powershell = /^(?:pwsh|powershell)$/.test(name);
  if (powershell && args.some((arg) => /^-(?:e|ec|en|enc|enco\w*)$/i.test(arg))) throw unknown('the command is encoded');
  // Walk the options to find the command, the script file, or neither.
  let i = 0;
  let command = false;
  let stdin = false;
  let file = false;
  for (; i < args.length; i += 1) {
    const arg = args[i];
    if (cmd) {
      if (/^\/{1,2}[ck]$/i.test(arg)) { command = true; i += 1; break; }
      if (!arg.startsWith('/')) break;
    } else if (powershell) {
      if (/^-c(?:o(?:m(?:m(?:a(?:nd?)?)?)?)?)?$/i.test(arg)) { command = true; i += 1; break; }
      if (/^-f(?:i(?:le?)?)?$/i.test(arg)) { file = args[i + 1] !== '-'; stdin = !file; break; }
      if (!arg.startsWith('-') || arg === '-') break;
      if (/^-(?:ex\w*|ep|w\w*|v\w*|inputformat|outputformat)$/i.test(arg)) i += 1;
    } else {
      if (arg === '--') { i += 1; break; }
      if (!/^[-+]./.test(arg)) break;
      if (arg.startsWith('--')) {
        if (/^--(?:rcfile|init-file)$/.test(arg)) i += 1;
        continue;
      }
      if (/^-[a-zA-Z]*c/.test(arg)) command = true;
      if (/^-[a-zA-Z]*s/.test(arg)) stdin = true;
      // "-o errexit", "-euo pipefail", "+O name": the value is not a script.
      if (/[oO]$/.test(arg)) i += 1;
    }
  }
  const rest = args.slice(i);
  if (command) {
    const text = cmd || powershell ? rest.join(' ') : rest[0] ?? '';
    if (powershell && text === '-') fromInput(name, cwds, context);
    else {
      script(text, cwds, context);
      // The command may itself read what the line feeds.
      if (inline(context)) fromInput(name, cwds, context);
    }
    return;
  }
  stdin ||= !file && (rest[0] === undefined || STDIN.test(rest[0]));
  if (stdin || inline(context)) fromInput(name, cwds, context);
  // PowerShell runs a bare argument as a command.
  else if (powershell && !file) script(rest.join(' '), cwds, context);
}

// Paths written in a script: a quoted word, alone or in a call that only makes it a path.
const TEXT = '[rbuf]{0,2}(?:"[^"\\r\\n]+"|\'[^\'\\r\\n]+\'|\\x60[^\\x60\\r\\n]+\\x60)';
const PATH_TEXT = `(?:[\\w.]*\\b(?:abspath|realpath|normpath|resolve|Path)\\(\\s*${TEXT}\\s*\\)|${TEXT})`;
const MOVE_CALL = new RegExp(`(?<![\\w$])(?:([\\w$]+|__import__\\(\\s*["'](?:os|shutil)["']\\s*\\)|\\))\\s*\\??\\.\\s*)?(?<![\\w$])([\\w$]+)\\s*\\(\\s*(?:src\\s*=\\s*)?(${PATH_TEXT}|[A-Za-z_$][\\w$]*)\\s*,`, 'g');
const PATH_MOVE = new RegExp(`\\bPath\\(\\s*(${TEXT})\\s*\\)(?:\\.\\w+\\(\\s*\\))*\\s*\\.\\s*(?:rename|replace)\\s*\\(`, 'g');
const VARIABLE_MOVE = /(?<![\w$.])([A-Za-z_]\w*)\s*\.\s*(?:rename|replace)\s*\(/g;
const FOLDERS = /(?:^|[\\/])(?:work|memory|channel)(?:[\\/].*)?$/i;

// What a script moves or renames, as far as the line spells it out: the first
// argument of the call, or the text a variable was given. "replace" and "move"
// are also methods of texts and lists, so those two need their module.
function movedBy(text) {
  const modules = new Set(['os', 'shutil', 'fs']);
  for (const [, alias] of text.matchAll(/\b(?:os|shutil)\s+as\s+(\w+)/g)) modules.add(alias);
  const imported = new Set();
  for (const [, names] of text.matchAll(/\bfrom\s+(?:os|shutil)\s+import\s+([^;\n]+)/g)) {
    for (const [, name, alias] of names.matchAll(/(\w+)(?:\s+as\s+(\w+))?/g)) {
      if (/^(?:renames?|replace|move)$/.test(name)) imported.add(alias ?? name);
    }
  }
  const strings = (part) => [...part.matchAll(/(["'\x60])((?:(?!\1).)+)\1/g)].filter(([, quote, value]) => !(quote === '`' && value.includes('$'))).map((found) => found[2]);
  // "p = 'work'", "for d in ['work', 'memory']", "for (const d of ['work'])".
  const given = (name, wrapped = '') => [...text.matchAll(new RegExp(`(?<![\\w$.])${name.replaceAll('$', '\\$')}\\s*(?:=|\\bin\\b|\\bof\\b)\\s*[\\[(]?\\s*(${wrapped || PATH_TEXT}(?:\\s*,\\s*${PATH_TEXT})*)`, 'g'))].flatMap((found) => strings(found[1]));
  const found = [];
  for (const [, owner, name, source] of text.matchAll(MOVE_CALL)) {
    const moves = /^(?:renames?|renameSync|moveSync)$/.test(name)
      || (owner ? /^(?:replace|move)$/.test(name) && (modules.has(owner) || owner.startsWith('__import__')) : imported.has(name));
    if (moves) found.push(...(/^[\w$]+$/.test(source) ? given(source) : strings(source)));
  }
  for (const [, source] of text.matchAll(PATH_MOVE)) found.push(...strings(source));
  for (const [, name] of text.matchAll(VARIABLE_MOVE)) found.push(...given(name, `(?:\\w+\\.)?Path\\(\\s*${TEXT}\\s*\\)`));
  return found.filter((path) => FOLDERS.test(path));
}

// "names.remove('work')" on a Python list takes out an element and touches no
// file. Only a name that can be nothing but a list counts: every place that
// names it is read, and one that could give it another value leaves it as it was.
const LIST = '(?:\\[[^\\[\\]]*\\]|\\{[^{}]*\\}|(?:list|set|sorted|os\\.listdir)\\([^()]*\\))';
// "print(l)" only reads the name; "for (l) in", "as (l)" and "(l), x =" may set it.
const ARGUMENT = /(?<!(?<![\w.])(?:for|as|in|is|if|elif|while|not|and|or|return|yield|del|else|with|assert|case|match|import))(?<=\w)\(\s*$/;
function withoutListRemovals(text) {
  if (/(['"])\1\1|\b(?:def|lambda|class|exec|eval|globals|locals|vars|setattr|builtins)\b|__|\bimport\s*\*/.test(text)) return text;
  const bare = text.replace(/(["'])(?:\\.|(?!\1)[^\\\n])*\1/g, "''");
  // "list" and the others only make a list while nothing gives them another meaning.
  const plain = [...bare.matchAll(/(?<![\w.])(list|set|sorted|os)(?!\w)/g)].every(({ index, 1: name }) => {
    const after = bare.slice(index + name.length);
    if (name !== 'os') return /^\s*\(/.test(after);
    return /^\.[\w.]+\s*\(/.test(after) || /(?:^|[;\n])[ \t]*import\s+(?:\w+\s*,\s*)*$/.test(bare.slice(0, index));
  });
  if (!plain) return text;
  const onlyList = (name) => {
    let made = false;
    const uses = [...bare.matchAll(new RegExp(`(?<![\\w.])${name}(?!\\w)`, 'g'))];
    const known = uses.every(({ index }) => {
      // The little that stands before the name; "^" is the start of the script.
      const before = (index > 80 ? '.' : '') + bare.slice(Math.max(0, index - 80), index);
      const after = bare.slice(index + name.length);
      if (/(?:^|[;\n])[ \t]*$/.test(before) && new RegExp(`^\\s*=\\s*${LIST}[ \\t]*(?=[;\\n]|$)`).test(after)) {
        made = true;
        return true;
      }
      return /^\.\w+\s*\(/.test(after) || (ARGUMENT.test(before) && /^\s*\)(?!\s*=)/.test(after)) || (/\bin\s+$/.test(before) && !/^\s*[=,[.]/.test(after));
    });
    return known && made;
  };
  const judged = new Map();
  return text.replace(/(?<![\w.)\]])([A-Za-z_]\w*)\.remove\s*\(/g, (call, name) => {
    if (!judged.has(name)) judged.set(name, onlyList(name));
    return judged.get(name) ? `${name}.(` : call;
  });
}

// node, python and the like cannot be followed: code they are fed is refused
// when it cannot be read, or could change files or run programs.
function code(name, args, context) {
  for (const arg of args) {
    for (const path of movedBy(arg)) remove(path, context.cwds);
    if (!/\b(?:rm|rmtree|unlink|rmdir|remove)(?:Sync)?\s*\(/i.test(/^py/.test(name) ? withoutListRemovals(arg) : arg)) continue;
    for (const [, , path] of arg.matchAll(/(["'\x60])([^"'\x60\r\n]+)\1/g)) {
      if (/(?:^|[\\/])(?:work(?:[\\/].*)?|memory|channel)[\\/]*$/i.test(path)) remove(path, context.cwds);
    }
  }
  let operand;
  let given = false;
  for (let i = 0; i < args.length && operand === undefined; i += 1) {
    if (/^(?:-e|-p|-pe|-c|-m|--eval|--print)(?:=|$)/.test(args[i])) given = true;
    if (/^(?:-W|-X|-r|-C|--require|--import|--input-type|--loader|--experimental-loader|--conditions|--env-file|--title)$/.test(args[i])) i += 1;
    else if (!args[i].startsWith('-') || args[i] === '-') operand = args[i];
  }
  // A plain pipe into a named script file, or beside "-e" code, is data.
  const named = given || /\.(?:[mc]?[jt]sx?|py|rb|pl)$/i.test(operand ?? '');
  if (named && !inline(context) && !args.some((arg) => STDIN.test(arg))) return;
  const text = input(context);
  if (text === undefined) return;
  if (text === null) {
    const reads = args.some((arg) => STDIN.test(arg)) || (!given && operand === undefined);
    if (reads) throw unknown(`"${name}" reads its program from a file, a download or another program`);
    return;
  }
  // Text written into the line is judged whatever the options say.
  if (CODE_CHANGES.test(text) || SECRET_NAME.test(text) || SENSITIVE.test(text) || PROTECTED_NAME.test(text)) {
    throw unknown(`the program fed to "${name}" could change protected files; save it as a file and name it`);
  }
}

// Reads a sed script once, left to right, for the commands that run others:
// "e", "e command" and the "e" flag of "s".
function sedCommands(text) {
  let i = 0;
  const found = { flag: false, lines: false, commands: [] };
  const skip = (pattern) => { while (i < text.length && pattern.test(text[i])) i += 1; };
  // Up to the closing delimiter; a delimiter inside "[...]" does not close.
  const part = (delimiter, pattern) => {
    let set = false;
    for (; i < text.length; i += 1) {
      if (text[i] === '\\') i += 1;
      else if (pattern && !set && text[i] === '[') {
        set = true;
        if (text[i + 1] === '^') i += 1;
        if (text[i + 1] === ']') i += 1;
      } else if (set && text[i] === ']') set = false;
      else if (!set && text[i] === delimiter) break;
    }
    i += 1;
  };
  while (i < text.length) {
    skip(/[\s;{}]/);
    // The address: numbers, "$", /regex/ or \cregexc, with ",", "~", "+" and "!".
    for (;;) {
      skip(/[ \t\d$,~+!IM]/);
      if (text[i] === '/') { i += 1; part('/', true); } else if (text[i] === '\\') { i += 2; part(text[i - 1], true); } else break;
    }
    const command = text[i];
    i += 1;
    if (command === 's' || command === 'y') {
      const delimiter = text[i];
      i += 1;
      part(delimiter, command === 's');
      part(delimiter, false);
      const start = i;
      skip(/[^;}\n]/);
      const flags = text.slice(start, i).split(/\bw/)[0];
      if (command === 's' && flags.includes('e')) found.flag = true;
    } else if (command === 'e') {
      const start = i;
      skip(/[^\n;}]/);
      if (!text.slice(start, i).trim()) found.lines = true;
      else {
        skip(/[^\n]/);
        found.commands.push(text.slice(start, i).trim());
      }
    } else if (command && /[aicrRwW#]/.test(command)) skip(/[^\n]/);
    else if (command && /[btT:]/.test(command)) skip(/[^\n;]/);
  }
  return found;
}

// Returns true when what sed or awk is fed gets run as commands.
function runsItsInput(name, args, cwds, context) {
  if (/^(?:g|m|n)?awk$/.test(name)) {
    let runs = false;
    for (const arg of args.map(unquoted)) {
      if (/\|[ \t]*"(?:\/bin\/)?(?:ba|z)?sh"/.test(arg)) runs = true;
      // A command written out in full is judged; one built from input is not known.
      for (const call of arg.matchAll(/\bsystem[ \t]*\([ \t]*("(?:\\.|[^"\\])*"[ \t]*\))?/g)) {
        if (call[1]) script(call[1].slice(1, call[1].lastIndexOf('"')), cwds, context);
        else runs = true;
      }
    }
    return runs;
  }
  if (name !== 'sed' && name !== 'gsed') return false;
  const given = args.flatMap((arg, i) => {
    const attached = arg.match(/^(?:--expression=|-[a-zA-Z]*e(?=.))(.*)$/s);
    if (attached) return [attached[1]];
    return /^(?:-[a-zA-Z]*e|--expression)$/.test(arg) ? [args[i + 1] ?? ''] : [];
  });
  const fromFile = args.some((arg) => /^-[a-zA-Z]*f|^--file/.test(arg));
  const scripts = given.length || fromFile ? given : args.filter((arg) => !arg.startsWith('-')).slice(0, 1);
  let runs = false;
  for (const text of scripts.map(unquoted)) {
    const found = sedCommands(text);
    if (found.flag) throw unknown('"sed" runs a command it builds while reading');
    for (const line of found.commands) script(line, cwds, context);
    runs ||= found.lines;
  }
  return runs;
}

// Every word of every command: the secrets are not even to be printed.
function secrecy(words, cwds) {
  for (const word of words) {
    const value = word.replace(/^(?:[\w-]+=@|-{1,2}[\w-]+[=:]|[A-Za-z_]\w*=|@)/, '');
    let paths;
    try {
      paths = targets(value, cwds);
    } catch (error) {
      // Too much to look through is not the same as nothing to find.
      if (error instanceof RangeError) throw new Blocked(error.message);
      if (!(error instanceof Unresolved)) throw error;
      if (SECRET_NAME.test(value)) throw new Blocked(REASONS.secret);
      continue;
    }
    if (!value.startsWith('-') && paths.some(isSecret)) throw new Blocked(REASONS.secret);
  }
}

// A folder above the secrets is only for commands that cannot take what is below
// it: any other program, known or not, is refused.
const SAFE_ABOVE = /^(?:fi|done|esac|for|select|case|then|do|else|if|while|true|false|:|\$\(\)|echo|printf|write-output|write-host|pwd|test|\[|\[\[|test-path|resolve-path|join-path|split-path|ls|dir|gci|get-childitem|stat|file|basename|dirname|realpath|readlink|mkdir|cat|head|tail|wc|cut|tr|sed|awk|jq|grep|egrep|fgrep|sort|uniq)$/;
const RECURSIVE_COPY = /^-[a-zA-Z]*[rRa]|^--(?:recursive|archive)$|^-rec/i;
// Windows programs, where "/c" is a switch and not drive C.
const SWITCHES = /^(?:cmd|robocopy|xcopy|dir|del|erase|rmdir|rd|move|ren|copy|findstr|where|tasklist|taskkill|icacls|attrib|schtasks)$/;

const ABOVE = `${REASONS.secret} This folder holds them, so only plain reads such as "ls" and "cat" are allowed on it or from it. Work in a folder below.`;

function harmlessAbove(name, args) {
  const flagged = (pattern) => args.some((arg) => pattern.test(arg));
  // Plain copies and moves skip folders; moving one is judged as a removal.
  if ((COPY.test(name) && name !== 'ln') || MOVE.test(name)) return !flagged(RECURSIVE_COPY);
  if (/^(?:ls|dir|gci|get-childitem)$/.test(name)) return !flagged(/^-[a-zA-Z]*R|^-rec|^\/s$/i);
  if (/^(?:grep|egrep|fgrep)$/.test(name)) return !flagged(/^-[a-zA-Z]*[rRd]|^--(?:dereference-)?recursive$|^--directories/);
  return SAFE_ABOVE.test(name);
}

function above(name, words, args, cwds) {
  if (harmlessAbove(name, args)) return;
  // Where the command stands counts: many programs look there without a word.
  if (cwds.some((cwd) => cwd !== null && holdsSecrets(canonical(cwd)))) throw new Blocked(ABOVE);
  for (const word of words) {
    // A lone backslash is what PowerShell's reading leaves of "\;".
    if (!word || word === '\\' || (SWITCHES.test(name) && /^\/{1,2}[a-z?](?::\S*)?$/i.test(word))) continue;
    // "--directory=x", "name=x" and "-Cx" carry a path too.
    const attached = word.match(/^(?:-{0,2}[\w-]+=@?|-[A-Za-z](?=[.~$/\\]..?|\.))(.+)$/)?.[1];
    for (const value of attached ? [word, attached] : [word]) {
      if (value.startsWith('-')) continue;
      let paths;
      try {
        paths = targets(value, cwds);
      } catch (error) {
        if (error instanceof RangeError) throw new Blocked(error.message);
        if (error instanceof Unresolved) continue;
        throw error;
      }
      if (paths.some((path) => holdsSecrets(canonical(path)))) throw new Blocked(ABOVE);
    }
  }
}

// ShortForge's own commands that are the human's: "schedule run" publishes what
// is due, "reply" sends replies, and "connect" and "disconnect" grant or destroy
// a connection.
// Asking for a publication ("schedule <id> --at") only writes a pending entry.
function shortforge(args, fed) {
  const words = [];
  for (let i = 0; i < args.length; i += 1) {
    if (!args[i].startsWith('-')) words.push(unquoted(args[i]));
    else if (/^--(?:dir|id|platforms?|provider|by|at|network|allow|date|video|since|until|days|scenario|tts|tool)$/i.test(args[i])) i += 1;
  }
  const [verb = '', sub] = words;
  if (/^(?:connect|disconnect)$/i.test(verb)) throw new Blocked(`Only the human runs "shortforge ${verb.toLowerCase()}".`);
  if (/^reply$/i.test(verb)) throw new Blocked('Only the human runs "shortforge reply": it sends replies on a network.');
  const hidden = /[$*?`]/.test(verb) || (/^schedule$/i.test(verb) && (sub === undefined ? fed : /[$*?`]/.test(sub)));
  if (hidden) throw unknown('the shortforge subcommand is not written out');
  if (/^schedule$/i.test(verb) && /^run$/i.test(sub ?? '')) {
    throw new Blocked('Only the human runs "shortforge schedule run": it publishes what is due.');
  }
}

// Programs that run or type text in another terminal: what they run there is out
// of this guard's sight, so it is judged here as if it were typed in this one.
// A command that only reads a protected file goes through; one that writes it
// does not. tmux types its arguments one after the other with nothing between them.
const has = (args, pattern) => args.some((arg) => pattern.test(unquoted(arg)));
const TYPES_INTO = (name, args) => (name === 'tmux' && has(args, /^(?:send-keys|send|run-shell|run|new-window|neww|new-session|new|split-window|splitw|respawn-pane|respawnp|respawn-window|respawnw|display-popup|popup|pipe-pane|pipep|set-buffer|setb|load-buffer|loadb|paste-buffer|pasteb)$/))
  || (name === 'screen' && has(args, /^(?:stuff|-[a-zA-Z]*[dm][a-zA-Z]*|screen|exec)$/))
  || (name === 'orca' && /^terminal$/.test(unquoted(args[0] ?? '')) && /^(?:send|create|split)$/.test(unquoted(args[1] ?? '')))
  || (name === 'wezterm' && has(args, /^(?:send-text|spawn|start)$/))
  || ((name === 'kitty' || name === 'kitten') && has(args, /^(?:send-text|launch|run)$/))
  || (name === 'zellij' && has(args, /^(?:write|write-chars|run|r|edit|new-pane|new-tab)$/));
function typing(name, args, cwds, context) {
  const words = args.map((arg) => unquoted(arg).replace(/["'`\\]/g, ''));
  // Each word alone, every tail of the line, and the words run together.
  // The key that ends the line ("Enter") is not part of what is typed.
  const typed = words.slice(0, words.findLastIndex((word) => !/^(?:Enter|C-m|C-j|KPEnter)$/.test(word)) + 1);
  // The inner quotes kept, so a `|` inside them is not taken for a pipe.
  const quoted = args.map((arg) => unquoted(arg));
  const last = quoted.findLastIndex((word) => !/^(?:Enter|C-m|C-j|KPEnter)$/.test(word)) + 1;
  const texts = new Set([quoted.slice(0, last).join(' '), ...quoted.slice(0, last).map((_, at) => quoted.slice(at, last).join(' ')), typed.join(''), ...typed.map((_, at) => typed.slice(at).join('')), ...words, ...words.map((_, at) => words.slice(at).join(' '))]);
  for (const text of texts) {
    try {
      script(text, cwds, context, false);
    } catch (error) {
      if (error instanceof Blocked) throw new Blocked(`"${name}" would run this in another terminal: ${error.message}`);
      throw error;
    }
  }
}

// Programs that save to a file named by an option.
function saving(name, args, cwds) {
  const long = name === 'wget' ? '--output-document' : '--output';
  const cluster = new RegExp(`^-[a-zA-Z]*?${name === 'wget' ? 'O' : 'o'}(.*)$`);
  args.forEach((arg, at) => {
    const named = arg.match(/^-(?:outfile|outf|outfi|outfil)(?::(.*))?$/i);
    if (named) write(named[1] || args[at + 1], cwds);
    else if (arg === long) write(args[at + 1], cwds);
    else if (arg.startsWith(`${long}=`)) write(arg.slice(long.length + 1), cwds);
    else if (!arg.startsWith('--') && /^(?:curl|wget|sort)$/.test(name)) {
      const found = arg.match(cluster);
      if (found) write(found[1] || args[at + 1], cwds);
    }
  });
}

// One command: its words, without redirections.
// What a script writes cannot be followed, so a protected name anywhere in it
// refuses it: the message says which, for a name that is only mentioned.
const protectedScript = (what, name) => `${what} writes or removes files and names "${name}", which is protected. If it only mentions that name, edit the other file with your file tool.`;

function command(words, cwds, context) {
  let i = 0;
  let wrapped = '';
  let fed = false;
  while (i < words.length) {
    const word = words[i];
    if (/^\$[\w:]+$/.test(word) && /^\+?=$/.test(words[i + 1] ?? '')) i += 2;
    else if (/^\$[\w:]+\+?=/.test(word) || /^[A-Za-z_]\w*=/.test(word)) i += 1;
    else if (WRAPPERS.test(word.toLowerCase()) || WRAPPERS.test(base(word))) { i += 1; wrapped = base(word); }
    // "npm rm" removes a package, but "npm exec" and "yarn shortforge" run a program.
    else if (/^(?:npm|pnpm|yarn)$/.test(base(word)) && /^(?:exec|dlx|x|shortforge)$/.test(words[i + 1] ?? '')) {
      i += words[i + 1] === 'shortforge' ? 1 : 2;
      wrapped = 'npm';
    }
    else if (base(word) === 'xargs') { i += 1; wrapped = 'xargs'; fed = true; }
    else if (wrapped && (word.startsWith('-') || /^(?:\d+[smhd]?|\{\})$/.test(word))) i += WRAPPER_VALUES[wrapped]?.test(word) ? 2 : 1;
    else break;
  }
  if (i >= words.length) {
    // "do" or "then" on a line of its own reads nothing.
    if (wrapped && !words.every((word) => KEYWORDS.test(word))) fromInput(wrapped, cwds, context);
    return;
  }
  const name = words[i] === '.' ? '.' : base(words[i]);
  const args = words.slice(i + 1);
  // $'...' leaves a $ in front of the word.
  const editorArgs = args.map((arg) => arg.replace(/^\$(?=[+-])/, ''));
  if (/^shortforge(?:@[\w.-]+)?$/.test(name)) shortforge(args, fed || context.piped);
  else if (/^(?:index\.mjs)$/.test(name)) shortforge(args, fed || context.piped);
  else if (TYPES_INTO(name, args)) typing(name, args, cwds, context);
  else if (/^(?:node|nodejs|tsx|ts-node|bun|deno)$/.test(name)) {
    const entry = args.findIndex((arg) => /(?:^|[\\/])(?:index\.mjs|shortforge)$/i.test(arg));
    if (entry >= 0) shortforge(args.slice(entry + 1), fed || context.piped);
    if (args.some((arg) => /\b(?:runDue|sendReplies)\b|lib[\\/](?:schedule|connect|reply)\.mjs|social[\\/]store\.mjs/.test(arg) && /import|require/.test(arg))) {
      throw new Blocked('Publishing and connections are the human\'s: do not call them from a script.');
    }
  }

  above(name, words, args, cwds);
  // The file names would arrive on standard input.
  if (fed && (REMOVE.test(name) || MOVE.test(name) || RENAME.test(name))) throw unknown(`"xargs ${name}" takes its targets from a pipe`);
  if (REMOVE.test(name)) removing(name, args, cwds, context.piped);
  else if (MOVE.test(name) || RENAME.test(name)) moving(name, args, cwds, context.piped);
  else if (COPY.test(name)) copying(name, args, cwds);
  else if (WRITE.test(name)) writing(name, args, cwds);
  else if ((READ_ONLY_EDITORS.test(name) || (VI_FAMILY.test(name) && editorArgs.some((arg) => /^-[a-zA-Z]*R/.test(arg)))) && !withoutNoViminfo(editorArgs).some(commandOption)) { /* opened to read, runs nothing */ }
  else if (EDITORS.test(name) || READ_ONLY_EDITORS.test(name)) {
    for (const arg of editorArgs) { if (!arg.startsWith('-') && !arg.startsWith('+')) write(arg, cwds); }
    exWrites(editorArgs, cwds);
    if (/^(?:emacs|emacsclient)$/.test(name)) emacsWrites(name, editorArgs, cwds);
  }
  else if ((name === 'sed' || name === 'perl') && args.some((arg) => /^-[a-zA-Z]*i|^--in-place/.test(arg))) for (const arg of args) { if (!arg.startsWith('-')) write(arg, cwds); }
  else if (name === 'dd') for (const arg of args) { if (arg.startsWith('of=')) write(arg.slice(3), cwds); }
  // They overwrite or delete what is under the folder they are aimed at, and what
  // an archive holds is not known: judged like a removal of that folder.
  else if (name === 'rsync' || (/^(?:tar|bsdtar|unzip|7z|7za|7zr)$/.test(name) && !listingArchive(name, args))) extracting(name, args, cwds, context);
  else if (name === 'awk' || name === 'gawk') { if (args.some((arg) => /^-i$|^--(?:in-?place|include)/.test(arg)) && args.includes('inplace')) for (const arg of args) { if (!arg.startsWith('-') && arg !== 'inplace') write(arg, cwds); } }
  else if (name === 'ffmpeg') {
    const output = args.filter((arg) => arg !== '-y' && arg !== '-n').at(-1);
    if (output && output !== '-') write(output, cwds);
  } else if (/^(?:curl|wget|sort|iwr|irm|invoke-webrequest|invoke-restmethod)$/.test(name)) saving(name, args, cwds);
  else if (name === 'find') finding(args, cwds, context);
  else if (name === 'git') git(args, cwds, context);
  else if (EVALS.test(name)) {
    if (args.length) script(args.join(' '), cwds, context);
    else fromInput(name, cwds, context);
  } else if (name === '.' || name === 'source') {
    if (/^(?:-|\/dev\/stdin|\$\(\))?$/.test(args[0] ?? '')) fromInput(name, cwds, context);
  }
  else if (/^(?:pwsh|powershell)$/.test(name)) {
    // Bash fills "$TEMP" in before PowerShell starts only when the line itself
    // hands it over in plain sight: not kept literal, escaped or fed to it.
    const filledIn = context.depth === 0 && input(context) === undefined && !/\\\$/.test(context.line)
      && !args.some((arg) => arg.includes(LITERAL_DOLLAR));
    if (filledIn) shell(name, args, cwds, context);
    else inPowerShell(() => shell(name, args, cwds, context));
  }
  else if (SHELLS.test(name)) shell(name, args, cwds, context);
  else if (words[i].startsWith('$') && context.heredoc !== undefined) script(context.heredoc, cwds, context);
  // A program named by a variable could be a remover: judge what it names.
  else if (words[i].startsWith('$') && args.length && words[i] !== '$()') {
    for (const arg of args) if (!arg.startsWith('-') && !/[$=]/.test(arg)) remove(arg, cwds);
  }
  if (CODE.test(name)) code(name, args, context);
  const handled = SHELLS.test(name) || EVALS.test(name) || CODE.test(name) || name === '.' || name === 'source';
  const runs = runsItsInput(name, args, context.cwds, context);
  // A bare "e" runs every line it reads, from a file too.
  if (runs && typeof input(context) !== 'string') throw unknown(`"${name}" runs the lines it reads`);
  const data = !runs && DATA.test(name) && !(name === 'awk' && args.includes('-'));
  // "su <<EOF", "ssh host <<EOF", "echo ... | fish": read what an unknown program is fed.
  if (!handled && !data) {
    const text = input(context);
    const shellLike = OTHER_SHELLS.test(name) || (RUNNERS.test(name) && args.some((arg) => SHELLS.test(base(arg))));
    if (typeof text === 'string') script(text, context.cwds, context, shellLike);
    else if (text === null && shellLike) fromInput(name, context.cwds, context);
  }
  if ((CODE.test(name) || /^(?:pwsh|powershell)$/.test(name)) && args.some((arg) => SECRET_NAME.test(arg))) throw new Blocked(REASONS.secret);
  const risky = (CODE.test(name) || /^(?:pwsh|powershell)$/.test(name)) && args.find((arg) => FILE_API.test(arg) && SENSITIVE.test(arg));
  if (risky) throw new Blocked(protectedScript('This script', risky.match(SENSITIVE)[0]));
}

// The folders a "cd" leads to; null stands for "cannot be followed".
function destination(args, cwds) {
  const word = args.filter((arg) => !/^(?:--|-[LPe]|-path|-literalpath|\/d)$/i.test(arg))[0];
  if (word === undefined) return [homedir()];
  if (word === '-' || word === '+') return [null];
  try {
    return targets(word, cwds);
  } catch (error) {
    if (error instanceof Unresolved) return [null];
    throw error;
  }
}

const union = (a, b) => [...new Set([...a, ...b])];
const isFolder = (path) => path !== null && existsSync(path) && statSync(path).isDirectory();

const strip = (words) => {
  let at = 0;
  while (/^(?:do|then|else|!)$/.test(words[at] ?? '')) at += 1;
  return words[at] ?? '';
};
// 1 where a compound command opens, -1 where it closes.
const nesting = (segment) => {
  if (segment.open || segment.brace > 0) return 1;
  if (segment.close || segment.brace < 0) return -1;
  if (OPENS.test(strip(segment.words))) return 1;
  return CLOSES.test(segment.words[0] ?? '') ? -1 : 0;
};

// "done < list", "} <<EOF", "( ... ) <<< x": what feeds a whole group is written
// after it, so it is looked up before the group is read.
function redirected(segments) {
  const found = new Map();
  const open = [];
  segments.forEach((segment, i) => {
    const step = nesting(segment);
    if (step > 0) open.push(i);
    if (step >= 0 || !open.length) return;
    const opener = open.pop();
    const after = segment.words ? segment : segments[i + 1];
    if (!after?.words || !(segment.words || after.words.every((word) => word === '$()'))) return;
    const text = input({ redirects: after.redirects, heredoc: after.heredoc, piped: false });
    if (text !== undefined) found.set(opener, { text });
  });
  return found;
}

function run(segments, start, depth, line) {
  let cwds = start;
  // Folders that come back once an "&&" chain ends: the "cd" may not have run.
  let fallback = [];
  const stack = [];
  const scopes = [];
  // What a "|" reads from: the command or group just before it.
  let previous = null;
  let closed = null;
  const groups = [];
  const fedBy = redirected(segments);
  const feed = () => groups.at(-1)?.feed ?? null;
  const enter = (i, from) => groups.push({ feed: fedBy.get(i) ?? from, out: [] });
  const leave = () => {
    const out = groups.pop()?.out ?? [null];
    return { text: out.includes(null) ? null : out.filter(Boolean).join('\n') };
  };
  for (const [i, segment] of segments.entries()) {
    if (segment.brace) {
      if (segment.brace > 0) enter(i, segment.piped ? previous : feed());
      else {
        previous = leave();
        groups.at(-1)?.out.push(previous.text);
      }
      continue;
    }
    if (segment.open) {
      scopes.push([cwds, fallback]);
      enter(i, segment.piped ? previous : feed());
      continue;
    }
    if (segment.close) {
      [cwds, fallback] = scopes.pop();
      closed = leave();
      if (segment.substitution) closed = { text: null };
      continue;
    }
    const { words, redirects, before, after, heredoc } = segment;
    if (before !== '&&' && fallback.length) { cwds = union(cwds, fallback); fallback = []; }
    for (const redirect of redirects) if (redirect.op === '>') write(redirect.target, cwds);
    secrecy([...words, ...redirects.map((redirect) => redirect.target)], cwds);
    const upstream = before === '|' ? previous : feed();
    const step = nesting(segment);
    if (step > 0) enter(i, upstream);
    if (step < 0) {
      previous = leave();
      groups.at(-1)?.out.push(previous.text);
    } else if (words.length && words.every((word) => word === '$()') && closed) {
      // The placeholder that stands for a "( ... )".
      previous = closed;
      groups.at(-1)?.out.push(closed.text);
    } else if (words.length) {
      previous = segment;
      if (after !== '|') {
        const first = words.find((word) => !KEYWORDS.test(word)) ?? '';
        // A redirection may send anything anywhere ("2>&1", ">&2"): unreadable.
        const moved = redirects.some((redirect) => redirect.op === '>');
        groups.at(-1)?.out.push(SILENT.test(first) ? '' : moved ? null : written(segment));
      }
    }
    // Reading counts too when the line names a secret.
    if (words.some((word) => /\[(?:System\.)?IO\.\w+\]::/i.test(word)) && (SECRET_NAME.test(line) || /keychain\.json/i.test(line))) {
      throw new Blocked(REASONS.secret);
    }
    if (words.some((word) => DOTNET.test(word)) && (PROTECTED_NAME.test(line) || /work[\\/]|channel/i.test(line))) {
      throw new Blocked(protectedScript('This .NET call', line.match(PROTECTED_NAME)?.[0] ?? line.match(/work[\\/][^\\/"'\s]*|channel/i)[0]));
    }

    const at = words.findIndex((word) => !WRAPPERS.test(word.toLowerCase()));
    const name = at < 0 ? '' : base(words[at]);
    if (CD.test(name)) {
      const popping = /^(?:popd|pop-location)$/.test(name);
      const next = popping ? stack.pop() ?? [null] : destination(words.slice(at + 1), cwds);
      if (/^(?:pushd|push-location)$/.test(name)) stack.push(cwds);
      // In a pipeline "cd" runs on its own and changes nothing.
      if (before === '|' || after === '|') continue;
      const conditional = before === '||' || before === '&&' || at > 0;
      const certain = next.every(isFolder);
      if (conditional && before !== '&&') cwds = union(next, cwds);
      else {
        if (conditional || !certain) {
          if (after === '&&' || before === '&&') fallback = union(fallback, cwds);
          else { cwds = union(next, cwds); continue; }
        }
        cwds = next;
      }
      continue;
    }
    // "{ bash; } <<EOF": what feeds a group reaches the shells inside it.
    if (!words.length && SHELL_NAMED.test(line)) fromInput('the shell', cwds, { depth, redirects, heredoc, piped: false });
    const from = HEADERS.test(words[0] ?? '') ? null : upstream;
    command(words, cwds, { depth, line, cwds, words, redirects, upstream: from, after, piped: before === '|' || from !== null, heredoc });
  }
}

const COULD_CHANGE = /\b(?:rm|rmdir|rd|del|erase|ri|mi|mv|move|ren|rimraf|remove-item|move-item|rename-item|find|git\s+(?:rm|mv|clean))\b|approval\.json|policy\.yaml|actions\.lo(?:g|ck)|qa-input|work[\\/]|schedule|disconnect|connections\./i;

// Both readings are judged: bash and PowerShell disagree on "\" and "`".
function inspect(line, cwds, depth) {
  let read = false;
  for (const powershell of [false, true]) {
    let segments;
    try {
      ({ segments } = parse(line, powershell, { marks: true }));
    } catch (error) {
      if (error instanceof Unreadable) continue;
      throw error;
    }
    read = true;
    run(segments, cwds, depth, line);
  }
  if (!read && COULD_CHANGE.test(line)) {
    throw unknown('the command cannot be read (an unclosed quote or bracket, or a construct the guard does not know)');
  }
}

/** Why this command may not run, or null. */
export function pathReason(line, cwd, shell) {
  try {
    budget(8000);
    inspect(temporaries(line.replaceAll(LITERAL_DOLLAR, ''), cwd, shell), [cwd], 0);
    return null;
  } catch (error) {
    if (error instanceof Blocked || error instanceof RangeError) return error.message;
    throw error;
  } finally {
    budget(Infinity);
    forgetTemporaries();
  }
}
