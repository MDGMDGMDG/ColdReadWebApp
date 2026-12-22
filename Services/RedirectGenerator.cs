using System.Text.RegularExpressions;

namespace ColdReadWebApp.Services;

public sealed record RedirectLine(string Speaker, string Text);

public sealed class RedirectGenerator
{
    private static readonly string[] Actions =
    [
        "Maak een duidelijke keuze bij",
        "Vertraag bewust bij",
        "Laat een korte stilte vallen vóór",
        "Spreek met meer urgentie bij",
        "Houd juist je stem rustig bij",
        "Zoek eerst oogcontact voordat je begint aan",
        "Laat de betekenis langzaam tot je doordringen bij",
        "Verander je houding subtiel tijdens"
    ];

    private static readonly string[] Intentions =
    [
        "alsof je vertrouwen probeert te winnen",
        "terwijl je een reactie probeert uit te lokken",
        "alsof je iets probeert te verbergen",
        "alsof dit je laatste kans is om gehoord te worden",
        "terwijl je onverwacht van gedachten verandert",
        "alsof je de controle probeert te bewaren",
        "met een vleugje terughoudendheid",
        "alsof je iemand voorzichtig probeert te overtuigen"
    ];

    private readonly List<string> _available = [];
    private readonly HashSet<string> _used = new(StringComparer.Ordinal);
    private string[] _excerpts = [];
    private string _role = "";
    private string? _last;
    private bool _extrasAdded;

    public bool HasRedirects => _available.Count > 0 || _excerpts.Length > 0;

    public void Reset(IEnumerable<RedirectLine> lines, string role, IEnumerable<string>? initialRedirects = null)
    {
        _available.Clear();
        _used.Clear();
        _last = null;
        _extrasAdded = false;
        _role = role;
        var dialogue = lines.Where(line => line.Speaker.Equals(role, StringComparison.OrdinalIgnoreCase))
            .Select(line => Regex.Replace(line.Text, @"\([^)]*\)", ""))
            .Select(line => Regex.Replace(line, @"\s+", " ").Trim())
            .Where(line => line.Length > 0)
            .Select(Excerpt)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();

        if (dialogue.Length == 0)
        {
            _excerpts = [];
            return;
        }

        _excerpts = dialogue.Length <= 12
            ? dialogue
            : Enumerable.Range(0, 12).Select(index => dialogue[index * (dialogue.Length - 1) / 11]).ToArray();

        if (initialRedirects is not null)
            _available.AddRange(initialRedirects.Where(redirect => !string.IsNullOrWhiteSpace(redirect)).Distinct(StringComparer.Ordinal));

        if (_available.Count == 0)
        {
            var first = _excerpts[0];
            var last = _excerpts[^1];
            _available.AddRange([
                $"Speel als {_role} je opening ‘{first}’ alsof je vertrouwen probeert te winnen.",
                $"Laat vóór ‘{first}’ een stilte vallen en zoek eerst oogcontact.",
                $"Spreek ‘{first}’ met meer urgentie, maar houd je lichaam rustig.",
                $"Speel ‘{last}’ alsof je iets probeert te verbergen.",
                $"Laat bij ‘{last}’ je mening langzaam veranderen.",
                $"Spreek ‘{last}’ heel rustig, alsof je iemand voorzichtig probeert te overtuigen.",
                $"Verander je houding subtiel tijdens ‘{first}’ en houd die keuze vast.",
                $"Laat na ‘{last}’ een ongemakkelijke stilte vallen voordat je reageert."
            ]);
        }
    }

    public string? Next()
    {
        if (_available.Count == 0 && !_extrasAdded && _excerpts.Length > 0)
        {
            foreach (var excerpt in _excerpts)
                foreach (var action in Actions)
                    foreach (var intention in Intentions)
                        _available.Add($"{action} ‘{excerpt}’, {intention}.");
            _available.RemoveAll(_used.Contains);
            _extrasAdded = true;
        }

        if (_available.Count == 0 && _extrasAdded)
        {
            _available.AddRange(_used.Where(redirect => redirect != _last));
            _used.Clear();
            if (_last is not null) _used.Add(_last);
        }

        if (_available.Count == 0) return null;
        var index = Random.Shared.Next(_available.Count);
        var result = _available[index];
        _available.RemoveAt(index);
        _used.Add(result);
        _last = result;
        return result;
    }

    private static string Excerpt(string text)
    {
        if (text.Length <= 90) return text;
        var lastSpace = text.LastIndexOf(' ', 89);
        return text[..(lastSpace > 20 ? lastSpace : 90)].TrimEnd('.', ',', ';', ':', '!', '?') + "…";
    }
}
