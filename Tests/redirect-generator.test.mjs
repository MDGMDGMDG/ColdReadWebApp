import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const generatorPath = fileURLToPath(new URL('../Services/RedirectGenerator.cs', import.meta.url));
const xmlPath = generatorPath.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

const program = `
using ColdReadWebApp.Services;

static void Check(bool condition, string message)
{
    if (!condition) throw new Exception(message);
}

var generator = new RedirectGenerator();
generator.Reset([], "");
Check(!generator.HasRedirects && generator.Next() is null, "Empty script must not generate redirects");
generator.Reset([new("A", "(stilte)")], "A");
Check(!generator.HasRedirects && generator.Next() is null, "Stage directions alone must not generate redirects");

var scene = new[] { new RedirectLine("ANNA", "(zacht) Dit is een nieuwe wereld."), new RedirectLine("PIET", "We moeten vertrekken."), new RedirectLine("ANNA", "We komen morgen terug.") };
generator.Reset(scene, "ANNA");
var seen = new HashSet<string>();
for (var index = 0; index < 130; index++)
{
    var redirect = generator.Next();
    Check(redirect is not null, "A redirect must be produced");
    Check(seen.Add(redirect!), "Redirect repeated before its variations were exhausted");
    Check(redirect!.Contains("Dit is een nieuwe wereld.") || redirect.Contains("We komen morgen terug."), "Redirect must refer to the selected role's script");
    Check(!redirect.Contains("(zacht)") && !redirect.Contains("Chardonnay"), "Redirect contains stage direction or old script reference");
}

generator.Reset(scene, "PIET");
for (var index = 0; index < 72; index++)
{
    var redirect = generator.Next();
    Check(redirect is not null && redirect.Contains("We moeten vertrekken."), "Changing role must rebuild redirects from that role");
}
var last = generator.Next();
Check(last is not null, "Variations should recycle when exhausted");
Check(generator.Next() != last, "Immediate repeats must be avoided even after recycling");

generator.Reset(scene, "ANNA", ["Vaste aanwijzing 1", "Vaste aanwijzing 2"]);
var first = generator.Next();
var second = generator.Next();
Check(first != second && first!.StartsWith("Vaste") && second!.StartsWith("Vaste"), "Initial redirects must be shown before generated variations");
var extra = generator.Next();
Check(extra is not null && !extra.StartsWith("Vaste") && (extra.Contains("Dit is een nieuwe wereld.") || extra.Contains("We komen morgen terug.")), "Exhaustion must generate script-specific additions");

generator.Reset([new("NIEUW", "Een totaal andere tekst.")], "NIEUW");
for (var index = 0; index < 30; index++)
{
    var redirect = generator.Next();
    Check(redirect is not null && redirect.Contains("Een totaal andere tekst.") && !redirect.Contains("wereld"), "New scripts must not retain old redirects");
}
Console.WriteLine("All redirect generation checks passed.");
`;

test('redirects track scripts and roles, generate additions and avoid premature repeats', { timeout: 120000 }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cold-read-redirect-test-'));
    try {
        const project = `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup><ItemGroup><Compile Include="${xmlPath}" Link="RedirectGenerator.cs" /></ItemGroup></Project>`;
        await writeFile(join(directory, 'RedirectChecks.csproj'), project);
        await writeFile(join(directory, 'Program.cs'), program);
        const output = execFileSync('dotnet', ['run', '--project', resolve(directory, 'RedirectChecks.csproj')], { encoding: 'utf8', timeout: 110000 });
        assert.match(output, /All redirect generation checks passed/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
