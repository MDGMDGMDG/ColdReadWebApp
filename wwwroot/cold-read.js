const voiceGenderStorageKey = "cold-read.voice-genders";

export function loadVoiceGenders() {
    const stored = window.localStorage.getItem(voiceGenderStorageKey);
    if (!stored) return {};

    const parsed = JSON.parse(stored);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

    return Object.fromEntries(Object.entries(parsed).filter(([, gender]) => gender === "female" || gender === "male"));
}

export function saveVoiceGenders(genders) {
    window.localStorage.setItem(voiceGenderStorageKey, JSON.stringify(genders));
}

const characterVoiceStorageKey = "cold-read.character-voices";
let voiceChangeListener = null;

export function loadCharacterVoices() {
    try {
        const stored = window.localStorage.getItem(characterVoiceStorageKey);
        if (!stored) return { voices: {}, message: "" };
        const parsed = JSON.parse(stored);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Ongeldig opgeslagen formaat");
        return { voices: Object.fromEntries(Object.entries(parsed).filter(([, voice]) => typeof voice === "string" && voice.length > 0)), message: "" };
    } catch (error) {
        console.warn("Stemkeuzes konden niet worden geladen:", error);
        return { voices: {}, message: "Opgeslagen stemkeuzes konden niet worden geladen." };
    }
}

export function saveCharacterVoices(voices) {
    try {
        window.localStorage.setItem(characterVoiceStorageKey, JSON.stringify(voices));
        return "";
    } catch (error) {
        console.warn("Stemkeuzes konden niet worden opgeslagen:", error);
        return "Stemkeuze toegepast, maar opslaan is geblokkeerd door je browser.";
    }
}

const speechRateStorageKey = "cold-read.speech-rate";
const speechRates = [0.75, 1, 1.25, 1.5];

function normalizeRate(rate) {
    const value = Number(rate);
    return speechRates.includes(value) ? value : 1;
}

export function loadSpeechRate() {
    try {
        return normalizeRate(window.localStorage.getItem(speechRateStorageKey) ?? 1);
    } catch {
        return 1;
    }
}

export function saveSpeechRate(rate) {
    try {
        window.localStorage.setItem(speechRateStorageKey, String(normalizeRate(rate)));
    } catch (error) {
        console.warn("Voorleestempo kon niet worden opgeslagen:", error);
    }
}

const difficultLinesStorageKey = "cold-read.difficult-lines";
const maxDifficultLines = 500;

export function loadDifficultLines() {
    try {
        const parsed = JSON.parse(window.localStorage.getItem(difficultLinesStorageKey) ?? "[]");
        return Array.isArray(parsed) ? parsed.filter(key => typeof key === "string" && key.length > 0).slice(-maxDifficultLines) : [];
    } catch (error) {
        console.warn("Lastige regels konden niet worden geladen:", error);
        return [];
    }
}

export function saveDifficultLines(keys) {
    try {
        const unique = [...new Set((Array.isArray(keys) ? keys : []).filter(key => typeof key === "string" && key.length > 0))];
        window.localStorage.setItem(difficultLinesStorageKey, JSON.stringify(unique.slice(-maxDifficultLines)));
        return "";
    } catch (error) {
        console.warn("Lastige regels konden niet worden opgeslagen:", error);
        return "Gemarkeerd, maar opslaan is geblokkeerd door je browser.";
    }
}

function listVoices() {
    const voices = window.speechSynthesis.getVoices();
    const unique = new Map();
    for (const voice of voices) {
        if (voice.voiceURI && !unique.has(voice.voiceURI)) {
            unique.set(voice.voiceURI, { id: voice.voiceURI, name: voice.name, language: voice.lang });
        }
    }
    return [...unique.values()].sort((a, b) => {
        const dutchA = a.language.toLowerCase().startsWith("nl") ? 0 : 1;
        const dutchB = b.language.toLowerCase().startsWith("nl") ? 0 : 1;
        return dutchA - dutchB || a.name.localeCompare(b.name);
    });
}

export function watchVoices(callback) {
    unwatchVoices();
    if (!("speechSynthesis" in window)) return { supported: false, voices: [] };
    voiceChangeListener = () => {
        callback.invokeMethodAsync("OnVoicesChanged", listVoices())
            .catch(error => console.error("Stemmenlijst kon niet worden bijgewerkt:", error));
    };
    window.speechSynthesis.addEventListener("voiceschanged", voiceChangeListener);
    return { supported: true, voices: listVoices() };
}

export function unwatchVoices() {
    if (voiceChangeListener && "speechSynthesis" in window) {
        window.speechSynthesis.removeEventListener("voiceschanged", voiceChangeListener);
    }
    voiceChangeListener = null;
}

function getVoiceGender(voice) {
    const name = voice.name.toLocaleLowerCase();
    if (/\b(female|woman|feminine|vrouw|girl)\b/.test(name) || /\b(colette|fenna|dena|laura|hanneke)\b/.test(name)) return "female";
    if (/\b(male|man|masculine|boy)\b/.test(name) || /\b(xander|maarten|ruben|arnaud)\b/.test(name)) return "male";
    return null;
}

async function getAvailableVoices() {
    const voices = window.speechSynthesis.getVoices();
    if (voices.length > 0) return voices;

    return new Promise(resolve => {
        let timeoutId;
        const finish = () => {
            window.clearTimeout(timeoutId);
            window.speechSynthesis.removeEventListener("voiceschanged", finish);
            resolve(window.speechSynthesis.getVoices());
        };

        window.speechSynthesis.addEventListener("voiceschanged", finish, { once: true });
        timeoutId = window.setTimeout(finish, 1000);
    });
}

let speechRequestId = 0;

