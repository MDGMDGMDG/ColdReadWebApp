using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace ColdReadWebApp.Services;

public static partial class ScriptImportService
{
    private const RegexOptions Fast = RegexOptions.Compiled | RegexOptions.CultureInvariant;
    private const RegexOptions FastIgnoreCase = Fast | RegexOptions.IgnoreCase;

    private static readonly Regex HeadingSlug = new(@"^(?:\d+[A-Z]?\.?\s+)?(?:int\.?\s?/\s?ext|ext\.?\s?/\s?int|i\s?/\s?e|e\s?/\s?i|int|ext|est)\.", FastIgnoreCase);
    private static readonly Regex HeadingCaps = new(@"^(?:\d+[A-Z]?\.?\s+)?(?:INT|EXT|BINNEN|BUITEN|INTERIEUR|EXTERIEUR|INTÉRIEUR|EXTÉRIEUR)(?:\s*[-–—:./,]\s*|\s+)\S", Fast);
    private static readonly Regex HeadingNumbered = new(@"^(?:(?:sc[eè]ne|scene|sc\.|act|acte|akte|bedrijf|tafereel|deel|part|aflevering|episode|hoofdstuk|chapter|toneel)\s+(?:\d+[a-z]?|[ivxlc]+|one|two|three|four|five|six|seven|eight|nine|ten|een|één|twee|drie|vier|vijf|zes|zeven|acht|negen|tien)\b|(?:eerste|tweede|derde|vierde|vijfde|zesde|laatste|first|second|third|fourth|fifth|final|last)\s+(?:bedrijf|akte|sc[eè]ne|scene|act|tafereel|deel|part)\b)", FastIgnoreCase);
    private static readonly Regex HeadingWord = new(@"^(?:PROLOGUE|EPILOGUE|PROLOOG|EPILOOG|COLD OPEN|TEASER|TAG|OPENING SCENE|SLOTSCÈNE)[.:]?$", Fast);
    private static readonly Regex TransitionCaps = new(@"^(?:FADE (?:IN|OUT|TO BLACK|TO WHITE)|CUT TO(?: BLACK)?|SMASH CUT|MATCH CUT|JUMP CUT|HARD CUT|DISSOLVE(?: TO)?|WIPE TO|IRIS (?:IN|OUT)|THE END|END|EINDE|DOEK|BLACKOUT|BLACK OUT|INTERCUT|BACK TO|TO BE CONTINUED|OVERVLOEIER|CURTAIN|INTERMISSION|END OF (?:ACT|SCENE|EPISODE)|EINDE (?:BEDRIJF|AKTE|SC[EÈ]NE|DEEL)|LICHT UIT|LIGHTS OUT)\b[^a-z]*$|^[\p{Lu} .'’\-]+TO:$", Fast);
    private static readonly Regex TransitionMixed = new(@"^(?:fade in|fade out|cut to|dissolve to|smash cut to|fade to black|cut to black)[:.]$", FastIgnoreCase);
    private static readonly Regex ShotStart = new(@"^(?:ANGLE|CLOSE|CLOSEUP|CLOSE-UP|WIDE|ESTABLISHING|TRACKING|AERIAL|POV|P\.O\.V\.|INSERT|SUPER|SUPERIMPOSE|TITLE|TITLES|CREDITS|MONTAGE|SERIES OF|FLASHBACK|FLASH BACK|BACK TO PRESENT|END FLASHBACK|END OF FLASHBACK|LATER|MOMENTS LATER|CONTINUOUS|MUSIC|SONG|SOUND|SFX|VFX|FX|LIGHTS|LICHT|STILTE|PAUZE|DECOR|PLAATS|TIJD|SETTING|LOCATION|LOCATIE|ON SCREEN|ON TV|OFF SCREEN|BLACK SCREEN|ZWART|OPEN ON|INTERCUT|SPLIT SCREEN|FREEZE|SLOW MOTION|TIME CUT|TIME LAPSE|CHYRON|CAPTION|ONDERTITEL|BEELD|SHOT|OVER THE SHOULDER|REVERSE|PAN TO|PAN ACROSS|ZOOM|DOLLY|CRANE|HANDHELD|UNDERWATER|THAT NIGHT|THE NEXT|NEXT DAY|DE VOLGENDE|LATER DIE|MUZIEK|GELUID|GELUIDEN|GERUIS)\b", Fast);
    private static readonly Regex ShotEnd = new(@"\b(?:SHOT|SHOTS|ANGLE|VIEW|POV|SEQUENCE|MONTAGE|LATER|SCREEN|CLOSE-UP|CLOSEUP)[.:]?$", Fast);
    private static readonly Regex ShotPrefix = new(@"^(?<label>[\p{Lu} ]{2,24}):\s+\S", Fast);
    private static readonly Regex TitleKeyword = new(@"^(?:(?:(?:een|a|an)\s+)?(?:original\s+)?(?:written|screenplay|story|teleplay|script|adapted|geschreven|scenario|tekst|bewerking|vertaling|vertaald|adaptation|draft|toneelstuk|play|komedie|comedy|drama|blijspel|treurspel|musical)\b.{0,40}\b(?:by|door)\b|(?:by|door)(?:\s+\p{Lu}[\p{L}\p{M}.'’\-]*(?:\s+(?:\p{Lu}[\p{L}\p{M}.'’\-]*|van|de|der|den|&|and|en)){0,5})?$|.*(?:©|\(c\)\s*\d{4}|copyright|all rights reserved|alle rechten voorbehouden)|(?:first|second|third|final|revised|shooting|production|eerste|tweede|definitieve)\s+(?:draft|versie)\b|draft\s*(?:date|\d)|versie\s*\d)", FastIgnoreCase);
    private static readonly Regex CastHeader = new(@"^(?:characters|cast|cast list|cast of characters|the characters|personages|de personages|personen|rolverdeling|rollen|spelers|dramatis personae)\s*:?$", FastIgnoreCase);
    private static readonly Regex CastEntry = new(@"^(?<name>\p{Lu}[\p{L}\p{M}'’.\- ]{0,40}?)\s*(?:,|:|\s[-–—]\s|\t|\()\s*\S", Fast);
    private static readonly Regex CastBareName = new(@"^\p{Lu}[\p{L}\p{M}'’.\- ]{0,40}$", Fast);
    private static readonly Regex BlockCue = new(@"^@?(?<name>[\p{Lu}\p{N}][\p{Lu}\p{M}\p{N} ._'’#&/\-]*?)\s*(?<ext>(?:\s*[\(\[][^\)\]]{0,40}[\)\]])*)\s*(?<end>[.:])?\s*\^?$", Fast);
    private static readonly Regex TitleCaseCue = new(@"^(?<name>\p{Lu}[\p{Ll}\p{M}'’\-]+(?:\s(?:\p{Lu}[\p{Ll}\p{M}'’\-]+|van|de|der|den|von|le|la|du|da|di|ten|ter))*?)\s*(?<ext>(?:\s*\([^)]{0,40}\))*)\s*:?$", Fast);
    private static readonly Regex InlineColon = new(@"^@?(?<name>[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ._'’#&/\-]{0,31}?)\s*(?<ext>\([^)]{0,40}\))?\s*:\s*(?<text>\S.*)$", Fast);
    private static readonly Regex InlineTab = new(@"^(?<name>[^\t]{1,32}?)\s*(?<ext>\([^)]{0,40}\))?\t+(?<text>\S.*)$", Fast);
    private static readonly Regex InlineDash = new(@"^(?<name>\p{Lu}[\p{Lu}\p{M} .'’]{0,31}?)\s+[-–—]\s+(?<text>\S.*)$", Fast);
    private static readonly Regex CapsPrefix = new(@"^(?<name>\p{Lu}[\p{Lu}\p{M}'’\-]+(?:\s\p{Lu}[\p{Lu}\p{M}'’\-]+){0,2})\s+(?<text>[""“'‘(\p{Lu}].*)$", Fast);
    private static readonly Regex PageJunk = new(@"^(?:\d{1,4}\.?|\(?MORE\)?|\(?(?:CONTINUED|CONT'D|CONT’D|VERVOLG|VERVOLGD|WORDT VERVOLGD)\)?:?(?:\s*\(\d+\))?|(?:page|pagina|blz\.?|p\.)\s*\d+(?:\s*(?:of|van|/)\s*\d+)?|\d+\s*/\s*\d+|[-–]\s*\d+\s*[-–]|\d+\s+\(?CONTINUED\)?:?.*|.*\bFADE IN\b.*\bDEMO\b.*)$", FastIgnoreCase);
    private static readonly Regex LineNumberBeforeName = new(@"^\d{1,4}[.)]?\s+(?=\p{Lu}[\p{Lu}\p{M} .'’\-]{0,30}:)", Fast);
    private static readonly Regex FountainTitle = new(@"^(?:title|credit|author|authors|source|draft date|date|contact|copyright|notes|revision)\s*:", FastIgnoreCase);
    private static readonly Regex Roman = new(@"^[IVXLCDM]+$", Fast);
    private static readonly Regex Words = new(@"[\p{L}\p{M}'’]+", Fast);
    private static readonly Regex SpeakerCharacters = new(@"[^\p{L}\p{M}\p{N} _.'’#&/\-]", Fast);
    // "l(icht twijfelend)": text copied from PDFs that draw the first letter before the bracket.
    private static readonly Regex SwappedBracket = new(@"(?<![\p{L}\p{M}\p{N}])(\p{Ll})\((\p{Ll}{2})", Fast);

