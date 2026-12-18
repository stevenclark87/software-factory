import { describe, expect, it } from 'vitest';
import { buildExecCommand } from '../src/localDockerRunner.js';
import { buildSandboxEnv, DUMMY_OAUTH_TOKEN } from '../src/sandboxEnv.js';

describe('buildSandboxEnv', () => {
  it('points at the proxy, carries only the dummy token, and merges profile env', () => {
    const env = buildSandboxEnv('factory-x-proxy', { COACH_STACK_MEMORY_RUN: '1' });
    expect(env).toEqual({
      COACH_STACK_MEMORY_RUN: '1',
      ANTHROPIC_BASE_URL: 'http://factory-x-proxy:8080',
      CLAUDE_CODE_OAUTH_TOKEN: DUMMY_OAUTH_TOKEN,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
  });
  it('does not let profile env override the endpoint or the credential', () => {
    const env = buildSandboxEnv('p', {
      ANTHROPIC_BASE_URL: 'http://evil',
      CLAUDE_CODE_OAUTH_TOKEN: 'real',
    });
    expect(env.ANTHROPIC_BASE_URL).toBe('http://p:8080');
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe(DUMMY_OAUTH_TOKEN);
  });
  it('never contains a real token value, and has no git identity or API key', () => {
    const fakeTokenFileContent = 'sk-ant-oat01-FAKE-TOKEN-CONTENT-0123456789abcdef\n';
    const env = buildSandboxEnv('p', { A: 'b' });
    expect(JSON.stringify(env)).not.toContain(fakeTokenFileContent.trim());
    expect(Object.keys(env).filter((k) => /API_KEY|GIT_|GITHUB|AWS_/.test(k))).toEqual([]);
  });
});

describe('buildExecCommand', () => {
  it('quotes argv', () => {
    expect(buildExecCommand(['echo', "it's $HOME"])).toBe(`'echo' 'it'\\''s $HOME'`);
  });
  it('adds timeout and env prefixes', () => {
    expect(buildExecCommand(['ls'], { timeoutMs: 1500, env: { A: 'b c' } })).toBe(
      `timeout -k 5 2s env 'A=b c' 'ls'`,
    );
  });
  it('rejects bad env names and empty commands', () => {
    expect(() => buildExecCommand(['ls'], { env: { 'A;B': '1' } })).toThrow();
    expect(() => buildExecCommand([])).toThrow();
  });
});
