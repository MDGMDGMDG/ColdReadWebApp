import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../wwwroot/cold-read.js', import.meta.url), 'utf8');
const module = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

let recognitions;
let callbacks;
let utterances;
let voices;

class FakeRecognition {
    constructor() { recognitions.push(this); }
    start() { this.started = true; }
    abort() { this.aborted = true; }
    result(transcript) { this.onresult({ resultIndex: 0, results: [{ 0: { transcript }, isFinal: true }] }); }
}

function setup() {
    recognitions = [];
    callbacks = [];
    utterances = [];
    voices = [{ name: 'Fenna', lang: 'nl-NL' }, { name: 'Maarten', lang: 'nl-NL' }];
    globalThis.window = {
        isSecureContext: true,
        SpeechRecognition: FakeRecognition,
        setTimeout,
        clearTimeout,
        speechSynthesis: {
            getVoices: () => voices,
            cancel() {},
            speak(utterance) { utterances.push(utterance); },
        },
    };
    globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    return { invokeMethodAsync: async (...args) => { callbacks.push(args); } };
}

test('microphone waits for final words and advances only once', () => {
    const callback = setup();
    module.startListening('Ik vind dit bijzonder intens.', callback, 7);
    const recognition = recognitions[0];
    assert.equal(recognition.lang, 'nl-NL');
    recognition.result('Ik vind dit bijzonder');
    assert.equal(callbacks.length, 0);
    recognition.result('intens');
    assert.deepEqual(callbacks, [['OnAutoCueEvent', 7, 'complete', null]]);
    assert.equal(recognition.aborted, true);
    assert.equal(recognition.onresult, null);
});

test('permission errors stop recognition and are reported', () => {
    const callback = setup();
    module.startListening('Klaar voor actie', callback, 2);
    const recognition = recognitions[0];
    recognition.onerror({ error: 'not-allowed' });
    assert.equal(recognition.aborted, true);
    assert.equal(callbacks[0][2], 'error');
    assert.match(callbacks[0][3], /geweigerd/);
});

test('manual cancellation suppresses old microphone results', () => {
    const callback = setup();
    module.startListening('mijn laatste woorden', callback, 3);
    const recognition = recognitions[0];
    const oldHandler = recognition.onresult;
    module.stopListening();
    oldHandler({ resultIndex: 0, results: [{ 0: { transcript: 'mijn laatste woorden' }, isFinal: true }] });
    assert.equal(callbacks.length, 0);
    assert.equal(recognition.aborted, true);
});

test('recognition restarts and retains recognized words across sessions', async () => {
    const callback = setup();
    module.startListening('dit is een lange zin', callback, 8);
    recognitions[0].result('dit is een lange');
    recognitions[0].onend();
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(recognitions.length, 2);
    recognitions[1].result('zin');
    assert.deepEqual(callbacks, [['OnAutoCueEvent', 8, 'complete', null]]);
});

test('stopping recognition cancels a queued restart', async () => {
    const callback = setup();
    module.startListening('een korte zin', callback, 9);
    recognitions[0].onend();
    module.stopListening();
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(recognitions.length, 1);
    assert.equal(callbacks.length, 0);
});

test('partner speech advances on end only and cancellation invalidates callbacks', async () => {
    const callback = setup();
    await module.speak('Een regel', 'male', callback, 4);
    assert.equal(utterances[0].voice.name, 'Maarten');
    assert.equal(callbacks.length, 0);
    utterances[0].onend();
    assert.deepEqual(callbacks, [['OnAutoCueEvent', 4, 'complete', null]]);
    await module.speak('Nog een regel', 'female', callback, 5);
    const oldEnd = utterances[1].onend;
    module.stopSpeech();
    oldEnd();
    assert.equal(callbacks.length, 1);
});

test('speech errors report failure instead of advancing', async () => {
    const callback = setup();
    await module.speak('Een regel', 'female', callback, 10);
    utterances[0].onerror({ error: 'network' });
    assert.equal(callbacks[0][2], 'error');
    assert.match(callbacks[0][3], /Voorlezen is mislukt/);
});

test('unsupported or insecure contexts report why automation cannot start', () => {
    setup();
    window.isSecureContext = false;
    assert.match(module.automationSupport(), /HTTPS/);
    window.isSecureContext = true;
    delete window.SpeechRecognition;
    assert.match(module.automationSupport(), /spraakherkenning/);
});
