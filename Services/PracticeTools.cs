using System.Text.RegularExpressions;

namespace ColdReadWebApp.Services;

public static class PracticeTools
{
    public static readonly double[] SpeechRates = [0.75, 1, 1.25, 1.5];

    // Stage directions in parentheses stay readable; every word is reduced to its first letter or digit.
    private static readonly Regex WordOrDirection = new(@"\([^)]*\)|[\p{L}\p{N}][\p{L}\p{M}\p{N}'’\-]*", RegexOptions.Compiled);
    private static readonly Regex Whitespace = new(@"\s+", RegexOptions.Compiled);

    public static string FirstLetters(string text) =>
        WordOrDirection.Replace(text ?? "", match => match.Value[0] == '(' ? match.Value : match.Value[..1]);

    public static string LineKey(string speaker, string text) =>
        $"{Whitespace.Replace(speaker ?? "", " ").Trim().ToUpperInvariant()}\u001f{Whitespace.Replace(text ?? "", " ").Trim()}";

    // A focus plan contains every difficult line plus the cue line right before it, in script order.
    public static IReadOnlyList<int> BuildFocusPlan(IEnumerable<int> difficultIndices)
    {
        var plan = new SortedSet<int>();
        foreach (var index in difficultIndices)
        {
            if (index < 0) continue;
            if (index > 0) plan.Add(index - 1);
            plan.Add(index);
        }
        return [.. plan];
    }

    public static int NextInPlan(IReadOnlyList<int> plan, int current)
    {
        if (plan.Count == 0) return -1;
        foreach (var index in plan)
        {
            if (index > current) return index;
        }
        return plan[0];
    }

    public static int PreviousInPlan(IReadOnlyList<int> plan, int current)
    {
        for (var position = plan.Count - 1; position >= 0; position--)
        {
            if (plan[position] < current) return plan[position];
        }
        return -1;
    }
}
