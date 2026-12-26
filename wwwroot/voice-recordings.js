// Local projects and self-recorded voice lines. Everything is stored in this browser (IndexedDB);
// a project can be moved or backed up as a ZIP file with export/import.
const databaseName = "cold-read-studio";
const databaseVersion = 1;
const activeProjectStorageKey = "cold-read.active-project";
const projectFormat = "cold-read-studio-project";
const manifestName = "cold-read-project.json";
const maxRecordingMs = 60_000;
const minRecordingMs = 400;
const maxImportBytes = 300 * 1024 * 1024;
const maxAudioBytes = 25 * 1024 * 1024;
const maxManifestBytes = 5 * 1024 * 1024;
const maxScriptLength = 2_000_000;
const maxNameLength = 80;
const maxLineKeyLength = 10_000;
const speechRates = [0.75, 1, 1.25, 1.5];
const recordingTypes = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"];
const storageFailure = "Projecten en opnames kunnen in deze browser niet worden bewaard. Controleer of je geen privévenster gebruikt en of deze site gegevens mag opslaan.";
const corruptArchive = "Dit ZIP-bestand is beschadigd of onvolledig.";

class UserError extends Error { }

function describe(error, fallback) {
    if (error instanceof UserError) return error.message;
    if (error?.name === "QuotaExceededError") return "Er is niet genoeg opslagruimte in deze browser. Verwijder oude projecten of opnames en probeer het opnieuw.";
    return fallback;
}

// ---------- IndexedDB ----------

let databasePromise = null;

function openDatabase() {
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve, reject) => {
        const factory = window.indexedDB;
        if (!factory) throw new Error("IndexedDB wordt niet ondersteund");
        const request = factory.open(databaseName, databaseVersion);
        request.onupgradeneeded = () => {
            const database = request.result;
            if (!database.objectStoreNames.contains("projects")) database.createObjectStore("projects", { keyPath: "id" });
            if (!database.objectStoreNames.contains("recordings")) database.createObjectStore("recordings", { keyPath: ["projectId", "lineKey"] });
        };
        request.onsuccess = () => {
            const database = request.result;
            database.onversionchange = () => {
                database.close();
                databasePromise = null;
            };
            resolve(database);
        };
        request.onerror = () => reject(request.error);
    });
    databasePromise.catch(() => { databasePromise = null; });
    return databasePromise;
}

