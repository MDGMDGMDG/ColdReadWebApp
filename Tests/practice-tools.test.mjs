import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const toolsPath = fileURLToPath(new URL('../Services/PracticeTools.cs', import.meta.url));
const xmlPath = toolsPath.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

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

Equal("H b, w k u d z l a d d i u b?", PracticeTools.FirstLetters("Hallo buurvrouw, wat komt u doen zo laat aan de deur in uw badjas?"), "First letters keep punctuation and spacing");
Equal("(zacht) I z z z e 3 é.", PracticeTools.FirstLetters("(zacht) Ik zag zo'n zee-egel en 3 één."), "Stage directions stay intact and words with apostrophes, hyphens, digits and accents shrink to one character");
Equal("", PracticeTools.FirstLetters(""), "Empty text stays empty");
Equal("...!", PracticeTools.FirstLetters("...!"), "Punctuation-only text is unchanged");

Equal(PracticeTools.LineKey("mike", "Hallo   daar "), PracticeTools.LineKey("MIKE ", "Hallo daar"), "Line keys ignore speaker casing and whitespace differences");
Check(PracticeTools.LineKey("MIKE", "Hallo") != PracticeTools.LineKey("ANNA", "Hallo"), "Line keys depend on the speaker");

var plan = PracticeTools.BuildFocusPlan([5, 0, 2, 3, -1]);
Equal("0,1,2,3,4,5", string.Join(",", plan), "Focus plan contains each difficult line and the cue before it, sorted and distinct");
Equal(0, PracticeTools.BuildFocusPlan([]).Count, "No difficult lines gives an empty plan");

Equal(4, PracticeTools.NextInPlan([1, 4, 7], 1), "Next moves to the following plan entry");
Equal(4, PracticeTools.NextInPlan([1, 4, 7], 2), "Next from outside the plan moves to the next entry after it");
Equal(1, PracticeTools.NextInPlan([1, 4, 7], 7), "Next wraps around at the end");
Equal(-1, PracticeTools.NextInPlan([], 3), "Next in an empty plan returns -1");
Equal(4, PracticeTools.PreviousInPlan([1, 4, 7], 7), "Previous moves to the earlier plan entry");
Equal(-1, PracticeTools.PreviousInPlan([1, 4, 7], 1), "Previous does not wrap before the first entry");

Check(PracticeTools.SpeechRates.SequenceEqual([0.75, 1, 1.25, 1.5]), "Speech rates match the JavaScript whitelist");
Console.WriteLine("All practice tool checks passed.");
`;

test('practice tools create first-letter hints, stable line keys and focus plans', { timeout: 120000 }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cold-read-practice-test-'));
    try {
        const project = `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup><ItemGroup><Compile Include="${xmlPath}" Link="PracticeTools.cs" /></ItemGroup></Project>`;
        await writeFile(join(directory, 'PracticeChecks.csproj'), project);
        await writeFile(join(directory, 'Program.cs'), program);
        const output = execFileSync('dotnet', ['run', '--project', resolve(directory, 'PracticeChecks.csproj')], { encoding: 'utf8', timeout: 110000 });
        assert.match(output, /All practice tool checks passed/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
