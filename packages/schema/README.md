# @factory/schema

TypeScript types and hand-written validators for profiles, ticket jobs and run keys.
JSON Schema generation is deferred to Phase 2; until then these validators are the contract.
Cost fields are named `costUsdApiEquivalent`: API-equivalent dollars, not billed spend.

Note: `config/profiles/web.json` carries `image: "factory/coach-stack-node20"` without a tag; the tag is computed at image build time.
