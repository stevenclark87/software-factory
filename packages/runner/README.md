# @factory/runner

Sandbox image for the factory. PR 3 holds the image only; `ExecutionRunner` and `LocalDockerRunner` follow.

- `image/Dockerfile`: Node 20, git, CDK CLI 2.1111.0, Claude Code 2.1.311 (native installer, per-arch sha256), baked npm cache. Derived from the S1 spike rev 3.
- `imageTag(...)`: `factory/<repo>-node20:<rev>-<lock12>-<docker12>`; hashes the committed lockfile and the Dockerfile.
- `collectBuildContext({clone, ref})`: reads manifests at a commit via `git ls-tree`/`git show`, so working-tree edits never leak in.
- `buildImage(...)`: builds if the tag is missing (or `rebuild`), always runs the in-image checks, returns `{tag, imageId, commitSha, buildSeconds, sizeBytes, checks}`.

Docker test is opt-in: `FACTORY_HOME=<Software_Factory_Test>/factory FACTORY_DOCKER_TESTS=1 npm test` (clone is `$FACTORY_HOME/repos/coach-stack`).