function requestResult(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

// Runs work inside one transaction and resolves with its result once the transaction has committed.
async function transact(storeNames, mode, work) {
    const database = await openDatabase();
    return new Promise((resolve, reject) => {
        const transaction = database.transaction(storeNames, mode);
        let result;
        let failed = false;
        const fail = error => {
            if (failed) return;
            failed = true;
            reject(error);
        };
        transaction.oncomplete = () => { if (!failed) resolve(result); };
        transaction.onerror = () => fail(transaction.error);
        transaction.onabort = () => fail(transaction.error ?? new Error("Opslaan is afgebroken"));
        let pending;
        try {
            pending = Promise.resolve(work(transaction));
        } catch (error) {
            pending = Promise.reject(error);
        }
        pending.then(value => { result = value; }, error => {
            fail(error);
            try { transaction.abort(); } catch { }
        });
    });
}

function projectRange(projectId) {
    return window.IDBKeyRange.bound([projectId], [projectId, []]);
}

// ---------- Projects ----------

function newId() {
    return window.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function cleanName(name, fallback = "Naamloos project") {
    const value = typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, maxNameLength).trim() : "";
    return value || fallback;
}

function cleanText(value, maxLength) {
    return typeof value === "string" ? value.slice(0, maxLength) : "";
}

function toSummary(project) {
    return { id: project.id, name: project.name, updatedAt: project.updatedAt ?? 0 };
}

function toActive(project) {
    return { id: project.id, name: project.name, script: project.script ?? "", character: project.character ?? "" };
}

async function listProjects() {
    const projects = await transact(["projects"], "readonly", transaction => requestResult(transaction.objectStore("projects").getAll()));
    return projects.map(toSummary).sort((a, b) => a.name.localeCompare(b.name, "nl", { sensitivity: "base" }) || a.updatedAt - b.updatedAt);
}

function getProject(id) {
    return transact(["projects"], "readonly", transaction => requestResult(transaction.objectStore("projects").get(id)));
}

function mostRecent(projects) {
    return projects.reduce((latest, project) => project.updatedAt > latest.updatedAt ? project : latest);
}

async function insertProject(name, script, character, recordings = []) {
    const now = Date.now();
    const project = { id: newId(), name: cleanName(name), script: cleanText(script, maxScriptLength), character: cleanText(character, 100), createdAt: now, updatedAt: now };
    await transact(["projects", "recordings"], "readwrite", transaction => {
        transaction.objectStore("projects").put(project);
        const store = transaction.objectStore("recordings");
        for (const recording of recordings) store.put({ ...recording, projectId: project.id });
    });
    return project;
}

async function recordedKeys(projectId) {
    const keys = await transact(["recordings"], "readonly", transaction => requestResult(transaction.objectStore("recordings").getAllKeys(projectRange(projectId))));
    return keys.map(key => key[1]);
}

function rememberActive(id) {
    try { window.localStorage?.setItem(activeProjectStorageKey, id); } catch { }
}

function recallActive() {
    try { return window.localStorage?.getItem(activeProjectStorageKey) ?? ""; } catch { return ""; }
}

async function projectState(project, message = "") {
    rememberActive(project.id);
    return { ok: true, message, projects: await listProjects(), active: toActive(project), recordedKeys: await recordedKeys(project.id) };
}

function failure(message) {
    return { ok: false, message, projects: null, active: null, recordedKeys: null };
}

function uniqueName(name, projects) {
    const taken = new Set(projects.map(project => project.name.toLocaleLowerCase("nl")));
    if (!taken.has(name.toLocaleLowerCase("nl"))) return name;
    for (let number = 2; ; number++) {
        const candidate = `${name.slice(0, maxNameLength - 6)} (${number})`;
        if (!taken.has(candidate.toLocaleLowerCase("nl"))) return candidate;
    }
}

export async function openProjects(defaultScript = "", defaultCharacter = "") {
    try {
        const projects = await listProjects();
        if (projects.length === 0) return await projectState(await insertProject("Mijn project", defaultScript, defaultCharacter));
        const wanted = recallActive();
        const summary = projects.find(project => project.id === wanted) ?? mostRecent(projects);
        return await projectState(await getProject(summary.id));
    } catch (error) {
        console.warn("Lokale projecten konden niet worden geopend:", error);
        return failure(storageFailure);
    }
}

export async function loadProject(id) {
    try {
        const project = await getProject(id);
        if (!project) return { ...failure("Dit project bestaat niet meer."), projects: await listProjects() };
        return await projectState(project);
    } catch (error) {
        console.warn("Project kon niet worden geopend:", error);
        return failure("Het project kon niet worden geopend.");
    }
}

export async function createProject(name, script = "", character = "") {
    try {
        return await projectState(await insertProject(uniqueName(cleanName(name), await listProjects()), script, character));
    } catch (error) {
        console.warn("Project kon niet worden aangemaakt:", error);
        return failure(describe(error, "Het nieuwe project kon niet worden aangemaakt."));
    }
}

export async function saveProject(data) {
    if (!data?.id) return "";
    try {
        await transact(["projects"], "readwrite", async transaction => {
            const store = transaction.objectStore("projects");
            const existing = await requestResult(store.get(data.id));
            store.put({
                createdAt: Date.now(),
                ...existing,
                id: data.id,
                name: cleanName(data.name),
                script: cleanText(data.script, maxScriptLength),
                character: cleanText(data.character, 100),
                updatedAt: Date.now(),
            });
        });
        return "";
    } catch (error) {
        console.warn("Project kon niet worden bewaard:", error);
        return describe(error, "Je wijzigingen konden niet worden bewaard in deze browser.");
    }
}

export async function deleteProject(id) {
    try {
        await transact(["projects", "recordings"], "readwrite", transaction => {
            transaction.objectStore("projects").delete(id);
            transaction.objectStore("recordings").delete(projectRange(id));
        });
        const projects = await listProjects();
        const next = projects.length === 0 ? await insertProject("Mijn project", "", "") : await getProject(mostRecent(projects).id);
        return await projectState(next, "Project verwijderd.");
    } catch (error) {
        console.warn("Project kon niet worden verwijderd:", error);
        return failure("Het project kon niet worden verwijderd.");
    }
}

// ---------- Recordings ----------

function putRecording(recording) {
    return transact(["recordings"], "readwrite", transaction => { transaction.objectStore("recordings").put(recording); });
}

function getRecording(projectId, lineKey) {
    return transact(["recordings"], "readonly", transaction => requestResult(transaction.objectStore("recordings").get([projectId, lineKey])));
}

export async function deleteRecording(projectId, lineKey) {
    try {
        await transact(["recordings"], "readwrite", transaction => { transaction.objectStore("recordings").delete([projectId, lineKey]); });
        return "";
    } catch (error) {
        console.warn("Opname kon niet worden verwijderd:", error);
        return "De opname kon niet worden verwijderd.";
    }
}

// Removes recordings whose line no longer exists in the script.
export async function deleteRecordingsExcept(projectId, keepKeys) {
    try {
        const keep = new Set(Array.isArray(keepKeys) ? keepKeys : []);
        const keys = await recordedKeys(projectId);
        const remove = keys.filter(key => !keep.has(key));
        await transact(["recordings"], "readwrite", transaction => {
            const store = transaction.objectStore("recordings");
            for (const key of remove) store.delete([projectId, key]);
        });
        const message = remove.length === 1 ? "1 oude opname verwijderd." : `${remove.length} oude opnames verwijderd.`;
        return { ok: true, message, projects: null, active: null, recordedKeys: keys.filter(key => keep.has(key)) };
    } catch (error) {
        console.warn("Oude opnames konden niet worden verwijderd:", error);
        return failure("De oude opnames konden niet worden verwijderd.");
    }
}

export function recordingSupport() {
    if (!window.isSecureContext) return "Gebruik HTTPS of localhost om met je microfoon op te nemen.";
    if (!window.navigator?.mediaDevices?.getUserMedia || typeof window.MediaRecorder !== "function") return "Deze browser kan geen geluid opnemen. Gebruik een recente versie van Chrome, Edge, Firefox of Safari.";
    if (!window.indexedDB) return storageFailure;
    return "";
}

export function pickRecordingType() {
    if (typeof window.MediaRecorder?.isTypeSupported !== "function") return "";
    return recordingTypes.find(type => {
        try { return window.MediaRecorder.isTypeSupported(type); } catch { return false; }
    }) ?? "";
}

function microphoneError(error) {
    switch (error?.name) {
        case "NotAllowedError":
        case "SecurityError":
            return "Microfoontoegang is geweigerd. Sta de microfoon toe via het slotje in de adresbalk en probeer het opnieuw.";
        case "NotFoundError":
        case "OverconstrainedError":
            return "Er is geen microfoon gevonden. Sluit een microfoon aan en probeer het opnieuw.";
        case "NotReadableError":
        case "AbortError":
            return "De microfoon is bezet door een ander programma of kon niet starten.";
        default:
            return `De microfoon kon niet starten${error?.message ? `: ${error.message}` : "."}`;
    }
}

function stopTracks(stream) {
    for (const track of stream?.getTracks?.() ?? []) {
        try { track.stop(); } catch { }
    }
}

let recordingToken = 0;
let activeRecording = null;

export async function startRecording(projectId, lineKey, speaker, text, callback) {
    cancelRecording();
    stopPlayback();
    const support = recordingSupport();
    if (support) return { started: false, message: support };
    if (!projectId || !lineKey) return { started: false, message: "Er is geen project geopend om de opname in te bewaren." };
    const token = recordingToken;
    let stream;
    try {
        stream = await window.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (error) {
        return { started: false, message: token === recordingToken ? microphoneError(error) : "" };
    }
    // Cancelled while the permission prompt was open.
    if (token !== recordingToken) {
        stopTracks(stream);
        return { started: false, message: "" };
    }
    const mimeType = pickRecordingType();
    let recorder;
    try {
        recorder = new window.MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 64000 } : { audioBitsPerSecond: 64000 });
    } catch (error) {
        stopTracks(stream);
        return { started: false, message: `Opnemen kon niet starten: ${error.message}` };
    }
    const session = {
        recorder, stream, callback, projectId, lineKey, mimeType,
        speaker: String(speaker ?? ""), text: String(text ?? ""),
        chunks: [], startedAt: Date.now(), timer: 0,
        cancelled: false, finished: false, timedOut: false, error: "",
    };
    recorder.ondataavailable = event => { if (event.data && event.data.size > 0) session.chunks.push(event.data); };
    recorder.onerror = event => { session.error = event?.error?.message || event?.error?.name || "onbekende fout"; };
    recorder.onstop = () => { void finishRecording(session); };
    try {
        recorder.start(1000);
    } catch (error) {
        stopTracks(stream);
        return { started: false, message: `Opnemen kon niet starten: ${error.message}` };
    }
    session.timer = window.setTimeout(() => {
        session.timedOut = true;
        stopRecording();
    }, maxRecordingMs);
    activeRecording = session;
    return { started: true, message: "" };
}

