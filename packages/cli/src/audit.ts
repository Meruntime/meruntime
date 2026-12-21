// Imprime las últimas líneas del log de auditoría (~/.meruntime/audit.jsonl).

import { readAuditLines, type AuditEntry } from "../../engine/src/audit.js";

/** "  FROM->TO  actor=X" solo si la entrada tiene from y to; nunca "undefined->undefined". */
export function formatAuditTransition(entry: Pick<AuditEntry, "from" | "to" | "actor">): string {
    if (!entry.from || !entry.to) return "";
    return `  ${entry.from}->${entry.to}${entry.actor ? `  actor=${entry.actor}` : ""}`;
}

export function runAudit(args: string[]): number {
    let last = 20;
    const flag = args.indexOf("--last");
    if (flag >= 0) {
        last = Number(args[flag + 1]);
        if (!Number.isInteger(last) || last <= 0) {
            console.error("Usage: meruntime audit [--last N]");
            return 1;
        }
    }
    const lines = readAuditLines(last);
    if (lines.length === 0) {
        console.log("no events");
        return 0;
    }
    for (const l of lines) {
        console.log(`${l.at}  ${l.event}  ${l.decision}  id=${l.request_id ?? "-"}${formatAuditTransition(l)}`);
    }
    return 0;
}
