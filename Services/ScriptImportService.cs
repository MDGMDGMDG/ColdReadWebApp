using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using UglyToad.PdfPig;
using UglyToad.PdfPig.DocumentLayoutAnalysis.WordExtractor;

namespace ColdReadWebApp.Services;

public sealed record ImportedScript(string Text, int CueCount, int CharacterCount, int SceneCount = 0);

/// <summary>
/// Turns screenplays and play scripts (pdf, docx, odt, rtf, fdx, fountain, md, txt) into the editable
/// script text: <c>NAME: dialogue</c>, <c># scene heading</c> and <c>[description]</c> lines.
/// Reading and normalizing lives here; recognizing cues, scenes and descriptions lives in the parsing part.
/// </summary>
public static partial class ScriptImportService
{
    public const long MaxFileBytes = 10 * 1024 * 1024;
    public const string SupportedExtensions = ".pdf,.docx,.odt,.rtf,.fdx,.fountain,.txt,.md";
    private const int MaxTextCharacters = 1_000_000;
    private const int MaxPages = 300;
    private const string UnsupportedMessage = "Dit bestandstype wordt niet ondersteund. Gebruik pdf, docx, odt, rtf, fdx (Final Draft), fountain, txt of md. Sla oudere .doc-bestanden eerst op als .docx.";
    private static readonly XNamespace W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    private static readonly XNamespace Mc = "http://schemas.openxmlformats.org/markup-compatibility/2006";
    private static readonly Regex SpaceRun = new(@"[ \u00A0\u2000-\u200B\u202F\u205F\u3000]+", RegexOptions.Compiled);
    private static readonly Regex TabRun = new(@"\s*\t[\s\t]*", RegexOptions.Compiled);

    public static ImportedScript Import(Stream source, string fileName)
    {
        var bytes = ReadAll(source);
        var extension = Path.GetExtension(fileName).ToLowerInvariant();
        List<SourceLine> lines;
        if (StartsWith(bytes, "%PDF")) lines = ReadPdf(bytes);
        else if (StartsWith(bytes, "PK")) lines = ReadZipDocument(bytes);
        else if (StartsWith(bytes, "{\\rtf")) lines = ReadRtf(bytes);
        else if (bytes.Length >= 4 && bytes[0] == 0xD0 && bytes[1] == 0xCF && bytes[2] == 0x11 && bytes[3] == 0xE0)
            throw new InvalidDataException("Dit is een ouder Word-bestand (.doc). Open het in Word of LibreOffice en sla het op als .docx, of kopieer de tekst.");
        else if (extension is ".pdf" or ".docx" or ".odt" or ".rtf")
            throw new InvalidDataException("Dit bestand is beschadigd of heeft niet het verwachte formaat. Sla het opnieuw op of plak de tekst.");
        else if (extension is ".fdx" || (extension is ".xml" && LooksLikeFinalDraft(bytes))) lines = ReadFdx(bytes);
        else if (extension is ".txt" or ".md" or ".markdown" or ".fountain" or ".spmd" or ".text") lines = ReadText(bytes);
        else throw new InvalidDataException(UnsupportedMessage);
        return Parse(Prepare(lines));
    }

    private static byte[] ReadAll(Stream source)
    {
        using var buffer = new MemoryStream();
        source.CopyTo(buffer);
        if (buffer.Length > MaxFileBytes) throw new InvalidDataException("Het bestand is te groot. Kies een bestand van maximaal 10 MB.");
        return buffer.ToArray();
    }

    private static bool StartsWith(byte[] bytes, string signature)
    {
        var offset = bytes.AsSpan().StartsWith(new byte[] { 0xef, 0xbb, 0xbf }) ? 3 : 0;
        if (bytes.Length < offset + signature.Length) return false;
        for (var i = 0; i < signature.Length; i++) if (bytes[offset + i] != signature[i]) return false;
        return true;
    }

    private static bool LooksLikeFinalDraft(byte[] bytes) =>
        Encoding.UTF8.GetString(bytes, 0, Math.Min(bytes.Length, 2048)).Contains("<FinalDraft", StringComparison.OrdinalIgnoreCase);

