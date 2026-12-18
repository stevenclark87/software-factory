import type { Profile } from '@factory/schema';

export interface ClaudeSettings {
  permissions: { allow: string[]; deny: string[]; defaultMode: 'default'; disableBypassPermissionsMode: 'disable' };
}

export function buildClaudeSettings(_profile: Profile, _skillDenyRules: string[]): ClaudeSettings {
  throw new Error('not implemented');
}
