import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setAuditPathForTests } from "../../engine/src/audit.js";
import { formatAuditTransition, runAudit } from "./audit.js";

let dir: string;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "meruntime-cli-audit-"));
    setAuditPathForTests(join(dir, "audit.jsonl"));
});

afterEach(() => {
    setAuditPathForTests(undefined);
    rmSync(dir, { recursive: true, force: true });
});

function captureAudit(args: string[]): { code: number; lines: string[] } {
    const lines: string[] = [];
    const original = console.log;
    console.log = (...values: unknown[]) => { lines.push(values.map(String).join(" ")); };
    try {
        return { code: runAudit(args), lines };
    } finally {
        console.log = original;
    }
}

test("formatAuditTransition solo muestra la transición si existen from y to", () => {
    assert.equal(formatAuditTransition({ from: "PENDING", to: "DENIED", actor: "cli" }), "  PENDING->DENIED  actor=cli");
    assert.equal(formatAuditTransition({ from: "PENDING", to: "DENIED" }), "  PENDING->DENIED");
    assert.equal(formatAuditTransition({}), "");
    assert.equal(formatAuditTransition({ from: "PENDING", actor: "cli" }), "");
    assert.equal(formatAuditTransition({ to: "DENIED", actor: "cli" }), "");
});

test("meruntime audit nunca imprime undefined->undefined", () => {
    const entries = [
        { at: "2026-10-27T10:00:00.000Z", event: "transition", request_id: "mr_aaaaaaaaaaaa", agent: "a", action: "exec", decision: "PENDING", reason: "r" },
        { at: "2026-10-27T10:00:01.000Z", event: "transition", request_id: "mr_bbbbbbbbbbbb", agent: "a", action: "exec", decision: "DENIED", reason: "r", from: "PENDING", to: "DENIED", actor: "cli" },
        { at: "2026-10-27T10:00:02.000Z", event: "request", request_id: "mr_cccccccccccc", agent: "a", action: "read", decision: "GREEN", reason: "r" },
    ];
    writeFileSync(join(dir, "audit.jsonl"), entries.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf-8");

    const { code, lines } = captureAudit([]);
    assert.equal(code, 0);
    assert.equal(lines.length, 3);
    for (const line of lines) assert.doesNotMatch(line, /undefined/);
    assert.equal(lines[0], "2026-10-27T10:00:00.000Z  transition  PENDING  id=mr_aaaaaaaaaaaa");
    assert.equal(lines[1], "2026-10-27T10:00:01.000Z  transition  DENIED  id=mr_bbbbbbbbbbbb  PENDING->DENIED  actor=cli");
    assert.equal(lines[2], "2026-10-27T10:00:02.000Z  request  GREEN  id=mr_cccccccccccc");
});