    private static void CountText(ref int length, int added)
    {
        length += added;
        if (length > MaxTextCharacters) throw new InvalidDataException("Het document bevat te veel tekst om te importeren.");
    }

    private static string DecodeText(byte[] bytes)
    {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        if (bytes.AsSpan().StartsWith(new byte[] { 0xff, 0xfe }) || bytes.AsSpan().StartsWith(new byte[] { 0xfe, 0xff }) || bytes.AsSpan().StartsWith(new byte[] { 0xef, 0xbb, 0xbf }))
        {
            using var reader = new StreamReader(new MemoryStream(bytes), Encoding.UTF8, detectEncodingFromByteOrderMarks: true);
            return reader.ReadToEnd();
        }
        try { return new UTF8Encoding(false, true).GetString(bytes); }
        catch (DecoderFallbackException) { return Encoding.GetEncoding(1252).GetString(bytes); }
    }

    private static List<SourceLine> ReadText(byte[] bytes)
    {
        var text = DecodeText(bytes);
        if (text.Length > MaxTextCharacters) throw new InvalidDataException("Het document bevat te veel tekst om te importeren.");
        if (text.TrimStart().StartsWith("{\\rtf", StringComparison.Ordinal)) return ReadRtf(Encoding.Latin1.GetBytes(text));
        // Fountain notes [[...]] and boneyard /* ... */ are never part of the performance text.
        text = Regex.Replace(text, @"\[\[.*?\]\]|/\*.*?\*/", "", RegexOptions.Singleline);
        var result = new List<SourceLine>();
        foreach (var raw in text.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n'))
        {
            var columns = 0;
            var index = 0;
            for (; index < raw.Length && (raw[index] == ' ' || raw[index] == '\t' || raw[index] == '\u00A0'); index++)
                columns = raw[index] == '\t' ? (columns / 8 + 1) * 8 : columns + 1;
            // A printed page is about 85 monospaced columns wide.
            result.Add(new SourceLine(raw[index..]) { Indent = columns / 85.0, Markup = true });
        }
        return result;
    }

    private static List<SourceLine> ReadPdf(byte[] bytes)
    {
        using var document = PdfDocument.Open(bytes);
        if (document.NumberOfPages > MaxPages) throw new InvalidDataException($"De pdf bevat meer dan {MaxPages} pagina's.");
        var result = new List<SourceLine>();
        var gaps = new List<double>();
        var length = 0;
        foreach (var page in document.GetPages())
        {
            var groups = page.GetWords(NearestNeighbourWordExtractor.Instance)
                .Where(word => !string.IsNullOrWhiteSpace(word.Text))
                .GroupBy(word => Math.Round(word.BoundingBox.Bottom / 3) * 3)
                .OrderByDescending(group => group.Key);
            double? previousBottom = null;
            foreach (var group in groups)
            {
                var words = group.OrderBy(word => word.BoundingBox.Left).ToArray();
                var text = string.Join(" ", words.Select(WordText)).Trim();
                CountText(ref length, text.Length);
                var italic = words.All(word => word.FontName?.Contains("Italic", StringComparison.OrdinalIgnoreCase) == true || word.FontName?.Contains("Oblique", StringComparison.OrdinalIgnoreCase) == true);
                var bottom = group.Key;
                if (previousBottom.HasValue) gaps.Add(previousBottom.Value - bottom);
                result.Add(new SourceLine(text) { Page = page.Number, Indent = words[0].BoundingBox.Left / page.Width, Gap = previousBottom - bottom, Italic = italic });
                previousBottom = bottom;
            }
        }
        // A vertical gap clearly larger than the usual line spacing acts like an empty line.
        var positive = gaps.Where(gap => gap > 0.5).Order().ToArray();
        if (positive.Length > 0)
        {
            var typical = positive[positive.Length / 2];
            foreach (var line in result) line.BlankBefore = line.Gap > typical * 1.6;
        }
        return result;
    }

    // Some PDF generators draw glyphs out of order (e.g. the letter after "(" before the bracket itself),
    // so rebuild left-to-right words from the letter positions instead of the drawing order.
    private static string WordText(UglyToad.PdfPig.Content.Word word)
    {
        var letters = word.Letters;
        if (letters is null || letters.Count < 2 || word.Text.Any(IsRightToLeft)) return word.Text;
        var ordered = letters.OrderBy(letter => letter.StartBaseLine.X).ToArray();
        return ordered.SequenceEqual(letters) ? word.Text : string.Concat(ordered.Select(letter => letter.Value));
    }

    private static bool IsRightToLeft(char c) => c is >= '\u0590' and <= '\u08FF' or >= '\uFB1D' and <= '\uFEFC';

    private static List<SourceLine> ReadZipDocument(byte[] bytes)
    {
        using var archive = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
        if (archive.GetEntry("word/document.xml") is not null) return ReadDocx(archive);
        if (archive.GetEntry("content.xml") is not null) return ReadOdt(archive);
        throw new InvalidDataException("Dit zip-bestand is geen Word- of OpenDocument-tekst. Gebruik pdf, docx, odt, rtf, fdx, fountain of txt.");
    }

    private static XDocument? LoadXml(ZipArchive archive, string name)
    {
        var entry = archive.GetEntry(name);
        if (entry is null) return null;
        if (entry.Length > MaxTextCharacters * 10L) throw new InvalidDataException("Het document is te groot om te importeren.");
        using var stream = entry.Open();
        using var reader = XmlReader.Create(stream, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = MaxTextCharacters * 10L });
        return XDocument.Load(reader);
    }

