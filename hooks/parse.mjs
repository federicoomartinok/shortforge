// Splits a command line into words, as bash or PowerShell would. Shared by the
// send guard (plain word lists) and the path guard, which asks for "marks": one
// object per command with its redirections, separators and subshell scopes.

export const LITERAL_DOLLAR = '';
export class Unreadable extends Error {}

// Segments of tokens, as bash or PowerShell would split them: the two disagree
// on backslash and backtick, so each line is read both ways. What a substitution
// or parentheses hold becomes segments of its own, and the outer command keeps
// its remaining arguments.
export function parse(text, powershell, { marks = false } = {}) {
  const found = [];
  let i = 0;
  let substitutions = 0;

  const inner = (close, depth, opening, substitution = false) => {
    if (depth > 6) throw new Unreadable('nested too deeply');
    substitutions += 1;
    if (marks) found.push({ open: true, piped: opening === '|' });
    read(close, depth + 1, opening);
    if (marks) found.push({ close: true, substitution });
    return '$()';
  };

  // Reads commands up to the closing character (null for the end of the line).
  function read(close, depth, opening = '') {
    let tokens = [];
    let token = '';
    let started = false;
    let braces = 0;
    let groups = 0;
    // Open "case" blocks, where a lone ")" ends a pattern.
    let cases = 0;
    const heredocs = [];
    const add = (value) => { token += value; started = true; };
    let redirects = [];
    let redirect = null;
    let before = opening;
    const finish = () => {
      if (!started) return;
      if (redirect) redirects.push({ op: redirect, target: token });
      else {
        if (marks && token === 'case' && tokens.every((word) => /^(?:do|then|else)$/.test(word))) cases += 1;
        if (marks && token === 'esac' && cases) cases -= 1;
        tokens.push(token);
      }
      redirect = null;
      token = '';
      started = false;
    };
    // "operator" is what stands between this command and the next one.
    const split = (operator = ';') => {
      finish();
      if (!marks) {
        if (tokens.length) found.push(tokens);
      } else if (tokens.length || redirects.length) {
        const entry = { words: tokens, redirects, before, after: operator };
        found.push(entry);
        for (const heredoc of heredocs) heredoc.owner ??= entry;
        before = operator;
      } else if (operator !== ';' && before !== '|') before = operator;
      tokens = [];
      redirects = [];
    };

    for (; i < text.length; i += 1) {
      const c = text[i];
      const next = text[i + 1];
      if (c === ')' && cases) { split(); continue; }
      if (c === close && !(close === '}' && braces)) { split(); return; }
      if ((c === '\\' && !powershell) || (c === '`' && powershell)) {
        if (next === undefined) throw new Unreadable('ends in an escape');
        i += 1;
        if (next === '\r' && text[i + 1] === '\n') i += 1;
        else if (next !== '\n') add(next);
      } else if (c === '\\' && (next === '\n' || next === '\r')) finish();
      else if (c === '@' && powershell && (next === '"' || next === "'") && /^\r?\n/.test(text.slice(i + 2))) {
        const stop = text.indexOf(`\n${next}@`, i + 2);
        if (stop < 0) throw new Unreadable('unterminated here-string');
        add(literal(text.slice(i + 2, stop)));
        i = stop + 2;
      } else if (c === "'") {
        const stop = text.indexOf("'", i + 1);
        if (stop < 0) throw new Unreadable('unterminated quote');
        add(literal(text.slice(i + 1, stop)));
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
        // "| ( bash )" reads the pipe too.
        add(inner(')', depth, tokens.length || started ? '' : before, token.endsWith('$')));
      } else if (c === ')') throw new Unreadable('unbalanced parenthesis');
      else if (c === '`') {
        i += 1;
        add(inner('`', depth, undefined, true));
      } else if (c === '@' && next === '{') {
        braces += 1;
        add('@{');
        i += 1;
      } else if (c === '{' && !started && !(marks && !powershell && /[^\s]/.test(next ?? ' '))) { groups += 1; split(); if (marks) found.push({ brace: 1, piped: before === '|' }); } else if (c === '}' && braces) { braces -= 1; add(c); } else if (c === '}' && (groups || !started)) { groups -= 1; split(); if (marks) found.push({ brace: -1 }); }
      else if (marks && (c === '>' || (c === '<' && !(next === '<' && text[i + 2] !== '<')))) {
        // "2>", "*>" and "&>" belong to the operator, not to the words.
        if (/^(?:\d|\*|&)$/.test(token)) { token = ''; started = false; } else finish();
        while (text[i + 1] === c || (c === '>' && text[i + 1] === '|')) i += 1;
        const duplicate = text.slice(i + 1).match(/^&(?:\d|-)/);
        if (duplicate) i += duplicate[0].length;
        else {
          if (text[i + 1] === '&') i += 1;
          redirect = text.slice(i - 2, i + 1) === '<<<' ? '<<<' : c;
        }
      } else if (marks && c === '&' && next === '>') add(c);
      else if (!marks && (c === '>' || c === '<') && next === '&') { add(c + next); i += 1; } else if (!marks && c === '&' && next === '>') add(c);
      else if (c === '<' && next === '<' && (marks || !powershell) && text[i + 2] !== '<' && text[i - 1] !== '<') {
        const word = text.slice(i).match(marks ? /^<<-?[ \t]*\\?(['"]?)([\w-]+)\1/ : /^<<-?[ \t]*(['"]?)([\w-]+)\1/);
        if (!word) throw new Unreadable('unknown here-document');
        heredocs.push({ word: word[2] });
        i += word[0].length - 1;
      } else if (c === '\n' && heredocs.length) {
        split();
        // The body is data: skip it. The floor still sees plain commands in it.
        for (const { word, owner } of heredocs.splice(0)) {
          const body = text.slice(i + 1).match(new RegExp(`(?:^|\\n)[ \\t]*${word}[ \\t]*(?=\\r?\\n|$)`));
          if (!body) throw new Unreadable('unterminated here-document');
          const content = text.slice(i + 1, i + 1 + body.index);
          if (owner) owner.heredoc = content;
          else if (marks) found.push({ words: [], redirects: [], before: '', after: ';', heredoc: content });
          i += body.index + body[0].length;
        }
      } else if (braces && /[;\n]/.test(c)) finish();
      else if (/[;&|\n]/.test(c)) {
        if ((c === '&' || c === '|') && next === c) { split(c + c); i += 1; } else split(c === '|' ? '|' : ';');
      }
      else if (/\s/.test(c)) finish();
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

  // Marks mode keeps a quoted "$" apart from a variable.
  function literal(value) {
    return marks ? value.replaceAll('$', LITERAL_DOLLAR) : value;
  }

  read(null, 0);
  return { segments: found, substitutions };
}
