import fs from "node:fs";
import path from "node:path";
import { resolveJobsDir } from "./state.mjs";

const DEFAULT_APPROVAL_TIMEOUT_MS = 15 * 60 * 1000;
const APPROVAL_POLL_INTERVAL_MS = 1000;
export const APPROVAL_POLICIES = new Set(["never", "on-request", "on-failure", "untrusted"]);
export const APPROVAL_DECISIONS = new Set(["accept", "acceptForSession", "decline"]);

export function resolveApprovalsDir(workspaceRoot, jobId) {
  return path.join(resolveJobsDir(workspaceRoot), `${jobId}.approvals`);
}

function approvalRequestKey(params) {
  return params.approvalId ?? params.itemId ?? "request";
}

function summarizeApprovalRequest(kind, params) {
  if (kind === "commandExecution") {
    const command = Array.isArray(params.command) ? params.command.join(" ") : params.command;
    return `command: ${command ?? "(unknown)"}${params.cwd ? ` (cwd ${params.cwd})` : ""}`;
  }
  const files = (params.changes ?? []).map((change) => change.path).filter(Boolean);
  return files.length ? `file changes: ${files.join(", ")}` : "file changes";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createJobApprovalBroker(workspaceRoot, jobId, { onProgress, timeoutMs } = {}) {
  const approvalsDir = resolveApprovalsDir(workspaceRoot, jobId);
  const deadlineMs = timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS;

  return async ({ kind, params }) => {
    const requestKey = approvalRequestKey(params);
    const summary = summarizeApprovalRequest(kind, params);
    const decisionFile = path.join(approvalsDir, `${requestKey}.json`);
    fs.mkdirSync(approvalsDir, { recursive: true });
    fs.writeFileSync(
      path.join(approvalsDir, `${requestKey}.pending.json`),
      JSON.stringify({ kind, requestKey, summary, reason: params.reason ?? null, requestedAt: new Date().toISOString() }, null, 2)
    );
    onProgress?.({
      message: `Approval required (${requestKey}): ${summary}. Respond with approve/deny ${jobId} --request ${requestKey}.`,
      phase: "awaiting-approval"
    });

    const startedAt = Date.now();
    while (Date.now() - startedAt < deadlineMs) {
      if (fs.existsSync(decisionFile)) {
        let decision = "decline";
        try {
          const parsed = JSON.parse(fs.readFileSync(decisionFile, "utf8"));
          decision = APPROVAL_DECISIONS.has(parsed.decision) ? parsed.decision : "decline";
        } catch {
          decision = "decline";
        }
        fs.rmSync(decisionFile, { force: true });
        fs.rmSync(path.join(approvalsDir, `${requestKey}.pending.json`), { force: true });
        onProgress?.({ message: `Approval ${requestKey}: ${decision}.`, phase: "running" });
        return decision;
      }
      await sleep(APPROVAL_POLL_INTERVAL_MS);
    }

    fs.rmSync(path.join(approvalsDir, `${requestKey}.pending.json`), { force: true });
    onProgress?.({ message: `Approval ${requestKey} timed out; declining.`, phase: "running" });
    return "decline";
  };
}

export function listPendingApprovals(workspaceRoot, jobId) {
  const approvalsDir = resolveApprovalsDir(workspaceRoot, jobId);
  if (!fs.existsSync(approvalsDir)) {
    return [];
  }
  return fs
    .readdirSync(approvalsDir)
    .filter((name) => name.endsWith(".pending.json"))
    .map((name) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(approvalsDir, name), "utf8"));
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

export function writeApprovalDecision(workspaceRoot, jobId, requestKey, decision) {
  if (!APPROVAL_DECISIONS.has(decision)) {
    throw new Error(`Invalid approval decision "${decision}". Use accept, acceptForSession, or decline.`);
  }
  const approvalsDir = resolveApprovalsDir(workspaceRoot, jobId);
  fs.mkdirSync(approvalsDir, { recursive: true });
  const decisionFile = path.join(approvalsDir, `${requestKey}.json`);
  fs.writeFileSync(decisionFile, JSON.stringify({ decision, decidedAt: new Date().toISOString() }, null, 2));
  return decisionFile;
}