    private static readonly HashSet<string> ReservedNames = new(StringComparer.Ordinal)
    {
        "MORE", "CONTINUED", "CONT", "CONT'D", "CONT’D", "NOTE", "NOTES", "NOTITIE", "TITLE", "TITEL", "AUTHOR", "AUTHORS", "AUTEUR", "AUTEURS", "DRAFT", "VERSION", "VERSIE",
        "CONTACT", "COPYRIGHT", "DATE", "DATUM", "DAY", "NIGHT", "DAG", "NACHT", "MORNING", "OCHTEND", "AVOND", "EVENING", "AFTERNOON", "MIDDAG", "DAWN", "DUSK",
        "LATER", "CONTINUOUS", "SAME", "SCENE", "SCÈNE", "ACT", "AKTE", "ACTE", "BEDRIJF", "CHARACTERS", "CAST", "PERSONAGES", "PERSONEN", "ROLVERDELING", "ROLLEN",
        "SYNOPSIS", "MUSIC", "MUZIEK", "SOUND", "GELUID", "SFX", "VFX", "FX", "PAGE", "PAGINA", "END", "THE END", "EINDE", "INT", "EXT", "OK", "OKAY", "NO", "YES",
        "SETTING", "DECOR", "PLAATS", "TIJD", "LOCATION", "LOCATIE", "TIME", "PLACE", "WHERE", "WHEN", "WAAR", "WANNEER", "DESCRIPTION", "BESCHRIJVING", "ACTION", "ACTIE",
        "PROLOGUE", "EPILOGUE", "PROLOOG", "EPILOOG", "INTRO", "OUTRO", "DEEL", "PART", "CHAPTER", "HOOFDSTUK", "EPISODE", "AFLEVERING", "SUBTITLE", "ONDERTITEL", "CREDITS",
        "SUPER", "INSERT", "MONTAGE", "FLASHBACK", "BLACK", "NB", "N.B.", "N.B", "PS", "P.S.", "TODO", "URL", "EMAIL", "E-MAIL", "TEL", "PHONE", "WWW", "HTTP", "HTTPS", "FAX",
        "ADRES", "ADDRESS", "WRITTEN BY", "BY", "DOOR", "SCRIPT", "SCREENPLAY", "SCENARIO", "TEKST", "REVISION", "REVISIE", "FADE IN", "FADE OUT", "CUT TO", "INTERCUT",
    };