    private static bool? OnOff(XElement? element, XName valueName)
    {
        if (element is null) return null;
        var value = element.Attribute(valueName)?.Value;
        return value is null || !(value is "0" or "false" or "off" or "none");
    }

    private static double? Number(string? value) =>
        double.TryParse(value, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var number) ? number : null;

    private static List<SourceLine> ReadDocx(ZipArchive archive)
    {
        var document = LoadXml(archive, "word/document.xml");
        var body = document?.Root?.Element(W + "body") ?? throw new InvalidDataException("Dit Word-bestand bevat geen leesbare documenttekst.");
        var styles = new StyleSheet();
        var styleRoot = LoadXml(archive, "word/styles.xml")?.Root;
        foreach (var style in styleRoot?.Elements(W + "style").Where(item => item.Attribute(W + "type")?.Value == "paragraph") ?? [])
        {
            var id = style.Attribute(W + "styleId")?.Value;
            if (id is null) continue;
            var paragraph = style.Element(W + "pPr");
            var run = style.Element(W + "rPr");
            var indent = paragraph?.Element(W + "ind");
            styles.Add(id, new ParagraphStyle(
                style.Element(W + "name")?.Attribute(W + "val")?.Value ?? id,
                style.Element(W + "basedOn")?.Attribute(W + "val")?.Value,
                Number(indent?.Attribute(W + "left")?.Value ?? indent?.Attribute(W + "start")?.Value),
                Number(indent?.Attribute(W + "firstLine")?.Value) ?? -Number(indent?.Attribute(W + "hanging")?.Value),
                paragraph?.Element(W + "jc")?.Attribute(W + "val")?.Value,
                OnOff(run?.Element(W + "i"), W + "val"),
                OnOff(run?.Element(W + "caps"), W + "val")));
            if (style.Attribute(W + "default")?.Value is "1" or "true") styles.DefaultId = id;
        }
        var pageWidth = Number(body.Descendants(W + "pgSz").FirstOrDefault()?.Attribute(W + "w")?.Value) ?? 12240;

        // Two-column tables (NAME | dialogue) become one "NAME<tab>dialogue" line.
        var combined = new Dictionary<XElement, string>();
        var skipped = new HashSet<XElement>();
        foreach (var row in body.Descendants(W + "tr"))
        {
            var cells = row.Elements(W + "tc").Select(cell => (Cell: cell, Paragraphs: cell.Elements(W + "p").ToArray())).ToArray();
            if (cells.Length != 2 || cells.Any(cell => cell.Paragraphs.Length == 0)) continue;
            var first = string.Join(" ", cells[0].Paragraphs.Select(p => DocxText(p, styles.Resolve(null), out _).Trim())).Trim();
            var second = string.Join(" ", cells[1].Paragraphs.Select(p => DocxText(p, styles.Resolve(null), out _).Trim())).Trim();
            if (first.Length is 0 or > 40 || second.Length == 0 || first.Contains('\n') || first.Split(' ').Length > 5) continue;
            combined[cells[0].Paragraphs[0]] = $"{first}\t{second.Replace('\n', ' ')}";
            foreach (var paragraph in cells.SelectMany(cell => cell.Paragraphs)) skipped.Add(paragraph);
        }

        var result = new List<SourceLine>();
        var length = 0;
        foreach (var paragraph in body.Descendants(W + "p"))
        {
            if (paragraph.Ancestors(Mc + "Fallback").Any()) continue;
            if (combined.TryGetValue(paragraph, out var rowText))
            {
                CountText(ref length, rowText.Length);
                result.Add(new SourceLine(rowText) { Paragraph = true });
                continue;
            }
            if (skipped.Contains(paragraph)) continue;
            var properties = paragraph.Element(W + "pPr");
            var style = styles.Resolve(properties?.Element(W + "pStyle")?.Attribute(W + "val")?.Value);
            var text = DocxText(paragraph, style, out var italic);
            CountText(ref length, text.Length);
            var indent = properties?.Element(W + "ind");
            var left = Number(indent?.Attribute(W + "left")?.Value ?? indent?.Attribute(W + "start")?.Value) ?? style.Left ?? 0;
            var firstLine = Number(indent?.Attribute(W + "firstLine")?.Value) ?? -Number(indent?.Attribute(W + "hanging")?.Value) ?? style.FirstLine ?? 0;
            var align = properties?.Element(W + "jc")?.Attribute(W + "val")?.Value ?? style.Align;
            var kind = styles.Kind(properties?.Element(W + "pStyle")?.Attribute(W + "val")?.Value);
            var first = true;
            foreach (var part in text.Split('\n'))
            {
                var leading = 0.0;
                foreach (var character in part)
                {
                    if (character == '\t') leading = (Math.Floor(leading / 720) + 1) * 720;
                    else if (character is ' ' or '\u00A0') leading += 120;
                    else break;
                }
                var offset = (first ? left + firstLine : left) + leading;
                var centered = align is "center";
                result.Add(new SourceLine(part.Trim())
                {
                    Indent = Math.Max(centered ? 0.35 : 0, offset / pageWidth),
                    Paragraph = true,
                    Italic = italic,
                    Style = kind,
                });
                first = false;
            }
        }
        return result;
    }

