# Cold Read Studio

Cold Read Studio is een zelfstandige Blazor WebAssembly-app. De interface, scriptverwerking, PDF/Word-import, steminstellingen en repetitiefuncties draaien in de browser. Er is geen applicatieserver of backend nodig.

## Lokaal starten

Installeer de .NET 11 SDK en voer uit:

```powershell
dotnet run --project ColdReadWebApp.csproj
```

## Publiceren op GitHub Pages

De workflow `.github/workflows/deploy-pages.yml` bouwt en publiceert de app automatisch na wijzigingen op `main`. Je kunt de workflow ook handmatig starten via het tabblad **Actions**.

1. Push deze repository naar GitHub.
2. Kies bij **Settings > Pages** als build- en deploymentbron **GitHub Actions**.
3. Controleer de publicatie op het tabblad **Actions**. De site komt op `https://<eigenaar>.github.io/<repository>/`.

De relatieve basis-URL in `wwwroot/index.html` werkt ook voor GitHub-projectpagina's. De workflow maakt na het publiceren een `404.html`-fallback voor client-side routes. Voor gratis GitHub Pages-hosting is doorgaans een openbare repository nodig.

Scripts worden lokaal in de browser verwerkt en niet naar een server geüpload. Spraakherkenning en beschikbare stemmen zijn afhankelijk van browser, besturingssysteem en taalinstellingen.