// Stops the active recording; the result is reported through OnRecordingFinished.
export function stopRecording() {
    const session = activeRecording;
    if (!session) return false;
    window.clearTimeout(session.timer);
    try {
        if (session.recorder.state !== "inactive") session.recorder.stop();
        else void finishRecording(session);
    } catch {
        void finishRecording(session);
    }
    return true;
}

// Discards the active or pending recording without saving or reporting it.
export function cancelRecording() {
    recordingToken++;
    const session = activeRecording;
    activeRecording = null;
    if (!session) return;
    session.cancelled = true;
    window.clearTimeout(session.timer);
    try { if (session.recorder.state !== "inactive") session.recorder.stop(); } catch { }
    stopTracks(session.stream);
}

async function finishRecording(session) {
    if (session.finished) return;
    session.finished = true;
    window.clearTimeout(session.timer);
    stopTracks(session.stream);
    if (activeRecording === session) activeRecording = null;
    if (session.cancelled) return;
    const report = (saved, message) => session.callback?.invokeMethodAsync("OnRecordingFinished", session.projectId, session.lineKey, saved, message)
        .catch(error => console.error("Opnamestatus kon niet worden doorgegeven:", error));
    if (session.error) return report(false, `De opname is mislukt (${session.error}). Probeer het opnieuw.`);
    const durationMs = Date.now() - session.startedAt;
    const mimeType = session.recorder.mimeType || session.mimeType || session.chunks[0]?.type || "audio/webm";
    const blob = new Blob(session.chunks, { type: mimeType });
    if (blob.size === 0 || durationMs < minRecordingMs) return report(false, "De opname was te kort. Probeer het opnieuw.");
    try {
        const data = await blob.arrayBuffer();
        await putRecording({
            projectId: session.projectId, lineKey: session.lineKey, speaker: session.speaker, text: session.text,
            mimeType, data, size: data.byteLength, durationMs, createdAt: Date.now(),
        });
        void requestPersistentStorage();
        return report(true, session.timedOut ? "Opname bewaard. Na 60 seconden is de opname automatisch gestopt." : "Opname bewaard.");
    } catch (error) {
        console.warn("Opname kon niet worden bewaard:", error);
        return report(false, describe(error, "De opname kon niet worden bewaard in deze browser."));
    }
}