    private static string DocxText(XElement paragraph, ParagraphStyle style, out bool italic)
    {
        var text = new StringBuilder();
        int letters = 0, italicLetters = 0;
        foreach (var element in paragraph.Descendants())
        {
            var name = element.Name;
            if (name != W + "t" && name != W + "tab" && name != W + "br" && name != W + "cr" && name != W + "noBreakHyphen") continue;
            if (!ReferenceEquals(element.Ancestors(W + "p").First(), paragraph) || element.Ancestors(Mc + "Fallback").Any()) continue;
            if (name == W + "tab") { text.Append('\t'); continue; }
            if (name == W + "br" || name == W + "cr") { text.Append('\n'); continue; }
            if (name == W + "noBreakHyphen") { text.Append('-'); continue; }
            var runProperties = element.Parent?.Element(W + "rPr");
            var caps = OnOff(runProperties?.Element(W + "caps"), W + "val") ?? style.Caps ?? false;
            var isItalic = OnOff(runProperties?.Element(W + "i"), W + "val") ?? style.Italic ?? false;
            var value = caps ? element.Value.ToUpperInvariant() : element.Value;
            var count = value.Count(char.IsLetter);
            letters += count;
            if (isItalic) italicLetters += count;
            text.Append(value);
        }
        italic = letters > 0 && italicLetters == letters;
        return text.ToString();
    }

