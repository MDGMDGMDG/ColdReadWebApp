import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../wwwroot/cold-read.js', import.meta.url), 'utf8');
const module = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
let voices;
let listeners;
let spoken;
let storage;

function setup() {
    voices = [
        { voiceURI: 'nl-fenna', name: 'Fenna', lang: 'nl-NL' },
        { voiceURI: 'nl-maarten', name: 'Maarten', lang: 'nl-NL' },
        { voiceURI: 'fr-voice', name: 'France', lang: 'fr-FR' },
    ];
    listeners = new Set();
    spoken = [];
    storage = new Map();
    globalThis.window = {
        setTimeout, clearTimeout,
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, value),
        },
        speechSynthesis: {
            getVoices: () => voices,
            addEventListener: (event, listener) => { if (event === 'voiceschanged') listeners.add(listener); },
            removeEventListener: (event, listener) => { if (event === 'voiceschanged') listeners.delete(listener); },
            cancel() {},
            speak: utterance => spoken.push(utterance),
        },
    };
    globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
}

test('lists available voices, prefers Dutch in display, and updates when voices load', () => {
    setup();
    const notifications = [];
    const info = module.watchVoices({ invokeMethodAsync: async (...args) => { notifications.push(args); } });
    assert.equal(info.supported, true);
    assert.deepEqual(info.voices.map(voice => voice.id), ['nl-fenna', 'nl-maarten', 'fr-voice']);
    voices.push({ voiceURI: 'nl-late', name: 'Nieuwe stem', lang: 'nl-BE' });
    for (const listener of listeners) listener();
    assert.equal(notifications[0][0], 'OnVoicesChanged');
    assert.equal(notifications[0][1].some(voice => voice.id === 'nl-late'), true);
    module.unwatchVoices();
    assert.equal(listeners.size, 0);
});

test('reports unsupported speech synthesis', () => {
    setup();
    delete window.speechSynthesis;
    assert.deepEqual(module.watchVoices({}), { supported: false, voices: [] });
});

test('saves and restores independent choices, including roles absent from current script', () => {
    setup();
    assert.equal(module.saveCharacterVoices({ CLAIRE: 'nl-fenna', OBER: 'nl-maarten', ANDER: 'fr-voice' }), '');
    assert.deepEqual(module.loadCharacterVoices(), { voices: { CLAIRE: 'nl-fenna', OBER: 'nl-maarten', ANDER: 'fr-voice' }, message: '' });
    assert.equal(module.saveCharacterVoices({ CLAIRE: 'nl-maarten' }), '');
    assert.deepEqual(module.loadCharacterVoices().voices, { CLAIRE: 'nl-maarten' });
});

test('reports blocked or corrupt storage', () => {
    setup();
    const oldWarn = console.warn;
    console.warn = () => {};
    try {
        storage.set('cold-read.character-voices', '{invalid');
        assert.match(module.loadCharacterVoices().message, /niet worden geladen/);
        window.localStorage.setItem = () => { throw new Error('blocked'); };
        assert.match(module.saveCharacterVoices({ A: 'nl-fenna' }), /opslaan is geblokkeerd/);
    } finally { console.warn = oldWarn; }
});

test('manual and automatic speech use the exact chosen voice and neutral pitch', async () => {
    setup();
    assert.equal(await module.speak('Hallo', 'female', null, 0, 'nl-maarten'), '');
    assert.equal(spoken[0].voice.voiceURI, 'nl-maarten');
    assert.equal(spoken[0].pitch, 1);
    const notifications = [];
    const callback = { invokeMethodAsync: async (...args) => notifications.push(args) };
    assert.equal(await module.speak('Bonjour', 'male', callback, 12, 'fr-voice'), '');
    assert.equal(spoken[1].voice.voiceURI, 'fr-voice');
    assert.equal(spoken[1].lang, 'fr-FR');
    spoken[1].onend();
    assert.deepEqual(notifications[0], ['OnAutoCueEvent', 12, 'complete', null]);
});

test('unavailable selected voice returns an error instead of silently choosing another', async () => {
    setup();
    const result = await module.speak('Hallo', 'female', null, 0, 'missing');
    assert.match(result, /niet beschikbaar/);
    assert.equal(spoken.length, 0);
});

test('automatic selection preserves existing gender preference', async () => {
    setup();
    await module.speak('Hallo', 'male');
    assert.equal(spoken[0].voice.voiceURI, 'nl-maarten');
    await module.speak('Hallo', 'female');
    assert.equal(spoken[1].voice.voiceURI, 'nl-fenna');
});

test('selected voice is used if browser loads voices asynchronously', async () => {
    setup();
    voices = [];
    const pending = module.speak('Hallo', 'female', null, 0, 'later');
    voices.push({ voiceURI: 'later', name: 'Nieuwe stem', lang: 'nl-BE' });
    for (const listener of [...listeners]) listener();
    assert.equal(await pending, '');
    assert.equal(spoken[0].voice.voiceURI, 'later');
    assert.equal(listeners.size, 0);
});

test('stopping pending speech prevents stale voice playback', async () => {
    setup();
    voices = [];
    const pending = module.speak('Oude cue', 'female', null, 0, 'later');
    module.stopSpeech();
    voices.push({ voiceURI: 'later', name: 'Nieuwe stem', lang: 'nl-BE' });
    for (const listener of [...listeners]) listener();
    await pending;
    assert.equal(spoken.length, 0);
    assert.equal(listeners.size, 0);
});

test('speech rate is applied, persisted and limited to supported values', async () => {
    setup();
    assert.equal(module.loadSpeechRate(), 1);
    await module.speak('Hallo', 'female', null, 0, '', 1.5);
    assert.ok(Math.abs(spoken[0].rate - 0.98 * 1.5) < 1e-9);
    await module.speak('Hallo', 'female', null, 0, '', 9);
    assert.ok(Math.abs(spoken[1].rate - 0.98) < 1e-9);
    await module.speak('Hallo', 'female');
    assert.ok(Math.abs(spoken[2].rate - 0.98) < 1e-9);
    module.saveSpeechRate(0.75);
    assert.equal(module.loadSpeechRate(), 0.75);
    storage.set('cold-read.speech-rate', 'snel');
    assert.equal(module.loadSpeechRate(), 1);
    module.saveSpeechRate(3);
    assert.equal(module.loadSpeechRate(), 1);
});

test('difficult lines are saved without duplicates and survive corrupt or blocked storage', () => {
    setup();
    assert.deepEqual(module.loadDifficultLines(), []);
    assert.equal(module.saveDifficultLines(['MIKE\u001fHallo', 'MIKE\u001fHallo', '', 7, 'ANNA\u001fDag']), '');
    assert.deepEqual(module.loadDifficultLines(), ['MIKE\u001fHallo', 'ANNA\u001fDag']);
    module.saveDifficultLines(Array.from({ length: 520 }, (_, index) => `K${index}`));
    const loaded = module.loadDifficultLines();
    assert.equal(loaded.length, 500);
    assert.equal(loaded.at(-1), 'K519');
    const oldWarn = console.warn;
    console.warn = () => {};
    try {
        storage.set('cold-read.difficult-lines', '{kapot');
        assert.deepEqual(module.loadDifficultLines(), []);
        storage.set('cold-read.difficult-lines', '{"a":1}');
        assert.deepEqual(module.loadDifficultLines(), []);
        window.localStorage.setItem = () => { throw new Error('blocked'); };
        assert.match(module.saveDifficultLines(['X']), /opslaan is geblokkeerd/);
        assert.doesNotThrow(() => module.saveSpeechRate(1.25));
    } finally { console.warn = oldWarn; }
});
