// OpenCode guard. `sync` writes .opencode/plugins/shortforge.js, which re-exports
// this. One object serves both plugin APIs: setup() is V2, server() is V1.
//   https://opencode.ai/docs/build/plugins/server
//   https://opencode.ai/docs/build/plugins/migrate-v1
//   https://github.com/anomalyco/opencode/blob/v1.19.6/packages/plugin/src/index.ts
import { evaluate, toNeutral } from './run.mjs';

const SHELL = ['bash', 'shell'];
const READS = ['read', 'grep', 'glob'];
const PATCHES = ['apply_patch', 'patch'];

// Returns the decision for one tool call. V1 and V2 name some things differently.
function judge(phase, tool, args, cwd, agent) {
  if (![...SHELL, ...READS, ...PATCHES, 'edit', 'write'].includes(tool)) return { decision: 'allow' };
  const file = args.filePath ?? (READS.includes(tool) && tool !== 'read' ? undefined : args.path);
  const tool_input = {
    command: args.command,
    dir_path: args.workdir,
    file_path: file,
    path: args.path,
    pattern: args.pattern,
    patch: args.patchText,
  };
  const needed = SHELL.includes(tool) ? args.command : PATCHES.includes(tool) ? args.patchText : READS.includes(tool) || file;
  // A guard that cannot read the call must not pass it silently.
  if (!needed) return { decision: 'block', reason: `shortforge: nothing to check in the ${tool} call` };
  return evaluate(toNeutral({ tool_name: tool, tool_input, cwd, agent_type: agent }, phase));
}

const stop = ({ decision, reason }) => {
  if (decision === 'block') throw new Error(reason);
};

export default {
  id: 'shortforge.guard',

  async setup(ctx) {
    await ctx.tool.hook('execute.before', (event) => {
      stop(judge('pre', event.tool, event.input ?? {}, ctx.location.directory, event.agent));
    });
  },

  async server({ directory }) {
    // V1 tool hooks do not name the agent, so remember it per session.
    const agents = new Map();
    return {
      'chat.message': async (input, output) => {
        agents.set(input.sessionID, output?.message?.agent ?? input.agent);
      },
      'chat.params': async (input) => {
        agents.set(input.sessionID, input.agent?.name ?? input.agent);
      },
      'tool.execute.before': async (input, output) => {
        stop(judge('pre', input.tool, output.args ?? {}, directory, agents.get(input.sessionID)));
      },
      'tool.execute.after': async (input, output) => {
        const result = judge('post', input.tool, input.args ?? {}, directory);
        if (result.decision === 'warn') output.output = `${output.output}\n${result.reason}`;
      },
    };
  },
};
