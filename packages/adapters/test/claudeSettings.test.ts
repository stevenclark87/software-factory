import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { skillDenies, validateProfile, type Profile } from '@factory/schema';
import { describe, expect, it } from 'vitest';
import { buildClaudeSettings } from '../src/claude/settings.js';

const webPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../config/profiles/web.json');
const web = (() => {
  const r = validateProfile(JSON.parse(readFileSync(webPath, 'utf8')));
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.value;
})();

const committed = [...web.skills, 'grill-with-docs', 'triage', 'wayfinder', 'setup-matt-pocock-skills', 'to-spec'];
const denies = (p: Profile) => {
  const r = skillDenies(committed, p.skills);
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.value;
};

describe('buildClaudeSettings', () => {
  const s = buildClaudeSettings(web, denies(web));

  it('carries the profile allow list, then any generated allow rules', () => {
    expect(s.permissions.allow).toEqual(web.tools.allow);
    const extra = buildClaudeSettings(web, [], ['Read(//mnt/factory-inputs/**)', web.tools.allow[0]!]);
    expect(extra.permissions.allow).toEqual([...web.tools.allow, 'Read(//mnt/factory-inputs/**)']);
  });

  it('carries the profile deny list plus a Skill deny for every committed skill outside the profile', () => {
    for (const d of web.tools.deny) expect(s.permissions.deny).toContain(d);
    for (const hitl of ['grill-with-docs', 'triage', 'wayfinder', 'setup-matt-pocock-skills', 'to-spec'])
      expect(s.permissions.deny).toContain(`Skill(${hitl})`);
  });

  it('never denies a skill the profile lists', () => {
    for (const k of web.skills) expect(s.permissions.deny).not.toContain(`Skill(${k})`);
  });

  it('always denies .env reads and curl, even when the profile forgets to', () => {
    const bare = buildClaudeSettings({ ...web, tools: { allow: [], deny: [] } }, []);
    expect(bare.permissions.deny).toEqual(expect.arrayContaining(['Read(./.env)', 'Read(**/.env)', 'Bash(curl *)']));
  });

  it('has no duplicate rules', () => {
    const again = buildClaudeSettings({ ...web, tools: { ...web.tools, deny: [...web.tools.deny, 'Bash(curl *)'] } }, []);
    expect(new Set(again.permissions.deny).size).toBe(again.permissions.deny.length);
  });

  it('uses the default permission mode and disables bypass mode', () => {
    expect(s.permissions.defaultMode).toBe('default');
    expect(s.permissions.disableBypassPermissionsMode).toBe('disable');
    const text = JSON.stringify(s);
    expect(text).not.toMatch(/bypassPermissions|dangerously|acceptEdits/);
  });

  it('serializes to the shape Claude Code reads (permissions only, no hooks, env or mcp)', () => {
    expect(Object.keys(s)).toEqual(['permissions']);
  });
});