    private static List<SourceLine> ReadOdt(ZipArchive archive)
    {
        XNamespace office = "urn:oasis:names:tc:opendocument:xmlns:office:1.0";
        XNamespace text = "urn:oasis:names:tc:opendocument:xmlns:text:1.0";
        XNamespace style = "urn:oasis:names:tc:opendocument:xmlns:style:1.0";
        XNamespace fo = "urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0";
        var content = LoadXml(archive, "content.xml");
        var body = content?.Root?.Element(office + "body")?.Element(office + "text") ?? throw new InvalidDataException("Dit OpenDocument-bestand bevat geen leesbare tekst.");
        var stylesDocument = LoadXml(archive, "styles.xml");
        var styles = new StyleSheet();
        foreach (var definition in new[] { stylesDocument?.Root, content!.Root }.Where(root => root is not null).SelectMany(root => root!.Descendants(style + "style")))
        {
            if (definition.Attribute(style + "family")?.Value != "paragraph" || definition.Attribute(style + "name")?.Value is not { } id) continue;
            var paragraph = definition.Element(style + "paragraph-properties");
            var run = definition.Element(style + "text-properties");
            styles.Add(id, new ParagraphStyle(
                definition.Attribute(style + "display-name")?.Value ?? id,
                definition.Attribute(style + "parent-style-name")?.Value,
                Inches(paragraph?.Attribute(fo + "margin-left")?.Value) * 1440,
                Inches(paragraph?.Attribute(fo + "text-indent")?.Value) * 1440,
                paragraph?.Attribute(fo + "text-align")?.Value,
                run?.Attribute(fo + "font-style")?.Value is { } fontStyle ? fontStyle is "italic" or "oblique" : null,
                run?.Attribute(fo + "text-transform")?.Value is { } transform ? transform == "uppercase" : null));
        }
        var pageWidth = (Inches(stylesDocument?.Root?.Descendants(style + "page-layout-properties").FirstOrDefault()?.Attribute(fo + "page-width")?.Value) ?? 8.5) * 1440;
        var result = new List<SourceLine>();
        var length = 0;
        foreach (var paragraph in body.Descendants().Where(element => element.Name == text + "p" || element.Name == text + "h"))
        {
            if (paragraph.Ancestors().Any(ancestor => ancestor.Name == text + "note" || ancestor.Name == office + "annotation")) continue;
            var styleId = paragraph.Attribute(text + "style-name")?.Value;
            var resolved = styles.Resolve(styleId);
            var builder = new StringBuilder();
            AppendOdtText(paragraph, builder, text, office);
            var value = resolved.Caps == true ? builder.ToString().ToUpperInvariant() : builder.ToString();
            CountText(ref length, value.Length);
            var kind = styles.Kind(styleId);
            if (kind == LineKind.Unknown && paragraph.Name == text + "h" && value.Trim().Length is > 0 and <= 100) kind = LineKind.Heading;
            var offset = (resolved.Left ?? 0) + (resolved.FirstLine ?? 0);
            foreach (var part in value.Split('\n'))
            {
                result.Add(new SourceLine(part.Trim())
                {
                    Indent = Math.Max(resolved.Align is "center" ? 0.35 : 0, offset / pageWidth),
                    Paragraph = true,
                    Italic = resolved.Italic == true,
                    Style = kind,
                });
                offset = resolved.Left ?? 0;
            }
        }
        return result;
    }

    private static void AppendOdtText(XElement element, StringBuilder builder, XNamespace text, XNamespace office)
    {
        foreach (var node in element.Nodes())
        {
            if (node is XText value) builder.Append(value.Value);
            else if (node is XElement child)
            {
                if (child.Name == text + "s") builder.Append(' ', (int)Math.Clamp(Number(child.Attribute(text + "c")?.Value) ?? 1, 1, 200));
                else if (child.Name == text + "tab") builder.Append('\t');
                else if (child.Name == text + "line-break") builder.Append('\n');
                else if (child.Name == text + "note" || child.Name == office + "annotation" || child.Name == text + "p" || child.Name == text + "h") continue;
                else AppendOdtText(child, builder, text, office);
            }
        }
    }

    private static double? Inches(string? length)
    {
        if (string.IsNullOrWhiteSpace(length)) return null;
        var match = Regex.Match(length.Trim(), @"^(-?[\d.]+)\s*(in|cm|mm|pt|pc|px)?$");
        if (!match.Success || Number(match.Groups[1].Value) is not { } value) return null;
        return match.Groups[2].Value switch { "cm" => value / 2.54, "mm" => value / 25.4, "pt" => value / 72, "pc" => value / 6, "px" => value / 96, _ => value };
    }

