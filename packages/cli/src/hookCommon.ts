// Shared plumbing for agent hooks: bounded stdin, loopback API calls and approval polling.

const MAX_HOOK_INPUT_BYTES = 64 * 1024;
export const API_TIMEOUT_MS = 5_000;
const POLL_INTERVAL_MS = 1_000;
const STATUS_URL = /^\/api\/authorizations\/mr_[0-9a-f]{12}$/;

export const API_UNAVAILABLE_MESSAGE = "Me Runtime no está en marcha o no responde. Ejecuta `meruntime serve` en otra terminal y vuelve a intentar la operación. Por seguridad, esta operación se ha denegado.";

/** Connection failure or timeout while talking to the local API; other API errors keep their own messages. */
export class ApiUnavailableError extends Error {
    constructor() {
        super(API_UNAVAILABLE_MESSAGE);
        this.name = "ApiUnavailableError";
    }
}

export interface ApiDecision {
    verdict?: unknown;
    status?: unknown;
    request_id?: unknown;
    rule?: unknown;
    expires_at?: unknown;
    status_url?: unknown;
    error?: { code?: unknown; message?: unknown };
}

export type Decision = ApiDecision & { verdict: "GREEN" | "YELLOW" | "RED"; status: string };

export async function readStdin(): Promise<string> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > MAX_HOOK_INPUT_BYTES) throw new Error("hook input exceeded the size limit");
        chunks.push(buffer);
    }
    return Buffer.concat(chunks).toString("utf-8");
}

export async function readJsonObject(): Promise<Record<string, unknown>> {
    const parsed: unknown = JSON.parse(await readStdin());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("hook input must be a JSON object");
    return parsed as Record<string, unknown>;
}

export function localApiBase(): string {
    const configured = process.env.MERUNTIME_API_URL ?? "http://127.0.0.1:4319";
    const url = new URL(configured);
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
        || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
        throw new Error("MERUNTIME_API_URL must be a plain HTTP loopback base URL");
    }
    return url.origin;
}

export async function apiRequest(base: string, token: string, path: string, method: "GET" | "POST", body?: unknown, timeoutMs = API_TIMEOUT_MS): Promise<ApiDecision> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, Math.min(API_TIMEOUT_MS, timeoutMs)));
    try {
        let result: Response;
        try {
            result = await fetch(new URL(path, base), {
                method,
                headers: {
                    "x-meruntime-token": token,
                    ...(body === undefined ? {} : { "content-type": "application/json" }),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                signal: controller.signal,
            });
        } catch {
            throw new ApiUnavailableError();
        }
        let json: ApiDecision;
        try {
            json = await result.json() as ApiDecision;
        } catch (error) {
            // A timeout or dropped connection while reading the body is unavailability, not malformed JSON.
            if (controller.signal.aborted || !(error instanceof SyntaxError)) throw new ApiUnavailableError();
            throw new Error("Me Runtime returned invalid JSON");
        }
        if (!result.ok) {
            const code = typeof json.error?.code === "string" ? json.error.code : `HTTP_${result.status}`;
            throw new Error(`Me Runtime rejected the authorization request (${code})`);
        }
        return json;
    } finally {
        clearTimeout(timer);
    }
}

export function isDecision(value: ApiDecision): value is Decision {
    return ["GREEN", "YELLOW", "RED"].includes(String(value.verdict)) && typeof value.status === "string";
}

export function isPending(value: Decision): boolean {
    return value.verdict === "YELLOW" && value.status === "PENDING";
}

/**
 * Polls until the authorization leaves PENDING or `deadline` passes; returns the last observed state.
 * `hardDeadline` additionally bounds each status request so the hook never outlives its host timeout.
 */
export async function pollAuthorization(base: string, token: string, statusUrl: string, deadline: number, pending: Decision, hardDeadline?: number): Promise<Decision> {
    if (!STATUS_URL.test(statusUrl)) throw new Error("Me Runtime returned an invalid authorization status URL");
    let latest = pending;
    for (; ;) {
        if (Date.now() >= deadline) return latest;
        await new Promise((resolve) => setTimeout(resolve, Math.min(POLL_INTERVAL_MS, Math.max(1, deadline - Date.now()))));
        const status = await apiRequest(base, token, statusUrl, "GET", undefined, hardDeadline === undefined ? API_TIMEOUT_MS : hardDeadline - Date.now());
        if (!isDecision(status)) throw new Error("Me Runtime returned an unknown authorization status");
        latest = status;
        if (!isPending(status)) return status;
    }
}
