/** The dummy OAuth value the sandbox sees. The real token lives only in the proxy container (ADR 0004). */
export const DUMMY_OAUTH_TOKEN = 'dummy-factory-oauth-not-a-credential';
export const PROXY_PORT = 8080;

export const proxyUrl = (proxyContainer: string): string => `http://${proxyContainer}:${PROXY_PORT}`;

/**
 * Environment for the sandbox container. `profile.env` is merged first and the factory-controlled keys win,
 * so a profile cannot repoint the model endpoint or inject a credential. There is no git identity here: the
 * worker commits (PR 6).
 */
export function buildSandboxEnv(proxyContainer: string, profileEnv: Record<string, string>): Record<string, string> {
  return {
    ...profileEnv,
    ANTHROPIC_BASE_URL: proxyUrl(proxyContainer),
    CLAUDE_CODE_OAUTH_TOKEN: DUMMY_OAUTH_TOKEN,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
}
