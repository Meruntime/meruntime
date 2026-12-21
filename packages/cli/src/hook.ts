import { readApiToken } from "../../http-api/src/token.js";
import { apiRequest, isDecision, isPending, localApiBase, pollAuthorization, readJsonObject, type ApiDecision, type Decision } from "./hookCommon.js";

const HOOK_EVENT = "PreToolUse";

export const HOOK_CLAUDE_USAGE = `Usage: meruntime hook claude

Claude Code PreToolUse hook for the Bash and PowerShell tools. Reads the hook event as JSON
on stdin, asks the local Me Runtime API (meruntime serve) and writes the decision as JSON on stdout.
Errors, invalid input and an unavailable API deny.

Environment:
  MERUNTIME_API_URL         Local API URL (default http://127.0.0.1:4319)`;

interface ClaudeHookInput {
    hook_event_name?: unknown;
    session_id?: unknown;
    agent_id?: unknown;
    agent_type?: unknown;
    tool_use_id?: unknown;
    tool_name?: unknown;
    tool_input?: { command?: unknown };
    cwd?: unknown;
}

function response(permissionDecision: "allow" | "deny", reason: string): void {
    const output = {
        hookSpecificOutput: {
            hookEventName: HOOK_EVENT,
            permissionDecision,
            ...(permissionDecision === "deny" ? { permissionDecisionReason: reason } : {}),
        },
    };
    process.stdout.write(`${JSON.stringify(output)}\n`);
}

function deny(reason: string): number {
    console.error(`meruntime hook claude: ${reason}`);
    response("deny", reason);
    return 0;
}

async function waitForApproval(base: string, token: string, pending: Decision): Promise<ApiDecision> {
    const statusUrl = String(pending.status_url ?? "");
    const deadline = typeof pending.expires_at === "string" ? Date.parse(pending.expires_at) : Date.now() + 5 * 60 * 1000;
    if (!Number.isFinite(deadline)) throw new Error("Me Runtime returned an invalid approval expiry");
    const final = await pollAuthorization(base, token, statusUrl, deadline, pending);
    if (isPending(final)) throw new Error("authorization approval timed out");
    return final;
}

export async function runHookClaude(args: string[]): Promise<number> {
    if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
        console.log(HOOK_CLAUDE_USAGE);
        return 0;
    }
    if (args.length !== 0) return deny("Usage: meruntime hook claude");
    let event: ClaudeHookInput;
    try {
        event = await readJsonObject() as ClaudeHookInput;
    } catch {
        return deny("invalid or oversized Claude hook input");
    }

    if (event.hook_event_name !== HOOK_EVENT
        || (event.tool_name !== "Bash" && event.tool_name !== "PowerShell")
        || typeof event.session_id !== "string" || event.session_id.length === 0
        || typeof event.tool_use_id !== "string" || event.tool_use_id.length === 0
        || typeof event.tool_input?.command !== "string" || event.tool_input.command.length === 0
        || typeof event.cwd !== "string" || event.cwd.length === 0) {
        return deny("unsupported or incomplete Claude PreToolUse event");
    }

    let token: string;
    let base: string;
    try {
        token = readApiToken();
        base = localApiBase();
    } catch {
        return deny("local Me Runtime token or API configuration is unavailable");
    }

    try {
        const decision = await apiRequest(base, token, "/api/authorize", "POST", {
            agent_id: typeof event.agent_id === "string" && event.agent_id.length > 0
                ? event.agent_id
                : typeof event.agent_type === "string" && event.agent_type.length > 0 ? event.agent_type : "claude-code",
            tool_name: event.tool_name,
            command: event.tool_input.command,
            cwd: event.cwd,
            idempotency_key: `claude-code:${event.session_id}:${event.tool_use_id}`,
        });
        if (!isDecision(decision)) return deny("Me Runtime returned no recognized verdict");
        const finalDecision = decision.verdict === "YELLOW" ? await waitForApproval(base, token, decision) : decision;
        if (!isDecision(finalDecision)) return deny("Me Runtime returned no recognized final verdict");
        if (finalDecision.verdict === "GREEN" && finalDecision.status === "AUTHORIZED") {
            response("allow", "");
            return 0;
        }
        return deny(`Me Runtime decision: ${finalDecision.verdict} (${String(finalDecision.rule ?? finalDecision.status)})`);
    } catch (error) {
        return deny(error instanceof Error ? error.message : "Me Runtime authorization failed");
    }
}