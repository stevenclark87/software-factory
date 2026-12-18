// S1 F12: does the web profile need explicit allow rules for Glob, Grep and Skill, and do its exact npm script rules work?
// Settings come from the profile's `tools` block (config/profiles/web.json), mounted read-only; trust is NOT accepted.
// Evidence is permission_denials and tool_result events from stream-json, never the model's answer.
// Usage: node slice1-tool-allow-probe.mjs <scratch clone> <image> <token file> <out root> <web.json>
import { createSandbox } from "@ai-hero/sandcastle";
import { docker as dockerSandbox } from "@ai-hero/sandcastle/sandboxes/docker";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  NET, HAIKU, INSTALL_HOOK, sandboxEnv, checkToken, startProxy, stopProxy, proxyLogText,
  jsonLines, summarizeStream,
} from "./slice1-lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const [clone, imageName, tokenFile, outRoot, profileFile] = process.argv.slice(2);
if (!profileFile) throw new Error("usage: slice1-tool-allow-probe.mjs <clone> <image> <token file> <out root> <web.json>");

const out = path.join(outRoot, "tool-allow-probe");
const cfgDir = path.join(out, "factory-config");
fs.mkdirSync(cfgDir, { recursive: true });

const tools = JSON.parse(fs.readFileSync(profileFile, "utf8")).tools;
const write = (name, extraAllow) =>
  fs.writeFileSync(
    path.join(cfgDir, name),
    JSON.stringify({ permissions: { allow: [...tools.allow, ...extraAllow], deny: tools.deny } }, null, 2) + "\n",
  );
write("settings.json", []);
write("settings-explicit.json", ["Glob", "Grep", "Skill(tdd)"]);

const flags = (file) => `--setting-sources project --settings /mnt/factory-config/${file} --permission-mode default`;
const P = {
  glob: "Use the Glob tool with pattern *.md, then reply DONE.",
  grep: "Use the Grep tool to search README.md for the word the, then reply DONE.",
  skill: "Use the Skill tool to invoke the tdd skill with the argument test, then reply DONE.",
  lint: "Run the shell command: npm run -w apps/web lint  then reply DONE.",
  build: "Run the shell command: npm run -w apps/web build  then reply DONE.",
};

const tokenPath = checkToken(tokenFile, clone);
startProxy(tokenPath, path.join(HERE, "credential-proxy"));
const results = {};

async function run(sb, name, file, prompt) {
  const cmd =
    `rm -f /tmp/${name}.jsonl /tmp/${name}.err; ` +
    `claude -p '${prompt}' --model ${HAIKU} --max-turns 3 ${flags(file)} --output-format stream-json --verbose ` +
    `> /tmp/${name}.jsonl 2> /tmp/${name}.err; echo exit=$?`;
  const r = await sb.exec(cmd);
  for (const ext of ["jsonl", "err"]) execFileSync("docker", ["cp", `${sb.sandboxId}:/tmp/${name}.${ext}`, path.join(out, `${name}.${ext}`)]);
  const s = summarizeStream(jsonLines(fs.readFileSync(path.join(out, `${name}.jsonl`), "utf8")));
  const rec = {
    name, exit: r.stdout.trim(), subtype: s.result?.subtype ?? null,
    permission_denials: (s.result?.permission_denials ?? []).map((d) => ({ tool: d.tool_name, input: JSON.stringify(d.tool_input).slice(0, 120) })),
    toolUses: s.toolUses, toolResults: s.toolResults, total_cost_usd: s.result?.total_cost_usd ?? null,
  };
  results[name] = rec;
  console.log(name, rec.exit, rec.subtype, "denials", rec.permission_denials.map((d) => d.tool).join(",") || "-",
    "tools", rec.toolUses.map((t) => t.name).join(",") || "-", "errors", rec.toolResults.filter((t) => t.is_error).length);
}

try {
  await using sb = await createSandbox({
    branch: "spike/s1-slice1-tool-allow",
    cwd: clone,
    sandbox: dockerSandbox({
      imageName, containerUid: 1000, containerGid: 1000, network: NET, env: sandboxEnv(),
      mounts: [{ hostPath: cfgDir, sandboxPath: "/mnt/factory-config", readonly: true }],
    }),
    hooks: { sandbox: { onSandboxReady: [INSTALL_HOOK] } },
  });
  results.head = (await sb.exec("git rev-parse HEAD")).stdout.trim();
  for (const c of ["glob", "grep", "skill"]) {
    await run(sb, `${c}-noallow`, "settings.json", P[c]);
    await run(sb, `${c}-explicit`, "settings-explicit.json", P[c]);
  }
  await run(sb, "lint-allowed", "settings.json", P.lint);
  await run(sb, "build-unlisted", "settings.json", P.build);
  results.worktree_status = (await sb.exec("git status --porcelain")).stdout.trim();
} finally {
  fs.writeFileSync(path.join(out, "proxy.log"), proxyLogText());
  stopProxy();
  fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify(results, null, 2) + "\n");
  console.log("done; summary at", path.join(out, "summary.json"));
}