let persistenceRequested = false;

// Asks the browser not to evict the recordings automatically when storage runs low.
async function requestPersistentStorage() {
    if (persistenceRequested) return;
    persistenceRequested = true;
    try {
        const storage = window.navigator?.storage;
        if (storage?.persist && !(await storage.persisted?.())) await storage.persist();
    } catch { }
}

// ---------- Playback ----------

let playbackToken = 0;
let activeAudio = null;
let activeAudioUrl = "";

function normalizeRate(rate) {
    const value = Number(rate);
    return speechRates.includes(value) ? value : 1;
}

function releaseAudio() {
    const audio = activeAudio;
    activeAudio = null;
    if (audio) {
        audio.onended = null;
        audio.onerror = null;
        try { audio.pause(); } catch { }
        try {
            audio.removeAttribute?.("src");
            audio.load?.();
        } catch { }
    }
    if (activeAudioUrl) {
        window.URL.revokeObjectURL(activeAudioUrl);
        activeAudioUrl = "";
    }
}

export function stopPlayback() {
    playbackToken++;
    releaseAudio();
}

function playbackError(error) {
    if (error?.name === "NotAllowedError") return "De browser blokkeerde het afspelen van je opname. Klik op de pagina en probeer het opnieuw.";
    if (error?.name === "NotSupportedError") return "Deze browser kan het formaat van je opname niet afspelen. Neem de zin opnieuw op in deze browser.";
    return "Je opname kon niet worden afgespeeld.";
}

