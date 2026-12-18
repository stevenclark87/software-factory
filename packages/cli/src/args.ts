export interface ImageBuildArgs {
  command: 'image build';
  repo: string;
  ref: string;
  rebuild: boolean;
}

export const DEFAULT_REF = 'factory-pilot';

export const USAGE = 'usage: factory image build --repo <clone path> [--ref <ref>] [--rebuild]';

export function parseArgs(argv: string[]): ImageBuildArgs {
  const [group, sub, ...rest] = argv;
  if (group !== 'image' || sub !== 'build') throw new Error(`unknown command\n${USAGE}`);
  let repo: string | undefined;
  let ref = DEFAULT_REF;
  let rebuild = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const value = (flag: string): string => {
      const v = rest[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`);
      return v;
    };
    if (a === '--repo') repo = value(a);
    else if (a === '--ref') ref = value(a);
    else if (a === '--rebuild') rebuild = true;
    else throw new Error(`unknown argument: ${a}\n${USAGE}`);
  }
  if (!repo) throw new Error(`--repo is required\n${USAGE}`);
  return { command: 'image build', repo, ref, rebuild };
}
