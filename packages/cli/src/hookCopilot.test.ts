import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setAuditPathForTests } from "../../engine/src/audit.js";
import { approveAuthorization, getAuthorization, listPendingAuthorizations } from "../../engine/src/authorizationRuntime.js";
import { setAuthorizationPathForTests } from "../../engine/src/authorizationStore.js";
import { setKillPathForTests, writeKillSwitch } from "../../engine/src/kill.js";
import { setMandatePathForTests } from "../../engine/src/policy.js";
import { setRequestsPathForTests } from "../../engine/src/requestStore.js";
import { startHttpApiServer, type HttpApiServer } from "../../http-api/src/server.js";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const CLI = join(ROOT, "packages", "cli", "src", "cli.ts");
const API_TOKEN = "b2".repeat(32);

let dir: string;
let oldEnv: Record<string, string | undefined>;
let api: HttpApiServer | undefined;

function writeMandate(rules: Array<{ effect: "allow" | "confirm" | "deny"; action: string; tool?: string }>, extra: Record<string, unknown> = {}): void {
    writeFileSync(join(dir, "mandate.json"), JSON.stringify({ version: "1", userId: "copilot-hook-test", default: "deny", rules, ...extra }), "utf-8");
}

function copilotEvent(toolName: string, toolArgs: unknown, sessionId = "copilot-session-1") {
    return { sessionId, timestamp: Date.now(), cwd: join(dir, "project"), toolName, toolArgs };
}

function runHook(event: unknown | string, env: Record<string, string> = {}, args: string[] = []): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
        const child: ChildProcess = spawn(process.execPath, ["--import", "tsx", CLI, "hook", "copilot", ...args], {
            cwd: ROOT,
            env: { ...process.env, MERUNTIME_HOME: dir, MERUNTIME_SECRETS: join(dir, "secrets.json"), ...env },
            stdio: ["pipe", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        child.stdout!.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf-8"); });
        child.stderr!.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf-8"); });
        child.once("error", reject);
        child.once("exit", (code) => resolve({ code: code ?? 1, stdout, stderr }));
        child.stdin!.end(typeof event === "string" ? event : JSON.stringify(event));
    });
}

function decisionOf(result: { code: number; stdout: string }): { permissionDecision?: string; permissionDecisionReason?: string } {
    assert.equal(result.code, 0);
    assert.equal(result.stdout.trim().split("\n").length, 1);
    return JSON.parse(result.stdout);
}

async function waitForPending(): Promise<string> {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
        const pending = listPendingAuthorizations().find((record) => record.agentId === "github-copilot");
        if (pending) return pending.requestId;
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("hook did not create a pending authorization");
}

function storedRecords(): Array<{ agentId: string; status: string; requestId: string }> {
    const path = join(dir, "authorizations.json");
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : [];
}

const API_UNAVAILABLE = "Me Runtime no está en marcha o no responde. Ejecuta `meruntime serve` en otra terminal y vuelve a intentar la operación. Por seguridad, esta operación se ha denegado.";

async function withFakeApi<T>(handler: RequestListener, fn: (url: string) => Promise<T>): Promise<T> {
    const server = createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
        return await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
}

beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "meruntime-copilot-hook-"));
    writeFileSync(join(dir, "api-token"), API_TOKEN, "utf-8");
    writeFileSync(join(dir, "secrets.json"), JSON.stringify({ pendingHmacKey: "ef".repeat(32) }), "utf-8");
    oldEnv = {
        MERUNTIME_HOME: process.env.MERUNTIME_HOME,
        MERUNTIME_SECRETS: process.env.MERUNTIME_SECRETS,
        MERUNTIME_API_URL: process.env.MERUNTIME_API_URL,
        MERUNTIME_HOOK_WAIT_MS: process.env.MERUNTIME_HOOK_WAIT_MS,
    };
    process.env.MERUNTIME_HOME = dir;
    process.env.MERUNTIME_SECRETS = join(dir, "secrets.json");
    delete process.env.MERUNTIME_HOOK_WAIT_MS;
    setAuthorizationPathForTests(join(dir, "authorizations.json"));
    setRequestsPathForTests(join(dir, "requests.json"));
    setAuditPathForTests(join(dir, "audit.jsonl"));
    setMandatePathForTests(join(dir, "mandate.json"));
    setKillPathForTests(join(dir, "kill.json"));
    writeKillSwitch(false);
    api = await startHttpApiServer({ port: 0, token: API_TOKEN });
    process.env.MERUNTIME_API_URL = api.url;
});

