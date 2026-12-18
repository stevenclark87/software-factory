export interface ImageTagInput {
  repoName: string;
  imageRev: string;
  lockfileSha256: string;
  dockerfileSha256: string;
}

/** `factory/<repo>-node20:<rev>-<lock12>-<docker12>`. Both hashes are of committed content. */
export function imageTag(input: ImageTagInput): string {
  const { repoName, imageRev, lockfileSha256, dockerfileSha256 } = input;
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(repoName)) throw new Error(`invalid repoName: ${repoName}`);
  if (!/^[A-Za-z0-9_.]+$/.test(imageRev)) throw new Error(`invalid imageRev: ${imageRev}`);
  for (const h of [lockfileSha256, dockerfileSha256]) {
    if (!/^[0-9a-f]{12,64}$/.test(h)) throw new Error(`invalid sha256: ${h}`);
  }
  return `factory/${repoName}-node20:${imageRev}-${lockfileSha256.slice(0, 12)}-${dockerfileSha256.slice(0, 12)}`;
}
