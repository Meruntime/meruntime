// Idioma de la demo del IBAN: --lang manda; si no, MERUNTIME_LANG y el locale; por defecto inglés.

export interface DemoLang {
    lang: "en" | "es";
    /** Aviso cuando se pidió explícitamente con --lang un idioma no soportado. */
    warning?: string;
}

export function detectDemoLang(argv: string[], env: Record<string, string | undefined>): DemoLang {
    const flag = argv.indexOf("--lang");
    if (flag >= 0) {
        const requested = argv[flag + 1] ?? "";
        const normalized = requested.toLowerCase();
        if (normalized.startsWith("es")) return { lang: "es" };
        if (normalized.startsWith("en")) return { lang: "en" };
        return {
            lang: "en",
            warning: `Note: --lang ${requested || "(missing)"} is not supported (use es or en); showing the demo in English.`,
        };
    }
    const fromEnv = env.MERUNTIME_LANG ?? env.LC_ALL ?? env.LC_MESSAGES ?? env.LANG ?? "";
    return { lang: fromEnv.toLowerCase().startsWith("es") ? "es" : "en" };
}
