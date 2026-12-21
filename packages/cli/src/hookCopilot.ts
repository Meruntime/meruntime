import { createHash } from "node:crypto";
import { readApiToken } from "../../http-api/src/token.js";
import { apiRequest, isDecision, isPending, localApiBase, pollAuthorization, readJsonObject, type Decision } from "./hookCommon.js";

// Copilot treats a hook timeout as fail-open, so every path must finish well before timeoutSec (30 s recommended).
const HOOK_BUDGET_MS = 20_000;
const CONSUME_RESERVE_MS = 5_000;
const MAX_WAIT_MS = 15_000;
const AGENT_ID = "github-copilot";
const TERMINAL_TOOLS: Record<string, "Bash" | "PowerShell"> = { bash: "Bash", powershell: "PowerShell" };

export const HOOK_COPILOT_USAGE = `Usage: meruntime hook copilot

GitHub Copilot (VS Code / Copilot CLI) preToolUse hook for the bash and powershell tools. Reads the
hook event as JSON on stdin, asks the local Me Runtime API (meruntime serve) and writes the decision
as JSON on stdout. Other tools get {} (no decision). Errors, invalid input and an unavailable API deny.

Environment:
  MERUNTIME_API_URL         Local API URL (default http://127.0.0.1:4319)
  MERUNTIME_HOOK_WAIT_MS    Wait for YELLOW approval, 0 to 15000 ms (default 15000)`;

interface CopilotHookInput {
    sessionId?: unknown;
    cwd?: unknown;
    toolName?: unknown;
    toolArgs?: unknown;
    tool_name?: unknown;
}

function output(value: Record<string, unknown>): number {
    process.stdout.write(`${JSON.stringify(value)}\n`);
    return 0;
}

function deny(reason: string): number {
    console.error(`meruntime hook copilot: ${reason}`);
    return output({ permissionDecision: "deny", permissionDecisionReason: reason });
}

function waitMs(): number {
    const raw = process.env.MERUNTIME_HOOK_WAIT_MS;
    if (raw === undefined || raw === "") return MAX_WAIT_MS;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed >= 0 ? Math.min(parsed, MAX_WAIT_MS) : MAX_WAIT_MS;
}

function sha256(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}

function commandFrom(toolArgs: unknown): string | undefined {
    let args = toolArgs;
    if (typeof args === "string") {
        try { args = JSON.parse(args); } catch { return undefined; }
    }
    if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
    const command = (args as { command?: unknown }).command;
    return typeof command === "string" && command.length > 0 ? command : undefined;
}

function pendingReason(decision: Decision): string {
    const id = typeof decision.request_id === "string" ? decision.request_id : "unknown";
    return `Me Runtime: aprobación pendiente ${id}. Pide al usuario que la apruebe en la consola de Me Runtime `
        + `(meruntime ui o meruntime approve ${id}) y repite exactamente el mismo comando solo cuando el usuario lo confirme.`;
}

function denialReason(decision: Decision): string {
    return `Me Runtime decision: ${decision.verdict} (${String(decision.rule ?? decision.status)})`;
}

export async function runHookCopilot(args: string[]): Promise<number> {
    const start = Date.now();
    const hardDeadline = start + HOOK_BUDGET_MS;
    if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
        console.log(HOOK_COPILOT_USAGE);
        return 0;
    }
    if (args.length !== 0) return deny("Usage: meruntime hook copilot");
    let event: CopilotHookInput;
    try {
        event = await readJsonObject() as CopilotHookInput;
    } catch {
        return deny("invalid or oversized Copilot hook input");
    }

    if (typeof event.toolName !== "string") {
        return deny(event.tool_name !== undefined
            ? "configure meruntime hook copilot under the camelCase preToolUse event, not PreToolUse"
            : "unsupported or incomplete Copilot preToolUse event");
    }
    const toolName = TERMINAL_TOOLS[event.toolName.toLowerCase()];
    // Only terminal tools are gated; other tools keep VS Code's normal permission flow.
    if (!toolName) return output({});

    const command = commandFrom(event.toolArgs);
    if (typeof event.sessionId !== "string" || event.sessionId.length === 0 || event.sessionId.length > 256
        || typeof event.cwd !== "string" || event.cwd.length === 0 || command === undefined) {
        return deny("unsupported or incomplete Copilot preToolUse event");
    }

    let token: string;
    let base: string;
    try {
        token = readApiToken();
        base = localApiBase();
    } catch {
        return deny("local Me Runtime token or API configuration is unavailable");
    }

    const body = {
        agent_id: AGENT_ID,
        tool_name: toolName,
        command,
        cwd: event.cwd,
        idempotency_key: `copilot:${sha256(event.sessionId).slice(0, 32)}:${sha256(JSON.stringify([toolName, event.cwd, command])).slice(0, 32)}`,
        single_use: true,
    };
    const authorize = async (): Promise<Decision | undefined> => {
        const result = await apiRequest(base, token, "/api/authorize", "POST", body, hardDeadline - Date.now());
        return isDecision(result) ? result : undefined;
    };

    try {
        const decision = await authorize();
        if (!decision) return deny("Me Runtime returned no recognized verdict");
        if (decision.verdict === "GREEN" && decision.status === "CONSUMED") return output({ permissionDecision: "allow" });
        if (!isPending(decision)) return deny(denialReason(decision));

        const expiry = typeof decision.expires_at === "string" ? Date.parse(decision.expires_at) : Number.NaN;
        const waitDeadline = Math.min(start + waitMs(), hardDeadline - CONSUME_RESERVE_MS, Number.isFinite(expiry) ? expiry : Number.POSITIVE_INFINITY);
        const final = await pollAuthorization(base, token, String(decision.status_url ?? ""), waitDeadline, decision, hardDeadline);
        if (isPending(final)) return deny(pendingReason(final));
        if (final.verdict !== "GREEN" || final.status !== "AUTHORIZED") return deny(denialReason(final));

        // Approved while waiting: claim it through the single-use path so it cannot be replayed.
        const claimed = await authorize();
        if (!claimed) return deny("Me Runtime returned no recognized final verdict");
        if (claimed.verdict === "GREEN" && claimed.status === "CONSUMED") return output({ permissionDecision: "allow" });
        return deny(isPending(claimed) ? pendingReason(claimed) : denialReason(claimed));
    } catch (error) {
        return deny(error instanceof Error ? error.message : "Me Runtime authorization failed");
    }
}