afterEach(async () => {
    await api?.close();
    api = undefined;
    setAuthorizationPathForTests(undefined);
    setRequestsPathForTests(undefined);
    setAuditPathForTests(undefined);
    setMandatePathForTests(undefined);
    setKillPathForTests(undefined);
    for (const [key, value] of Object.entries(oldEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
});

test("hook Copilot permite GREEN con decisión de nivel superior y consume la autorización", async () => {
    writeMandate([{ effect: "allow", action: "read", tool: "terminal.command" }]);
    const result = await runHook(copilotEvent("powershell", { command: "git status", description: "status" }));

    assert.equal(result.stderr, "");
    assert.deepEqual(decisionOf(result), { permissionDecision: "allow" });
    const stored = storedRecords();
    assert.equal(stored.length, 1);
    assert.equal(stored[0].agentId, "github-copilot");
    assert.equal(stored[0].status, "CONSUMED");
});

test("herramientas que no son de terminal no reciben decisión ni crean autorizaciones", async () => {
    writeMandate([]);
    for (const toolName of ["view", "edit", "create", "apply_patch"]) {
        const result = await runHook(copilotEvent(toolName, { path: "README.md" }));
        assert.deepEqual(decisionOf(result), {});
    }
    assert.equal(storedRecords().length, 0);
});

test("RED deniega y toolArgs como cadena JSON también se interpreta", async () => {
    writeMandate([{ effect: "deny", action: "send", tool: "terminal.command" }]);
    const marker = join(dir, "command-ran.marker");
    const result = await runHook(copilotEvent("bash", JSON.stringify({ command: `npm publish --tag ${marker}` })));
    const output = decisionOf(result);
    if (output.permissionDecision === "allow") writeFileSync(marker, "ran", "utf-8");

    assert.equal(output.permissionDecision, "deny");
    assert.match(output.permissionDecisionReason ?? "", /RED/);
    assert.equal(existsSync(marker), false);
});

test("YELLOW aprobado durante la espera corta permite una sola vez", async () => {
    writeMandate([{ effect: "confirm", action: "exec", tool: "terminal.command" }], { approvalTimeoutMs: 60_000 });
    const event = copilotEvent("bash", { command: "npm test" });
    const hookPromise = runHook(event, { MERUNTIME_HOOK_WAIT_MS: "8000" });
    const requestId = await waitForPending();
    approveAuthorization(requestId, "copilot-hook-test");

    assert.deepEqual(decisionOf(await hookPromise), { permissionDecision: "allow" });
    assert.equal(getAuthorization(requestId)?.status, "CONSUMED");

    const replay = decisionOf(await runHook(event, { MERUNTIME_HOOK_WAIT_MS: "0" }));
    assert.equal(replay.permissionDecision, "deny");
    assert.match(replay.permissionDecisionReason ?? "", /aprobación pendiente mr_[0-9a-f]{12}/);
    assert.doesNotMatch(replay.permissionDecisionReason ?? "", new RegExp(requestId));
});

test("YELLOW sin aprobar deniega con el id pendiente; tras aprobar, el reintento permite", async () => {
    writeMandate([{ effect: "confirm", action: "write", tool: "terminal.command" }], { approvalTimeoutMs: 60_000 });
    const event = copilotEvent("powershell", { command: "Set-Content out.txt hi" });
    const env = { MERUNTIME_HOOK_WAIT_MS: "0" };

    const first = decisionOf(await runHook(event, env));
    assert.equal(first.permissionDecision, "deny");
    const requestId = /aprobación pendiente (mr_[0-9a-f]{12})/.exec(first.permissionDecisionReason ?? "")?.[1];
    assert.ok(requestId);
    assert.match(first.permissionDecisionReason ?? "", new RegExp(`meruntime approve ${requestId}\\)`));
    assert.doesNotMatch(first.permissionDecisionReason ?? "", /pending approval/);

    const stillPending = decisionOf(await runHook(event, env));
    assert.match(stillPending.permissionDecisionReason ?? "", new RegExp(requestId));
    assert.equal(listPendingAuthorizations().length, 1);

    approveAuthorization(requestId, "copilot-hook-test");
    const otherSessionEvent = copilotEvent("powershell", { command: "Set-Content out.txt hi" }, "copilot-session-2");
    assert.deepEqual(decisionOf(await runHook(otherSessionEvent, env)), { permissionDecision: "allow" });

    const replay = decisionOf(await runHook(event, env));
    assert.equal(replay.permissionDecision, "deny");
});

test("eventos inválidos, alias PascalCase, token ausente y API caída deniegan", async () => {
    writeMandate([{ effect: "allow", action: "read", tool: "terminal.command" }]);
    const pascal = decisionOf(await runHook({ hook_event_name: "PreToolUse", session_id: "s", tool_name: "Bash", tool_input: { command: "git status" }, cwd: dir }));
    assert.equal(pascal.permissionDecision, "deny");
    assert.match(pascal.permissionDecisionReason ?? "", /camelCase preToolUse/);
    assert.equal(decisionOf(await runHook("{not-json")).permissionDecision, "deny");
    assert.equal(decisionOf(await runHook(copilotEvent("bash", { notCommand: true }))).permissionDecision, "deny");

    rmSync(join(dir, "api-token"));
    assert.equal(decisionOf(await runHook(copilotEvent("bash", { command: "git status" }))).permissionDecision, "deny");
    writeFileSync(join(dir, "api-token"), API_TOKEN, "utf-8");

    await api?.close();
    api = undefined;
    assert.equal(decisionOf(await runHook(copilotEvent("bash", { command: "git status" }))).permissionDecision, "deny");
});

test("API caída o sin respuesta deniega con el mensaje de arranque; otros errores conservan su diagnóstico", async () => {
    writeMandate([{ effect: "allow", action: "read", tool: "terminal.command" }]);
    const event = copilotEvent("bash", { command: "git status" });
    const expectUnavailable = (result: { code: number; stdout: string; stderr: string }) => {
        assert.deepEqual(decisionOf(result), { permissionDecision: "deny", permissionDecisionReason: API_UNAVAILABLE });
        assert.equal(result.stderr, `meruntime hook copilot: ${API_UNAVAILABLE}\n`);
    };
    const expectSpecific = (result: { code: number; stdout: string; stderr: string }, reason: RegExp) => {
        const output = decisionOf(result);
        assert.equal(output.permissionDecision, "deny");
        assert.match(output.permissionDecisionReason ?? "", reason);
        assert.doesNotMatch(output.permissionDecisionReason ?? "", /no está en marcha/);
        assert.match(result.stderr, reason);
    };

    writeFileSync(join(dir, "api-token"), "c3".repeat(32), "utf-8");
    expectSpecific(await runHook(event), /rejected the authorization request \(HTTP_401\)/);
    writeFileSync(join(dir, "api-token"), API_TOKEN, "utf-8");

    expectSpecific(await runHook(event, { MERUNTIME_API_URL: "https://127.0.0.1:4319" }), /token or API configuration is unavailable/);

    await withFakeApi((_request, response) => {
        response.writeHead(200, { "content-type": "application/json" }).end("not-json");
    }, async (url) => expectSpecific(await runHook(event, { MERUNTIME_API_URL: url }), /returned invalid JSON/));

    const started = Date.now();
    await withFakeApi(() => { /* accepts the connection but never answers */ }, async (url) => {
        expectUnavailable(await runHook(event, { MERUNTIME_API_URL: url }));
    });
    assert.ok(Date.now() - started < 15_000);

    const refusedUrl = api!.url;
    await api?.close();
    api = undefined;
    expectUnavailable(await runHook(event, { MERUNTIME_API_URL: refusedUrl }));
    assert.equal(storedRecords().length, 0);
});

test("hook copilot --help y -h imprimen el uso y salen con 0; otros argumentos siguen denegando", async () => {
    writeMandate([{ effect: "allow", action: "read", tool: "terminal.command" }]);
    for (const flag of ["--help", "-h"]) {
        const help = await runHook("", {}, [flag]);
        assert.equal(help.code, 0);
        assert.equal(help.stderr, "");
        assert.match(help.stdout, /^Usage: meruntime hook copilot\n/);
        assert.doesNotMatch(help.stdout, /permissionDecision/);
    }
    assert.equal(storedRecords().length, 0);

    for (const args of [["--bogus"], ["-h", "extra"]]) {
        const other = decisionOf(await runHook(copilotEvent("bash", { command: "git status" }), {}, args));
        assert.deepEqual(other, { permissionDecision: "deny", permissionDecisionReason: "Usage: meruntime hook copilot" });
    }
    assert.equal(storedRecords().length, 0);
});
