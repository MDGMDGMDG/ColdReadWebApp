# Cold Read Studio

Cold Read Studio is een zelfstandige Blazor WebAssembly-app om tekst te oefenen in twee stappen: plak of open je tekst en kies je rol, en oefen daarna zin voor zin (optioneel met voorlezen en handsfree via de microfoon). Alles draait in de browser; er is geen applicatieserver of backend nodig.

## Versies en thema's

Via het tandwiel (**Instellingen**) kies je:

- **Versie**: *Simpel* (standaard) is de overzichtelijke versie met twee stappen. *Pro* is de uitgebreide studio met de tabbladen Script en Runner, stemkeuze per personage, zichtbaarheid van je tekst, Take 2-regieaanwijzingen en sneltoetsen.
- **Thema**: *Licht* of *Donker*. In Pro kun je ook een *Eigen thema* en het lettertype en de tekstgrootte instellen.

Deze keuzes worden in de browser bewaard (`localStorage`).

Het app-versienummer staat onderaan in de app en in `AGENTS.md`. Na iedere push naar `main` verhoogt GitHub Actions automatisch het laatste getal en maakt een versiecommit. De workflow heeft schrijfrechten op `main` nodig; branch protection of rulesets moeten deze commit toestaan. De versiecommit wordt niet door GitHub Actions zelf opnieuw verwerkt. Bij een mislukte versie-workflow kun je die opnieuw starten zonder dubbele verhoging.

## Oefenen op je telefoon

In liggende stand geeft de oefenweergave de cue voorrang; de overige instellingen staan eronder. Tik op ⛶ om schermvullend te oefenen als je browser dat ondersteunt. Op de iPhone ondersteunt Safari geen volledige schermweergave voor gewone webpagina's: gebruik **Deel → Zet op beginscherm**, schakel indien aangeboden **Open als webapp** in en open Cold Read Studio vanaf het beginscherm om zonder browserbalken te oefenen. De beschikbare ruimte hangt af van iOS en de browser.

## Script importeren

Je kunt een script plakken of openen als PDF, Word (`.docx`), OpenDocument (`.odt`), RTF, Final Draft (`.fdx`), Fountain of platte tekst. Oude Word-bestanden (`.doc`) moet je eerst opslaan als `.docx`. De import herkent veelgebruikte opmaak: `NAAM: tekst`, filmscripts met namen boven de tekst (met of zonder inspringing of opmaakprofielen), tabellen met naam en tekst, en toneelteksten met titelblad en rolverdeling.

Alleen echte personages worden rollen. Scènekoppen (INT./EXT., Scène, Bedrijf), camera-aanwijzingen (zoals ESTABLISHING SHOT), muziek- en geluidsaanwijzingen en beschrijvingen van de omgeving of handeling worden context; overgangen zoals CUT TO: en titelpagina's worden weggelaten. Na de import staat het script in deze bewerkbare vorm:

```text
# INT. KEUKEN - OCHTEND
[Mila staat bij het raam.]
MILA: Goedemorgen. Wil je koffie?
TOM: (slaperig) Graag.
```

Regels met `#` zijn scènekoppen en regels tussen `[haken]` zijn beschrijvingen. Tijdens het oefenen zie je boven de cue de huidige scène (📍) en de beschrijvingen die direct voor die zin staan; in Pro staan ze ook in de voorvertoning.

### Extra in Pro

- **Beginletters**: toont van je eigen regels alleen de eerste letter van elk woord (regieaanwijzingen tussen haakjes blijven leesbaar). Klik om te spieken.
- **Lastige regels ★**: markeer regels met de ster, in de voorvertoning of in de runner (sneltoets **L**). Spieken in de runner markeert een regel automatisch. Met **★ Lastig** oefen je alleen die regels, steeds met de cue ervoor. Markeringen blijven bewaard.
- **Vanaf hier**: start de runner bij elke regel uit de voorvertoning.
- **Voorleestempo**: laat tegenspelers voorlezen op 0,75× tot 1,5×.
- Aan het einde van een ronde zie je hoe vaak je hebt gespiekt.

