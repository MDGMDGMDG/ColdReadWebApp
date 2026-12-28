export async function toggleFullscreen(doc) {
    if (!doc.fullscreenElement && (!doc.fullscreenEnabled || !doc.documentElement.requestFullscreen)) {
        return "Schermvullend wordt niet ondersteund. Op iPhone: gebruik in Safari Deel → Zet op beginscherm en open de app vanaf het beginscherm.";
    }

    try {
        if (doc.fullscreenElement) {
            await doc.exitFullscreen();
        } else {
            await doc.documentElement.requestFullscreen();
        }
        return "";
    } catch (error) {
        console.warn("Schermvullende weergave kon niet worden gewijzigd:", error);
        return "Schermvullend kon niet worden ingeschakeld of afgesloten. Controleer de instellingen van je browser.";
    }
}

if (typeof document !== "undefined") {
    document.addEventListener("click", async event => {
        if (event.target.closest("[data-fullscreen-dismiss]")) {
            document.querySelector(".fullscreen-notice").hidden = true;
            return;
        }
        if (!event.target.closest("[data-fullscreen-toggle]")) return;

        const message = await toggleFullscreen(document);
        const notice = document.querySelector(".fullscreen-notice");
        notice.querySelector("[role=status]").textContent = message;
        notice.hidden = !message;
    });
}
