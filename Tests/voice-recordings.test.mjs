import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../wwwroot/voice-recordings.js', import.meta.url), 'utf8');
let moduleNonce = 0;
let env;
const realNow = Date.now;
Date.now = () => env?.clock ?? realNow();
after(() => { Date.now = realNow; });

// ZIP written by .NET's ZipArchive (deflate, project inside a "project/" folder).
const dotnetZip = 'UEsDBBQAAAAIAI9Zml1nL7dX3wAAAEwBAAAeAAAAcHJvamVjdC9jb2xkLXJlYWQtcHJvamVjdC5qc29udZDBTsMwDIZfJcq5Le2BSxFCnUCahCiXcWIc3MQtYW0cOSkwTXt3HITEaUfn/+zvV056JF4g6VYbmm3JCLaMabWOysD0gSbpQn8iR0det02hPSwo9ItLquofdpJGwy7kC13fd63awjyTsgBc7f3medOqe5hU5z0USiKMaiK0d7Jo3oHBJOS/XXliNMTW+Snq9vWkRzdnGeQ+V3XdlAMN1RcOi6Cz8/iIR4lFsl8lHS+JYkA4/GoElTnhd+57CV/cgrtj+Ddn440hiybeUlijMHZlSPInT1K0ua7r89v5B1BLAwQUAAAACACPWZpdACPKsAwAAADIAAAAGgAAAHByb2plY3QvYXVkaW8vMDAxLWJvYi53ZWJtY2RiZmFlY2Ac6hQAUEsBAhQAFAAAAAgAj1maXWcvt1ffAAAATAEAAB4AAAAAAAAAAAAAAAAAAAAAAHByb2plY3QvY29sZC1yZWFkLXByb2plY3QuanNvblBLAQIUABQAAAAIAI9Zml0AI8qwDAAAAMgAAAAaAAAAAAAAAAAAAAAAABsBAABwcm9qZWN0L2F1ZGlvLzAwMS1ib2Iud2VibVBLBQYAAAAAAgACAJQAAABfAQAAAAA=';

// ---------- Minimal in-memory IndexedDB ----------

function keyRank(key) {
    if (typeof key === 'number') return 1;
    if (typeof key === 'string') return 3;
    if (Array.isArray(key)) return 5;
    throw new Error(`Invalid key ${key}`);
}

function compareKeys(a, b) {
    const rankA = keyRank(a);
    const rankB = keyRank(b);
    if (rankA !== rankB) return rankA - rankB;
    if (Array.isArray(a)) {
        for (let i = 0; i < Math.min(a.length, b.length); i++) {
            const result = compareKeys(a[i], b[i]);
            if (result !== 0) return result;
        }
        return a.length - b.length;
    }
    return a < b ? -1 : a > b ? 1 : 0;
}

class FakeKeyRange {
    constructor(lower, upper) { this.lower = lower; this.upper = upper; }
    static bound(lower, upper) { return new FakeKeyRange(lower, upper); }
    includes(key) { return compareKeys(key, this.lower) >= 0 && compareKeys(key, this.upper) <= 0; }
}

