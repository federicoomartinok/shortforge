// channel/policy.yaml. Missing means "approve"; invalid stops everything.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { loadValidators } from './schemas.mjs';

/** Returns (network, action) -> "approve" | "auto". */
export function loadPolicy(root, validators = loadValidators()) {
  const file = join(root, 'channel', 'policy.yaml');
  let data = {};
  if (existsSync(file)) {
    try {
      data = parse(readFileSync(file, 'utf8')) ?? {};
    } catch (error) {
      throw new Error(`channel/policy.yaml: ${error.message.split('\n')[0]}`);
    }
    if (!validators.policy(data)) {
      const problems = validators.policy.errors.map((e) => `${e.instancePath || '/'} ${e.message}${e.params.additionalProperty ? ` "${e.params.additionalProperty}"` : ''}`);
      throw new Error(`channel/policy.yaml: ${problems.join('; ')}`);
    }
  }
  return (network, action) => data.networks?.[network]?.[action] ?? 'approve';
}