    private static readonly HashSet<string> FirstPersonWords = new(StringComparer.Ordinal)
    {
        "i", "i'm", "i’m", "i'll", "i’ll", "i've", "i’ve", "i'd", "i’d", "me", "my", "mine", "myself", "you", "you're", "you’re", "your", "yours", "yourself", "we", "we're", "we’re", "us", "our", "ours",
        "ik", "mij", "me", "mijn", "je", "jij", "jou", "jouw", "jullie", "u", "uw", "ons", "onze", "we", "wij", "m'n", "z'n", "d'r",
    };

    private static readonly HashSet<string> ThirdPersonStart = new(StringComparer.Ordinal) { "he", "she", "they", "hij", "zij", "ze" };
    private static readonly HashSet<string> NarrativeWords = new(StringComparer.Ordinal)
    {
        "his", "her", "their", "him", "them", "zijn", "haar", "hun", "hen", "it", "its", "the", "a", "an", "de", "het", "een", "everyone", "iedereen", "niemand", "nobody",
    };

    private static bool IsUpper(string text) => text.Any(char.IsLetter) && !text.Any(char.IsLower);

    private static bool IsHeading(string text)
    {
        if (text.Length > 120) return false;
        if (HeadingSlug.IsMatch(text) || (IsUpper(text) && (HeadingCaps.IsMatch(text) || HeadingWord.IsMatch(text)))) return true;
        if (text.Length > 60 || !HeadingNumbered.IsMatch(text)) return false;
        if (IsUpper(text)) return true;
        var words = text.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length;
        return !(text.EndsWith('!') || text.EndsWith('?') || (text.EndsWith('.') && words > 4) || words > 8);
    }

    private static bool IsTransition(string text) =>
        text.Length <= 40 && ((IsUpper(text) && TransitionCaps.IsMatch(text)) || TransitionMixed.IsMatch(text));

    private static bool IsShot(string text)
    {
        if (text.Length <= 60 && IsUpper(text) && (ShotStart.IsMatch(text) || ShotEnd.IsMatch(text))) return true;
        var prefix = ShotPrefix.Match(text);
        return prefix.Success && (ShotStart.IsMatch(prefix.Groups["label"].Value) || ReservedNames.Contains(prefix.Groups["label"].Value.Trim()) && prefix.Groups["label"].Value.Trim() is not ("NOTE" or "NOTES" or "OK" or "YES" or "NO"));
    }

    private static bool IsReservedName(string name)
    {
        var value = name.Trim().TrimEnd('.', ':').Trim();
        if (value.Length == 0 || !value.Any(char.IsLetter)) return true;
        var upper = value.ToUpperInvariant();
        return ReservedNames.Contains(upper) || Roman.IsMatch(upper) || IsHeading(upper) || IsShot(upper) || IsTransition(upper) || CastHeader.IsMatch(value);
    }

    private static int WordCount(string text) => text.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length;

    private static bool IsTitleCase(string name) =>
        name.Split(' ', StringSplitOptions.RemoveEmptyEntries).All(word => char.IsUpper(word[0]) || word is "van" or "de" or "der" or "den" or "von" or "le" or "la" or "du" or "da" or "di" or "ten" or "ter");

    private static string NormalizeName(string name)
    {
        var cleaned = SpaceRun.Replace(SpeakerCharacters.Replace(name.Replace('\t', ' '), " "), " ").Trim();
        var start = 0;
        while (start < cleaned.Length && !char.IsLetterOrDigit(cleaned[start])) start++;
        cleaned = cleaned[start..].TrimEnd(' ', '-', '/', '&');
        if (cleaned.Length > ScriptTextParser.MaxSpeakerLength) cleaned = cleaned[..ScriptTextParser.MaxSpeakerLength].TrimEnd();
        return cleaned.ToUpper(CultureInfo.InvariantCulture);
    }

    private static List<SourceLine> Prepare(List<SourceLine> source)
    {
        foreach (var line in source) line.Text = SwappedBracket.Replace(TabRun.Replace(SpaceRun.Replace(line.Text.Replace("\u200B", "").Replace("\uFEFF", ""), " "), "\t").Trim(), "($1$2");
        RemoveRepeatedPageLines(source);

        var start = 0;
        var firstText = source.FindIndex(line => line.Text.Length > 0);
        if (firstText >= 0 && source[firstText].Markup && FountainTitle.IsMatch(source[firstText].Text))
        {
            start = firstText;
            while (start < source.Count && source[start].Text.Length > 0) start++;
        }

        var result = new List<SourceLine>();
        var blank = false;
        for (var i = start; i < source.Count; i++)
        {
            var line = source[i];
            if (line.Text.Length == 0)
            {
                if (line.Style != LineKind.Skip) blank = true;
                continue;
            }
            if (line.Markup && !ApplyMarkup(line)) continue;
            line.Text = LineNumberBeforeName.Replace(line.Text, "");
            if (line.Text.Length == 0 || PageJunk.IsMatch(line.Text)) continue;
            line.BlankBefore |= blank;
            blank = false;
            result.Add(line);
        }
        return result;
    }