function createFakeIndexedDB() {
    const databases = new Map();
    let failNextPut = null;

    function matches(query, key) {
        return query instanceof FakeKeyRange ? query.includes(key) : compareKeys(query, key) === 0;
    }

    function openDatabaseObject(data) {
        return {
            onversionchange: null,
            objectStoreNames: { contains: name => data.stores.has(name) },
            createObjectStore(name, { keyPath }) { data.stores.set(name, { keyPath, records: [] }); },
            close() { },
            transaction(names, mode) {
                const transaction = { oncomplete: null, onerror: null, onabort: null, error: null, pending: 0, done: false };
                const finishCheck = () => setTimeout(() => {
                    if (transaction.done || transaction.pending > 0) return;
                    transaction.done = true;
                    transaction.oncomplete?.();
                });
                const request = operation => {
                    const req = { onsuccess: null, onerror: null, result: undefined, error: null };
                    transaction.pending++;
                    setTimeout(() => {
                        transaction.pending--;
                        if (transaction.done) return;
                        try {
                            req.result = operation();
                            req.onsuccess?.();
                        } catch (error) {
                            req.error = error;
                            transaction.error = error;
                            req.onerror?.();
                            transaction.done = true;
                            transaction.onerror?.();
                            return;
                        }
                        finishCheck();
                    });
                    return req;
                };
                transaction.abort = () => {
                    if (transaction.done) return;
                    transaction.done = true;
                    transaction.onabort?.();
                };
                transaction.objectStore = name => {
                    if (!names.includes(name)) throw new Error(`Store ${name} not in transaction`);
                    const store = data.stores.get(name);
                    const keyOf = value => Array.isArray(store.keyPath) ? store.keyPath.map(path => value[path]) : value[store.keyPath];
                    const sorted = () => [...store.records].sort((a, b) => compareKeys(a.key, b.key));
                    const select = query => sorted().filter(record => query === undefined || matches(query, record.key));
                    return {
                        put: value => {
                            assert.equal(mode, 'readwrite');
                            const copy = structuredClone(value);
                            return request(() => {
                                if (failNextPut) {
                                    const error = failNextPut;
                                    failNextPut = null;
                                    throw error;
                                }
                                const key = keyOf(copy);
                                store.records = store.records.filter(record => compareKeys(record.key, key) !== 0);
                                store.records.push({ key, value: copy });
                                return key;
                            });
                        },
                        get: key => request(() => structuredClone(select(key)[0]?.value)),
                        getAll: query => request(() => select(query).map(record => structuredClone(record.value))),
                        getAllKeys: query => request(() => select(query).map(record => structuredClone(record.key))),
                        delete: query => {
                            assert.equal(mode, 'readwrite');
                            return request(() => {
                                store.records = store.records.filter(record => !matches(query, record.key));
                            });
                        },
                    };
                };
                finishCheck();
                return transaction;
            },
        };
    }

    return {
        databases,
        failNextPut(error) { failNextPut = error; },
        records(storeName) { return [...databases.values()][0]?.stores.get(storeName)?.records ?? []; },
        open(name, version) {
            const req = { onupgradeneeded: null, onsuccess: null, onerror: null, result: null };
            setTimeout(() => {
                let data = databases.get(name);
                const upgrade = !data || data.version < version;
                if (!data) {
                    data = { version, stores: new Map() };
                    databases.set(name, data);
                }
                req.result = openDatabaseObject(data);
                if (upgrade) {
                    data.version = version;
                    req.onupgradeneeded?.();
                }
                req.onsuccess?.();
            });
            return req;
        },
    };
}

// ---------- Browser fakes ----------

function createEnvironment({ indexedDB = createFakeIndexedDB(), storage = new Map() } = {}) {
    const state = {
        indexedDB, storage, clock: 1_000_000, timers: [], recorders: [], tracks: [], audios: [], urls: new Map(), revoked: [], downloads: [],
        persistCalls: 0, permission: null, playFailure: null, supportedTypes: ['audio/webm;codecs=opus'], chunk: new Uint8Array([1, 2, 3, 4, 5]),
    };
    let urlCounter = 0;
    class FakeRecorder {
        static isTypeSupported(type) { return state.supportedTypes.includes(type); }
        constructor(stream, options) {
            this.stream = stream;
            this.options = options;
            this.mimeType = options.mimeType ?? '';
            this.state = 'inactive';
            state.recorders.push(this);
        }
        start(slice) { this.slice = slice; this.state = 'recording'; }
        stop() {
            if (this.state === 'inactive') return;
            this.state = 'inactive';
            setTimeout(() => {
                if (state.chunk) this.ondataavailable?.({ data: new Blob([state.chunk], { type: this.mimeType }) });
                this.onstop?.();
            });
        }
    }
    class FakeAudio {
        constructor() { this.paused = true; this.removed = false; state.audios.push(this); }
        play() {
            if (state.playFailure) return Promise.reject(Object.assign(new Error('blocked'), { name: state.playFailure }));
            this.paused = false;
            return Promise.resolve();
        }
        pause() { this.paused = true; }
        removeAttribute() { this.removed = true; }
        load() { }
    }
    globalThis.window = {
        indexedDB, IDBKeyRange: FakeKeyRange, isSecureContext: true, crypto: globalThis.crypto,
        MediaRecorder: FakeRecorder, Audio: FakeAudio,
        localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) },
        setTimeout: (callback, delay) => { state.timers.push({ callback, delay, cleared: false }); return state.timers.length; },
        clearTimeout: id => { if (state.timers[id - 1]) state.timers[id - 1].cleared = true; },
        URL: {
            createObjectURL: blob => { const url = `blob:test-${++urlCounter}`; state.urls.set(url, blob); return url; },
            revokeObjectURL: url => state.revoked.push(url),
        },
        document: {
            body: { append() { } },
            createElement: () => ({ style: {}, click() { state.downloads.push({ href: this.href, name: this.download, blob: state.urls.get(this.href) }); }, remove() { } }),
        },
        navigator: {
            storage: { persisted: async () => false, persist: async () => { state.persistCalls++; return true; } },
            mediaDevices: {
                getUserMedia: async constraints => {
                    state.constraints = constraints;
                    if (state.permission) return state.permission();
                    const track = { stopped: false, stop() { this.stopped = true; } };
                    state.tracks.push(track);
                    return { getTracks: () => [track] };
                },
            },
        },
    };
    return state;
}

