import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const service = fileURLToPath(new URL('../Services/ScriptImportService.cs', import.meta.url)).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
const program = `
using System.IO.Compression;
using System.Text;
using ColdReadWebApp.Services;
using UglyToad.PdfPig.Writer;
using UglyToad.PdfPig.Fonts.Standard14Fonts;

static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
static ImportedScript Import(string text, string name = "scene.txt") => ScriptImportService.Import(new MemoryStream(Encoding.UTF8.GetBytes(text)), name);
var plain = Import("ANNA: Hallo!\\nBOB: Dag Anna.\\nHoe gaat het?\\nANNA: Goed.");
Check(plain.CueCount == 3 && plain.CharacterCount == 2, "Inline script counts");
Check(plain.Text.Contains("BOB: Dag Anna. Hoe gaat het?"), "Multiline dialogue");
var screenplay = Import("INT. HUIS. DAG\\n\\nANNA\\nHallo daar.\\n\\nBOB (CONT'D)\\nDag Anna.\\n");
Check(screenplay.CueCount == 2 && screenplay.Text.Contains("BOB: Dag Anna."), "Screenplay headings");
var mixedCase = Import("Anna\\nHallo!\\nBob\\nDag Anna.\\nAnna\\nHoe gaat het?\\nBob\\nGoed.\\n(Slaat de deur dicht.)");
Check(mixedCase.CueCount == 4 && mixedCase.CharacterCount == 2 && !mixedCase.Text.Contains("SLAAT DE DEUR"), "Repeated title-case names and stage direction");
var lowerCase = Import("élise: Hallo!\\nzoë: Dag!");
Check(lowerCase.CueCount == 2 && lowerCase.Text.Contains("ÉLISE: Hallo!") && lowerCase.Text.Contains("ZOË: Dag!"), "Lower-case Unicode inline names");
var utf16 = Encoding.Unicode.GetPreamble().Concat(Encoding.Unicode.GetBytes("MARIE: Hé!\\nPIET: Voilà!")).ToArray();
Check(ScriptImportService.Import(new MemoryStream(utf16), "tekst.txt").CharacterCount == 2, "UTF-16 text");
Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
var ansi = Encoding.GetEncoding(1252).GetBytes("MARIE: Hé!\\nPIET: Voilà!");
Check(ScriptImportService.Import(new MemoryStream(ansi), "tekst.txt").Text.Contains("Voilà!"), "Windows-1252 text");
using var docx = new MemoryStream();
using (var zip = new ZipArchive(docx, ZipArchiveMode.Create, true))
using (var writer = new StreamWriter(zip.CreateEntry("word/document.xml").Open()))
    writer.Write("<w:document xmlns:w='http://schemas.openxmlformats.org/wordprocessingml/2006/main'><w:body><w:p><w:r><w:t>ANNA: Dag</w:t></w:r><w:r><w:t xml:space='preserve'> vriend.</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>BOB</w:t></w:r></w:p><w:p><w:r><w:t>Hallo!</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>");
docx.Position = 0;
var word = ScriptImportService.Import(docx, "script.docx");
Check(word.CueCount == 2 && word.Text.Contains("ANNA: Dag vriend.") && word.Text.Contains("BOB: Hallo!"), "Word paragraphs, runs and table");
var builder = new PdfDocumentBuilder();
var page = builder.AddPage(UglyToad.PdfPig.Content.PageSize.A4);
var font = builder.AddStandard14Font(Standard14Font.Helvetica);
page.AddText("ANNA", 12, new UglyToad.PdfPig.Core.PdfPoint(270, 700), font);
page.AddText("Hallo daar.", 12, new UglyToad.PdfPig.Core.PdfPoint(183, 685), font);
page.AddText("Anna loopt naar buiten.", 12, new UglyToad.PdfPig.Core.PdfPoint(90, 660), font);
page.AddText("BOB", 12, new UglyToad.PdfPig.Core.PdfPoint(270, 640), font);
page.AddText("Tot morgen.", 12, new UglyToad.PdfPig.Core.PdfPoint(183, 625), font);
var pdf = ScriptImportService.Import(new MemoryStream(builder.Build()), "script.pdf");
Check(pdf.CueCount == 2 && !pdf.Text.Contains("loopt naar buiten"), "PDF dialogue and stage directions");
try { Import("Alleen een beschrijving."); throw new Exception("Missing error for no dialogue"); } catch (InvalidDataException ex) { Check(ex.Message.Contains("Geen dialogen"), "Invalid import error"); }
try { Import("x", "script.doc"); throw new Exception("Missing unsupported extension error"); } catch (InvalidDataException ex) { Check(ex.Message.Contains(".docx"), "Unsupported format guidance"); }
if (args.Length > 0) {
    using var sample = File.OpenRead(args[0]);
    var result = ScriptImportService.Import(sample, "sample.pdf");
    Check(result.CharacterCount == 4, "Example PDF must have four characters, found " + result.CharacterCount + "\\n" + result.Text);
    Check(result.CueCount == 42, "Example PDF must have 42 cues, found " + result.CueCount + "\\n" + result.Text);
    Check(result.Text.Contains("CLAIRE: En, heb jij al een keuze gemaakt?"), "First cue");
    Check(result.Text.Contains("Uiteraard hangt de keuze ook een beetje af"), "Continued speech across pages");
    Check(!result.Text.Contains("Printed") && !result.Text.Contains("gedekte tafel") && !result.Text.Contains("loopt naar buiten"), "No headers or stage descriptions");
    Check(result.Text.Contains("Chardonnay appreciëren."), "Last cue");
}
Console.WriteLine("Script import checks passed.");
`;

test('imports PDF, Word and text with script formats and validates errors', { timeout: 120000 }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cold-read-import-test-'));
    try {
        await writeFile(join(directory, 'Check.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup><ItemGroup><Compile Include="${service}" Link="ScriptImportService.cs"/><PackageReference Include="PdfPig" Version="0.1.16" /></ItemGroup></Project>`);
        await writeFile(join(directory, 'Program.cs'), program);
        const args = ['run', '--project', join(directory, 'Check.csproj')];
        if (process.env.SAMPLE_SCRIPT_PDF) args.push('--', process.env.SAMPLE_SCRIPT_PDF);
        const output = execFileSync('dotnet', args, { encoding: 'utf8', timeout: 110000 });
        assert.match(output, /Script import checks passed/);
    } finally { await rm(directory, { recursive: true, force: true }); }
});
