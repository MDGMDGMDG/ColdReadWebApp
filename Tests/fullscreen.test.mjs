import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../wwwroot/fullscreen.js', import.meta.url), 'utf8');
const { toggleFullscreen } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

test('requests fullscreen from the document element', async () => {
    let requests = 0;
    const doc = { fullscreenEnabled: true, fullscreenElement: null, documentElement: { requestFullscreen: async () => { requests++; } } };
    assert.equal(await toggleFullscreen(doc), '');
    assert.equal(requests, 1);
});

test('exits fullscreen even if new requests are disabled', async () => {
    let exits = 0;
    const doc = { fullscreenEnabled: false, fullscreenElement: {}, documentElement: {}, exitFullscreen: async () => { exits++; } };
    assert.equal(await toggleFullscreen(doc), '');
    assert.equal(exits, 1);
});

test('explains the iPhone alternative when fullscreen is unavailable', async () => {
    const message = await toggleFullscreen({ fullscreenEnabled: false, fullscreenElement: null, documentElement: {} });
    assert.match(message, /iPhone.*Zet op beginscherm/);
});

test('reports a rejected fullscreen request', async () => {
    const originalWarn = console.warn;
    const warnings = [];
    console.warn = (...args) => warnings.push(args);
    try {
        const doc = { fullscreenEnabled: true, fullscreenElement: null, documentElement: { requestFullscreen: async () => { throw new Error('denied'); } } };
        assert.match(await toggleFullscreen(doc), /kon niet/);
        assert.equal(warnings.length, 1);
    } finally {
        console.warn = originalWarn;
    }
});