async function loadModule(options) {
    env = createEnvironment(options);
    const code = `${source}\n// ${++moduleNonce}`;
    return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

function callbackRecorder() {
    const calls = [];
    return { calls, invokeMethodAsync: (...args) => { calls.push(args); return Promise.resolve(); } };
}

async function waitFor(condition, label = 'condition') {
    for (let i = 0; i < 200; i++) {
        if (condition()) return;
        await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.fail(`Timed out waiting for ${label}`);
}

async function record(module, projectId, lineKey, durationMs = 1500) {
    const callback = callbackRecorder();
    const result = await module.startRecording(projectId, lineKey, 'BOB', 'Dag Anna.', callback);
    assert.deepEqual(result, { started: true, message: '' });
    env.clock += durationMs;
    assert.equal(module.stopRecording(), true);
    await waitFor(() => callback.calls.length > 0, 'recording result');
    return callback.calls[0];
}

const lineKey = 'BOB\u001fDag Anna.';

// ---------- Projects ----------

test('creates a default project once and restores the remembered project in a new session', async () => {
    const indexedDB = createFakeIndexedDB();
    const storage = new Map();
    let module = await loadModule({ indexedDB, storage });
    const first = await module.openProjects('ANNA: Hoi.', 'ANNA');
    assert.equal(first.ok, true);
    assert.equal(first.projects.length, 1);
    assert.equal(first.active.name, 'Mijn project');
    assert.equal(first.active.script, 'ANNA: Hoi.');
    assert.equal(first.active.character, 'ANNA');
    assert.deepEqual(first.recordedKeys, []);

    env.clock += 10;
    const second = await module.createProject('Tweede scène', 'BOB: Hallo.', 'BOB');
    assert.equal(second.projects.length, 2);
    env.clock += 10;
    assert.equal(await module.saveProject({ id: first.active.id, name: 'Eerste scène', script: 'ANNA: Gewijzigd.', character: 'ANNA' }), '');
    await module.loadProject(first.active.id);

    module = await loadModule({ indexedDB, storage });
    const restored = await module.openProjects('genegeerd', '');
    assert.equal(restored.active.id, first.active.id);
    assert.equal(restored.active.name, 'Eerste scène');
    assert.equal(restored.active.script, 'ANNA: Gewijzigd.');
    assert.deepEqual(restored.projects.map(project => project.name), ['Eerste scène', 'Tweede scène']);
});

test('opens the most recently changed project when none is remembered', async () => {
    const indexedDB = createFakeIndexedDB();
    let module = await loadModule({ indexedDB });
    const first = await module.openProjects('', '');
    env.clock += 10;
    const second = await module.createProject('Later', '', '');
    env.clock += 10;
    await module.saveProject({ ...first.active, script: 'ANNA: Nieuw.' });

    module = await loadModule({ indexedDB });
    const restored = await module.openProjects('', '');
    assert.equal(restored.active.id, first.active.id);
    assert.notEqual(restored.active.id, second.active.id);
});

test('gives new projects unique names and cleans up names', async () => {
    const module = await loadModule();
    await module.openProjects('', '');
    const duplicate = await module.createProject('  Mijn   project ', '', '');
    assert.equal(duplicate.active.name, 'Mijn project (2)');
    const empty = await module.createProject('   ', '', '');
    assert.equal(empty.active.name, 'Naamloos project');
    const long = await module.createProject('x'.repeat(200), '', '');
    assert.equal(long.active.name.length, 80);
});

test('deleting a project removes its recordings and opens another project', async () => {
    const module = await loadModule();
    const first = await module.openProjects('BOB: Dag Anna.', 'ANNA');
    env.clock += 10;
    const second = await module.createProject('Weg ermee', 'BOB: Dag Anna.', 'ANNA');
    await record(module, second.active.id, lineKey);
    await record(module, first.active.id, lineKey);
    assert.equal(env.indexedDB.records('recordings').length, 2);

    const afterDelete = await module.deleteProject(second.active.id);
    assert.equal(afterDelete.ok, true);
    assert.equal(afterDelete.active.id, first.active.id);
    assert.deepEqual(afterDelete.recordedKeys, [lineKey]);
    assert.deepEqual(env.indexedDB.records('recordings').map(record => record.key[0]), [first.active.id]);

    const last = await module.deleteProject(first.active.id);
    assert.equal(last.projects.length, 1);
    assert.equal(last.active.name, 'Mijn project');
    assert.equal(last.active.script, '');
    assert.deepEqual(last.recordedKeys, []);
});

test('reports a missing project and unavailable storage', async () => {
    let module = await loadModule();
    await module.openProjects('', '');
    const missing = await module.loadProject('bestaat-niet');
    assert.equal(missing.ok, false);
    assert.match(missing.message, /bestaat niet meer/);
    assert.equal(missing.projects.length, 1);

    module = await loadModule();
    window.indexedDB = undefined;
    const state = await module.openProjects('', '');
    assert.equal(state.ok, false);
    assert.match(state.message, /niet worden bewaard/);
    assert.equal(state.active, null);
    assert.match(module.recordingSupport(), /niet worden bewaard/);
});

test('reports a full disk when saving fails with QuotaExceededError', async () => {
    const module = await loadModule();
    const state = await module.openProjects('', '');
    env.indexedDB.failNextPut(Object.assign(new Error('full'), { name: 'QuotaExceededError' }));
    const message = await module.saveProject({ ...state.active, script: 'veel tekst' });
    assert.match(message, /niet genoeg opslagruimte/);
});

// ---------- Recording ----------

test('records a line, stores the audio and asks for persistent storage', async () => {
    const module = await loadModule();
    const state = await module.openProjects('BOB: Dag Anna.', 'ANNA');
    const [method, projectId, key, saved, message] = await record(module, state.active.id, lineKey);
    assert.deepEqual([method, projectId, key, saved, message], ['OnRecordingFinished', state.active.id, lineKey, true, 'Opname bewaard.']);
    assert.deepEqual(env.constraints, { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    assert.deepEqual(env.recorders[0].options, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 64000 });
    assert.equal(env.tracks[0].stopped, true);
    await waitFor(() => env.persistCalls === 1, 'persist request');

    const [stored] = env.indexedDB.records('recordings');
    assert.deepEqual(stored.key, [state.active.id, lineKey]);
    assert.equal(stored.value.speaker, 'BOB');
    assert.equal(stored.value.mimeType, 'audio/webm;codecs=opus');
    assert.equal(stored.value.durationMs, 1500);
    assert.deepEqual([...new Uint8Array(stored.value.data)], [1, 2, 3, 4, 5]);
    assert.deepEqual((await module.loadProject(state.active.id)).recordedKeys, [lineKey]);
});

test('rejects recordings that are too short or empty', async () => {
    const module = await loadModule();
    const state = await module.openProjects('', '');
    const short = await record(module, state.active.id, lineKey, 100);
    assert.equal(short[3], false);
    assert.match(short[4], /te kort/);
    env.chunk = null;
    const empty = await record(module, state.active.id, lineKey, 2000);
    assert.equal(empty[3], false);
    assert.equal(env.indexedDB.records('recordings').length, 0);
});

test('stops automatically after 60 seconds', async () => {
    const module = await loadModule();
    const state = await module.openProjects('', '');
    const callback = callbackRecorder();
    await module.startRecording(state.active.id, lineKey, 'BOB', 'Dag Anna.', callback);
    const timer = env.timers.find(item => item.delay === 60_000 && !item.cleared);
    assert.ok(timer);
    env.clock += 60_000;
    timer.callback();
    await waitFor(() => callback.calls.length > 0, 'auto stop');
    assert.equal(callback.calls[0][3], true);
    assert.match(callback.calls[0][4], /60 seconden/);
});

test('explains why recording cannot start', async () => {
    const module = await loadModule();
    const state = await module.openProjects('', '');
    env.permission = () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    let result = await module.startRecording(state.active.id, lineKey, 'BOB', '', null);
    assert.equal(result.started, false);
    assert.match(result.message, /Microfoontoegang is geweigerd/);

    env.permission = () => Promise.reject(Object.assign(new Error('none'), { name: 'NotFoundError' }));
    result = await module.startRecording(state.active.id, lineKey, 'BOB', '', null);
    assert.match(result.message, /geen microfoon gevonden/);

    window.isSecureContext = false;
    result = await module.startRecording(state.active.id, lineKey, 'BOB', '', null);
    assert.match(result.message, /HTTPS/);

    window.isSecureContext = true;
    window.MediaRecorder = undefined;
    assert.match(module.recordingSupport(), /kan geen geluid opnemen/);
    assert.equal(module.pickRecordingType(), '');
});

test('picks the first supported recording format', async () => {
    const module = await loadModule();
    env.supportedTypes = ['audio/webm', 'audio/mp4'];
    assert.equal(module.pickRecordingType(), 'audio/mp4');
    env.supportedTypes = [];
    assert.equal(module.pickRecordingType(), '');
});

test('cancelling while the permission prompt is open releases the microphone', async () => {
    const module = await loadModule();
    const state = await module.openProjects('', '');
    let grant;
    const track = { stopped: false, stop() { this.stopped = true; } };
    env.permission = () => new Promise(resolve => { grant = () => resolve({ getTracks: () => [track] }); });
    const callback = callbackRecorder();
    const pending = module.startRecording(state.active.id, lineKey, 'BOB', '', callback);
    await waitFor(() => grant, 'permission prompt');
    module.cancelRecording();
    grant();
    assert.deepEqual(await pending, { started: false, message: '' });
    assert.equal(track.stopped, true);
    assert.equal(env.recorders.length, 0);
    assert.equal(module.stopRecording(), false);
});

test('cancelling an active recording discards it silently', async () => {
    const module = await loadModule();
    const state = await module.openProjects('', '');
    const callback = callbackRecorder();
    await module.startRecording(state.active.id, lineKey, 'BOB', '', callback);
    env.clock += 2000;
    module.cancelRecording();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(callback.calls.length, 0);
    assert.equal(env.tracks[0].stopped, true);
    assert.equal(env.indexedDB.records('recordings').length, 0);
});

test('removes recordings of lines that are no longer in the script', async () => {
    const module = await loadModule();
    const state = await module.openProjects('', '');
    await record(module, state.active.id, lineKey);
    await record(module, state.active.id, 'BOB\u001fOude zin.');
    const result = await module.deleteRecordingsExcept(state.active.id, [lineKey]);
    assert.equal(result.ok, true);
    assert.equal(result.message, '1 oude opname verwijderd.');
    assert.deepEqual(result.recordedKeys, [lineKey]);
    assert.equal(result.active, null);
    assert.equal(await module.deleteRecording(state.active.id, lineKey), '');
    assert.equal(env.indexedDB.records('recordings').length, 0);
});

// ---------- Playback ----------

test('plays a recording at the chosen rate and reports when it ends', async () => {
    const module = await loadModule();
    const state = await module.openProjects('', '');
    await record(module, state.active.id, lineKey);
    const callback = callbackRecorder();
    assert.equal(await module.playRecording(state.active.id, lineKey, callback, 7, 1.25), '');
    const audio = env.audios.at(-1);
    assert.equal(audio.playbackRate, 1.25);
    assert.equal(audio.paused, false);
    const blob = env.urls.get(audio.src);
    assert.equal(blob.type, 'audio/webm;codecs=opus');
    audio.onended();
    await waitFor(() => callback.calls.length === 1, 'complete event');
    assert.deepEqual(callback.calls[0], ['OnAutoCueEvent', 7, 'complete', null]);
    assert.ok(env.revoked.includes(audio.src));

    assert.equal(await module.playRecording(state.active.id, lineKey, callback, 8, 3, 'OnPreviewEvent'), '');
    assert.equal(env.audios.at(-1).playbackRate, 1);
    env.audios.at(-1).onended();
    await waitFor(() => callback.calls.length === 2, 'preview event');
    assert.deepEqual(callback.calls[1], ['OnPreviewEvent', 8, 'complete', null]);
});

test('ignores events from playback that was replaced or stopped', async () => {
    const module = await loadModule();
    const state = await module.openProjects('', '');
    await record(module, state.active.id, lineKey);
    const callback = callbackRecorder();
    await module.playRecording(state.active.id, lineKey, callback, 1, 1);
    const first = env.audios.at(-1);
    const firstEnded = first.onended;
    await module.playRecording(state.active.id, lineKey, callback, 2, 1);
    assert.equal(first.paused, true);
    firstEnded();
    const second = env.audios.at(-1);
    module.stopPlayback();
    assert.equal(second.paused, true);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(callback.calls.length, 0);
});

test('returns playback errors instead of reporting them later', async () => {
    const module = await loadModule();
    const state = await module.openProjects('', '');
    assert.match(await module.playRecording(state.active.id, lineKey, null, 1, 1), /niet meer beschikbaar/);
    await record(module, state.active.id, lineKey);
    env.playFailure = 'NotAllowedError';
    assert.match(await module.playRecording(state.active.id, lineKey, null, 1, 1), /blokkeerde/);
    env.playFailure = 'NotSupportedError';
    assert.match(await module.playRecording(state.active.id, lineKey, null, 1, 1), /formaat/);
});

// ---------- ZIP ----------

test('writes ZIP files that it can read back, compressing text and storing audio', async () => {
    const module = await loadModule();
    const encoder = new TextEncoder();
    const text = encoder.encode('Hallo wereld! '.repeat(50));
    const audio = new Uint8Array(300).map((_, i) => (i * 37) % 256);
    const zip = await module.createZip([
        { name: 'tekst/ë.txt', data: text, compress: true },
        { name: 'audio/1.webm', data: audio },
    ], new Date(2024, 4, 17, 13, 45, 30));
    const bytes = new Uint8Array(await zip.arrayBuffer());
    const view = new DataView(bytes.buffer);
    assert.equal(view.getUint32(0, true), 0x04034b50);
    assert.equal(view.getUint16(6, true), 0x0800);
    assert.equal(view.getUint16(8, true), 8);
    assert.ok(view.getUint32(18, true) < text.length);

    const entries = await module.readZip(zip);
    assert.deepEqual(entries.map(entry => entry.name), ['tekst/ë.txt', 'audio/1.webm']);
    assert.deepEqual(await entries[0].read(10_000), text);
    assert.deepEqual(await entries[1].read(10_000), audio);
    await assert.rejects(entries[0].read(10), /te groot/);
    assert.equal(module.crc32(encoder.encode('123456789')), 0xcbf43926);
});

test('reads a project ZIP created by .NET in a subfolder', async () => {
    const module = await loadModule();
    const archive = await module.readProjectArchive(new Blob([Buffer.from(dotnetZip, 'base64')]));
    assert.equal(archive.name, 'Uit .NET');
    assert.equal(archive.script, 'ANNA: Hallo daar.\nBOB: Dag Anna, alles goed?');
    assert.equal(archive.character, 'ANNA');
    assert.equal(archive.skipped, 0);
    assert.equal(archive.recordings.length, 1);
    const [recording] = archive.recordings;
    assert.equal(recording.lineKey, 'BOB\u001fDag Anna, alles goed?');
    assert.equal(recording.mimeType, 'audio/webm;codecs=opus');
    assert.equal(recording.durationMs, 1500);
    assert.deepEqual([...new Uint8Array(recording.data)], Array.from({ length: 200 }, (_, i) => (i + 1) % 7));
});

test('rejects files that are not intact Cold Read Studio projects', async () => {
    const module = await loadModule();
    await assert.rejects(module.readProjectArchive(new Blob(['dit is geen zip'])), /geen geldig ZIP-bestand/);
    const other = await module.createZip([{ name: 'foto.txt', data: new TextEncoder().encode('hoi') }]);
    await assert.rejects(module.readProjectArchive(other), /geen Cold Read Studio-project/);
    const wrongFormat = await module.createZip([{ name: 'cold-read-project.json', data: new TextEncoder().encode('{"format":"iets anders"}') }]);
    await assert.rejects(module.readProjectArchive(wrongFormat), /geen Cold Read Studio-project/);
    assert.throws(() => module.parseManifest('{"format":"cold-read-studio-project","version":2,"script":""}'), /nieuwere versie/);
    assert.throws(() => module.parseManifest('{nope'), /beschadigd/);

    const valid = await module.buildProjectArchive({ name: 'Test', script: 'A: b' }, []);
    const bytes = new Uint8Array(await valid.arrayBuffer());
    const nameLength = new DataView(bytes.buffer).getUint16(26, true);
    bytes[30 + nameLength] ^= 0xff;
    await assert.rejects(module.readProjectArchive(new Blob([bytes])), /beschadigd/);
});

test('ignores invalid recording entries in a manifest', async () => {
    const module = await loadModule();
    const manifest = module.parseManifest(JSON.stringify({
        format: 'cold-read-studio-project', version: 1, name: '', script: 'A: b',
        recordings: [
            { file: 'audio/1.webm', lineKey: 'A\u001fb', mimeType: 'text/html', durationMs: -5 },
            { file: 'audio/2.webm', lineKey: '' },
            null,
        ],
    }));
    assert.equal(manifest.name, 'Geïmporteerd project');
    assert.equal(manifest.recordings.length, 1);
    assert.equal(manifest.recordings[0].mimeType, 'audio/webm');
    assert.equal(manifest.recordings[0].durationMs, 0);
    assert.equal(manifest.skipped, 2);
});

test('exports a project as ZIP and imports it as a new project with its recordings', async () => {
    const module = await loadModule();
    const state = await module.openProjects('ANNA: Hoi.\nBOB: Dag Anna.', 'ANNA');
    await module.saveProject({ ...state.active, name: 'Scène: één/twee' });
    await record(module, state.active.id, lineKey);

    assert.equal(await module.exportProject(state.active.id), '');
    assert.equal(env.downloads.length, 1);
    const [download] = env.downloads;
    assert.equal(download.name, 'Scène één twee.zip');
    assert.equal(download.blob.type, 'application/zip');
    assert.ok(env.timers.some(timer => timer.delay === 60_000));

    const names = (await module.readZip(download.blob)).map(entry => entry.name);
    assert.deepEqual(names, ['cold-read-project.json', 'script.txt', 'audio/001-bob.webm']);

    const input = { files: [download.blob], value: 'C:\\fakepath\\scene.zip' };
    const imported = await module.importProject(input);
    assert.equal(input.value, '');
    assert.equal(imported.ok, true);
    assert.equal(imported.active.name, 'Scène: één/twee (2)');
    assert.notEqual(imported.active.id, state.active.id);
    assert.equal(imported.active.script, 'ANNA: Hoi.\nBOB: Dag Anna.');
    assert.equal(imported.active.character, 'ANNA');
    assert.deepEqual(imported.recordedKeys, [lineKey]);
    assert.equal(imported.projects.length, 2);
    assert.match(imported.message, /geïmporteerd met 1 opname\./);

    const callback = callbackRecorder();
    assert.equal(await module.playRecording(imported.active.id, lineKey, callback, 1, 1), '');
    const blob = env.urls.get(env.audios.at(-1).src);
    assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3, 4, 5]);
});

test('reports import problems without changing existing projects', async () => {
    const module = await loadModule();
    await module.openProjects('', '');
    const result = await module.importProject({ files: [new Blob(['geen zip'])], value: 'x' });
    assert.equal(result.ok, false);
    assert.match(result.message, /geen geldig ZIP-bestand/);
    assert.equal(result.projects, null);
    assert.equal(env.indexedDB.records('projects').length, 1);
    const none = await module.importProject({ files: [], value: '' });
    assert.deepEqual(none, { ok: false, message: '', projects: null, active: null, recordedKeys: null });
});

test('skips recordings whose audio is missing from the ZIP', async () => {
    const module = await loadModule();
    await module.openProjects('', '');
    const manifest = {
        format: 'cold-read-studio-project', version: 1, name: 'Half', script: 'A: b', character: 'A',
        recordings: [{ file: 'audio/ontbreekt.webm', lineKey: 'B\u001fc', mimeType: 'audio/webm' }],
    };
    const zip = await module.createZip([{ name: 'cold-read-project.json', data: new TextEncoder().encode(JSON.stringify(manifest)) }]);
    const result = await module.importProject({ files: [zip], value: '' });
    assert.equal(result.ok, true);
    assert.deepEqual(result.recordedKeys, []);
    assert.match(result.message, /1 opname is overgeslagen/);
});

test('makes safe download file names', async () => {
    const module = await loadModule();
    assert.equal(module.archiveFileName('Mijn scène'), 'Mijn scène.zip');
    assert.equal(module.archiveFileName('a/b\\c:d*e?"<>|'), 'a b c d e.zip');
    assert.equal(module.archiveFileName('...'), 'cold-read-project.zip');
    assert.equal(module.archiveFileName(''), 'cold-read-project.zip');
});