    private static bool ApplyMarkup(SourceLine line)
    {
        var text = line.Text;
        if (Regex.IsMatch(text, @"^={3,}$") || (text.StartsWith('=') && !text.StartsWith("=="))) return false;
        if (text.StartsWith('#'))
        {
            var heading = text.TrimStart('#').Trim();
            if (heading.Length == 0) return false;
            line.Text = heading;
            line.Style = LineKind.Heading;
            return true;
        }
        if (text.Length > 1 && text[0] == '.' && char.IsLetterOrDigit(text[1])) { line.Text = text[1..]; line.Style = LineKind.Heading; return true; }
        if (text.StartsWith('!')) { text = text[1..].Trim(); line.Style = LineKind.Action; }
        else if (text.StartsWith('@')) { text = text[1..].Trim(); line.Style = LineKind.Character; }
        else if (text.StartsWith('~')) text = text[1..].Trim();
        else if (text.StartsWith('>') && text.EndsWith('<') && text.Length > 2)
        {
            text = text[1..^1].Trim();
            line.Style = IsUpper(text) ? LineKind.Transition : LineKind.Action;
        }
        else if (text.StartsWith('>'))
        {
            text = text[1..].Trim();
            if (IsUpper(text) && text.Length <= 40) line.Style = LineKind.Transition;
        }
        text = Regex.Replace(text, @"\*{1,3}(?=\S)(.+?)(?<=\S)\*{1,3}", "$1");
        text = Regex.Replace(text, @"(?<![\p{L}\p{N}])_(?=\S)(.+?)(?<=\S)_(?![\p{L}\p{N}])", "$1");
        line.Text = text.Trim();
        return line.Text.Length > 0;
    }

    /// <summary>Removes running headers and footers that repeat at the top or bottom of most pdf pages.</summary>
    private static void RemoveRepeatedPageLines(List<SourceLine> lines)
    {
        var pages = lines.Where(line => line.Page > 0 && line.Text.Length > 0).GroupBy(line => line.Page).ToArray();
        if (pages.Length < 3) return;
        static string Key(string text) => Regex.Replace(text.ToLowerInvariant(), @"\d+", "#");
        var edges = pages.SelectMany(page => page.Take(2).Concat(page.TakeLast(2)).Distinct().Select(line => (page.Key, line))).ToArray();
        var counts = edges.GroupBy(edge => Key(edge.line.Text)).ToDictionary(group => group.Key, group => group.Select(edge => edge.Key).Distinct().Count());
        foreach (var (_, line) in edges)
        {
            var count = counts[Key(line.Text)];
            if (count >= 3 && count >= pages.Length * 0.5 && !line.Text.Contains("(CONT", StringComparison.OrdinalIgnoreCase))
            {
                line.Text = "";
                line.Style = LineKind.Skip;
            }
        }
    }

    private enum CueForm { Block, Colon, Tab, Dash, CapsPrefix }

    private sealed class Candidate
    {
        public required string Name { get; init; }
        public required string RawName { get; init; }
        public CueForm Form { get; init; }
        public string Extension { get; init; } = "";
        public bool Continued { get; init; }
        public bool Punctuated { get; init; }
        public bool TitleCase { get; init; }
        public bool Styled { get; init; }
        public string Text { get; init; } = "";
    }

    private sealed class Analysis
    {
        public required List<SourceLine> Lines { get; init; }
        public required LineKind[] Kinds { get; init; }
        public required Candidate?[] Cues { get; init; }
        public HashSet<string> Speakers { get; } = new(StringComparer.Ordinal);
        public int TitleEnd { get; set; }
        public bool Indented { get; set; }
        public double ActionThreshold { get; set; }
        public bool BlankSeparated { get; set; }
        public double ItalicShare { get; set; }
    }

    private static Analysis Analyze(List<SourceLine> lines)
    {
        var n = lines.Count;
        var kinds = new LineKind[n];
        for (var i = 0; i < n; i++)
        {
            var text = lines[i].Text;
            var kind = lines[i].Style;
            if (kind == LineKind.Heading && text.Length > 120) kind = LineKind.Action;
            if (kind == LineKind.Unknown) kind = IsTransition(text) ? LineKind.Transition : IsHeading(text) ? LineKind.Heading : IsShot(text) ? LineKind.Shot : LineKind.Unknown;
            kinds[i] = kind;
        }
        var analysis = new Analysis { Lines = lines, Kinds = kinds, Cues = new Candidate?[n] };
        var castNames = MarkCastList(lines, kinds);
        analysis.TitleEnd = FindTitleEnd(lines, kinds);

        var cues = analysis.Cues;
        for (var i = 0; i < n; i++)
        {
            if (kinds[i] == LineKind.Character) cues[i] = BlockCandidate(lines[i].Text, styled: true);
            else if (kinds[i] == LineKind.Unknown && !lines[i].Text.Contains('\t')) cues[i] = BlockCandidate(lines[i].Text, styled: false);
        }
        var counts = CountNames(cues);

        // Indentation: in printed screenplays names sit far right of the action margin and dialogue in between.
        var cueIndexes = Enumerable.Range(0, n).Where(i => cues[i] is { Styled: false }).ToArray();
        var actionIndent = Percentile(lines.Select(line => line.Indent).ToList(), 0.1);
        var dialogueIndents = cueIndexes.Where(i => i + 1 < n && cues[i + 1] is null && kinds[i + 1] == LineKind.Unknown).Select(i => lines[i + 1].Indent).ToList();
        if (cueIndexes.Length >= 2 && dialogueIndents.Count > 0)
        {
            var cueIndent = Percentile(cueIndexes.Select(i => lines[i].Indent).ToList(), 0.5);
            var dialogueIndent = Percentile(dialogueIndents, 0.5);
            analysis.Indented = cueIndent - actionIndent >= 0.1 && dialogueIndent - actionIndent >= 0.05;
            analysis.ActionThreshold = (actionIndent + dialogueIndent) / 2;
        }
        if (analysis.Indented)
            foreach (var i in cueIndexes) if (lines[i].Indent < analysis.ActionThreshold) cues[i] = null;

        var cueBlankAfter = cueIndexes.Length >= 3 && cueIndexes.Count(i => i + 1 < n && lines[i + 1].BlankBefore) > cueIndexes.Length * 0.6;
        analysis.BlankSeparated = cueIndexes.Length >= 2 && cueIndexes.Count(i => i == 0 || lines[i].BlankBefore) > cueIndexes.Length * 0.5;

        for (var i = n - 1; i >= 0; i--)
        {
            if (cues[i] is not { Styled: false } cue) continue;
            var count = counts.GetValueOrDefault(cue.Name);
            var known = castNames.Contains(cue.Name);
            var next = i + 1;
            var ok = next < n
                && !((cue.Punctuated || cue.TitleCase) && count < 2)
                && !(i < analysis.TitleEnd && count < 2 && !known)
                && !(lines[next].BlankBefore && !cueBlankAfter)
                && kinds[next] is LineKind.Unknown or LineKind.Dialogue or LineKind.Parenthetical;
            if (ok && cues[next] is { } following)
            {
                if (!following.Styled && count >= 2 && counts.GetValueOrDefault(following.Name) == 1) cues[next] = null;
                else ok = false;
            }
            if (ok && count < 2 && !known && !analysis.Indented && StartsNarrative(lines[next].Text)) ok = false;
            if (!ok) cues[i] = null;
        }
        foreach (var cue in cues) if (cue is not null) analysis.Speakers.Add(cue.Name);
        foreach (var name in castNames) analysis.Speakers.Add(name);

        FindInlineCues(analysis, castNames);
        if (cues.All(cue => cue is null)) FindCapsPrefixCues(analysis);

        var unknown = Enumerable.Range(0, n).Where(i => kinds[i] == LineKind.Unknown && cues[i] is null).ToArray();
        analysis.ItalicShare = unknown.Length == 0 ? 0 : unknown.Count(i => lines[i].Italic) / (double)unknown.Length;
        return analysis;
    }

