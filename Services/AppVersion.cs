using System.Text.RegularExpressions;

namespace ColdReadWebApp.Services;

public static partial class AppVersion
{
    public static string Current { get; } = Load();

    private static string Load()
    {
        using var stream = typeof(AppVersion).Assembly.GetManifestResourceStream("ColdReadWebApp.AGENTS.md")
            ?? throw new InvalidOperationException("AGENTS.md met het versienummer ontbreekt.");
        using var reader = new StreamReader(stream);
        var match = VersionLine().Match(reader.ReadToEnd());
        return match.Success ? match.Groups[1].Value : throw new InvalidOperationException("Ongeldig versienummer in AGENTS.md.");
    }

    [GeneratedRegex(@"(?m)^App-versie: (\d+\.\d+\.\d+)\r?$")]
    private static partial Regex VersionLine();
}
