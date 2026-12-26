const storageKey = "cold-read.appearance.v1";
const defaults = Object.freeze({
    mode: "simple", theme: "dark", background: "#0b0d10", surface: "#181c23", text: "#f1f1ef",
    accent: "#f3ad50", font: "sans", textScale: 100, cueFont: "mono", cueSize: 31,
});
const fonts = Object.freeze({
    sans: "'DM Sans', system-ui, sans-serif",
    system: "system-ui, -apple-system, 'Segoe UI', sans-serif",
    serif: "Georgia, 'Times New Roman', serif",
    mono: "'DM Mono', ui-monospace, monospace",
});

export function normalize(value) {
    const source = value && typeof value === "object" ? value : {};
    const result = { ...defaults };
    if (["simple", "pro"].includes(source.mode)) result.mode = source.mode;
    if (["dark", "light", "custom"].includes(source.theme)) result.theme = source.theme;
    for (const key of ["background", "surface", "text", "accent"]) {
        if (typeof source[key] === "string" && /^#[0-9a-f]{6}$/i.test(source[key])) result[key] = source[key];
    }
    for (const key of ["font", "cueFont"]) {
        if (Object.hasOwn(fonts, source[key])) result[key] = source[key];
    }
    if (Number.isFinite(source.textScale)) result.textScale = Math.round(Math.max(100, Math.min(150, source.textScale)));
    if (Number.isFinite(source.cueSize)) result.cueSize = Math.round(Math.max(18, Math.min(64, source.cueSize)));
    return result;
}

function luminance(hex) {
    const channels = hex.slice(1).match(/../g).map(channel => {
        const value = parseInt(channel, 16) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(a, b) {
    const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (values[0] + 0.05) / (values[1] + 0.05);
}

function readable(background, preferred) {
    if (contrast(background, preferred) >= 4.5) return preferred;
    return contrast(background, "#ffffff") > contrast(background, "#101010") ? "#ffffff" : "#101010";
}

export function apply(value) {
    const settings = normalize(value);
    const root = document.documentElement;
    const palette = settings.theme === "light"
        ? { background: "#f4f5f8", surface: "#ffffff", text: "#202735", accent: "#985409" }
        : settings.theme === "custom" ? settings
            : { background: defaults.background, surface: defaults.surface, text: defaults.text, accent: defaults.accent };
    const pageText = readable(palette.background, palette.text);
    const panelText = readable(palette.surface, palette.text);
    root.dataset.theme = settings.theme;
    root.dataset.ui = settings.mode;
    root.dataset.scheme = luminance(palette.background) > 0.4 ? "light" : "dark";
    root.style.colorScheme = root.dataset.scheme;
    const tokens = {
        "--bg": palette.background, "--surface": palette.surface, "--text": pageText,
        "--panel-text": panelText, "--muted": panelText,
        "--amber": readable(palette.background, palette.accent),
        "--bright": readable(palette.surface, palette.accent), "--theme-accent": palette.accent,
        "--accent-ink": readable(palette.accent, "#101010"),
        "--line": `color-mix(in srgb, ${panelText} 22%, ${palette.surface})`,
        "--ui-font": fonts[settings.font], "--cue-font": fonts[settings.cueFont],
        "--text-scale": String(settings.textScale / 100), "--cue-size": `${settings.cueSize}px`,
    };
    for (const [name, content] of Object.entries(tokens)) root.style.setProperty(name, content);
    return pageText !== palette.text || panelText !== palette.text
        ? "Tekstkleur aangepast voor voldoende contrast." : "";
}

export function load() {
    let settings = { ...defaults };
    let message = "";
    try {
        const stored = window.localStorage.getItem(storageKey);
        if (stored) settings = normalize(JSON.parse(stored));
    } catch (error) {
        console.warn("Weergave-instellingen konden niet worden geladen:", error);
        message = "Opgeslagen instellingen konden niet worden geladen. Standaardwaarden worden gebruikt.";
    }
    const contrastMessage = apply(settings);
    return { settings, message: [message, contrastMessage].filter(Boolean).join(" ") };
}

export function save(value) {
    const settings = normalize(value);
    const message = apply(settings);
    try {
        window.localStorage.setItem(storageKey, JSON.stringify(settings));
        return message || "Instellingen opgeslagen.";
    } catch (error) {
        console.warn("Weergave-instellingen konden niet worden opgeslagen:", error);
        return "Wijzigingen zijn toegepast, maar opslaan is geblokkeerd door je browser.";
    }
}

export function openDialog(dialog) {
    if (!dialog.open) dialog.showModal();
}

export function closeDialog(dialog, trigger) {
    dialog.close();
    // The trigger may have been replaced after switching between Simpel and Pro.
    if (trigger && trigger.isConnected !== false) trigger.focus();
}

if (typeof document !== "undefined") load();
