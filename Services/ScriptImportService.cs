using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using UglyToad.PdfPig;
using UglyToad.PdfPig.DocumentLayoutAnalysis.WordExtractor;

namespace ColdReadWebApp.Services;

public sealed record ImportedScript(string Text, int CueCount, int CharacterCount);

public static class ScriptImportService
{
    public const long MaxFileBytes = 10 * 1024 * 1024;
    private const int MaxTextCharacters = 1_000_000;
    private const int MaxPages = 300;
    private static readonly Regex InlineCue = new(@"^([\p{L}\p{N} _.'’\-]{1,28}?)\s*(?::|\s+[—–-]\s+)\s*(.+)$", RegexOptions.Compiled);
    private static readonly Regex StandaloneCue = new(@"^(?<name>[\p{Lu}\p{N}][\p{Lu}\p{N} ._'’\-]{0,27}?)(?:\s*\((?i:CONT['’]?D|CONTINUED|VERVOLG|V\.O\.|O\.S\.)\))?$", RegexOptions.Compiled);
    private static readonly Regex TitleCaseCue = new(@"^[\p{Lu}][\p{Ll}]+(?:[ '\-][\p{Lu}][\p{Ll}]+){0,2}$", RegexOptions.Compiled);
    private static readonly Regex Continuation = new(@"\((?:CONT['’]?D|CONTINUED|VERVOLG)\)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex PageMarker = new(@"^\d{1,4}\.?$|^\((?:MORE|CONTINUED|VERVOLG)\)$|^\(Printed\s+with\s+the\s+demonstration\s+version\s+of\s+Fade\s+In\)$", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex Heading = new(@"^(?:INT\.|EXT\.|INT/EXT\.|SCÈNE\b|SCENE\b|ACTE\b|ACT\b|FADE\s+(?:IN|OUT)\b|CUT TO\b)", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    public static ImportedScript Import(Stream source, string fileName)
    {
        var extension = Path.GetExtension(fileName).ToLowerInvariant();
        var lines = extension switch
        {
            ".pdf" => ReadPdf(source),
            ".docx" => ReadDocx(source),
            ".txt" or ".md" or ".fountain" => ReadText(source),
            _ => throw new InvalidDataException("Dit bestandstype wordt niet ondersteund. Gebruik pdf, docx, txt, md of fountain. Sla oudere .doc-bestanden eerst op als .docx.")
        };
        return Parse(lines);
    }

    private static List<SourceLine> ReadPdf(Stream source)
    {
        using var document = PdfDocument.Open(source);
        if (document.NumberOfPages > MaxPages) throw new InvalidDataException($"De pdf bevat meer dan {MaxPages} pagina's.");
        var result = new List<SourceLine>();
        var length = 0;
        foreach (var page in document.GetPages())
        {
            var groups = page.GetWords(NearestNeighbourWordExtractor.Instance)
                .Where(word => !string.IsNullOrWhiteSpace(word.Text))
                .GroupBy(word => Math.Round(word.BoundingBox.Bottom / 3) * 3)
                .OrderByDescending(group => group.Key);
            foreach (var group in groups)
            {
                var words = group.OrderBy(word => word.BoundingBox.Left).ToArray();
                var text = Regex.Replace(string.Join(" ", words.Select(word => word.Text)), @"\s+", " ").Trim();
                length += text.Length;
                if (length > MaxTextCharacters) throw new InvalidDataException("Het document bevat te veel tekst om te importeren.");
                result.Add(new SourceLine(text, page.Number, words[0].BoundingBox.Left, page.Width));
            }
        }
        return result;
    }

    private static List<SourceLine> ReadDocx(Stream source)
    {
        using var archive = new ZipArchive(source, ZipArchiveMode.Read, leaveOpen: true);
        var entry = archive.GetEntry("word/document.xml") ?? throw new InvalidDataException("Dit Word-bestand bevat geen leesbare documenttekst.");
        if (entry.Length > MaxTextCharacters * 10L) throw new InvalidDataException("Het Word-document is te groot om te importeren.");
        using var xmlStream = entry.Open();
        using var reader = XmlReader.Create(xmlStream, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = MaxTextCharacters * 10L });
        var document = XDocument.Load(reader);
        XNamespace word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        var body = document.Root?.Element(word + "body") ?? throw new InvalidDataException("Dit Word-bestand bevat geen leesbare documenttekst.");
        var result = new List<SourceLine>();
        var length = 0;
        foreach (var paragraph in body.Descendants(word + "p"))
        {
            var text = new StringBuilder();
            foreach (var element in paragraph.Descendants())
            {
                if (element.Name == word + "t") text.Append(element.Value);
                else if (element.Name == word + "tab") text.Append('\t');
                else if (element.Name == word + "br" || element.Name == word + "cr") text.Append('\n');
            }
            length += text.Length;
            if (length > MaxTextCharacters) throw new InvalidDataException("Het document bevat te veel tekst om te importeren.");
            foreach (var line in text.ToString().Split('\n')) result.Add(new SourceLine(line, 0, null, null));
        }
        return result;
    }

