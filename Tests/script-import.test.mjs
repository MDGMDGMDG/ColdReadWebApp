import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const xmlPath = path => fileURLToPath(new URL(path, import.meta.url)).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
const services = xmlPath('../Services/');
const program = `
using System.IO.Compression;
using System.Security;
using System.Text;
using ColdReadWebApp.Services;
using UglyToad.PdfPig.Writer;
using UglyToad.PdfPig.Fonts.Standard14Fonts;

const string WordNs = "xmlns:w='http://schemas.openxmlformats.org/wordprocessingml/2006/main'";
static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
static void Expect(ImportedScript script, bool condition, string message) { if (!condition) throw new Exception(message + "\\n---\\n" + script.Text); }
static ImportedScript Import(string text, string name = "scene.txt") => ScriptImportService.Import(new MemoryStream(Encoding.UTF8.GetBytes(text)), name);
static string Speakers(ImportedScript script) => string.Join(",", ScriptTextParser.Parse(script.Text).Characters);
static MemoryStream Zip(params (string Name, string Content)[] entries)
{
    var stream = new MemoryStream();
    using (var zip = new ZipArchive(stream, ZipArchiveMode.Create, true))
        foreach (var (name, content) in entries) { using var writer = new StreamWriter(zip.CreateEntry(name).Open()); writer.Write(content); }
    stream.Position = 0;
    return stream;
}
static string P(string text, bool bold = false) => "<w:p><w:r>" + (bold ? "<w:rPr><w:b/></w:rPr>" : "") + "<w:t xml:space='preserve'>" + SecurityElement.Escape(text) + "</w:t></w:r></w:p>";
static ImportedScript Word(string body, string? styles = null)
{
    var entries = new List<(string, string)> { ("word/document.xml", "<w:document " + WordNs + "><w:body>" + body + "</w:body></w:document>") };
    if (styles is not null) entries.Add(("word/styles.xml", "<w:styles " + WordNs + ">" + styles + "</w:styles>"));
    return ScriptImportService.Import(Zip(entries.ToArray()), "script.docx");
}

// Inline and simple screenplay text keep working.
var plain = Import("ANNA: Hallo!\\nBOB: Dag Anna.\\nHoe gaat het?\\nANNA: Goed.");
Expect(plain, plain.CueCount == 3 && plain.CharacterCount == 2, "Inline script counts");
Expect(plain, plain.Text.Contains("BOB: Dag Anna. Hoe gaat het?"), "Multiline dialogue");
var screenplay = Import("INT. HUIS. DAG\\n\\nANNA\\nHallo daar.\\n\\nBOB (CONT'D)\\nDag Anna.\\n");
Expect(screenplay, screenplay.CueCount == 2 && screenplay.Text.Contains("BOB: Dag Anna.") && screenplay.Text.Contains("# INT. HUIS. DAG") && screenplay.SceneCount == 1, "Screenplay headings");
var mixedCase = Import("Anna\\nHallo!\\nBob\\nDag Anna.\\nAnna\\nHoe gaat het?\\nBob\\nGoed.\\n(Slaat de deur dicht.)");
Expect(mixedCase, mixedCase.CueCount == 4 && mixedCase.CharacterCount == 2 && !mixedCase.Text.Contains("SLAAT DE DEUR"), "Repeated title-case names and stage direction");
var lowerCase = Import("élise: Hallo!\\nzoë: Dag!");
Expect(lowerCase, lowerCase.CueCount == 2 && lowerCase.Text.Contains("ÉLISE: Hallo!") && lowerCase.Text.Contains("ZOË: Dag!"), "Lower-case Unicode inline names");
var utf16 = Encoding.Unicode.GetPreamble().Concat(Encoding.Unicode.GetBytes("MARIE: Hé!\\nPIET: Voilà!")).ToArray();
Check(ScriptImportService.Import(new MemoryStream(utf16), "tekst.txt").CharacterCount == 2, "UTF-16 text");
Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
var ansi = Encoding.GetEncoding(1252).GetBytes("MARIE: Hé!\\nPIET: Voilà!");
Check(ScriptImportService.Import(new MemoryStream(ansi), "tekst.txt").Text.Contains("Voilà!"), "Windows-1252 text");

// Inline script with explicit scene and description syntax.
var marked = Import("# Scène 1 – Keuken\\n[Anna kookt.]\\nANNA: Wie is daar?\\nBOB: Ik!");
var markedParsed = ScriptTextParser.Parse(marked.Text);
Expect(marked, marked.SceneCount == 1 && Speakers(marked) == "ANNA,BOB" && markedParsed.Lines[0].Scene == "Scène 1 – Keuken" && markedParsed.Lines[0].Context.SequenceEqual(new[] { "Anna kookt." }), "Scene and description syntax");

// Word document like a real screenplay: no styles, no indentation, shots, music cues, transitions and bracketless parentheticals.
var film = Word(P("INT. KEUKEN - OCHTEND", true) + P("ESTABLISHING SHOT") + P("Mila staat bij het raam. Ze drinkt koffie.") + P("MUSIC UP: \\"Morning\\" by The Band.")
    + P("MILA") + P("Goedemorgen. Wil je koffie?") + P("TOM") + P("not really") + P("Graag.") + P("Tom pakt de krant en gaat zitten.")
    + P("MILA") + P("Heb je goed geslapen?") + P("to herself") + P("Ik niet.") + P("CUT TO:") + P("EXT. TUIN - DAG", true)
    + P("TOM") + P("Waar is de hond?") + P("They all look around.") + P("MILA") + P("Geen idee!"));
var filmParsed = ScriptTextParser.Parse(film.Text);
Expect(film, Speakers(film) == "MILA,TOM" && film.CueCount == 5 && film.SceneCount == 2, "Only real people become characters");
Expect(film, film.Text.Contains("TOM: (not really) Graag.") && film.Text.Contains("MILA: Heb je goed geslapen? (to herself) Ik niet."), "Bracketless parentheticals");
Expect(film, film.Text.Contains("[ESTABLISHING SHOT]") && film.Text.Contains("[MUSIC UP:") && film.Text.Contains("[Tom pakt de krant en gaat zitten.]") && film.Text.Contains("[They all look around.]") && !film.Text.Contains("CUT TO"), "Shots, music and actions become context; transitions are dropped");
Check(filmParsed.Lines[0].Scene == "INT. KEUKEN - OCHTEND" && filmParsed.Lines[0].Context.Contains("Mila staat bij het raam. Ze drinkt koffie.") && filmParsed.Lines[^1].Scene == "EXT. TUIN - DAG" && filmParsed.Lines[^1].Context.Contains("They all look around."), "Cues carry scene and context");

// Word paragraphs, runs, single-cell tables and two-column tables.
var word = Word("<w:p><w:r><w:t>ANNA: Dag</w:t></w:r><w:r><w:t xml:space='preserve'> vriend.</w:t></w:r></w:p><w:tbl><w:tr><w:tc>" + P("BOB") + P("Hallo!") + "</w:tc></w:tr></w:tbl>");
Expect(word, word.CueCount == 2 && word.Text.Contains("ANNA: Dag vriend.") && word.Text.Contains("BOB: Hallo!"), "Word paragraphs, runs and table");
var table = Word("<w:tbl><w:tr><w:tc>" + P("ANNA") + "</w:tc><w:tc>" + P("Hoi.") + "</w:tc></w:tr><w:tr><w:tc>" + P("BOB") + "</w:tc><w:tc>" + P("Hallo, Anna.") + "</w:tc></w:tr></w:tbl>" + P("Ze lachen."));
Expect(table, table.Text.Contains("ANNA: Hoi.") && table.Text.Contains("BOB: Hallo, Anna.") && table.Text.Contains("[Ze lachen.]"), "Two-column table script");

// Word screenplay template styles.
var styles = "<w:style w:type='paragraph' w:styleId='Sc'><w:name w:val='Scene Heading'/></w:style><w:style w:type='paragraph' w:styleId='Ch'><w:name w:val='Character'/></w:style><w:style w:type='paragraph' w:styleId='Di'><w:name w:val='Dialogue'/></w:style><w:style w:type='paragraph' w:styleId='Ac'><w:name w:val='Action'/></w:style>";
static string S(string style, string text) => "<w:p><w:pPr><w:pStyle w:val='" + style + "'/></w:pPr><w:r><w:t>" + SecurityElement.Escape(text) + "</w:t></w:r></w:p>";
var styled = Word(S("Sc", "Op het dak") + S("Ac", "BANG. Een schot.") + S("Ch", "Rik") + S("Di", "Wat was dat?") + S("Ac", "Rik kijkt om zich heen.") + S("Ch", "SOFIE") + S("Di", "Niets."), styles);
Expect(styled, Speakers(styled) == "RIK,SOFIE" && styled.Text.Contains("# Op het dak") && styled.Text.Contains("[BANG. Een schot.]") && styled.Text.Contains("[Rik kijkt om zich heen.]"), "Word paragraph styles");

// Plain text screenplay with indentation and a caps action line.
var indented = Import("                         FADE IN:\\n\\nINT. GARAGE - NACHT\\n\\nEen oude auto. Het licht flikkert.\\n\\n                         SANDER\\n               Wie heeft mijn sleutels?\\n\\nDE DEUR SLAAT DICHT.\\n\\n                         NOOR\\n               Ik niet. Echt\\n               niet.\\n\\n                                        CUT TO:\\n");
Expect(indented, Speakers(indented) == "SANDER,NOOR" && indented.Text.Contains("NOOR: Ik niet. Echt niet.") && indented.Text.Contains("[DE DEUR SLAAT DICHT.]") && indented.Text.Contains("[Een oude auto. Het licht flikkert.]") && !indented.Text.Contains("FADE IN"), "Indented text screenplay");

// Play with title page and cast list.
var play = Import("DE ZOLDER\\neen toneelstuk door Piet Jansen\\n\\nPERSONAGES\\nKIM, een meisje van twaalf\\nLARS, haar broer\\nOMA\\n\\nEERSTE BEDRIJF\\n\\nKIM\\nIs daar iemand?\\n\\nLARS\\nNee. Ga slapen.\\n\\nOMA komt binnen met een kaars.\\n\\nOMA\\nWat doen jullie hier?\\n");
Expect(play, Speakers(play) == "KIM,LARS,OMA" && play.SceneCount == 1 && play.Text.Contains("[OMA komt binnen met een kaars.]") && !play.Text.Contains("ZOLDER") && !play.Text.Contains("een meisje"), "Title page and cast list are skipped");

// Fountain markup.
var fountain = Import("Title: Het Ontbijt\\nAuthor: Iemand\\n\\nINT. KEUKEN - DAG\\n\\nLisa zet water op. [[notitie]]\\n\\nLISA\\n(zacht)\\nBen je wakker?\\n\\n@McQueen\\nNet.\\n\\n/* weggelaten */\\n\\n> CUT TO:\\n\\n.FLASHBACK IN DE TUIN\\n\\nLISA ^\\nKom je?\\n\\n>THE END<\\n", "script.fountain");
Expect(fountain, Speakers(fountain) == "LISA,MCQUEEN" && fountain.SceneCount == 2 && fountain.Text.Contains("LISA: (zacht) Ben je wakker?") && fountain.Text.Contains("# FLASHBACK IN DE TUIN") && fountain.Text.Contains("[Lisa zet water op.]") && !fountain.Text.Contains("notitie") && !fountain.Text.Contains("Ontbijt") && !fountain.Text.Contains("THE END"), "Fountain");

// RTF with screenplay styles and escaped characters.
var rtf = Import(@"{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0 Courier;}}{\\stylesheet{\\s0 Normal;}{\\s1 Scene Heading;}{\\s2 Action;}{\\s3 Character;}{\\s4 Dialogue;}{\\s5 Parenthetical;}}
\\pard\\s1 INT. CAF\\'c9 - AVOND\\par
\\pard\\s2 Jan komt binnen.\\par
\\pard\\s3 JAN\\par
\\pard\\s5 (moe)\\par
\\pard\\s4 Een koffie, alstublieft. Caf\\u233?\\par
\\pard\\s3 OBER\\par
\\pard\\s4 Komt eraan.\\par
}", "script.rtf");
Expect(rtf, rtf.Text.Contains("# INT. CAFÉ - AVOND") && rtf.Text.Contains("[Jan komt binnen.]") && rtf.Text.Contains("JAN: (moe) Een koffie, alstublieft. Café") && Speakers(rtf) == "JAN,OBER", "RTF");

// Final Draft.
var fdx = Import("<?xml version='1.0' encoding='UTF-8'?><FinalDraft DocumentType='Script'><Content><Paragraph Type='Scene Heading'><Text>INT. BUS - NACHT</Text></Paragraph><Paragraph Type='Action'><Text>De bus rijdt door de regen.</Text></Paragraph><Paragraph Type='Character'><Text>CHAUFFEUR</Text></Paragraph><Paragraph Type='Dialogue'><Text>Laatste halte!</Text></Paragraph><Paragraph Type='Character'><Text>Eva (V.O.)</Text></Paragraph><Paragraph Type='Dialogue'><Text>Eindelijk thuis.</Text></Paragraph><Paragraph Type='Transition'><Text>FADE OUT.</Text></Paragraph></Content><TitlePage><Content><Paragraph><Text>GEHEIME TITEL</Text></Paragraph></Content></TitlePage></FinalDraft>", "script.fdx");
Expect(fdx, Speakers(fdx) == "CHAUFFEUR,EVA" && fdx.Text.Contains("EVA: (V.O.) Eindelijk thuis.") && fdx.Text.Contains("[De bus rijdt door de regen.]") && !fdx.Text.Contains("GEHEIME") && !fdx.Text.Contains("FADE"), "Final Draft");

// OpenDocument text.
var odtContent = "<office:document-content xmlns:office='urn:oasis:names:tc:opendocument:xmlns:office:1.0' xmlns:text='urn:oasis:names:tc:opendocument:xmlns:text:1.0' xmlns:style='urn:oasis:names:tc:opendocument:xmlns:style:1.0' xmlns:fo='urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0'><office:automatic-styles><style:style style:name='P1' style:family='paragraph' style:parent-style-name='Character'/></office:automatic-styles><office:body><office:text><text:h text:outline-level='1'>Scène 1 – De zolder</text:h><text:p>Het is donker.<text:note><text:note-body><text:p>voetnoot</text:p></text:note-body></text:note></text:p><text:p text:style-name='P1'>KIM</text:p><text:p>Is daar<text:s/>iemand?</text:p><text:p text:style-name='P1'>Lars</text:p><text:p>Nee.</text:p></office:text></office:body></office:document-content>";
var odt = ScriptImportService.Import(Zip(("content.xml", odtContent)), "script.odt");
Expect(odt, Speakers(odt) == "KIM,LARS" && odt.Text.Contains("# Scène 1 – De zolder") && odt.Text.Contains("[Het is donker.]") && odt.Text.Contains("KIM: Is daar iemand?") && !odt.Text.Contains("voetnoot"), "OpenDocument");

// PDF with screenplay indentation.
var builder = new PdfDocumentBuilder();
var page = builder.AddPage(UglyToad.PdfPig.Content.PageSize.A4);
var font = builder.AddStandard14Font(Standard14Font.Helvetica);
page.AddText("ANNA", 12, new UglyToad.PdfPig.Core.PdfPoint(270, 700), font);
page.AddText("Hallo daar.", 12, new UglyToad.PdfPig.Core.PdfPoint(183, 685), font);
page.AddText("Anna loopt naar buiten.", 12, new UglyToad.PdfPig.Core.PdfPoint(90, 660), font);
page.AddText("BOB", 12, new UglyToad.PdfPig.Core.PdfPoint(270, 640), font);
page.AddText("Tot morgen.", 12, new UglyToad.PdfPig.Core.PdfPoint(183, 625), font);
var pdf = ScriptImportService.Import(new MemoryStream(builder.Build()), "script.pdf");
var pdfParsed = ScriptTextParser.Parse(pdf.Text);
Expect(pdf, pdf.CueCount == 2 && pdfParsed.Lines.All(line => !line.Text.Contains("loopt naar buiten")) && pdfParsed.Lines[1].Context.Contains("Anna loopt naar buiten."), "PDF dialogue and stage directions");

// PDF that draws the first letter of a parenthetical before the opening bracket.
var swappedBuilder = new PdfDocumentBuilder();
var swappedPage = swappedBuilder.AddPage(UglyToad.PdfPig.Content.PageSize.A4);
var swappedFont = swappedBuilder.AddStandard14Font(Standard14Font.Helvetica);
swappedPage.AddText("CLAIRE", 12, new UglyToad.PdfPig.Core.PdfPoint(270, 700), swappedFont);
swappedPage.AddText("l", 12, new UglyToad.PdfPig.Core.PdfPoint(187, 685), swappedFont);
swappedPage.AddText("(", 12, new UglyToad.PdfPig.Core.PdfPoint(183, 685), swappedFont);
swappedPage.AddText("icht twijfelend)", 12, new UglyToad.PdfPig.Core.PdfPoint(189.7, 685), swappedFont);
swappedPage.AddText("Ah ja?", 12, new UglyToad.PdfPig.Core.PdfPoint(183, 670), swappedFont);
swappedPage.AddText("ERNEST", 12, new UglyToad.PdfPig.Core.PdfPoint(270, 645), swappedFont);
swappedPage.AddText("Absoluut.", 12, new UglyToad.PdfPig.Core.PdfPoint(183, 630), swappedFont);
var swapped = ScriptImportService.Import(new MemoryStream(swappedBuilder.Build()), "swapped.pdf");
Expect(swapped, swapped.Text.Contains("CLAIRE: (licht twijfelend) Ah ja?"), "PDF letters are read left to right");
var pasted = Import("CLAIRE\\nt(wijfelend maar beleefd)\\nJa... voor mij ook graag.\\n\\nERNEST\\nPerfect. Een f(x) blijft.\\n");
Expect(pasted, pasted.Text.Contains("CLAIRE: (twijfelend maar beleefd) Ja... voor mij ook graag.") && pasted.Text.Contains("f(x)"), "Swapped bracket letters in copied text are repaired");

try { Import("Alleen een beschrijving."); throw new Exception("Missing error for no dialogue"); } catch (InvalidDataException ex) { Check(ex.Message.Contains("Geen dialogen"), "Invalid import error"); }
try { Import("x", "script.doc"); throw new Exception("Missing unsupported extension error"); } catch (InvalidDataException ex) { Check(ex.Message.Contains(".docx"), "Unsupported format guidance"); }
try { ScriptImportService.Import(new MemoryStream(new byte[] { 0xD0, 0xCF, 0x11, 0xE0, 0, 0 }), "script.doc"); throw new Exception("Missing legacy Word error"); } catch (InvalidDataException ex) { Check(ex.Message.Contains(".docx"), "Legacy Word guidance"); }
if (args.Length > 0) {
    using var sample = File.OpenRead(args[0]);
    var result = ScriptImportService.Import(sample, "sample.pdf");
    var spoken = string.Join("\\n", ScriptTextParser.Parse(result.Text).Lines.Select(line => line.Speaker + ": " + line.Text));
    Check(result.CharacterCount == 4, "Example PDF must have four characters, found " + result.CharacterCount + "\\n" + result.Text);
    Check(result.CueCount == 42, "Example PDF must have 42 cues, found " + result.CueCount + "\\n" + result.Text);
    Check(spoken.Contains("CLAIRE: En, heb jij al een keuze gemaakt?"), "First cue");
    Check(spoken.Contains("Uiteraard hangt de keuze ook een beetje af"), "Continued speech across pages");
    Check(!result.Text.Contains("Printed") && !spoken.Contains("gedekte tafel") && !spoken.Contains("loopt naar buiten"), "No headers or stage descriptions in cues");
    Check(spoken.Contains("Chardonnay appreciëren."), "Last cue");
    Check(spoken.Contains("CLAIRE: (licht twijfelend) Ah ja?") && spoken.Contains("CLAIRE: (twijfelend maar beleefd) Ja...") && spoken.Contains("CLAIRE: (geforceerde glimlach) Ja...,"), "Parentheticals keep their first letter inside the brackets");
}
Console.WriteLine("Script import checks passed.");
`;

test('imports PDF, Word, OpenDocument, RTF, Final Draft, Fountain and text with scene context', { timeout: 180000 }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cold-read-import-test-'));
    try {
        await writeFile(join(directory, 'Check.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup><ItemGroup><Compile Include="${services}ScriptImportService*.cs" /><Compile Include="${services}ScriptTextParser.cs" /><PackageReference Include="PdfPig" Version="0.1.16" /></ItemGroup></Project>`);
        await writeFile(join(directory, 'Program.cs'), program);
        const args = ['run', '--project', join(directory, 'Check.csproj')];
        if (process.env.SAMPLE_SCRIPT_PDF) args.push('--', process.env.SAMPLE_SCRIPT_PDF);
        const output = execFileSync('dotnet', args, { encoding: 'utf8', timeout: 170000 });
        assert.match(output, /Script import checks passed/);
    } finally { await rm(directory, { recursive: true, force: true }); }
});
