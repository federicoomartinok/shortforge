import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendReason } from '../hooks/send-guard.mjs';
import { evaluate, toNeutral } from '../hooks/run.mjs';

const U = 'https://graph.facebook.com/1/feed';
const Y = 'https://youtube.googleapis.com/youtube/v3/comments';

// A frozen copy of the matcher this guard replaced. Nothing it blocked may pass.
const COMMAND = '(?:^|[;&|\\n({`]\\s*|\\b(?:sudo|nohup|exec|xargs|call|npx)\\s+|-exec\\s+)';
const SHELL_SEND = new RegExp(`${COMMAND}(?:node\\s+["']?[^\\s"';&|]*index\\.mjs["']?|["']?[^\\s"';&|]*shortforge(?:\\.cmd)?["']?)\\s+(?:publish|reply|send|(?:comments|replies)\\s+(?:send|reply|post|publish|delete|hide|approve))\\b`, 'i');
const PLATFORM_API = /(?:youtube\.googleapis\.com|googleapis\.com\/(?:upload\/)?youtube|graph\.(?:facebook|instagram)\.com|open\.tiktokapis\.com)/i;
const HTTP_CLIENT = new RegExp(`${COMMAND}(?:curl|wget|http|https|Invoke-RestMethod|Invoke-WebRequest|irm|iwr)(?:\\.exe)?\\s`, 'i');
const SENDS = [
  /\s(?:-[a-zA-Z]*[dFT](?=[\s"'@{=]|$)|--(?:data|form|json|upload-file|post-data|post-file)[\w-]*)/,
  /(?:-X\s*|--request[\s=]+|--method[\s=]+|-Method\s+)["']?(?:POST|PUT|PATCH|DELETE)\b/i,
  /\s-Body\b/i,
];
const oldBlocks = (c) => SHELL_SEND.test(c) || (HTTP_CLIENT.test(c) && PLATFORM_API.test(c) && SENDS.some((re) => re.test(c)));

// The two documented false-positive fixes. PowerShell's "-Method Get" ends in a
// d but is not curl's "-d":
const METHOD_GET = [`irm ${U} -Method Get`, `Invoke-WebRequest -Method Get ${Y}`, `iwr ${U} -Method HEAD`, `irm ${U} -Headers (Get-H) -Method Get`];
// and a single "curl -G" with data is a GET.
const FIXED = [
  `curl -G -d part=snippet ${Y}`,
  `curl -sG --data-urlencode part=snippet ${Y}`,
  `curl --get -d part=snippet ${Y}`,
];

// The same fix as the corpus spells it: one curl, nothing but "-G -d a=1".
const SINGLE_QUERY = /^(?:# don't repeat\n)?curl(?:\.exe)?(?: -G -d a=1 [^ ]+| [^ ]+(?: 2>&1| >out\.json| \\\n)? -G -d a=1)$/;
const documented = (c) => METHOD_GET.includes(c) || FIXED.includes(c) || (SINGLE_QUERY.test(c) && !c.includes('$('));

function corpus() {
  const clients = ['curl', 'curl.exe', 'wget', 'http', 'irm', 'iwr', 'Invoke-RestMethod', 'Invoke-WebRequest'];
  const urls = [U, Y, '"https://open.tiktokapis.com/v2/x"', `${U}/\${ID}`, `${U}?t=$(cat t)`, `${U}?a=1&b=2`, 'https://example.org/x'];
  const flags = ['-X POST', '-XDELETE', '--request=PUT', '--method PATCH', '-d a=1', '-sd a=1', '-F f=@x', '-T x', '--data-raw a', '--json @x',
    '--post-data=x', '-Method Post', '-Body $b', '-sX POST', '-sXPOST', '-Method:Delete', '-s', '-X GET', '-o out', '-D h', '-G -d a=1'];
  const before = ['', 'sudo ', '$r = ', 'echo a && ', "# don't repeat\n", 'cd x; ', '( ', 'R="$(', 'xargs '];
  const middle = ['', ' 2>&1', ' >out.json', ' -H (Get-H)', ' -H "A: $(cat t)"', ' \\\n'];
  const out = [];
  for (const client of clients) for (const url of urls) for (const flag of flags) {
    for (const mid of middle) out.push(`${client} ${url}${mid} ${flag}`);
    for (const pre of before) out.push(`${pre}${client} ${flag} ${url}${pre === 'R="$(' ? ')"' : pre === '( ' ? ' )' : ''}`);
  }
  for (const program of ['shortforge', 'npx shortforge', 'node cli/index.mjs']) {
    for (const words of ['publish a', 'reply a', 'send a', 'comments send', 'replies delete', 'comments triage x.csv', 'report']) {
      for (const pre of ['', 'echo a; ', '# it\'s\n']) for (const tail of ['', ' 2>&1', ' $(x)']) out.push(`${pre}${program} ${words}${tail}`);
    }
  }
  // Fed to node, sed or a compound command.
  for (const send of [`curl -X POST ${U}`, 'shortforge publish a']) {
    for (const feeder of ['node --input-type module', 'node /dev/fd/0', 'tsx', 'sed -n e', 'sed e', 'if true; then bash; fi', '{ true; bash; }']) {
      out.push(`${feeder} <<EOF\n${send}\nEOF`, `cat <<EOF | ${feeder}\n${send}\nEOF`);
    }
  }
  // Sends fed from inside a compound command, and searches with options.
  for (const send of [`curl -X POST ${U}`, 'shortforge publish a']) {
    out.push(
      `echo ls; for i in 1; do echo "${send}" | bash; done`, `echo ls; if true; then echo "${send}" | bash; fi`, `echo ls; { echo "${send}"; } | sh`,
      `case x in x) echo "${send}" | bash;; esac`, `rg -C2 x; ${send}`, `rsync -rt a b && ${send}`,
    );
  }
  // A send or a download inside a group with redirections.
  for (const redirect of ['2>/dev/null', '>&2', '2>&1', '</dev/null']) {
    for (const sink of ['bash', 'sh', 'pwsh', 'node']) {
      out.push(`(curl u ${redirect}) | ${sink}`, `{ curl -X POST ${U} ${redirect}; } | ${sink}`, `((shortforge publish a ${redirect})) | ${sink}`);
    }
  }
  return [...out, ...FIXED, ...METHOD_GET, ...MUST_BLOCK, ...MUST_ALLOW];
}

const MUST_BLOCK = [
  // The review's cases.
  'curl https://graph.facebook.com/${ID}/feed -d message=hi',
  `curl ${U}?t=$(cat t) -d m=hi`,
  `irm ${U} -Headers (Get-H) -Method Post`,
  `curl -s ${U} 2>&1 -X POST`,
  `# don't repeat\ncurl -X POST ${U}`,
  `R="$(curl -X POST ${U})"`,
  // The same constructs with forms the old pattern never caught.
  'curl https://graph.facebook.com/${ID}/feed -sXPOST',
  `curl ${U}?t=$(cat t) --request=post`,
  `irm ${U} -Headers (Get-H) -Method:Post`,
  `curl -s ${U} 2>&1 -sXPOST`,
  `curl -s ${U} &>log -sXPOST`,
  `# don't repeat\ncurl -sXPOST ${U}`,
  `R="$(curl -sXPOST ${U})"`,
  `R=\`curl -sXPOST ${U}\``,
  `echo "$(echo "$(curl -sXPOST ${U})")"`,
  `curl $(echo ${U}) -sXPOST`,
  `curl -X $M ${U}`,
  `irm ${U} -Method $m`,
  `irm ${U} -CustomMethod Post`,
  `$CURL -sXPOST ${U}`,
  `eval "curl -sXPOST ${U}"`,
  `iex 'irm ${U} -Method:Post'`,
  `{ curl -sXPOST ${U}; }`,
  `if ($x) {irm ${U} -Method:Post}`,
  `cat <<'EOF' > n.txt\ndon't\nEOF\ncurl -sXPOST ${U}`,
  `<# don't #>\nirm ${U} -Method:Post`,
  `cd "C:\\x\\"; irm ${U} -Method:Post`,
  `echo "a\`"b"; irm ${U} -Method:Post`,
  // Riding along with the excused read.
  `curl -G -d a=1 ${U} && curl -X POST ${U}`,
  `curl -G -d a=1 ${U} -X POST`,
  `curl -G -d "t=$(curl -sXPOST ${U})" ${Y}`,
];

const MUST_ALLOW = [
  'curl https://graph.facebook.com/${ID}/feed',
  `curl ${U}?t=$(cat t)`,
  `irm ${U} -Headers (Get-H) -Method Get`,
  `curl -s ${U} 2>&1 -X GET`,
  `# don't repeat\ncurl -s ${U}`,
  `R="$(curl -s ${U})"`,
  `R=\`curl -s ${U}\``,
  `curl -s ${U} 2>&1 | jq .`,
  `eval "curl -s ${U}"`,
  `{ curl -s ${U}; }`,
  `cat <<'EOF' > n.txt\ndon't\nEOF\ncurl -s ${U}`,
  // Ordinary work with quotes and brackets is not the guard's business.
  `git commit -m "$(cat <<'EOF'\nDon't (yet\nEOF\n)"`,
  "# don't stop\nnpm test",
  'case $x in a) echo 1;; esac',
  'cd "C:\\x\\"',
  'Write-Output "a`"b"',
  "node -e \"console.log('(')\"",
];

const UNREADABLE = [
  `curl -s ${U} -H "unterminated`,
  `curl -s ${U} -H 'unterminated`,
  `R="$(curl -s ${U}"`,
  `curl -s ${U}) `,
  'curl -s https://graph.facebook.com/${ID',
  `case $x in a) curl -s ${U};; esac`,
  'shortforge report "',
];

test('regression table: nothing the old matcher blocked is allowed now', () => {
  const commands = [...new Set(corpus())];
  const blocked = commands.filter(oldBlocks);
  const loosened = blocked.filter((c) => !sendReason(c) && !documented(c));
  const excused = blocked.filter((c) => !sendReason(c) && documented(c));
  console.log(`send guard regression table: ${commands.length} commands, ${blocked.length} blocked before, ${loosened.length} loosened, ${excused.length} allowed as documented false-positive fixes`);
  assert.deepEqual(loosened, []);
  assert.ok(commands.length > 5000 && blocked.length > 2000);
  for (const command of [...FIXED, ...METHOD_GET]) assert.ok(oldBlocks(command) && !sendReason(command), command);
});

test('review cases and their variants are blocked', () => {
  for (const command of MUST_BLOCK) assert.ok(sendReason(command), command);
});

test('the matching reads, and ordinary commands, are allowed', () => {
  for (const command of MUST_ALLOW) assert.equal(sendReason(command), null, command);
});

test('a line that could send and cannot be read is blocked, with the reason', () => {
  for (const command of UNREADABLE) assert.equal(sendReason(command), 'unreadable', command);
  const result = evaluate(toNeutral({ tool_name: 'Bash', tool_input: { command: UNREADABLE[0] }, cwd: process.cwd() }, 'pre'));
  assert.equal(result.decision, 'block');
  assert.match(result.reason, /cannot be read/);
});