    private static Candidate? BlockCandidate(string text, bool styled)
    {
        var match = BlockCue.Match(text);
        if (!match.Success)
        {
            if (styled)
            {
                var plain = Regex.Replace(text, @"[\(\[][^\)\]]*[\)\]]", "").Trim().TrimEnd(':').Trim();
                var styledName = NormalizeName(plain);
                var (styledExtension, styledContinued) = Extensions(text);
                return styledName.Length > 0 ? new Candidate { Name = styledName, RawName = plain, Styled = true, Extension = styledExtension, Continued = styledContinued } : null;
            }
            var titleCase = TitleCaseCue.Match(text);
            if (!titleCase.Success) return null;
            var titleName = titleCase.Groups["name"].Value.Trim();
            if (WordCount(titleName) > 3 || IsReservedName(titleName)) return null;
            var (titleExtension, titleContinued) = Extensions(titleCase.Groups["ext"].Value);
            return new Candidate { Name = NormalizeName(titleName), RawName = titleName, TitleCase = true, Extension = titleExtension, Continued = titleContinued };
        }
        var name = match.Groups["name"].Value.Trim();
        if (name.Length > ScriptTextParser.MaxSpeakerLength || WordCount(name) > 5 || IsReservedName(name)) return null;
        var (extension, continued) = Extensions(match.Groups["ext"].Value);
        var punctuated = match.Groups["end"].Value == "." && !Regex.IsMatch(name, @"(?:^|\s)(?:DR|MR|MRS|MS|JR|SR|ST|PROF|MEVR|DHR|MW)$");
        var normalized = NormalizeName(name);
        return normalized.Length == 0 ? null : new Candidate { Name = normalized, RawName = name, Extension = extension, Continued = continued, Punctuated = punctuated, Styled = styled };
    }

    private static (string Extension, bool Continued) Extensions(string value)
    {
        var parts = new List<string>();
        var continued = false;
        foreach (Match part in Regex.Matches(value, @"[\(\[]([^\)\]]*)[\)\]]"))
        {
            var inner = part.Groups[1].Value.Trim();
            if (inner.Length == 0) continue;
            if (Regex.IsMatch(inner, @"cont|vervolg|more|verder|ctd", RegexOptions.IgnoreCase)) continued = true;
            else parts.Add($"({inner})");
        }
        return (string.Join(" ", parts), continued);
    }

