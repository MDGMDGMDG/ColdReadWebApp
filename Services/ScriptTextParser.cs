using System.Text.RegularExpressions;

namespace ColdReadWebApp.Services;

/// <summary>A spoken cue plus the scene it belongs to and the descriptions that come right before it.</summary>
public sealed record ScriptLine(string Speaker, string Text, string Scene, IReadOnlyList<string> Context)
{
    public ScriptLine(string speaker, string text) : this(speaker, text, "", []) { }
}

public sealed record ParsedScript(IReadOnlyList<ScriptLine> Lines, IReadOnlyList<string> Characters, int SceneCount);

/// <summary>
/// Parses the editable script text. Supported lines:
/// <c>NAME: dialogue</c>, <c># scene heading</c> (or a bare INT./EXT./SCÈNE heading) and <c>[description]</c>.
/// Other lines continue the previous cue, or become a description when they follow a heading or description.
/// </summary>
public static class ScriptTextParser
{
    public const int MaxSpeakerLength = 32;
    private static readonly Regex Cue = new(@"^([\p{L}\p{M}\p{N} _.'’#&/\-]{1,32})\s*:\s*(.+)$", RegexOptions.Compiled);
    private static readonly Regex BareHeading = new(@"^(?:\d+[A-Z]?\s+)?(?:(?:INT|EXT|EST|I/E|INT\./EXT|INT/EXT|EXT/INT)\.|(?:SCÈNE|SCENE|ACT|ACTE|AKTE|BEDRIJF|TAFEREEL)\s+[\p{Lu}\p{N}])", RegexOptions.Compiled);
    private static readonly Regex Whitespace = new(@"\s+", RegexOptions.Compiled);

    public static ParsedScript Parse(string? script)
    {
        var lines = new List<ScriptLine>();
        var characters = new List<string>();
        var pending = new List<string>();
        var scene = "";
        var sceneCount = 0;
        var cueOpen = false;
        foreach (var rawLine in (script ?? "").Split('\n'))
        {
            var trimmed = Whitespace.Replace(rawLine, " ").Trim();
            if (trimmed.Length == 0) continue;
            if (trimmed[0] == '#' || BareHeading.IsMatch(trimmed))
            {
                var heading = trimmed.TrimStart('#').Trim();
                if (heading.Length == 0) continue;
                scene = heading;
                sceneCount++;
                pending.Clear();
                cueOpen = false;
                continue;
            }
            if (trimmed.Length >= 2 && trimmed[0] == '[' && trimmed[^1] == ']')
            {
                var description = trimmed[1..^1].Trim();
                if (description.Length > 0) pending.Add(description);
                cueOpen = false;
                continue;
            }
            var match = Cue.Match(trimmed);
            if (match.Success)
            {
                var speaker = Whitespace.Replace(match.Groups[1].Value, " ").Trim().ToUpperInvariant();
                lines.Add(new ScriptLine(speaker, match.Groups[2].Value.Trim(), scene, pending.ToArray()));
                pending.Clear();
                cueOpen = true;
                if (!characters.Contains(speaker)) characters.Add(speaker);
            }
            else if (cueOpen && lines.Count > 0)
            {
                lines[^1] = lines[^1] with { Text = $"{lines[^1].Text} {trimmed}" };
            }
            else
            {
                pending.Add(trimmed);
            }
        }
        return new ParsedScript(lines, characters, sceneCount);
    }
}
