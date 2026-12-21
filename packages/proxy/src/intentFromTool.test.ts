import { test } from "node:test";
import assert from "node:assert/strict";
import { intentFromHttp } from "./intentFromTool.js";
import { evaluate, explainEvaluate } from "../../engine/src/evaluate.js";
import type { Mandate } from "../../schema/src/index.js";

test("HTTP DELETE se mapea a la acción delete (no a write)", () => {
    const intent = intentFromHttp({ agentId: "agent", method: "DELETE", url: "https://api.example.com/items/1" });
    assert.equal(intent.action, "delete");
    assert.equal(intent.effects[0].kind, "delete");
    assert.equal(intent.effects[0].reversible, false);
});

test("el mapeo de método es insensible a mayúsculas y no cambia el resto", () => {
    assert.equal(intentFromHttp({ agentId: "a", method: "delete", url: "https://x.example/" }).action, "delete");
    assert.equal(intentFromHttp({ agentId: "a", method: "GET", url: "https://x.example/" }).action, "read");
    assert.equal(intentFromHttp({ agentId: "a", method: "HEAD", url: "https://x.example/" }).action, "read");
    assert.equal(intentFromHttp({ agentId: "a", method: "POST", url: "https://x.example/" }).action, "write");
    assert.equal(intentFromHttp({ agentId: "a", method: "PUT", url: "https://x.example/" }).action, "write");
    assert.equal(intentFromHttp({ agentId: "a", method: "PATCH", url: "https://x.example/" }).action, "write");
});

test("denyActions [delete] bloquea un DELETE aunque exista allow write", () => {
    const mandate: Mandate = {
        version: "1",
        userId: "demo",
        default: "deny",
        denyActions: ["delete"],
        rules: [{ effect: "allow", action: "write", tool: "http.request", host: "api.example.com" }],
    };
    const deleteIntent = intentFromHttp({ agentId: "agent", method: "DELETE", url: "https://api.example.com/items/1" });
    const explanation = explainEvaluate(mandate, deleteIntent, new Date());
    assert.equal(explanation.verdict, "RED");
    assert.equal(explanation.rule, "denyActions");

    // Y el allow write sigue funcionando para un write de verdad.
    const writeIntent = intentFromHttp({ agentId: "agent", method: "POST", url: "https://api.example.com/items" });
    assert.equal(evaluate(mandate, writeIntent, new Date()), "GREEN");
});