    private static Dictionary<string, int> CountNames(IEnumerable<Candidate?> cues)
    {
        var counts = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var cue in cues) if (cue is not null) counts[cue.Name] = counts.GetValueOrDefault(cue.Name) + 1;
        return counts;
    }

    private static double Percentile(List<double> values, double fraction)
    {
        if (values.Count == 0) return 0;
        values.Sort();
        return values[(int)Math.Floor(fraction * (values.Count - 1))];
    }

    private static bool StartsNarrative(string text)
    {
        var words = Words.Matches(text).Select(word => word.Value.ToLowerInvariant()).Take(3).ToArray();
        return words.Length > 1 && (ThirdPersonStart.Contains(words[0]) || (words[0] is "we" or "wij" && words[1] is "see" or "hear" or "zien" or "horen"));
    }

    private static HashSet<string> MarkCastList(List<SourceLine> lines, LineKind[] kinds)
    {
        var names = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < lines.Count; i++)
        {
            if (kinds[i] is not (LineKind.Unknown or LineKind.Heading or LineKind.Title or LineKind.Skip) || !CastHeader.IsMatch(lines[i].Text)) continue;
            kinds[i] = LineKind.Skip;
            var j = i + 1;
            for (; j < lines.Count && kinds[j] == LineKind.Unknown; j++)
            {
                if (j > i + 1 && lines[j].BlankBefore && !lines[j].Paragraph && names.Count > 0 && !lines.Skip(i + 1).Take(j - i - 1).Any(line => line.BlankBefore)) break;
                var name = CastName(lines[j].Text, out var bare);
                if (name is null) break;
                if (bare && !(j + 1 >= lines.Count || kinds[j + 1] != LineKind.Unknown || CastName(lines[j + 1].Text, out _) is not null)) break;
                names.Add(NormalizeName(name));
                kinds[j] = LineKind.Skip;
            }
            i = j - 1;
        }
        return names;
    }

    private static string? CastName(string text, out bool bare)
    {
        bare = false;
        var entry = CastEntry.Match(text);
        var name = entry.Success ? entry.Groups["name"].Value.Trim() : null;
        if (name is null && CastBareName.IsMatch(text) && !text.EndsWith('.')) { name = text.Trim(); bare = true; }
        if (name is null || WordCount(name) > 4 || !(IsUpper(name) || IsTitleCase(name)) || IsReservedName(name)) return null;
        return name;
    }

    private static int FindTitleEnd(List<SourceLine> lines, LineKind[] kinds)
    {
        var last = -1;
        for (var i = 0; i < Math.Min(lines.Count, 80); i++)
        {
            if (lines[i].Page > 1) break;
            if (lines[i].Text.Length <= 80 && (TitleKeyword.IsMatch(lines[i].Text) || kinds[i] == LineKind.Title)) last = i;
        }
        if (last < 0) return 0;
        for (var j = last + 1; j < lines.Count && j <= last + 40; j++)
        {
            if (kinds[j] is LineKind.Heading or LineKind.Transition or LineKind.Skip) return j;
            if (lines[last].Page > 0 && lines[j].Page != lines[last].Page) return j;
        }
        return Math.Min(lines.Count, last + 6);
    }

    private static void FindInlineCues(Analysis analysis, HashSet<string> castNames)
    {
        var lines = analysis.Lines;
        var found = new Candidate?[lines.Count];
        for (var i = 0; i < lines.Count; i++)
        {
            if (analysis.Cues[i] is not null || analysis.Kinds[i] != LineKind.Unknown) continue;
            var text = lines[i].Text;
            Match match;
            CueForm form;
            if ((match = InlineColon.Match(text)).Success) form = CueForm.Colon;
            else if ((match = InlineTab.Match(text)).Success) form = CueForm.Tab;
            else if ((match = InlineDash.Match(text)).Success) form = CueForm.Dash;
            else continue;
            var rawName = match.Groups["name"].Value.Trim().TrimStart('@');
            if (rawName.Length > ScriptTextParser.MaxSpeakerLength || WordCount(rawName) > 5 || IsReservedName(rawName)) continue;
            var (extension, continued) = Extensions(match.Groups["ext"].Value);
            var name = NormalizeName(rawName);
            if (name.Length == 0) continue;
            found[i] = new Candidate { Name = name, RawName = rawName, Form = form, Extension = extension, Continued = continued, Text = match.Groups["text"].Value.Trim() };
        }
        var total = found.Count(cue => cue is not null);
        if (total == 0) return;
        var counts = CountNames(found);
        var blockCount = analysis.Cues.Count(cue => cue is not null);
        var blockDominant = blockCount > total;
        var mostCaps = found.Count(cue => cue is not null && IsUpper(cue.RawName)) * 2 > total;
        var dashCount = found.Count(cue => cue?.Form == CueForm.Dash);
        for (var i = 0; i < found.Length; i++)
        {
            if (found[i] is not { } cue) continue;
            var count = counts[cue.Name];
            var caps = IsUpper(cue.RawName);
            var words = WordCount(cue.RawName);
            bool accept;
            if (analysis.Speakers.Contains(cue.Name) || castNames.Contains(cue.Name)) accept = true;
            else if (blockDominant) accept = cue.Form == CueForm.Colon && caps && count >= 2;
            else accept = cue.Form switch
            {
                CueForm.Colon => (count >= 2 || caps || words == 1 || (IsTitleCase(cue.RawName) && words <= 3)) && !(count == 1 && !caps && mostCaps),
                CueForm.Tab => (caps || IsTitleCase(cue.RawName)) && words <= 3 && (count >= 2 || caps),
                _ => caps && (count >= 2 || (blockCount == 0 && dashCount >= 2)),
            };
            if (accept && i < analysis.TitleEnd && count < 2) accept = false;
            if (accept) analysis.Cues[i] = cue;
        }
        foreach (var cue in analysis.Cues) if (cue is not null) analysis.Speakers.Add(cue.Name);
    }

    private static void FindCapsPrefixCues(Analysis analysis)
    {
        var found = new Candidate?[analysis.Lines.Count];
        for (var i = 0; i < found.Length; i++)
        {
            if (analysis.Kinds[i] != LineKind.Unknown || i < analysis.TitleEnd) continue;
            var match = CapsPrefix.Match(analysis.Lines[i].Text);
            if (!match.Success) continue;
            var rawName = match.Groups["name"].Value;
            if (IsReservedName(rawName)) continue;
            found[i] = new Candidate { Name = NormalizeName(rawName), RawName = rawName, Form = CueForm.CapsPrefix, Text = match.Groups["text"].Value.Trim() };
        }
        var counts = CountNames(found);
        for (var i = 0; i < found.Length; i++)
            if (found[i] is { } cue && counts[cue.Name] >= 2) { analysis.Cues[i] = cue; analysis.Speakers.Add(cue.Name); }
    }

    private static ImportedScript Parse(List<SourceLine> lines)
    {
        var analysis = Analyze(lines);
        var writer = new ScriptWriter();
        for (var i = 0; i < lines.Count; i++)
        {
            var line = lines[i];
            var text = line.Text;
            if (analysis.Cues[i] is { } cue)
            {
                writer.StartCue(cue);
                if (cue.Text.Length > 0)
                {
                    if (IsWholeParenthetical(cue.Text)) writer.AddParenthetical(cue.Text);
                    else writer.AddSpeech(cue.Text, line.Paragraph);
                }
                continue;
            }
            switch (analysis.Kinds[i])
            {
                case LineKind.Heading: writer.AddHeading(text); break;
                case LineKind.Shot: writer.AddAction(text, line, separate: true); break;
                case LineKind.Action or LineKind.Character: writer.AddAction(text, line); break;
                case LineKind.Dialogue when writer.Current is not null: writer.AddSpeech(text, line.Paragraph); break;
                case LineKind.Parenthetical when writer.Current is not null: writer.AddParenthetical(text); break;
                case LineKind.Dialogue or LineKind.Parenthetical: writer.AddAction(text, line); break;
                case LineKind.Unknown when writer.Current is { } open:
                    switch (Decide(analysis, i, open))
                    {
                        case LineKind.Parenthetical: writer.AddParenthetical(text); break;
                        case LineKind.Dialogue: writer.AddSpeech(text, line.Paragraph); break;
                        default: writer.AddAction(text, line); break;
                    }
                    break;
                case LineKind.Unknown:
                    if (i >= analysis.TitleEnd) writer.AddAction(text, line);
                    break;
                default: writer.Close(); break;
            }
        }
        return writer.Finish();
    }

    /// <summary>Decides whether an unlabeled line after a cue is more dialogue, a parenthetical or a description.</summary>
    private static LineKind Decide(Analysis analysis, int index, OpenCue cue)
    {
        var line = analysis.Lines[index];
        var text = line.Text;
        if (cue.OpenParen) return LineKind.Parenthetical;
        if (line.BlankBefore && cue.HasContent) return LineKind.Action;
        if (text[0] is '(' or '[') return LineKind.Parenthetical;
        if (analysis.Indented) return line.Indent < analysis.ActionThreshold ? LineKind.Action : LineKind.Dialogue;
        if (line.Italic && analysis.ItalicShare is > 0 and < 0.5)
            return !cue.HasContent || (WordCount(text) <= 8 && NextContinues(analysis, index)) ? LineKind.Parenthetical : LineKind.Action;
        var lineBased = !line.Paragraph;
        if (lineBased && cue.HasDialogue && !EndsSentence(cue.LastDialogue)) return LineKind.Dialogue;
        if (char.IsLower(FirstLetter(text)) && WordCount(text) <= 8 && !EndsSentence(text) && NextContinues(analysis, index)
            && !char.IsLower(FirstLetter(analysis.Lines[index + 1].Text))) return LineKind.Parenthetical;
        if (!cue.HasDialogue || cue.LastWasParen) return LineKind.Dialogue;
        if (lineBased && char.IsLower(FirstLetter(text))) return LineKind.Dialogue;
        if (analysis.BlankSeparated) return LineKind.Dialogue;
        var (dialogue, action) = Scores(text, analysis.Speakers);
        return (lineBased || cue.Inline ? dialogue >= action : dialogue > action) ? LineKind.Dialogue : LineKind.Action;
    }

    private static bool NextContinues(Analysis analysis, int index)
    {
        var next = index + 1;
        return next < analysis.Lines.Count && !analysis.Lines[next].BlankBefore && analysis.Cues[next] is null
            && analysis.Kinds[next] is LineKind.Unknown or LineKind.Dialogue;
    }

    private static char FirstLetter(string text) => text.FirstOrDefault(char.IsLetter);

    private static bool EndsSentence(string text)
    {
        var trimmed = text.TrimEnd(' ', '"', '\'', '”', '’', '»', ')', ']', '*', '_');
        return trimmed.Length > 0 && trimmed[^1] is '.' or '!' or '?' or '…' or '-' or '—' or '–' or ':' or ';';
    }

    private static bool IsWholeParenthetical(string text) => Regex.IsMatch(text, @"^[\(\[][^\)\]]*[\)\]]$");

    private static (int Dialogue, int Action) Scores(string text, HashSet<string> speakers)
    {
        var words = Words.Matches(text).Select(word => word.Value.ToLowerInvariant()).ToArray();
        var dialogue = Math.Min(3, words.Count(FirstPersonWords.Contains));
        if (text.Contains('?') || text.Contains('!')) dialogue++;
        if (text[0] is '"' or '“' or '\'' or '‘' or '„' or '«') dialogue++;
        var action = 0;
        if (StartsWithSpeaker(text, speakers)) action += 2;
        if (words.Length > 0 && ThirdPersonStart.Contains(words[0])) action += 2;
        if (words.Any(NarrativeWords.Contains)) action++;
        if (words.Length > 1 && words[0] is "we" or "wij" && words[1] is "see" or "hear" or "reveal" or "follow" or "zien" or "horen" or "volgen") action += 3;
        return (dialogue, action);
    }

    private static bool StartsWithSpeaker(string text, HashSet<string> speakers)
    {
        foreach (var speaker in speakers)
        {
            if (text.Length <= speaker.Length || !text.StartsWith(speaker, StringComparison.OrdinalIgnoreCase) || char.IsLetterOrDigit(text[speaker.Length])) continue;
            var rest = text[speaker.Length..];
            if (Regex.IsMatch(rest, @"^(?:['’]s\s|,\s+(?:a|an|the|een|de|het|who|die)\b)", RegexOptions.IgnoreCase)) return true;
            var next = Regex.Match(rest, @"^\s+(?<word>[\p{L}'’]+)(?:\s+(?<after>[\p{L}'’]+))?");
            if (!next.Success) continue;
            var word = next.Groups["word"].Value;
            if (word is "and" or "en") { if (next.Groups["after"].Value is { Length: > 0 } after && char.IsUpper(after[0])) return true; }
            else if (char.IsLower(word[0])) return true;
        }
        return false;
    }

    private sealed class OpenCue(string name, bool inline, bool continued)
    {
        public string Name { get; } = name;
        public bool Inline { get; } = inline;
        public bool Continued { get; } = continued;
        public List<string> Parts { get; } = [];
        public string Extension { get; set; } = "";
        public bool HasContent { get; set; }
        public bool HasDialogue { get; set; }
        public bool LastWasParen { get; set; }
        public bool OpenParen { get; set; }
        public string LastDialogue { get; set; } = "";
    }

    /// <summary>Builds the editable script text: headings as <c># …</c>, descriptions as <c>[…]</c> and cues as <c>NAME: …</c>.</summary>
    private sealed class ScriptWriter
    {
        private readonly List<string> output = [];
        private readonly HashSet<string> speakers = new(StringComparer.Ordinal);
        private readonly StringBuilder action = new();
        private int lastCueIndex = -1;
        private string lastSpeaker = "";
        private bool contextSinceCue = true;
        private int cues;
        private int scenes;

        public OpenCue? Current { get; private set; }

        public void StartCue(Candidate candidate)
        {
            Close();
            Current = new OpenCue(candidate.Name, candidate.Form != CueForm.Block, candidate.Continued) { Extension = candidate.Extension };
        }

        public void AddSpeech(string text, bool paragraph)
        {
            var cue = Current!;
            text = Spaces(text);
            if (text.Length == 0) return;
            if (cue.Parts.Count > 0 && !cue.LastWasParen) cue.Parts[^1] = JoinWrapped(cue.Parts[^1], text, paragraph);
            else cue.Parts.Add(text);
            cue.LastDialogue = cue.Parts[^1];
            cue.HasContent = cue.HasDialogue = true;
            cue.LastWasParen = false;
        }

        public void AddParenthetical(string text)
        {
            var cue = Current!;
            text = Spaces(text);
            if (cue.OpenParen) cue.Parts[^1] += " " + text;
            else cue.Parts.Add(text);
            cue.HasContent = cue.LastWasParen = true;
            var raw = cue.Parts[^1];
            if (raw[0] is not ('(' or '['))
            {
                cue.Parts[^1] = Parenthesize(raw);
                cue.OpenParen = false;
                return;
            }
            var depth = 0;
            for (var i = 0; i < raw.Length; i++)
            {
                if (raw[i] is '(' or '[') depth++;
                else if (raw[i] is ')' or ']' && --depth == 0)
                {
                    cue.OpenParen = false;
                    cue.Parts[^1] = Parenthesize(raw[..(i + 1)]);
                    var rest = raw[(i + 1)..].Trim();
                    if (rest.Length > 0) AddSpeech(rest, paragraph: true);
                    return;
                }
            }
            cue.OpenParen = true;
        }

        public void AddAction(string text, SourceLine line, bool separate = false)
        {
            if (Current is not null) Close();
            text = Spaces(text);
            if (text.Length > 1 && ((text[0] == '(' && text[^1] == ')') || (text[0] == '[' && text[^1] == ']'))) text = text[1..^1].Trim();
            text = text.Replace('[', '(').Replace(']', ')');
            if (text.Length == 0) return;
            if (separate || line.Paragraph || line.BlankBefore || action.Length == 0)
            {
                FlushAction();
                action.Append(text);
            }
            else
            {
                var joined = JoinWrapped(action.ToString(), text, paragraph: false);
                action.Clear().Append(joined);
            }
            if (separate || line.Paragraph) FlushAction();
        }

        public void AddHeading(string text)
        {
            Close();
            var heading = CleanHeading(text);
            if (heading.Length == 0) return;
            if (output.Count > 0) output.Add("");
            output.Add($"# {heading}");
            scenes++;
            contextSinceCue = true;
        }

        public void Close()
        {
            FlushAction();
            if (Current is not { } cue) return;
            Current = null;
            if (cue.OpenParen) cue.Parts[^1] = Parenthesize(cue.Parts[^1]);
            cue.Parts.RemoveAll(part => part.Length == 0);
            if (cue.Parts.Count == 0) return;
            var parts = cue.Extension.Length > 0 ? cue.Parts.Prepend(cue.Extension) : cue.Parts;
            var spoken = string.Join(" ", parts);
            if (!cue.HasDialogue)
            {
                AddContext($"{cue.Name} {spoken}");
                return;
            }
            if (cue.Continued && lastSpeaker == cue.Name && !contextSinceCue && lastCueIndex >= 0)
            {
                output[lastCueIndex] += " " + string.Join(" ", cue.Parts);
                return;
            }
            output.Add($"{cue.Name}: {spoken}");
            lastCueIndex = output.Count - 1;
            lastSpeaker = cue.Name;
            contextSinceCue = false;
            speakers.Add(cue.Name);
            cues++;
        }

        public ImportedScript Finish()
        {
            Close();
            if (cues == 0)
                throw new InvalidDataException("Geen dialogen herkend. Zet elke tekst op een regel als NAAM: tekst, of zet de naam van het personage in hoofdletters op een eigen regel boven de tekst.");
            return new ImportedScript(string.Join("\n", output).Trim(), cues, speakers.Count, scenes);
        }

        private void FlushAction()
        {
            if (action.Length == 0) return;
            AddContext(action.ToString());
            action.Clear();
        }

        private void AddContext(string text)
        {
            output.Add($"[{text}]");
            contextSinceCue = true;
        }

        private static string Spaces(string text) => SpaceRun.Replace(text.Replace('\t', ' ').Replace('\n', ' '), " ").Trim();

        private static string Parenthesize(string raw)
        {
            var inner = raw.Trim().TrimStart('(', '[').TrimEnd(')', ']').Trim().Replace('[', '(').Replace(']', ')');
            return inner.Length == 0 ? "" : $"({inner})";
        }

        private static string JoinWrapped(string previous, string next, bool paragraph)
        {
            // Rejoin words that were hyphenated at the end of a printed line.
            if (!paragraph && previous.Length > 2 && previous[^1] == '-' && char.IsLetter(previous[^2]) && next.Length > 0 && char.IsLower(next[0]))
                return previous[..^1] + next;
            return $"{previous} {next}";
        }

        private static string CleanHeading(string text)
        {
            var heading = Regex.Replace(Spaces(text), @"\s*#[\w.\-]+#\s*$", "");
            if (HeadingSlug.IsMatch(heading) || HeadingCaps.IsMatch(heading)) heading = Regex.Replace(heading, @"^\d+[A-Z]?\.?\s+|\s+\d+[A-Z]?\.?$", "");
            return heading.TrimStart('.', '#', ' ').Trim();
        }
    }
}
