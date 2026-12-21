import { test } from "node:test";
import assert from "node:assert/strict";
import { detectDemoLang } from "./demoLang.js";

test("--lang es y en eligen idioma sin aviso", () => {
    assert.deepEqual(detectDemoLang(["demo", "iban", "--lang", "es"], {}), { lang: "es" });
    assert.deepEqual(detectDemoLang(["demo", "iban", "--lang", "en"], { MERUNTIME_LANG: "es" }), { lang: "en" });
    assert.deepEqual(detectDemoLang(["demo", "iban", "--lang", "es-ES"], {}), { lang: "es" });
});

test("--lang con idioma no soportado avisa y cae a inglés", () => {
    const result = detectDemoLang(["demo", "iban", "--lang", "fr"], {});
    assert.equal(result.lang, "en");
    assert.match(result.warning ?? "", /--lang fr is not supported/);
});

test("sin --lang manda MERUNTIME_LANG y el locale, sin aviso", () => {
    assert.deepEqual(detectDemoLang(["demo", "iban"], { MERUNTIME_LANG: "es" }), { lang: "es" });
    assert.deepEqual(detectDemoLang(["demo", "iban"], { LANG: "es_ES.UTF-8" }), { lang: "es" });
    assert.deepEqual(detectDemoLang(["demo", "iban"], { LANG: "fr_FR.UTF-8" }), { lang: "en" });
    assert.deepEqual(detectDemoLang(["demo", "iban"], {}), { lang: "en" });
});