export async function playRecording(projectId, lineKey, callback = null, generation = 0, rate = 1, methodName = "OnAutoCueEvent") {
    stopPlayback();
    const token = playbackToken;
    let recording;
    try {
        recording = await getRecording(projectId, lineKey);
    } catch (error) {
        console.warn("Opname kon niet worden geladen:", error);
        return token === playbackToken ? "Je opname kon niet worden geladen." : "";
    }
    if (token !== playbackToken) return "";
    if (!recording?.data) return "Deze opname is niet meer beschikbaar.";

    const url = window.URL.createObjectURL(new Blob([recording.data], { type: recording.mimeType || "audio/webm" }));
    const audio = new window.Audio();
    activeAudio = audio;
    activeAudioUrl = url;
    let started = false;
    const finish = (eventName, detail = null) => {
        if (token !== playbackToken) return;
        releaseAudio();
        if (callback) {
            void callback.invokeMethodAsync(methodName, generation, eventName, detail).catch(error => {
                stopPlayback();
                console.error("Afspeelstatus kon niet worden doorgegeven:", error);
            });
        }
    };
    audio.onended = () => finish("complete");
    // Errors before playback starts reject play() and are returned to the caller instead.
    audio.onerror = () => { if (started) finish("error", "Je opname kon niet verder worden afgespeeld. Ga handmatig verder."); };
    audio.preload = "auto";
    audio.src = url;
    audio.playbackRate = normalizeRate(rate);
    if ("preservesPitch" in audio) audio.preservesPitch = true;
    try {
        await audio.play();
        started = true;
    } catch (error) {
        if (token !== playbackToken) return "";
        releaseAudio();
        return playbackError(error);
    }
    return "";
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", () => {
        cancelRecording();
        stopPlayback();
    });
}

// ---------- ZIP (store + deflate, no ZIP64) ----------

const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
    }
    return table;
})();

export function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

function supportsFormat(StreamType) {
    if (typeof StreamType !== "function") return false;
    try {
        new StreamType("deflate-raw");
        return true;
    } catch {
        return false;
    }
}

async function deflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflate(blob, expectedSize) {
    if (!supportsFormat(globalThis.DecompressionStream)) throw new UserError("Deze browser kan dit gecomprimeerde ZIP-bestand niet openen.");
    const reader = blob.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const output = new Uint8Array(expectedSize);
    let length = 0;
    for (;;) {
        let chunk;
        try {
            chunk = await reader.read();
        } catch {
            throw new UserError(corruptArchive);
        }
        const { done, value } = chunk;
        if (done) break;
        if (length + value.length > expectedSize) {
            await reader.cancel().catch(() => { });
            throw new UserError(corruptArchive);
        }
        output.set(value, length);
        length += value.length;
    }
    return output.subarray(0, length);
}

function dosDateTime(date) {
    const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
    return {
        time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
        date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
    };
}

