// Frozen copy of this guard as main had it after #13, for the regression table. Not installed.
// Neutral hook contract, independent of any tool:
//   stdin:  { "event": "pre-shell" | "pre-read" | "pre-write" | "post-write", "agent"?: string,
//             "cwd": string, "command"?: string, "paths"?: string[], "content"?: string, "deletes"?: boolean }
//   stdout: { "decision": "allow" | "warn" | "block", "reason"?: string }
//   exit:   2 when blocking (reason also on stderr), 0 otherwise.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ALLOW = { decision: 'allow' };
// Regex source for "this word is being run", not merely mentioned.
export const COMMAND = '(?:^|[;&|\\n({`]\\s*|\\b(?:sudo|nohup|exec|xargs|call|npx)\\s+|-exec\\s+)';
export const block = (reason) => ({ decision: 'block', reason });
export const warn = (reason) => ({ decision: 'warn', reason });

export async function readStdin() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text.trim() ? JSON.parse(text) : {};
}

/** Lets a hook module also run on its own as `node hooks/<name>.mjs`. */
export async function runIfMain(moduleUrl, check) {
  if (!process.argv[1] || !existsSync(process.argv[1]) || realpathSync(process.argv[1]) !== realpathSync(fileURLToPath(moduleUrl))) return;
  const result = check(await readStdin());
  process.stdout.write(JSON.stringify(result));
  if (result.decision === 'block') {
    process.stderr.write(result.reason);
    process.exitCode = 2;
  }
}
