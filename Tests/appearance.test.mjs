import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../wwwroot/appearance.js', import.meta.url), 'utf8');
const appearance = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

function setup(initial = null) {
    const tokens = new Map();
    const stored = new Map(initial ? [['cold-read.appearance.v1', initial]] : []);
    globalThis.document = { documentElement: { dataset: {}, style: { setProperty: (key, value) => tokens.set(key, value) } } };
    globalThis.window = { localStorage: {
        getItem: key => stored.get(key) ?? null,
        setItem: (key, value) => stored.set(key, value),
    } };
    return { tokens, stored };
}

test('first visit uses dark theme with independent cue typography', () => {
    const { tokens } = setup();
    const result = appearance.load();
    assert.equal(result.settings.theme, 'dark');
    assert.equal(tokens.get('--bg'), '#0b0d10');
    assert.equal(tokens.get('--cue-size'), '31px');
    assert.match(tokens.get('--cue-font'), /DM Mono/);
    assert.match(tokens.get('--ui-font'), /DM Sans/);
});

test('light theme switches page, panel, text, accent and browser color scheme', () => {
    const { tokens } = setup();
    appearance.save({ theme: 'light' });
    assert.equal(document.documentElement.dataset.theme, 'light');
    assert.equal(document.documentElement.style.colorScheme, 'light');
    assert.equal(tokens.get('--bg'), '#f4f5f8');
    assert.equal(tokens.get('--surface'), '#ffffff');
    assert.equal(tokens.get('--panel-text'), '#202735');
    assert.equal(tokens.get('--theme-accent'), '#985409');
});

test('custom palette and both font settings survive reload', () => {
    const { tokens } = setup();
    const settings = { mode: 'pro', theme: 'custom', background: '#112233', surface: '#223344', text: '#ffffff', accent: '#aabbcc', font: 'serif', cueFont: 'system', textScale: 140, cueSize: 54 };
    appearance.save(settings);
    tokens.clear();
    const loaded = appearance.load();
    assert.deepEqual(loaded.settings, settings);
    assert.equal(tokens.get('--bg'), settings.background);
    assert.equal(tokens.get('--surface'), settings.surface);
    assert.equal(tokens.get('--theme-accent'), settings.accent);
    assert.match(tokens.get('--ui-font'), /Georgia/);
    assert.match(tokens.get('--cue-font'), /system-ui/);
    assert.equal(tokens.get('--text-scale'), '1.4');
    assert.equal(tokens.get('--cue-size'), '54px');
});

test('custom text remains readable for mixed light and dark surfaces', () => {
    const { tokens } = setup();
    const message = appearance.save({ theme: 'custom', background: '#ffffff', surface: '#000000', text: '#ffffff', accent: '#ffffff' });
    assert.equal(tokens.get('--text'), '#101010');
    assert.equal(tokens.get('--panel-text'), '#ffffff');
    assert.equal(tokens.get('--accent-ink'), '#101010');
    assert.match(message, /contrast/);
});

test('invalid persisted values cannot inject CSS and sizes stay in bounds', () => {
    const result = appearance.normalize({ theme: 'unknown', background: 'url(https://example.com)', surface: '#fff', font: '__proto__', cueFont: 'fantasy', cueSize: 999, textScale: -1 });
    assert.equal(result.theme, 'dark');
    assert.equal(result.background, '#0b0d10');
    assert.equal(result.surface, '#181c23');
    assert.equal(result.font, 'sans');
    assert.equal(result.cueFont, 'mono');
    assert.equal(result.cueSize, 64);
    assert.equal(result.textScale, 100);
});

test('corrupt storage recovers explicitly without preventing rendering', () => {
    const { tokens } = setup('{invalid');
    const originalWarn = console.warn;
    const warnings = [];
    console.warn = (...args) => warnings.push(args);
    try {
        const result = appearance.load();
        assert.equal(result.settings.theme, 'dark');
        assert.match(result.message, /niet worden geladen/);
        assert.equal(tokens.get('--cue-size'), '31px');
        assert.equal(warnings.length, 1);
    } finally { console.warn = originalWarn; }
});

test('blocked storage applies changes and reports inability to persist', () => {
    const { tokens } = setup();
    window.localStorage.setItem = () => { throw new Error('blocked'); };
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
        const result = appearance.save({ theme: 'light', cueSize: 44 });
        assert.match(result, /opslaan is geblokkeerd/);
        assert.equal(tokens.get('--bg'), '#f4f5f8');
        assert.equal(tokens.get('--cue-size'), '44px');
    } finally { console.warn = originalWarn; }
});

test('reset restores all default settings', () => {
    setup();
    appearance.save({ theme: 'light', cueFont: 'serif', cueSize: 64, textScale: 150 });
    appearance.save({});
    const result = appearance.load();
    assert.equal(result.settings.theme, 'dark');
    assert.equal(result.settings.cueSize, 31);
    assert.equal(result.settings.cueFont, 'mono');
    assert.equal(result.settings.textScale, 100);
});

test('first visit uses the simple version and marks the page for it', () => {
    setup();
    const result = appearance.load();
    assert.equal(result.settings.mode, 'simple');
    assert.equal(document.documentElement.dataset.ui, 'simple');
    assert.equal(document.documentElement.dataset.scheme, 'dark');
});

test('pro version and light scheme survive reload, invalid modes fall back to simple', () => {
    setup();
    appearance.save({ mode: 'pro', theme: 'light' });
    const loaded = appearance.load();
    assert.equal(loaded.settings.mode, 'pro');
    assert.equal(document.documentElement.dataset.ui, 'pro');
    assert.equal(document.documentElement.dataset.scheme, 'light');
    assert.equal(appearance.normalize({ mode: 'expert' }).mode, 'simple');
});

test('closing the dialog skips focus when the trigger was removed from the page', () => {
    let focused = 0;
    const dialog = { open: true, close() { this.open = false; } };
    appearance.closeDialog(dialog, { isConnected: false, focus() { focused++; } });
    appearance.closeDialog(dialog, null);
    assert.equal(focused, 0);
});

test('dialog uses native modal behavior and restores trigger focus on close', () => {
    let opened = 0;
    let closed = 0;
    let focused = 0;
    const dialog = { open: false, showModal() { opened++; this.open = true; }, close() { closed++; this.open = false; } };
    appearance.openDialog(dialog);
    appearance.openDialog(dialog);
    assert.equal(opened, 1);
    appearance.closeDialog(dialog, { focus() { focused++; } });
    assert.equal(closed, 1);
    assert.equal(focused, 1);
});