// entries: [{ name, data: Uint8Array, compress?: boolean }]
export async function createZip(entries, date = new Date()) {
    if (entries.length > 0xffff) throw new UserError("Dit project bevat te veel opnames om te exporteren.");
    const encoder = new TextEncoder();
    const canCompress = supportsFormat(globalThis.CompressionStream);
    const { time, date: day } = dosDateTime(date);
    const parts = [];
    const directory = [];
    let offset = 0;
    for (const entry of entries) {
        const name = encoder.encode(entry.name);
        const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
        const crc = crc32(data);
        let method = 0;
        let stored = data;
        if (entry.compress && canCompress) {
            const deflated = await deflate(data);
            if (deflated.length < data.length) {
                method = 8;
                stored = deflated;
            }
        }
        if (offset + 30 + name.length + stored.length > 0xffffffff) throw new UserError("Dit project is te groot om als ZIP te exporteren.");

        const local = new DataView(new ArrayBuffer(30));
        local.setUint32(0, 0x04034b50, true);
        local.setUint16(4, 20, true);
        local.setUint16(6, 0x0800, true);
        local.setUint16(8, method, true);
        local.setUint16(10, time, true);
        local.setUint16(12, day, true);
        local.setUint32(14, crc, true);
        local.setUint32(18, stored.length, true);
        local.setUint32(22, data.length, true);
        local.setUint16(26, name.length, true);
        parts.push(local, name, stored);

        const header = new DataView(new ArrayBuffer(46));
        header.setUint32(0, 0x02014b50, true);
        header.setUint16(4, 20, true);
        header.setUint16(6, 20, true);
        header.setUint16(8, 0x0800, true);
        header.setUint16(10, method, true);
        header.setUint16(12, time, true);
        header.setUint16(14, day, true);
        header.setUint32(16, crc, true);
        header.setUint32(20, stored.length, true);
        header.setUint32(24, data.length, true);
        header.setUint16(28, name.length, true);
        header.setUint32(42, offset, true);
        directory.push(header, name);
        offset += 30 + name.length + stored.length;
    }
    const directorySize = directory.reduce((total, part) => total + part.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...directory, end], { type: "application/zip" });
}

// Returns the file entries of a ZIP; each entry is read lazily with read(maxBytes).
export async function readZip(blob) {
    const tailLength = Math.min(blob.size, 22 + 0xffff);
    const tail = new Uint8Array(await blob.slice(blob.size - tailLength).arrayBuffer());
    let endOffset = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
        if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
            endOffset = i;
            break;
        }
    }
    if (endOffset < 0) throw new UserError("Dit is geen geldig ZIP-bestand.");
    const end = new DataView(tail.buffer, tail.byteOffset + endOffset, 22);
    const count = end.getUint16(10, true);
    const directorySize = end.getUint32(12, true);
    const directoryOffset = end.getUint32(16, true);
    if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) throw new UserError("Dit ZIP-formaat (ZIP64) wordt niet ondersteund.");
    if (directoryOffset + directorySize > blob.size) throw new UserError(corruptArchive);

    const directory = new Uint8Array(await blob.slice(directoryOffset, directoryOffset + directorySize).arrayBuffer());
    const view = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
    const decoder = new TextDecoder();
    const entries = [];
    let position = 0;
    for (let i = 0; i < count; i++) {
        if (position + 46 > directory.length || view.getUint32(position, true) !== 0x02014b50) throw new UserError(corruptArchive);
        const nameLength = view.getUint16(position + 28, true);
        const entry = {
            flags: view.getUint16(position + 8, true),
            method: view.getUint16(position + 10, true),
            crc: view.getUint32(position + 16, true),
            compressedSize: view.getUint32(position + 20, true),
            size: view.getUint32(position + 24, true),
            localOffset: view.getUint32(position + 42, true),
            name: decoder.decode(directory.subarray(position + 46, position + 46 + nameLength)).replaceAll("\\", "/"),
        };
        position += 46 + nameLength + view.getUint16(position + 30, true) + view.getUint16(position + 32, true);
        if (entry.name.endsWith("/")) continue;
        entries.push({ name: entry.name, size: entry.size, read: maxBytes => readEntry(blob, entry, maxBytes) });
    }
    return entries;
}

