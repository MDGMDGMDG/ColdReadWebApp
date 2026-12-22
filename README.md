# Cold Read Studio

Cold Read Studio is een zelfstandige Blazor WebAssembly-app. De interface, scriptverwerking, PDF/Word-import, steminstellingen en repetitiefuncties draaien in de browser. Er is geen applicatieserver of backend nodig.

## Lokaal starten

Installeer de .NET 10 SDK en voer uit:

```powershell
dotnet run --project ColdReadWebApp.csproj
```

De app gebruikt .NET 10 voor compatibiliteit met de WebAssembly-interpreter van Edge met verbeterde beveiliging. .NET 11 vereist `exnref`, dat in deze browsermodus niet wordt ondersteund (zie [dotnet/aspnetcore#70970](https://github.com/dotnet/aspnetcore/issues/70970)). `global.json` houdt de SDK binnen .NET 10, ook als .NET 11 is geïnstalleerd.

## Tests

Met Node.js 22 of nieuwer:

```powershell
node --test Tests/*.test.mjs
```

De tests controleren onder andere thema's, stemkeuzes, automatisch doorspelen, regieaanwijzingen en PDF/Word/tekst-import. Controleer na publicatie ook het starten, importeren en afspelen in Edge met verbeterde beveiliging ingeschakeld.

## Publiceren op GitHub Pages

De workflow `.github/workflows/deploy-pages.yml` bouwt en publiceert de app automatisch na wijzigingen op `main`. Je kunt de workflow ook handmatig starten via het tabblad **Actions**.

1. Push deze repository naar GitHub.
2. Kies bij **Settings > Pages** als build- en deploymentbron **GitHub Actions**.
3. Controleer de publicatie op het tabblad **Actions**. De site komt op `https://<eigenaar>.github.io/<repository>/`.

De relatieve basis-URL in `wwwroot/index.html` werkt ook voor GitHub-projectpagina's. De workflow maakt na het publiceren een `404.html`-fallback voor client-side routes. Voor gratis GitHub Pages-hosting is doorgaans een openbare repository nodig.

Scripts worden lokaal in de browser verwerkt en niet naar een server geüpload. Spraakherkenning en beschikbare stemmen zijn afhankelijk van browser, besturingssysteem en taalinstellingen.
