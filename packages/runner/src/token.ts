import fs from 'node:fs';
import path from 'node:path';

export const TOKEN_FILE_REL = path.join('secrets', 'claude-oauth-token');

/** Token path comes from factory config, never from a job. */
export const tokenPathFor = (factoryHome: string): string => path.join(factoryHome, TOKEN_FILE_REL);

/**
 * Host-side checks before the token is read: mode 0600, outside the clone, non-empty. Returns the real path.
 * Error messages never include file content.
 */
export function checkToken(tokenFile: string, clone: string): string {
  const p = fs.realpathSync(path.resolve(tokenFile));
  const st = fs.statSync(p);
  if (!st.isFile()) throw new Error('token path must be a regular file');
  if ((st.mode & 0o777) !== 0o600) throw new Error('token file mode must be 0600');
  const c = fs.realpathSync(path.resolve(clone));
  if (p === c || p.startsWith(c + path.sep)) throw new Error('token file must not be inside the clone');
  if (st.size === 0) throw new Error('token file is empty');
  return p;
}