export async function speak(text, requestedGender = "female", callback = null, generation = 0, selectedVoiceId = "", rate = 1) {
    stopSpeech();
    if (!("speechSynthesis" in window)) return "Voorlezen wordt niet ondersteund door deze browser.";
    const requestId = speechRequestId;

    const allVoices = await getAvailableVoices();
    if (requestId !== speechRequestId) return "";

    const utterance = new SpeechSynthesisUtterance(text);
    const dutchVoices = allVoices.filter(voice => voice.lang?.toLowerCase().startsWith("nl"));
    const matchingVoice = dutchVoices.find(voice => getVoiceGender(voice) === requestedGender);
    const selectedVoice = selectedVoiceId ? allVoices.find(voice => voice.voiceURI === selectedVoiceId) : null;
    if (selectedVoiceId && !selectedVoice) return "De gekozen stem is niet beschikbaar op dit apparaat. Kies een andere stem of Automatisch.";
    const voice = selectedVoice ?? matchingVoice
        ?? dutchVoices.find(item => getVoiceGender(item) === null)
        ?? dutchVoices[0];

    if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
    } else {
        utterance.lang = "nl-NL";
    }

    utterance.rate = 0.98 * normalizeRate(rate);
    utterance.pitch = selectedVoice || matchingVoice ? 1 : requestedGender === "male" ? 0.88 : 1.12;
    if (callback) {
        utterance.onend = () => {
            if (requestId === speechRequestId) void notify(callback, generation, "complete");
        };
        utterance.onerror = event => {
            if (requestId === speechRequestId) void notify(callback, generation, "error", `Voorlezen is mislukt (${event.error}). Probeer het opnieuw of ga handmatig verder.`);
        };
    }
    window.speechSynthesis.speak(utterance);
    return "";
}

export function stopSpeech() {
    speechRequestId++;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

function notify(callback, generation, eventName, detail = null) {
    return callback.invokeMethodAsync("OnAutoCueEvent", generation, eventName, detail)
        .catch(error => {
            stopListening();
            stopSpeech();
            console.error("Automatische cue kon niet worden doorgegeven; microfoon en voorlezen zijn gestopt:", error);
        });
}

export function automationSupport() {
    if (!window.isSecureContext) return "Gebruik HTTPS of localhost voor toegang tot je microfoon.";
    if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) return "Deze browser ondersteunt geen spraakherkenning. Probeer Chrome of Edge en controleer de browserinstellingen.";
    if (!("speechSynthesis" in window)) return "Deze browser ondersteunt geen voorleesfunctie.";
    return "";
}

function words(text) {
    return text.toLocaleLowerCase("nl").normalize("NFC").match(/[\p{L}\p{N}]+/gu) ?? [];
}

let activeRecognition = null;
let recognitionGeneration = 0;
let recognitionRestartTimer = null;

if (typeof window !== "undefined") {
    window.addEventListener("pagehide", () => {
        stopListening();
        stopSpeech();
    });
}

export function stopListening() {
    recognitionGeneration++;
    window.clearTimeout(recognitionRestartTimer);
    recognitionRestartTimer = null;
    if (activeRecognition) {
        const recognition = activeRecognition;
        activeRecognition = null;
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.abort();
    }
}

export function startListening(text, callback, generation) {
    stopListening();
    const supportError = automationSupport();
    if (supportError) {
        void notify(callback, generation, "error", supportError);
        return;
    }
    const expected = words(text);
    if (expected.length === 0) {
        void notify(callback, generation, "error", "De laatste woorden van deze cue konden niet worden bepaald. Ga handmatig verder.");
        return;
    }
    const ending = expected.slice(-Math.min(3, expected.length));
    const session = recognitionGeneration;
    let spoken = [];
    let finished = false;

    function start() {
        if (session !== recognitionGeneration || finished) return;
        const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        const recognition = new Recognition();
        activeRecognition = recognition;
        recognition.lang = "nl-NL";
        recognition.continuous = true;
        recognition.interimResults = false;
        recognition.onresult = event => {
            if (session !== recognitionGeneration || finished) return;
            for (let i = event.resultIndex; i < event.results.length; i++) {
                if (event.results[i].isFinal) spoken.push(...words(event.results[i][0].transcript));
            }
            spoken = spoken.slice(-100);
            if (spoken.length >= ending.length && ending.every((word, index) => word === spoken[spoken.length - ending.length + index])) {
                finished = true;
                stopListening();
                void notify(callback, generation, "complete");
            }
        };
        recognition.onerror = event => {
            if (session !== recognitionGeneration || finished || event.error === "no-speech" || event.error === "aborted") return;
            finished = true;
            const message = event.error === "not-allowed" || event.error === "service-not-allowed"
                ? "Microfoontoegang of spraakherkenning is geweigerd. Sta toegang toe in je browser en probeer opnieuw."
                : `Spraakherkenning is gestopt (${event.error}). Controleer je microfoon en verbinding, of ga handmatig verder.`;
            stopListening();
            void notify(callback, generation, "error", message);
        };
        recognition.onend = () => {
            if (activeRecognition === recognition) activeRecognition = null;
            if (session === recognitionGeneration && !finished) recognitionRestartTimer = window.setTimeout(start, 250);
        };
        try {
            recognition.start();
        } catch (error) {
            finished = true;
            stopListening();
            void notify(callback, generation, "error", `Microfoon kon niet starten: ${error.message}`);
        }
    }
    start();
}

export function chime(frequency = 528) {
    const AudioContext = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioContext) return;

    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, context.currentTime);
    gain.gain.setValueAtTime(0.055, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.45);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.45);
    oscillator.addEventListener("ended", () => void context.close(), { once: true });
}