    private static List<SourceLine> ReadFdx(byte[] bytes)
    {
        using var reader = XmlReader.Create(new MemoryStream(bytes), new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = MaxTextCharacters * 10L });
        var document = XDocument.Load(reader);
        var content = document.Root?.Element("Content") ?? throw new InvalidDataException("Dit Final Draft-bestand bevat geen scripttekst.");
        var result = new List<SourceLine>();
        var length = 0;
        foreach (var paragraph in content.Descendants("Paragraph"))
        {
            var value = string.Concat(paragraph.Elements("Text").Select(text =>
                (text.Attribute("Style")?.Value ?? "").Contains("AllCaps", StringComparison.OrdinalIgnoreCase) ? text.Value.ToUpperInvariant() : text.Value));
            CountText(ref length, value.Length);
            var kind = StyleKind(paragraph.Attribute("Type")?.Value);
            foreach (var part in value.Split('\n')) result.Add(new SourceLine(part.Trim()) { Paragraph = true, Style = kind });
        }
        return result;
    }

    private static readonly HashSet<string> RtfSkipDestinations = new(StringComparer.Ordinal)
    {
        "fonttbl", "colortbl", "info", "pict", "header", "headerl", "headerr", "headerf", "footer", "footerl", "footerr", "footerf",
        "footnote", "fldinst", "listtext", "pntext", "pntxta", "pntxtb", "shp", "shpinst", "shppict", "nonshppict", "themedata",
        "colorschememapping", "latentstyles", "datastore", "xmlnstbl", "listtable", "listoverridetable", "rsidtbl", "generator",
        "object", "objdata", "bkmkstart", "bkmkend", "annotation", "atnid", "atnauthor", "revtbl", "filetbl", "fldrslt_skip", "mmathPr", "wgrffmtfilter",
    };

    private sealed class RtfState
    {
        public bool Skip;
        public bool StyleSheet;
        public bool Italic;
        public bool Caps;
        public int Uc = 1;
        public RtfState Clone() => (RtfState)MemberwiseClone();
    }

    private static List<SourceLine> ReadRtf(byte[] bytes)
    {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        var rtf = Encoding.Latin1.GetString(bytes);
        var encoding = Encoding.GetEncoding(1252);
        var styleNames = new Dictionary<int, string>();
        var result = new List<SourceLine>();
        var stack = new Stack<RtfState>();
        var state = new RtfState();
        var text = new StringBuilder();
        var styleName = new StringBuilder();
        int letters = 0, italicLetters = 0, skipChars = 0, length = 0, depth = 0, styleSheetDepth = -1, styleEntry = 0, styleNumber = -1;
        double left = 0, firstLine = 0, pageWidth = 12240;
        var centered = false;

        void Append(string value)
        {
            if (state.Skip) return;
            if (state.StyleSheet) { styleName.Append(value); return; }
            if (state.Caps) value = value.ToUpperInvariant();
            var count = value.Count(char.IsLetter);
            letters += count;
            if (state.Italic) italicLetters += count;
            text.Append(value);
        }

        void EndParagraph()
        {
            if (state.Skip || state.StyleSheet) return;
            var value = text.ToString();
            CountText(ref length, value.Length);
            var italic = letters > 0 && italicLetters == letters;
            var kind = styleNumber >= 0 && styleNames.TryGetValue(styleNumber, out var name) ? StyleKind(name) : LineKind.Unknown;
            var offset = left + firstLine;
            foreach (var part in value.Split('\n'))
            {
                result.Add(new SourceLine(part.Trim()) { Indent = Math.Max(centered ? 0.35 : 0, offset / pageWidth), Paragraph = true, Italic = italic, Style = kind });
                offset = left;
            }
            text.Clear();
            letters = italicLetters = 0;
        }

        for (var i = 0; i < rtf.Length; i++)
        {
            var c = rtf[i];
            if (c == '{')
            {
                stack.Push(state.Clone());
                state = state.Clone();
                depth++;
                skipChars = 0;
                if (state.StyleSheet && depth == styleSheetDepth + 1) { styleName.Clear(); styleEntry = 0; }
                continue;
            }
            if (c == '}')
            {
                if (state.StyleSheet && depth == styleSheetDepth + 1 && styleEntry >= 0)
                    styleNames[styleEntry] = styleName.ToString().Trim().TrimEnd(';').Trim();
                if (depth == styleSheetDepth) styleSheetDepth = -1;
                if (stack.Count > 0) state = stack.Pop();
                depth--;
                skipChars = 0;
                continue;
            }
            if (c == '\\' && i + 1 < rtf.Length)
            {
                var next = rtf[i + 1];
                if (char.IsAsciiLetter(next))
                {
                    var j = i + 1;
                    while (j < rtf.Length && char.IsAsciiLetter(rtf[j])) j++;
                    var word = rtf[(i + 1)..j];
                    int? parameter = null;
                    var start = j;
                    if (j < rtf.Length && (rtf[j] == '-' || char.IsAsciiDigit(rtf[j])))
                    {
                        j++;
                        while (j < rtf.Length && char.IsAsciiDigit(rtf[j])) j++;
                        if (int.TryParse(rtf[start..j], out var value)) parameter = value;
                    }
                    if (j < rtf.Length && rtf[j] == ' ') j++;
                    i = j - 1;
                    if (state.Skip) continue;
                    var body = !state.StyleSheet;
                    switch (word)
                    {
                        case "par" or "sect" or "page" or "row": EndParagraph(); break;
                        case "cell" or "nestcell" or "tab": Append("\t"); break;
                        case "line": Append("\n"); break;
                        case "pard" when body: left = firstLine = 0; centered = false; styleNumber = -1; break;
                        case "li" when body: left = parameter ?? 0; break;
                        case "fi" when body: firstLine = parameter ?? 0; break;
                        case "qc" when body: centered = true; break;
                        case "ql" or "qr" or "qj" when body: centered = false; break;
                        case "s": if (body) styleNumber = parameter ?? -1; else styleEntry = parameter ?? 0; break;
                        case "cs" or "ds" or "ts" when !body: styleEntry = -1; break;
                        case "i": state.Italic = parameter != 0; break;
                        case "caps" or "scaps": state.Caps = parameter != 0; break;
                        case "plain": state.Italic = state.Caps = false; break;
                        case "uc": state.Uc = Math.Max(0, parameter ?? 1); break;
                        case "u" when parameter is { } code: Append(((char)(code < 0 ? code + 65536 : code)).ToString()); skipChars = state.Uc; break;
                        case "ansicpg": try { encoding = Encoding.GetEncoding(parameter ?? 1252); } catch (ArgumentException) { } catch (NotSupportedException) { } break;
                        case "paperw" when parameter > 0: pageWidth = parameter.Value; break;
                        case "lquote": Append("‘"); break;
                        case "rquote": Append("’"); break;
                        case "ldblquote": Append("“"); break;
                        case "rdblquote": Append("”"); break;
                        case "emdash": Append("—"); break;
                        case "endash": Append("–"); break;
                        case "bullet": Append("•"); break;
                        case "emspace" or "enspace" or "qmspace": Append(" "); break;
                        case "stylesheet": state.StyleSheet = true; styleSheetDepth = depth; break;
                        default: if (RtfSkipDestinations.Contains(word)) state.Skip = true; break;
                    }
                    continue;
                }
                i++;
                if (next == '\'' && i + 2 < rtf.Length && byte.TryParse(rtf.AsSpan(i + 1, 2), System.Globalization.NumberStyles.HexNumber, null, out var hex))
                {
                    i += 2;
                    if (skipChars > 0) { skipChars--; continue; }
                    Append(encoding.GetString([hex]));
                    continue;
                }
                switch (next)
                {
                    case '\\' or '{' or '}':
                        if (skipChars > 0) skipChars--; else Append(next.ToString());
                        break;
                    case '~': Append("\u00A0"); break;
                    case '_': Append("-"); break;
                    case '*': state.Skip = true; break;
                    case '\n' or '\r': EndParagraph(); break;
                }
                continue;
            }
            if (c is '\r' or '\n') continue;
            if (skipChars > 0) { skipChars--; continue; }
            Append(c.ToString());
        }
        if (text.Length > 0) EndParagraph();
        if (result.Count == 0) throw new InvalidDataException("Dit RTF-bestand bevat geen leesbare tekst.");
        return result;
    }

    private enum LineKind { Unknown, Heading, Action, Character, Dialogue, Parenthetical, Transition, Shot, Title, Skip }

    private sealed class SourceLine(string text)
    {
        public string Text { get; set; } = text;
        public int Page { get; init; }
        public double Indent { get; set; }
        public double? Gap { get; init; }
        public bool BlankBefore { get; set; }
        public bool Paragraph { get; init; }
        public bool Italic { get; init; }
        public bool Markup { get; init; }
        public LineKind Style { get; set; }
    }

    private sealed record ParagraphStyle(string Name, string? BasedOn, double? Left, double? FirstLine, string? Align, bool? Italic, bool? Caps);

    private sealed class StyleSheet
    {
        private readonly Dictionary<string, ParagraphStyle> styles = new(StringComparer.Ordinal);
        public string? DefaultId { get; set; }

        public void Add(string id, ParagraphStyle style) => styles[id] = style;

        public ParagraphStyle Resolve(string? id)
        {
            string? name = null, align = null;
            double? left = null, firstLine = null;
            bool? italic = null, caps = null;
            var seen = new HashSet<string>();
            var current = id is not null && styles.ContainsKey(id) ? id : DefaultId;
            while (current is not null && seen.Add(current) && styles.TryGetValue(current, out var style))
            {
                name ??= style.Name;
                left ??= style.Left;
                firstLine ??= style.FirstLine;
                align ??= style.Align;
                italic ??= style.Italic;
                caps ??= style.Caps;
                current = style.BasedOn;
            }
            return new ParagraphStyle(name ?? "", null, left, firstLine, align, italic, caps);
        }

        public LineKind Kind(string? id)
        {
            if (id is null) return LineKind.Unknown;
            var seen = new HashSet<string>();
            var current = id;
            while (current is not null && seen.Add(current))
            {
                if (!styles.TryGetValue(current, out var style)) return StyleKind(current);
                var kind = StyleKind(style.Name);
                if (kind != LineKind.Unknown) return kind;
                current = style.BasedOn;
            }
            return LineKind.Unknown;
        }
    }

    /// <summary>Maps screenplay paragraph style names (Word, LibreOffice, Final Draft, Dutch or English) to line kinds.</summary>
    private static LineKind StyleKind(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return LineKind.Unknown;
        var value = Regex.Replace(name.ToLowerInvariant(), @"[\s_\-]+", " ").Trim();
        if (Regex.IsMatch(value, @"cast list|character list|dramatis|rolverdeling|personagelijst|end of act")) return LineKind.Skip;
        if (Regex.IsMatch(value, @"scene ?heading|slug|sc[eè]ne ?kop|sc[eè]ne ?titel|new act|^act$")) return LineKind.Heading;
        if (value.Contains("parenthetical")) return LineKind.Parenthetical;
        if (Regex.IsMatch(value, @"\bdialog(ue)?\b|\bdialoog\b|\blyrics?\b")) return LineKind.Dialogue;
        if (Regex.IsMatch(value, @"^(character|personage|speaker|spreker|rolnaam|rol naam|cue)( name| naam)?$")) return LineKind.Character;
        if (Regex.IsMatch(value, @"\btransition\b|\bovergang\b")) return LineKind.Transition;
        if (Regex.IsMatch(value, @"\bshot\b")) return LineKind.Shot;
        if (Regex.IsMatch(value, @"\baction\b|\bactie\b|description|beschrijving|stage direction|toneelaanwijzing|regieaanwijzing|scene direction")) return LineKind.Action;
        if (Regex.IsMatch(value, @"^(title|titel|subtitle|ondertitel)$")) return LineKind.Title;
        if (Regex.IsMatch(value, @"^(heading|kop) ?\d$")) return LineKind.Heading;
        return LineKind.Unknown;
    }
}
