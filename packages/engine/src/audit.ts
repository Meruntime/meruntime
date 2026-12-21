// Auditoría append-only: una línea JSON por evento en .meruntime/audit.jsonl.
// Nunca se reescribe el archivo completo; solo se añade (o se crea si falta).

import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { MERUNTIME_DIR } from "./paths.js";
import type { RequestStatus } from "./stateMachine.js";
import { sleepSync } from "./fsAtomic.js";

export type AuditEventKind = "request" | "approve" | "deny" | "invalidate" | "expire" | "kill-on" | "kill-off" | "execute" | "transition";
export type AuditDecision =
    | "GREEN"
    | "YELLOW"
    | "RED"
    | "approved"
    | "denied"
    | "blocked"
    | "executed"
    | "invalidated"
    | "expired"
    | "consumed"
    | "kill-on"
    | "kill-off";

export type AuditTransitionStatus = RequestStatus | "AUTHORIZED" | "CONSUMED";

export interface AuditEntry {
    at: string;
    event: AuditEventKind;
    request_id: string | null;
    agent: string | null;
    action: string | null;
    decision: AuditDecision | RequestStatus;
    reason: string;
    /** Solo en eventos "transition". */
    from?: AuditTransitionStatus;
    to?: AuditTransitionStatus;
    actor?: string;
    rule?: string | null;
    /** sha256 de los parámetros de la solicitud; nunca los parámetros. */
    params_hash?: string;
}

let auditPathOverride: string | undefined;

function getAuditPath(): string {
    return auditPathOverride ?? join(MERUNTIME_DIR, "audit.jsonl");
}

export function redactAuditText(value: string): string {
    return value
        .replace(/([?&])(?:pendingHmacKey|[\w-]*(?:token|authorization|secret))[^=]*=[^&#]*/gi, "$1[REDACTED]")
        .replace(/\b(?:pendingHmacKey|[\w-]*(?:token|authorization|secret))\s*[=:]\s*(["']?)[^&\s"',}]*/gi, "[REDACTED]")
        .replace(/\bBearer\s+\S+/gi, "Bearer [REDACTED]");
}

/** Solo para tests: redirige lectura/escritura a otro archivo (o restaura con undefined). */
export function setAuditPathForTests(path: string | undefined): void {
    auditPathOverride = path;
}

function buildAuditLine(entry: Omit<AuditEntry, "at">): AuditEntry {
    const line: AuditEntry = {
        at: new Date().toISOString(),
        event: entry.event,
        request_id: entry.request_id === null ? null : redactAuditText(entry.request_id),
        agent: entry.agent === null ? null : redactAuditText(entry.agent),
        action: entry.action === null ? null : redactAuditText(entry.action),
        decision: entry.decision,
        reason: redactAuditText(entry.reason),
    };
    if (entry.event === "transition") {
        line.from = entry.from;
        line.to = entry.to;
    }
    line.actor = entry.actor === undefined ? undefined : redactAuditText(entry.actor);
    line.rule = entry.rule;
    line.params_hash = entry.params_hash;
    return line;
}

const TRANSIENT_OPEN = new Set(["EPERM", "EBUSY", "EACCES"]);

/**
 * Añade varias líneas con un solo open/write/fsync. Las transiciones de una
 * misma mutación comparten fsync: en Windows cada FlushFileBuffers dentro del
 * lock de admisión costaba cientos de ms y provocaba timeouts de lock.
 * Fail-closed: si la auditoría no se puede escribir, el error se propaga y
 * la acción no se ejecuta/autoriza sin rastro. Solo se reintenta la apertura
 * ante contención transitoria típica de Windows (Defender/lector concurrente);
 * una vez escrito, un fallo de fsync se propaga sin reintentar para no duplicar.
 */
export function appendAuditBatch(entries: Array<Omit<AuditEntry, "at">>): void {
    if (entries.length === 0) return;
    const payload = entries.map((entry) => `${JSON.stringify(buildAuditLine(entry))}\n`).join("");
    const path = getAuditPath();
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    let fd: number | undefined;
    const deadline = Date.now() + 2_000;
    for (let attempt = 0; ; attempt++) {
        try {
            fd = openSync(path, "a", 0o600);
            break;
        } catch (err) {
            const code = (err as NodeJS.ErrnoException).code;
            if (Date.now() >= deadline || !code || !TRANSIENT_OPEN.has(code)) throw err;
            sleepSync(Math.min(50, 5 * 2 ** attempt));
        }
    }
    try {
        writeSync(fd, payload, null, "utf-8");
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
    // Endurece un audit.jsonl preexistente con permisos laxos (best-effort).
    // En Windows chmod solo toca el bit read-only: no aporta y suma syscalls.
    if (process.platform !== "win32") {
        try { chmodSync(path, 0o600); } catch { /* el rastro ya está escrito y fsyncado */ }
    }
}

export function appendAudit(entry: Omit<AuditEntry, "at">): void {
    appendAuditBatch([entry]);
}

export function readAuditLines(limit?: number): AuditEntry[] {
    let raw: string;
    try {
        raw = readFileSync(getAuditPath(), "utf-8");
    } catch {
        return [];
    }
    // Una línea corrupta (p. ej. escritura truncada por un corte) se salta:
    // no debe hacer perder todo el historial legible.
    const lines: AuditEntry[] = [];
    for (const l of raw.split("\n")) {
        if (l.trim().length === 0) continue;
        try {
            const parsed: unknown = JSON.parse(l);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) lines.push(parsed as AuditEntry);
        } catch { /* línea corrupta: se ignora */ }
    }
    return limit !== undefined ? lines.slice(-limit) : lines;
}