async function readEntry(blob, entry, maxBytes) {
    if (entry.flags & 1) throw new UserError("Versleutelde ZIP-bestanden worden niet ondersteund.");
    if (entry.size > maxBytes) throw new UserError("Een bestand in dit project is te groot.");
    const header = new DataView(await blob.slice(entry.localOffset, entry.localOffset + 30).arrayBuffer());
    if (header.byteLength < 30 || header.getUint32(0, true) !== 0x04034b50) throw new UserError(corruptArchive);
    const start = entry.localOffset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    const raw = blob.slice(start, start + entry.compressedSize);
    if (raw.size !== entry.compressedSize) throw new UserError(corruptArchive);
    let bytes;
    if (entry.method === 0) bytes = new Uint8Array(await raw.arrayBuffer());
    else if (entry.method === 8) bytes = await inflate(raw, entry.size);
    else throw new UserError("Dit ZIP-bestand gebruikt een compressiemethode die niet wordt ondersteund.");
    if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) throw new UserError(corruptArchive);
    return bytes;
}

// ---------- Export / import ----------

function slug(value) {
    const text = String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
    return text || "regel";
}

function audioExtension(mimeType) {
    const type = String(mimeType ?? "").toLowerCase();
    if (type.includes("webm")) return "webm";
    if (type.includes("ogg")) return "ogg";
    if (type.includes("mp4") || type.includes("aac") || type.includes("m4a")) return "m4a";
    if (type.includes("mpeg")) return "mp3";
    if (type.includes("wav")) return "wav";
    return "audio";
}

export function archiveFileName(name) {
    const base = String(name ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 60).trim();
    return `${base || "cold-read-project"}.zip`;
}

export async function buildProjectArchive(project, recordings, exportedAt = new Date()) {
    const encoder = new TextEncoder();
    const audioEntries = [];
    const manifestRecordings = recordings.map((recording, index) => {
        const file = `audio/${String(index + 1).padStart(3, "0")}-${slug(recording.speaker)}.${audioExtension(recording.mimeType)}`;
        audioEntries.push({ name: file, data: new Uint8Array(recording.data) });
        return {
            file, lineKey: recording.lineKey, speaker: recording.speaker ?? "", text: recording.text ?? "",
            mimeType: recording.mimeType ?? "", durationMs: recording.durationMs ?? 0,
        };
    });
    const manifest = {
        format: projectFormat, version: 1, app: "Cold Read Studio", exportedAt: exportedAt.toISOString(),
        name: project.name, script: project.script ?? "", character: project.character ?? "", recordings: manifestRecordings,
    };
    return createZip([
        { name: manifestName, data: encoder.encode(JSON.stringify(manifest, null, 2)), compress: true },
        { name: "script.txt", data: encoder.encode(project.script ?? ""), compress: true },
        ...audioEntries,
    ], exportedAt);
}

export function parseManifest(json) {
    let data;
    try {
        data = JSON.parse(json);
    } catch {
        throw new UserError("De projectgegevens in dit bestand zijn beschadigd.");
    }
    if (!data || typeof data !== "object" || data.format !== projectFormat) throw new UserError("Dit ZIP-bestand bevat geen Cold Read Studio-project.");
    if (!Number.isInteger(data.version) || data.version < 1) throw new UserError("De projectgegevens in dit bestand zijn beschadigd.");
    if (data.version > 1) throw new UserError("Dit project is gemaakt met een nieuwere versie van Cold Read Studio en kan hier nog niet worden geopend.");
    if (typeof data.script !== "string" || data.script.length > maxScriptLength) throw new UserError("Het script in dit project ontbreekt of is te groot.");
    const items = Array.isArray(data.recordings) ? data.recordings : [];
    const recordings = items
        .filter(item => item && typeof item.file === "string" && typeof item.lineKey === "string" && item.lineKey.length > 0 && item.lineKey.length <= maxLineKeyLength)
        .slice(0, 5000)
        .map(item => ({
            file: item.file,
            lineKey: item.lineKey,
            speaker: cleanText(item.speaker, 100),
            text: cleanText(item.text, maxLineKeyLength),
            mimeType: typeof item.mimeType === "string" && item.mimeType.length <= 100 && /^audio\/[\w.+-]+(;.*)?$/i.test(item.mimeType) ? item.mimeType : "audio/webm",
            durationMs: Number.isFinite(item.durationMs) && item.durationMs >= 0 ? Math.min(item.durationMs, 3_600_000) : 0,
        }));
    return {
        name: cleanName(data.name, "Geïmporteerd project"),
        script: data.script,
        character: cleanText(data.character, 100),
        recordings,
        skipped: items.length - recordings.length,
    };
}