## Projecten en eigen opnames

Bovenaan staat een **projectkiezer**. Een project bewaart je tekst, je gekozen rol en je eigen opnames. Met **+ Nieuw** begin je een leeg project. Onder **Meer…** kun je het project hernoemen, exporteren, importeren of verwijderen. Wijzigingen worden automatisch bewaard, dus na het sluiten of vernieuwen van de pagina ga je verder waar je was.

**Zelf inspreken**: je kunt de zinnen van tegenspelers opnemen met je microfoon (in Simpel bij stap 3, in Pro met 🎙 in de live voorvertoning). Je kunt ook iemand anders laten inspreken. Met **Lees de anderen voor** / TTS of handsfree doorspelen hoor je dan jouw opname in plaats van de computerstem, op het gekozen voorleestempo. Zinnen zonder opname worden nog steeds door de computer voorgelezen. Als je een zin in het script wijzigt, hoort de oude opname er niet meer bij; met **Opruimen** verwijder je zulke opnames.

- Alles blijft **lokaal in deze browser** (IndexedDB) en wordt nergens geüpload. Er is geen account of database nodig.
- De browser bewaart de gegevens per site en per browserprofiel. In een privévenster, na het wissen van sitegegevens of in een andere browser zie je ze niet. Maak daarom regelmatig een back-up met **Exporteren (ZIP)**. Met **Importeren (ZIP)** zet je een project terug of neem je het mee naar een ander apparaat. Een import wordt altijd als nieuw project toegevoegd.
- Het ZIP-bestand bevat `cold-read-project.json` (tekst, rol en opnamegegevens), `script.txt` en de opnames in de map `audio/`.
- Opnemen werkt alleen via HTTPS of `localhost`, en de browser vraagt eerst toestemming voor de microfoon. Een opname stopt automatisch na 60 seconden.
- Opnames gebruiken het formaat van de browser: WebM/Opus in Chrome, Edge en Firefox, en MP4/AAC in Safari. Een opname uit de ene browser speelt niet altijd af in een andere. In dat geval leest de computerstem de zin voor.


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

De tests controleren onder andere de instellingen (versie en thema), voorlezen en voorleestempo, stemkeuze, handsfree doorspelen, regieaanwijzingen, beginletters, lastige regels, het importeren van PDF/Word/OpenDocument/RTF/Final Draft/Fountain/tekst (met scènes en beschrijvingen), het lezen van scènes en context uit de scripttekst en projecten met eigen opnames (lokale opslag, opnemen, afspelen en ZIP-export/import, ook met een ZIP-bestand gemaakt door .NET). Controleer na publicatie ook het starten, importeren en afspelen in Edge met verbeterde beveiliging ingeschakeld.

## Publiceren op GitHub Pages

Na iedere push naar `main` verhoogt `.github/workflows/version.yml` eerst de versie. Daarna bouwt en publiceert `.github/workflows/deploy-pages.yml` de bijgewerkte app. Je kunt de publicatieworkflow ook handmatig starten via het tabblad **Actions**.

1. Push deze repository naar GitHub.
2. Kies bij **Settings > Pages** als build- en deploymentbron **GitHub Actions**.
3. Controleer de publicatie op het tabblad **Actions**. De site komt op `https://<eigenaar>.github.io/<repository>/`.

De relatieve basis-URL in `wwwroot/index.html` werkt ook voor GitHub-projectpagina's. De workflow maakt na het publiceren een `404.html`-fallback voor client-side routes. Voor gratis GitHub Pages-hosting is doorgaans een openbare repository nodig.

Scripts, projecten en opnames worden lokaal in de browser verwerkt en bewaard, en niet naar een server geüpload. Spraakherkenning en beschikbare stemmen zijn afhankelijk van browser, besturingssysteem en taalinstellingen.
