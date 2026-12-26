import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const parserPath = fileURLToPath(new URL('../Services/ScriptTextParser.cs', import.meta.url));
const xmlPath = parserPath.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

const program = `
using ColdReadWebApp.Services;

static void Check(bool condition, string message)
{
    if (!condition) throw new Exception(message);
}

static void Equal<T>(T expected, T actual, string message)
{
    if (!EqualityComparer<T>.Default.Equals(expected, actual)) throw new Exception($"{message}: expected '{expected}', got '{actual}'");
}

var script = ScriptTextParser.Parse("# Scène 1 – Keuken\\n[Anna kookt.]\\n[Het regent.]\\nanna: Wie is daar?\\nIk hoor iets.\\nBOB: Ik!\\n[Bob komt binnen.]\\nANNA: Eindelijk.\\n\\nINT. TUIN - NACHT\\nBOB: Kijk, de maan.");
Equal(4, script.Lines.Count, "Cue count");
Equal("ANNA,BOB", string.Join(",", script.Characters), "Speakers are upper-cased and distinct");
Equal(2, script.SceneCount, "Hash headings and bare INT. headings both count as scenes");
Equal("Wie is daar? Ik hoor iets.", script.Lines[0].Text, "Plain lines continue the open cue");
Equal("Scène 1 – Keuken", script.Lines[0].Scene, "Hash heading becomes the scene");
Check(script.Lines[0].Context.SequenceEqual(["Anna kookt.", "Het regent."]), "Descriptions before the first cue become its context");
Equal(0, script.Lines[1].Context.Count, "Context is only attached once");
Check(script.Lines[2].Context.SequenceEqual(["Bob komt binnen."]), "Description between cues belongs to the next cue");
Equal("Eindelijk.", script.Lines[2].Text, "Description closes the previous cue");
Equal("INT. TUIN - NACHT", script.Lines[3].Scene, "Bare INT. heading becomes the scene");

var loose = ScriptTextParser.Parse("Een lege kamer.\\nKIM: Hallo?");
Check(loose.Lines[0].Context.SequenceEqual(["Een lege kamer."]), "Loose text before the first cue becomes context");
Equal(0, loose.SceneCount, "No headings means no scenes");

var empty = ScriptTextParser.Parse(null);
Equal(0, empty.Lines.Count, "Null text gives no cues");
Equal("", new ScriptLine("A", "B").Scene, "Two-argument constructor has an empty scene");
Console.WriteLine("All script text parser checks passed.");
`;

test('script text parser reads cues, scene headings and descriptions', { timeout: 120000 }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cold-read-parser-test-'));
    try {
        const project = `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup><ItemGroup><Compile Include="${xmlPath}" Link="ScriptTextParser.cs" /></ItemGroup></Project>`;
        await writeFile(join(directory, 'ParserChecks.csproj'), project);
        await writeFile(join(directory, 'Program.cs'), program);
        const output = execFileSync('dotnet', ['run', '--project', resolve(directory, 'ParserChecks.csproj')], { encoding: 'utf8', timeout: 110000 });
        assert.match(output, /All script text parser checks passed/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