export async function readProjectArchive(blob) {
    if (blob.size > maxImportBytes) throw new UserError("Dit bestand is te groot. Een project mag maximaal 300 MB zijn.");
    const entries = await readZip(blob);
    // Also accept archives that were unpacked and zipped again inside a folder.
    const manifestEntry = entries.find(entry => entry.name === manifestName) ?? entries.find(entry => entry.name.endsWith(`/${manifestName}`));
    if (!manifestEntry) throw new UserError("Dit ZIP-bestand bevat geen Cold Read Studio-project.");
    const manifest = parseManifest(new TextDecoder().decode(await manifestEntry.read(maxManifestBytes)));
    const folder = manifestEntry.name.slice(0, manifestEntry.name.length - manifestName.length);
    const byName = new Map(entries.map(entry => [entry.name, entry]));
    const recordings = [];
    const seen = new Set();
    let skipped = manifest.skipped;
    const now = Date.now();
    for (const item of manifest.recordings) {
        const entry = byName.get(folder + item.file);
        if (!entry || entry.size === 0 || entry.size > maxAudioBytes || seen.has(item.lineKey)) {
            skipped++;
            continue;
        }
        let bytes;
        try {
            bytes = await entry.read(maxAudioBytes);
        } catch (error) {
            console.warn(`Opname ${item.file} kon niet worden gelezen:`, error);
            skipped++;
            continue;
        }
        seen.add(item.lineKey);
        recordings.push({
            lineKey: item.lineKey, speaker: item.speaker, text: item.text, mimeType: item.mimeType,
            data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
            size: bytes.byteLength, durationMs: item.durationMs, createdAt: now,
        });
    }
    return { name: manifest.name, script: manifest.script, character: manifest.character, recordings, skipped };
}

function downloadBlob(blob, fileName) {
    const url = window.URL.createObjectURL(blob);
    const link = window.document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.rel = "noopener";
    link.style.display = "none";
    window.document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 60_000);
}

export async function exportProject(projectId) {
    try {
        const [project, recordings] = await transact(["projects", "recordings"], "readonly", transaction => Promise.all([
            requestResult(transaction.objectStore("projects").get(projectId)),
            requestResult(transaction.objectStore("recordings").getAll(projectRange(projectId))),
        ]));
        if (!project) return "Dit project bestaat niet meer.";
        downloadBlob(await buildProjectArchive(project, recordings), archiveFileName(project.name));
        return "";
    } catch (error) {
        console.warn("Project kon niet worden geëxporteerd:", error);
        return describe(error, "Het project kon niet worden geëxporteerd.");
    }
}

function countLabel(count, singular, plural) {
    return `${count} ${count === 1 ? singular : plural}`;
}

// Imports a ZIP chosen in a file input as a new project; existing projects are never overwritten.
export async function importProject(input) {
    const file = input?.files?.[0];
    if (input) input.value = "";
    if (!file) return failure("");
    try {
        const archive = await readProjectArchive(file);
        const project = await insertProject(uniqueName(archive.name, await listProjects()), archive.script, archive.character, archive.recordings);
        let message = `Project “${project.name}” geïmporteerd met ${countLabel(archive.recordings.length, "opname", "opnames")}.`;
        if (archive.skipped > 0) message += ` ${countLabel(archive.skipped, "opname is", "opnames zijn")} overgeslagen omdat ze ontbraken of beschadigd waren.`;
        return await projectState(project, message);
    } catch (error) {
        console.warn("Project kon niet worden geïmporteerd:", error);
        return failure(describe(error, "Dit bestand kon niet worden geïmporteerd. Kies een ZIP-bestand dat met Cold Read Studio is geëxporteerd."));
    }
}