    private static List<SourceLine> ReadText(Stream source)
    {
        using var buffer = new MemoryStream();
        source.CopyTo(buffer);
        var bytes = buffer.ToArray();
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        string text;
        if (bytes.AsSpan().StartsWith(new byte[] { 0xff, 0xfe }) || bytes.AsSpan().StartsWith(new byte[] { 0xfe, 0xff }) || bytes.AsSpan().StartsWith(new byte[] { 0xef, 0xbb, 0xbf }))
        {
            using var reader = new StreamReader(new MemoryStream(bytes), Encoding.UTF8, detectEncodingFromByteOrderMarks: true);
            text = reader.ReadToEnd();
        }
        else
        {
            try { text = new UTF8Encoding(false, true).GetString(bytes); }
            catch (DecoderFallbackException) { text = Encoding.GetEncoding(1252).GetString(bytes); }
        }
        if (text.Length > MaxTextCharacters) throw new InvalidDataException("Het document bevat te veel tekst om te importeren.");
        return text.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n').Select(line => new SourceLine(line, 0, null, null)).ToList();
    }

    private static ImportedScript Parse(List<SourceLine> input)
    {
        var cues = new List<Cue>();
        var titleCaseNames = input.Where(line => line.Page == 0 && line.Text.Trim().Length <= 28 && TitleCaseCue.IsMatch(line.Text.Trim()))
            .GroupBy(line => line.Text.Trim(), StringComparer.OrdinalIgnoreCase)
            .Where(group => group.Count() >= 2)
            .Select(group => group.Key)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        Cue? current = null;
        double? speakerX = null;
        var previousPage = 0;
        var stageSinceCue = false;
        var pendingStageDirection = false;
        for (var index = 0; index < input.Count; index++)
        {
            var source = input[index];
            var text = source.Text.Trim();
            if (text.Length == 0) continue;
            if (PageMarker.IsMatch(text)) continue;
            if (Heading.IsMatch(text)) { current = null; stageSinceCue = true; continue; }
            var inline = InlineCue.Match(text);
            if (inline.Success && (source.Page == 0 || char.IsUpper(inline.Groups[1].Value.TrimStart()[0])) && !Heading.IsMatch(inline.Groups[1].Value))
            {
                var speaker = inline.Groups[1].Value.Trim().ToUpperInvariant();
                var dialogue = inline.Groups[2].Value.Trim();
                current = new Cue(speaker, dialogue);
                cues.Add(current);
                speakerX = null;
                stageSinceCue = false;
                previousPage = source.Page;
                continue;
            }
            var standalone = StandaloneCue.Match(text);
            var titleCaseSpeaker = source.Page == 0 && titleCaseNames.Contains(text);
            if ((standalone.Success && standalone.Groups["name"].Value.Any(char.IsLetter) && !IsReserved(standalone.Groups["name"].Value)) || titleCaseSpeaker)
            {
                var speaker = (titleCaseSpeaker ? text : standalone.Groups["name"].Value).Trim().ToUpperInvariant();
                var continued = Continuation.IsMatch(text);
                var crossesPage = source.Page > 0 && previousPage > 0 && source.Page != previousPage;
                if (!(continued && crossesPage && !stageSinceCue && current?.Speaker == speaker))
                {
                    current = new Cue(speaker, "");
                    cues.Add(current);
                }
                speakerX = source.X;
                stageSinceCue = false;
                pendingStageDirection = false;
                previousPage = source.Page;
                continue;
            }
            if (current is null) continue;
            if (source.X.HasValue && speakerX.HasValue && source.PageWidth.HasValue && source.X.Value < speakerX.Value - source.PageWidth.Value * 0.16)
            {
                current = null;
                stageSinceCue = true;
                continue;
            }
            if (pendingStageDirection)
            {
                if (text.Contains(')')) pendingStageDirection = false;
                continue;
            }
            if (text.StartsWith('(') || (source.X.HasValue && speakerX.HasValue && source.X.Value > speakerX.Value - (source.PageWidth ?? 0) * 0.09 && text.Contains('(')))
            {
                pendingStageDirection = !text.Contains(')');
                continue;
            }
            current.Text = string.IsNullOrEmpty(current.Text) ? text : $"{current.Text} {text}";
        }
        var valid = cues.Where(cue => !string.IsNullOrWhiteSpace(cue.Text)).ToArray();
        if (valid.Length == 0) throw new InvalidDataException("Geen dialogen herkend. Gebruik bijvoorbeeld ‘NAAM: tekst’ of zet een PERSONAGE op een aparte regel boven de dialoog. Gescande pdf's hebben eerst OCR nodig.");
        var output = string.Join(Environment.NewLine, valid.Select(cue => $"{cue.Speaker}: {cue.Text}"));
        return new ImportedScript(output, valid.Length, valid.Select(cue => cue.Speaker).Distinct(StringComparer.OrdinalIgnoreCase).Count());
    }

    private static bool IsReserved(string name) => name.Trim() is "MORE" or "CONTINUED" or "VERVOLG" or "FADE IN" or "FADE OUT" or "CUT TO";
    private sealed record SourceLine(string Text, int Page, double? X, double? PageWidth);
    private sealed class Cue(string speaker, string text)
    {
        public string Speaker { get; } = speaker;
        public string Text { get; set; } = text;
    }
}
