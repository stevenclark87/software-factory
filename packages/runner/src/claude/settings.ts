import type { Profile } from '@factory/schema';

/**
 * Factory sandbox settings (S1 F10/F11/F12), separate from the target repo's interactive
 * `.claude/settings.json`. Passed with `--settings` next to `--setting-sources project`.
 * Only `permissions`: no hooks, env or MCP servers come from here.
 */
export interface ClaudeSettings {
  permissions: { allow: string[]; deny: string[]; defaultMode: 'default'; disableBypassPermissionsMode: 'disable' };
}

/** Denied whatever the profile says: secrets files and raw network tools (design doc, Sandbox policy). */
export const BASELINE_DENY = ['Read(./.env)', 'Read(**/.env)', 'Bash(curl *)'];

const unique = (xs: string[]): string[] => [...new Set(xs)];

export function buildClaudeSettings(profile: Profile, skillDenyRules: string[], extraAllow: string[] = []): ClaudeSettings {
  return {
    permissions: {
      allow: unique([...profile.tools.allow, ...extraAllow]),
      deny: unique([...BASELINE_DENY, ...profile.tools.deny, ...skillDenyRules]),
      defaultMode: 'default',
      disableBypassPermissionsMode: 'disable',
    },
  };
}
