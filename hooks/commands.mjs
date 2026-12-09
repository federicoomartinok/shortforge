// Reads a shell command and decides by the paths it would delete, move, rename
// or write. What cannot be resolved is blocked. A guardrail only: a script or a
// program of one's own gets around it.
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname } from 'node:path';
import { LITERAL_DOLLAR, parse, Unreadable } from './parse.mjs';
import { budget, canonical, globRegExp, holdsSecrets, isSecret, PROTECTED_NAME, REASONS, removalReason, SECRET_NAME, targets, unquoted, Unresolved, walk, writeReason } from './paths.mjs';

const REMOVE = /^(?:rm|del|erase|rmdir|rd|remove-item|ri|unlink|shred|rimraf)$/;
const WINDOWS_STYLE = /^(?:del|erase|rmdir|rd|move|ren|rename|copy)$/;
const MOVE = /^(?:mv|move|move-item|mi)$/;
const RENAME = /^(?:ren|rename|rename-item|rni)$/;
const COPY = /^(?:cp|copy|copy-item|cpi|install|ln)$/;
const WRITE = /^(?:tee|tee-object|set-content|sc|add-content|ac|out-file|new-item|ni|clear-content|clc|touch|truncate|export-csv)$/;
const CD = /^(?:cd|chdir|pushd|popd|set-location|sl|push-location|pop-location)$/;
const SHELLS = /^(?:bash|sh|zsh|dash|pwsh|powershell|cmd)$/;
const EVALS = /^(?:eval|iex|invoke-expression)$/;
const RUNNERS = /^(?:docker|podman|kubectl|ssh|su|chroot|nsenter|lxc|vagrant)$/;
// Programs known to treat what they are fed as data. Any other is read as a shell.
const DATA = /^(?::|true|cat|tee|grep|egrep|fgrep|rg|sed|awk|jq|yq|git|gh|curl|wget|wc|sort|uniq|head|tail|tr|cut|diff|read|mapfile|readarray|base64|xxd|column|nl|rev|envsubst|echo|printf|less|more|set-content|add-content|out-file|tee-object|write-output|select-string|convertfrom-json)$/;
const STDIN = /^(?:-|\/dev\/stdin|\/dev\/fd\/0|\/proc\/self\/fd\/0)$/;
const OTHER_SHELLS = /^(?:su|fish|ksh|ash|csh|tcsh|parallel|\$\{?(?:shell|0)\}?)$/;
const CODE = /^(?:node|nodejs|tsx|ts-node|deno|bun|python[\d.]*|py|ruby|perl)$/;
// Commands that hold others, so a pipe into one feeds all of them.
const OPENS = /^(?:if|while|until|for|select|case)$/;
const CLOSES = /^(?:fi|done|esac)$/;
// Keywords that run nothing themselves.
const HEADERS = /^(?:fi|done|esac|for|select|case)$/;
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
const FILE_API = /(?:write|append|unlink|remove|rename|rm|rmdir|truncate)(?:File)?(?:Sync)?\s*\(|rmtree|::(?:Delete|Move|Replace|WriteAll\w*|AppendAll\w*|Create)\s*\(/i;
const SENSITIVE = /approval\.json|policy\.yaml|actions\.log|work[\\/][^\\/"'\s]+[\\/](?:out|qa-input)/i;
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
  const covered = (folder) => ['channel/policy.yaml', 'memory/actions.log'].some((file) => existsSync(`${folder}/${file}`))
    || (/\/channel$/i.test(folder) && existsSync(`${folder}/policy.yaml`))
    || (/\/memory$/i.test(folder) && existsSync(`${folder}/actions.log`));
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

// What a command pipes on, when it is written out in the line itself.
function written({ words, heredoc }) {
  const name = base(words[0] ?? '');
  if (heredoc !== undefined) return name === 'cat' && words.length === 1 ? heredoc : null;
  if (/^(?:echo|printf|write-output)$/.test(name)) return words.slice(1).filter((word) => !/^-[neE]+$/.test(word)).join(' ').replaceAll('\\n', '\n');
  // In PowerShell a quoted string on its own is passed along.
  return words.length === 1 && /\s/.test(words[0]) ? words[0] : null;
}

// The text a command is fed on standard input: a string, null when it cannot be
// read, or undefined when nothing is fed.
function input(context) {
  const here = context.redirects.find((redirect) => redirect.op === '<<<');
  if (here) return here.target;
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

// node, python and the like cannot be followed: code they are fed is refused
// when it cannot be read, or could change files or run programs.
function code(name, args, context) {
  let operand;
  let given = false;
  for (let i = 0; i < args.length && operand === undefined; i += 1) {
    if (/^(?:-e|-p|-pe|-c|-m|--eval|--print)(?:=|$)/.test(args[i])) given = true;
    if (/^(?:-W|-X|-r|-C|--require|--import|--input-type|--loader|--experimental-loader|--conditions|--env-file|--title)$/.test(args[i])) i += 1;
    else if (!args[i].startsWith('-') || args[i] === '-') operand = args[i];
  }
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

// GNU sed runs commands: "e", "e command" and the "e" flag of "s".
const ADDRESS = String.raw`(?:(?:\d+|\$|\/(?:\\.|[^/\\])*\/)(?:,[+~]?(?:\d+|\$|\/(?:\\.|[^/\\])*\/))?)?[ \t]*!?[ \t]*`;
const SED_RUNS = new RegExp(String.raw`(?:^|[;{}\n])[ \t]*${ADDRESS}e(?:[ \t]+([^\n]*)|(?=[ \t]*(?:[;}\n]|$)))`);
const SED_FLAG = new RegExp(String.raw`(?:^|[;{}\n])[ \t]*${ADDRESS}s([^\w\s\\])(?:\\.|(?!\1)[^\\])*\1(?:\\.|(?!\1)[^\\])*\1[gpiImM0-9]*e`);

// Returns true when what sed or awk is fed gets run as commands.
function runsItsInput(name, args, cwds, context) {
  if (/^(?:g|m|n)?awk$/.test(name)) return args.some((arg) => /\bsystem[ \t]*\(|\|[ \t]*"(?:\/bin\/)?(?:ba|z)?sh"/.test(arg));
  if (name !== 'sed' && name !== 'gsed') return false;
  const given = args.flatMap((arg, i) => {
    const attached = arg.match(/^(?:--expression=|-[a-zA-Z]*e(?=.))(.*)$/s);
    if (attached) return [attached[1]];
    return /^(?:-[a-zA-Z]*e|--expression)$/.test(arg) ? [args[i + 1] ?? ''] : [];
  });
  const scripts = given.length ? given : args.filter((arg) => !arg.startsWith('-')).slice(0, 1);
  let runs = false;
  for (const text of scripts.map(unquoted)) {
    if (SED_FLAG.test(text)) throw unknown('"sed" runs a command it builds while reading');
    const found = text.match(SED_RUNS);
    if (!found) continue;
    if (found[1]) script(found[1], cwds, context);
    else runs = true;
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

// Programs that take a whole folder along, secrets included, without naming them.
const ARCHIVERS = /^(?:tar|zip|7z|compress-archive|rg)$/;
const COPIES_FOLDERS = /^(?:rsync|scp|robocopy|xcopy)$/;

function sweeping(name, args, cwds, piped) {
  const flagged = (pattern) => args.some((arg) => pattern.test(arg));
  const copies = COPIES_FOLDERS.test(name) || (COPY.test(name) && flagged(/^-[a-zA-Z]*[rRa]|^--(?:recursive|archive)$|^-rec/i));
  const searches = name === 'grep' && flagged(/^-[a-zA-Z]*[rR]|^--(?:dereference-)?recursive$/);
  const lists = /^(?:ls|dir|gci|get-childitem)$/.test(name) && piped && flagged(/^-[a-zA-Z]*R|^-rec|^\/s$/i);
  const finds = name === 'find' && (piped || flagged(/^-(?:exec|execdir|ok|okdir|fprint\w*)$/));
  if (!copies && !searches && !lists && !finds && !ARCHIVERS.test(name)) return;
  // "-t dir" names where a copy goes, so every other word is taken.
  const into = copies ? args.findIndex((arg) => /^-[a-zA-Z]*t$|^--target-directory$/.test(arg)) : -1;
  const targeted = into >= 0 || (copies && flagged(/^--target-directory=/));
  const words = args.filter((arg, at) => !arg.startsWith('-') && !/^\/[a-z](?::\w*)?$/i.test(arg) && !(into >= 0 && at === into + 1));
  // "--directory=x" and "-Cx" name a folder too.
  if (!copies) words.push(...args.flatMap((arg) => arg.match(/^(?:--(?!exclude)[\w-]+=|-C(?=.))(.+)$/)?.slice(1) ?? []));
  // The last word of a copy is where it goes, not what is taken.
  if (copies && !targeted && words.length > 1) {
    if (/^(?:robocopy|xcopy)$/.test(name)) words.splice(1);
    else words.pop();
  }
  // A search with no folder, only a pattern, looks where it stands.
  if ((searches || name === 'rg') && words.length < 2) words.push('.');
  if (lists && !words.length) words.push('.');
  for (const word of words) {
    let paths;
    try {
      paths = targets(word, cwds);
    } catch (error) {
      if (error instanceof RangeError) throw new Blocked(error.message);
      if (error instanceof Unresolved) continue;
      throw error;
    }
    if (paths.some((path) => holdsSecrets(canonical(path)))) throw new Blocked(REASONS.secret);
  }
}

// ShortForge's own commands that are the human's: "schedule run" publishes what
// is due, and "connect" and "disconnect" grant or destroy a connection.
// Asking for a publication ("schedule <id> --at") only writes a pending entry.
function shortforge(args, fed) {
  const words = [];
  for (let i = 0; i < args.length; i += 1) {
    if (!args[i].startsWith('-')) words.push(unquoted(args[i]));
    else if (/^--(?:dir|id|platforms?|provider|by|at|network|allow|date|video|since|until|days|scenario|tts|tool)$/i.test(args[i])) i += 1;
  }
  const [verb = '', sub] = words;
  if (/^(?:connect|disconnect)$/i.test(verb)) throw new Blocked(`Only the human runs "shortforge ${verb.toLowerCase()}".`);
  const hidden = /[$*?`]/.test(verb) || (/^schedule$/i.test(verb) && (sub === undefined ? fed : /[$*?`]/.test(sub)));
  if (hidden) throw unknown('the shortforge subcommand is not written out');
  if (/^schedule$/i.test(verb) && /^run$/i.test(sub ?? '')) {
    throw new Blocked('Only the human runs "shortforge schedule run": it publishes what is due.');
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
    if (wrapped) fromInput(wrapped, cwds, context);
    return;
  }
  const name = words[i] === '.' ? '.' : base(words[i]);
  const args = words.slice(i + 1);
  if (/^shortforge(?:@[\w.-]+)?$/.test(name)) shortforge(args, fed || context.piped);
  else if (/^(?:index\.mjs)$/.test(name)) shortforge(args, fed || context.piped);
  else if (/^(?:node|nodejs|tsx|ts-node|bun|deno)$/.test(name)) {
    const entry = args.findIndex((arg) => /(?:^|[\\/])(?:index\.mjs|shortforge)$/i.test(arg));
    if (entry >= 0) shortforge(args.slice(entry + 1), fed || context.piped);
    if (args.some((arg) => /\brunDue\b|lib[\\/](?:schedule|connect)\.mjs|social[\\/]store\.mjs/.test(arg) && /import|require/.test(arg))) {
      throw new Blocked('Publishing and connections are the human\'s: do not call them from a script.');
    }
  }

  sweeping(name, args, cwds, context.after === '|');
  // The file names would arrive on standard input.
  if (fed && (REMOVE.test(name) || MOVE.test(name) || RENAME.test(name))) throw unknown(`"xargs ${name}" takes its targets from a pipe`);
  if (REMOVE.test(name)) removing(name, args, cwds, context.piped);
  else if (MOVE.test(name) || RENAME.test(name)) moving(name, args, cwds, context.piped);
  else if (COPY.test(name)) copying(name, args, cwds);
  else if (WRITE.test(name)) writing(name, args, cwds);
  else if ((name === 'sed' || name === 'perl') && args.some((arg) => /^-[a-zA-Z]*i|^--in-place/.test(arg))) for (const arg of args) { if (!arg.startsWith('-')) write(arg, cwds); }
  else if (name === 'dd') for (const arg of args) { if (arg.startsWith('of=')) write(arg.slice(3), cwds); }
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
  if ((CODE.test(name) || /^(?:pwsh|powershell)$/.test(name)) && args.some((arg) => FILE_API.test(arg) && SENSITIVE.test(arg))) {
    throw new Blocked('This script writes or removes a protected file.');
  }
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

function run(segments, start, depth, line) {
  let cwds = start;
  // Folders that come back once an "&&" chain ends: the "cd" may not have run.
  let fallback = [];
  const stack = [];
  const scopes = [];
  let previous = null;
  // The commands a pipe feeds: set at a compound command, kept until it ends.
  const feeds = [];
  for (const segment of segments) {
    if (segment.brace) {
      if (segment.brace > 0) feeds.push(segment.piped ? previous : feeds.at(-1) ?? null);
      else feeds.pop();
      continue;
    }
    if (segment.open) { scopes.push([cwds, fallback]); continue; }
    if (segment.close) { [cwds, fallback] = scopes.pop(); continue; }
    const { words, redirects, before, after, heredoc } = segment;
    if (before !== '&&' && fallback.length) { cwds = union(cwds, fallback); fallback = []; }
    for (const redirect of redirects) if (redirect.op === '>') write(redirect.target, cwds);
    secrecy([...words, ...redirects.map((redirect) => redirect.target)], cwds);
    const upstream = before === '|' ? previous : feeds.at(-1) ?? null;
    if (OPENS.test(words[0] ?? '')) feeds.push(upstream);
    else if (CLOSES.test(words[0] ?? '')) feeds.pop();
    // Keywords pass the pipe on; they are not what feeds the next command.
    if (!feeds.length || before === '|') previous = segment;
    // Reading counts too when the line names a secret.
    if (words.some((word) => /\[(?:System\.)?IO\.\w+\]::/i.test(word)) && (SECRET_NAME.test(line) || /keychain\.json/i.test(line))) {
      throw new Blocked(REASONS.secret);
    }
    if (words.some((word) => DOTNET.test(word)) && (PROTECTED_NAME.test(line) || /work[\\/]|channel/i.test(line))) {
      throw new Blocked('This .NET call writes or removes a protected file.');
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
    const feed = HEADERS.test(words[0] ?? '') ? null : upstream;
    command(words, cwds, { depth, line, cwds, words, redirects, upstream: feed, after, piped: before === '|' || feed !== null, heredoc });
  }
}

const COULD_CHANGE = /\b(?:rm|rmdir|rd|del|erase|ri|mi|mv|move|ren|rimraf|remove-item|move-item|rename-item|find|git\s+(?:rm|mv|clean))\b|approval\.json|policy\.yaml|actions\.log|qa-input|work[\\/]|schedule|disconnect|connections\./i;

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
export function pathReason(line, cwd) {
  try {
    budget(8000);
    inspect(line.replaceAll(LITERAL_DOLLAR, ''), [cwd], 0);
    return null;
  } catch (error) {
    if (error instanceof Blocked || error instanceof RangeError) return error.message;
    throw error;
  } finally {
    budget(Infinity);
  }
}
