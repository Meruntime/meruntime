import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";

const RETRYABLE_RENAME = new Set(["EPERM", "EBUSY", "EACCES"]);
// Con fsync dentro de la sección crítica, en Windows (FlushFileBuffers +
// Defender) una admisión puede tardar cientos de ms; 1 s de espera producía
// timeouts de lock bajo carga multiproceso. 10 s sigue siendo fail-closed.
export const LOCK_WAIT_MS = 10_000;

function lockWaitMs(explicit?: number): number {
    if (explicit !== undefined) return explicit;
    const fromEnv = Number(process.env.MERUNTIME_LOCK_WAIT_MS);
    return Number.isFinite(fromEnv) && fromEnv >= 100 && fromEnv <= 60_000 ? fromEnv : LOCK_WAIT_MS;
}

export class FileLockTimeoutError extends Error {
    constructor(readonly lockPath: string) {
        super(`Timed out waiting for lock ${lockPath}.`);
        this.name = "FileLockTimeoutError";
    }
}

export function sleepSync(ms: number): void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** fsync del directorio tras el rename, best-effort: en Windows y algunos FS no se puede abrir/fsyncar un directorio. */
function fsyncDirBestEffort(dir: string): void {
    // Windows no puede fsyncar directorios: no gastar syscalls dentro del lock.
    if (process.platform === "win32") return;
    let fd: number | undefined;
    try {
        fd = openSync(dir, "r");
        fsyncSync(fd);
    } catch { /* plataforma sin fsync de directorio: el fsync del archivo ya se hizo */ }
    finally { if (fd !== undefined) try { closeSync(fd); } catch { /* ya cerrado */ } }
}

/**
 * Escribe en un temporal del mismo directorio, fsync y rename: un lector nunca
 * ve un archivo a medias y la escritura sobrevive a un corte de luz (la
 * idempotencia no puede depender de la caché del SO). Por defecto 0600 y el
 * directorio se crea 0700 (modos POSIX; no-op en Windows): es estado local.
 */
export function writeFileAtomic(path: string, data: string, mode = 0o600): void {
    const dir = dirname(path);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    const fd = openSync(tmp, "w", mode);
    try {
        writeSync(fd, data, null, "utf-8");
        fsyncSync(fd);
    } catch (err) {
        try { closeSync(fd); } catch { /* ya cerrado */ }
        try { unlinkSync(tmp); } catch { /* ya no existe */ }
        throw err;
    }
    closeSync(fd);
    try {
        const deadline = Date.now() + 5_000;
        for (let attempt = 0; ; attempt++) {
            try {
                renameSync(tmp, path);
                fsyncDirBestEffort(dir);
                return;
            } catch (err) {
                const code = (err as NodeJS.ErrnoException).code;
                // En Windows el rename puede fallar si un lector o Defender tiene
                // el destino abierto un instante: reintento acotado con backoff.
                if (Date.now() >= deadline || !code || !RETRYABLE_RENAME.has(code)) throw err;
                sleepSync(Math.min(50, 5 * 2 ** attempt));
            }
        }
    } catch (err) {
        try { unlinkSync(tmp); } catch { /* ya no existe */ }
        throw err;
    }
}

interface LockOwner {
    pid: number;
    createdAt: string;
}

function processExists(pid: number): boolean {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code !== "ESRCH";
    }
}

function createLock(lockPath: string): boolean {
    const temporaryPath = `${lockPath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    const owner: LockOwner = { pid: process.pid, createdAt: new Date().toISOString() };
    writeFileSync(temporaryPath, JSON.stringify(owner), { encoding: "utf-8", flag: "wx", mode: 0o600 });
    try {
        linkSync(temporaryPath, lockPath);
        return true;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        return false;
    } finally {
        try { unlinkSync(temporaryPath); } catch { /* the temporary lock may already be gone */ }
    }
}

/** A lock is reclaimed only when its recorded owner process no longer exists. */
function removeDeadOwnerLock(lockPath: string): boolean {
    try {
        const contents = readFileSync(lockPath, "utf-8");
        const owner = JSON.parse(contents) as Partial<LockOwner>;
        if (typeof owner.pid !== "number" || typeof owner.createdAt !== "string" || processExists(owner.pid)) return false;
        const stats = statSync(lockPath);
        if (readFileSync(lockPath, "utf-8") !== contents) return false;
        const currentStats = statSync(lockPath);
        if (stats.dev !== currentStats.dev || stats.ino !== currentStats.ino) return false;
        unlinkSync(lockPath);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "ENOENT";
    }
}

/** Exclusión mutua entre procesos mediante un lock file con propietario PID. */
export function withFileLock<T>(lockPath: string, fn: () => T, waitMs?: number): T {
    mkdirSync(dirname(lockPath), { recursive: true, mode: 0o700 });
    const deadline = Date.now() + lockWaitMs(waitMs);
    let lastDeadCheck = 0;
    for (let attempt = 0; ; attempt++) {
        try {
            // Si el lock existe no crear el temporal: en Windows, cientos de
            // creaciones/borrados por segundo alimentan a Defender y frenan
            // al poseedor (realimentación que provocaba el timeout).
            if (!existsSync(lockPath) && createLock(lockPath)) break;
        } catch (err) {
            const code = (err as NodeJS.ErrnoException).code;
            if (code !== "EEXIST" && code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") throw err;
        }
        if (Date.now() - lastDeadCheck >= 250) {
            lastDeadCheck = Date.now();
            removeDeadOwnerLock(lockPath);
        }
        if (Date.now() >= deadline) throw new FileLockTimeoutError(lockPath);
        sleepSync(Math.min(50, 5 * 2 ** attempt));
    }
    try {
        return fn();
    } finally {
        try { unlinkSync(lockPath); } catch { /* ya liberado */ }
    }
}
