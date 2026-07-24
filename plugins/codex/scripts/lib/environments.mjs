import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export function localEnvironmentConfigPath(cwd) {
  return path.join(cwd, ".codex", "environments", "environment.toml");
}

export function readLocalEnvironment(cwd) {
  const configPath = localEnvironmentConfigPath(cwd);
  if (!fs.existsSync(configPath)) {
    return null;
  }
  const raw = fs.readFileSync(configPath, "utf8");
  const name = raw.match(/^name\s*=\s*"([^"]*)"/m)?.[1] ?? path.basename(cwd);
  const setupSection = raw.match(/^\[setup\]([\s\S]*?)(?=^\[|\Z)/m)?.[1] ?? "";
  const setupScript = setupSection.match(/^script\s*=\s*"([^"]*)"/m)?.[1] ?? null;
  return { name, setupScript, configPath };
}

export function runEnvironmentSetup(cwd, environment, { onProgress } = {}) {
  if (!environment?.setupScript) {
    return { ran: false, output: "" };
  }
  onProgress?.(`Running local environment setup: ${environment.setupScript}`);
  const result = spawnSync("bash", ["-lc", environment.setupScript], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 15 * 60 * 1000
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  if (result.status !== 0) {
    const detail = output ? `\n${output.slice(-2000)}` : "";
    throw new Error(`Local environment setup failed (exit ${result.status ?? "signal"}): ${environment.setupScript}${detail}`);
  }
  return { ran: true, output };
}
