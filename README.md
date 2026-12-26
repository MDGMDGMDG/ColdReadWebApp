# Cold Read Studio

Cold Read Studio is een zelfstandige Blazor WebAssembly-app om tekst te oefenen in twee stappen: plak of open je tekst en kies je rol, en oefen daarna zin voor zin (optioneel met voorlezen en handsfree via de microfoon). Alles draait in de browser; er is geen applicatieserver of backend nodig.

## Versies en thema's

Via het tandwiel (**Instellingen**) kies je:

- **Versie**: *Simpel* (standaard) is de overzichtelijke versie met twee stappen. *Pro* is de uitgebreide studio met de tabbladen Script en Runner, stemkeuze per personage, zichtbaarheid van je tekst, Take 2-regieaanwijzingen en sneltoetsen.
- **Thema**: *Licht* of *Donker*. In Pro kun je ook een *Eigen thema* en het lettertype en de tekstgrootte instellen.

Deze keuzes worden in de browser bewaard (`localStorage`).

### Extra in Pro

- **Beginletters**: toont van je eigen regels alleen de eerste letter van elk woord (regieaanwijzingen tussen haakjes blijven leesbaar). Klik om te spieken.
- **Lastige regels ★**: markeer regels met de ster, in de voorvertoning of in de runner (sneltoets **L**). Spieken in de runner markeert een regel automatisch. Met **★ Lastig** oefen je alleen die regels, steeds met de cue ervoor. Markeringen blijven bewaard.
- **Vanaf hier**: start de runner bij elke regel uit de voorvertoning.
- **Voorleestempo**: laat tegenspelers voorlezen op 0,75× tot 1,5×.
- Aan het einde van een ronde zie je hoe vaak je hebt gespiekt.


## Lokaal starten

Installeer de .NET 10 SDK en start het HTTPS-profiel:

```powershell
dotnet run --project ColdReadWebApp.csproj --launch-profile https
```

De app is dan beschikbaar op `https://localhost:7210` (en ook op `http://localhost:5260`). In Visual Studio kies je het `https`-profiel naast de startknop en start je met **F5**. Stop een eerder gestarte instantie eerst (**Ctrl+C** in de terminal of **Shift+F5** in Visual Studio); anders kunnen de poorten al bezet zijn en start een tweede instantie niet. Als het lokale certificaat niet wordt vertrouwd, voer dan `dotnet dev-certs https --trust` uit.

De app gebruikt .NET 10 voor compatibiliteit met de WebAssembly-interpreter van Edge met verbeterde beveiliging. .NET 11 vereist `exnref`, dat in deze browsermodus niet wordt ondersteund (zie [dotnet/aspnetcore#70970](https://github.com/dotnet/aspnetcore/issues/70970)). `global.json` houdt de SDK binnen .NET 10, ook als .NET 11 is geïnstalleerd.

## Tests

Met Node.js 22 of nieuwer:

```powershell
node --test Tests/*.test.mjs
```

De tests controleren onder andere de instellingen (versie en thema), voorlezen en voorleestempo, stemkeuze, handsfree doorspelen, regieaanwijzingen, beginletters, lastige regels en PDF/Word/tekst-import. Controleer na publicatie ook het starten, importeren en afspelen in Edge met verbeterde beveiliging ingeschakeld.

## Publiceren op GitHub Pages

De workflow `.github/workflows/deploy-pages.yml` bouwt en publiceert de app automatisch na wijzigingen op `main`. Je kunt de workflow ook handmatig starten via het tabblad **Actions**.

1. Push deze repository naar GitHub.
2. Kies bij **Settings > Pages** als build- en deploymentbron **GitHub Actions**.
3. Controleer de publicatie op het tabblad **Actions**. De site komt op `https://<eigenaar>.github.io/<repository>/`.

De relatieve basis-URL in `wwwroot/index.html` werkt ook voor GitHub-projectpagina's. De workflow maakt na het publiceren een `404.html`-fallback voor client-side routes. Voor gratis GitHub Pages-hosting is doorgaans een openbare repository nodig.

Scripts worden lokaal in de browser verwerkt en niet naar een server geüpload. Spraakherkenning en beschikbare stemmen zijn afhankelijk van browser, besturingssysteem en taalinstellingen.
