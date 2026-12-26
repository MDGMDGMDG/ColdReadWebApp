using System.Globalization;
using System.Text.RegularExpressions;
using ColdReadWebApp.Services;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Forms;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace ColdReadWebApp.Components.Pages;

public partial class Home
{
    private const string DefaultScript =
        "Mike: Hallo buurvrouw, wat komt u doen zo laat aan de deur in uw badjas?\n" +
        "Buurvrouw: Vragen of de muziek zachter mag zodat ik kan ontspannen in mijn bad.\n" +
        "Mike: Ja, natuurlijk! Ik dacht even dat u met andere bedoelingen langs kwam...\n" +
        "Buurvrouw: Ongelofelijk.. trouwens, heb je misschien wat suiker te leen?";
    private const string DefaultCharacter = "MIKE";
    private const string Placeholder = "Mike: Hallo buurvrouw!\nBuurvrouw: Hallo Mike.";
    private static readonly HashSet<string> MaleNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "Arnaud", "Bram", "Buurman", "Daan", "David", "Ernest", "Finn", "Gast", "Jasper", "Jens", "Jules", "Lars", "Lucas", "Maarten", "Mathis", "Michael", "Mike", "Milan", "Noah", "Ober", "Oscar", "Pieter", "Ruben", "Sam", "Thomas", "Victor", "William", "Xander"
    };

    private readonly List<ScriptLine> Lines = [];
    private readonly List<string> Characters = [];
    private readonly HashSet<int> RevealedLines = [];
    private readonly RedirectGenerator _redirectGenerator = new();
    private readonly Dictionary<string, string> CharacterVoiceGenders = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, string> CharacterVoices = new(StringComparer.OrdinalIgnoreCase);
    private readonly HashSet<string> DifficultKeys = new(StringComparer.Ordinal);
    private readonly HashSet<int> _peekedThisRun = [];
    private bool FocusMode;
    private double SpeechRate = 1;
    private string DifficultStatus = "";
    private BrowserVoice[] AvailableVoices = [];
    private string VoiceStatus = "";
    private bool _voiceSupportAvailable;
    private bool IsImporting;
    private bool ImportFailed;
    private int _uploadKey;
    private string ImportMessage = "";
    private string ScriptText = DefaultScript;
    private string SelectedCharacter = DefaultCharacter;
    private string Visibility = "full";
    private string ActiveTab = "script";
    private string ActiveRedirect = "";
    private string ParseStatus = "";
    private int SceneCount;
    private string _parsedScript = "";
    private string Mode = "simple";
    private bool _ready;
    private int CurrentLineIndex;
    private bool TtsEnabled;
    private bool AutoRunEnabled;
    private bool _focusStage;
    private string AutoRunStatus = "";
    private int _cueGeneration;
    private AppearanceSettings? _settings;
    private ElementReference _settingsTrigger;
    private ElementReference _stage;
    private IJSObjectReference? _module;
    private DotNetObjectReference<Home>? _selfReference;

    private bool IsPro => Mode == "pro";
    private bool Practicing => ActiveTab == "runner" && Lines.Count > 0;
    private string VisibilityLabel => Visibility switch { "dimmed" => "Dimmen", "initials" => "Beginletters", "hidden" => "Verbergen", _ => "Markeren" };
    private IReadOnlyList<int> FocusPlan => PracticeTools.BuildFocusPlan(Enumerable.Range(0, Lines.Count).Where(IsDifficult));
    private int DifficultCount => Enumerable.Range(0, Lines.Count).Count(IsDifficult);
    private bool IsLastInRun
    {
        get
        {
            if (Lines.Count == 0) return false;
            if (!FocusMode) return CurrentLineIndex == Lines.Count - 1;
            var plan = FocusPlan;
            return plan.Count == 0 || CurrentLineIndex >= plan[^1];
        }
    }
    private bool CanGoBack => Lines.Count > 0 && (FocusMode ? PracticeTools.PreviousInPlan(FocusPlan, CurrentLineIndex) >= 0 : CurrentLineIndex > 0);
    private (int Position, int Total) RunPosition
    {
        get
        {
            if (!FocusMode) return (Lines.Count == 0 ? 0 : CurrentLineIndex + 1, Lines.Count);
            var plan = FocusPlan;
            var position = 0;
            for (var i = 0; i < plan.Count; i++) if (plan[i] <= CurrentLineIndex) position = i + 1;
            return (position, plan.Count);
        }
    }
    private string RunnerProgressStyle
    {
        get
        {
            var (position, total) = RunPosition;
            return $"width:{(total == 0 ? 0 : (double)position / total * 100).ToString("0.##", CultureInfo.InvariantCulture)}%";
        }
    }

    protected override void OnInitialized() => ParseScript();

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (firstRender)
        {
            _module = await JS.InvokeAsync<IJSObjectReference>("import", "./cold-read.js");
            await InitializeProjectsAsync();
            var savedVoiceGenders = await _module.InvokeAsync<Dictionary<string, string>>("loadVoiceGenders");
            foreach (var (character, gender) in savedVoiceGenders)
            {
                if (IsValidVoiceGender(gender)) CharacterVoiceGenders[character] = gender;
            }
            var savedVoices = await _module.InvokeAsync<VoiceStorageResult>("loadCharacterVoices");
            foreach (var (character, voice) in savedVoices.Voices) CharacterVoices[character] = voice;
            VoiceStatus = savedVoices.Message;
            SpeechRate = await _module.InvokeAsync<double>("loadSpeechRate");
            foreach (var key in await _module.InvokeAsync<string[]>("loadDifficultLines")) DifficultKeys.Add(key);
            _selfReference ??= DotNetObjectReference.Create(this);
            var voiceInfo = await _module.InvokeAsync<BrowserVoiceInfo>("watchVoices", _selfReference);
            _voiceSupportAvailable = voiceInfo.Supported;
            AvailableVoices = voiceInfo.Voices;
            if (!_voiceSupportAvailable) VoiceStatus = "Deze browser ondersteunt geen voorleesstemmen.";
            else if (AvailableVoices.Length == 0) VoiceStatus = "Er zijn nog geen browserstemmen beschikbaar. Controleer de spraakinstellingen van je apparaat.";
            StateHasChanged();
        }
        if (_focusStage)
        {
            _focusStage = false;
            await _stage.FocusAsync();
        }
    }

    private void OnModeChanged(string mode)
    {
        Mode = mode == "pro" ? "pro" : "simple";
        if (!IsPro) FocusMode = false;
        // Pro parses on button click; Simpel always shows the text as typed.
        if (!IsPro && ScriptText != _parsedScript) ParseScript();
        _ready = true;
    }

    private async Task OpenSettingsAsync()
    {
        if (_settings is not null) await _settings.OpenAsync(_settingsTrigger);
    }

    private void ParseScript()
    {
        Lines.Clear();
        Characters.Clear();
        RevealedLines.Clear();
        _peekedThisRun.Clear();
        FocusMode = false;
        var parsed = ScriptTextParser.Parse(ScriptText);
        Lines.AddRange(parsed.Lines);
        foreach (var speaker in parsed.Characters)
        {
            Characters.Add(speaker);
            CharacterVoiceGenders.TryAdd(speaker, InferVoiceGender(speaker));
        }
        SceneCount = parsed.SceneCount;

        if (!Characters.Contains(SelectedCharacter)) SelectedCharacter = Characters.Contains(DefaultCharacter) ? DefaultCharacter : Characters.FirstOrDefault() ?? "";
        CurrentLineIndex = 0;
        ParseStatus = $"{Lines.Count} regels geparst · {Characters.Count} personages" + (SceneCount > 0 ? $" · {SceneCount} {(SceneCount == 1 ? "scène" : "scènes")}" : "");
        _parsedScript = ScriptText;
        ResetRedirects();
        QueueProjectSave();
    }

    private async Task ImportScriptAsync(InputFileChangeEventArgs args)
    {
        if (IsImporting) return;
        IsImporting = true;
        ImportMessage = "Bestand wordt geopend…";
        ImportFailed = false;
        try
        {
            var file = args.File;
            if (file.Size == 0) throw new InvalidDataException("Het bestand is leeg.");
            if (file.Size > ScriptImportService.MaxFileBytes) throw new InvalidDataException("Het bestand is te groot. Kies een bestand van maximaal 10 MB.");
            await using var input = file.OpenReadStream(ScriptImportService.MaxFileBytes);
            using var buffer = new MemoryStream();
            await input.CopyToAsync(buffer);
            buffer.Position = 0;
            var imported = await Task.Run(() => ScriptImportService.Import(buffer, file.Name));
            ScriptText = imported.Text;
            ParseScript();
            var scenes = imported.SceneCount > 0 ? $" in {imported.SceneCount} {(imported.SceneCount == 1 ? "scène" : "scènes")}" : "";
            ImportMessage = IsPro
                ? $"Bestand ingelezen: {imported.CueCount} cues en {imported.CharacterCount} personages{scenes}. Beschrijvingen staan tussen [haken] en worden als context getoond. Controleer de voorvertoning en pas de tekst zo nodig aan."
                : $"Gelukt: {imported.CueCount} zinnen en {imported.CharacterCount} personen gevonden{scenes}.";
        }
        catch (InvalidDataException error)
        {
            Logger.LogWarning(error, "Scriptbestand kon niet worden geïmporteerd");
            ImportFailed = true;
            ImportMessage = error.Message;
        }
        catch (Exception error)
        {
            Logger.LogError(error, "Scriptbestand kon niet worden geïmporteerd");
            ImportFailed = true;
            ImportMessage = "Dit bestand kon niet worden gelezen. Controleer of het geldig en niet beveiligd is, of plak de tekst. Je huidige tekst is behouden.";
        }
        finally
        {
            IsImporting = false;
            _uploadKey++;
        }
    }

    private void RestoreDefault()
    {
        ImportMessage = "";
        ScriptText = DefaultScript;
        SelectedCharacter = DefaultCharacter;
        ParseScript();
    }

    private void ClearScript()
    {
        ImportMessage = "";
        ScriptText = "";
        ParseScript();
    }

    private void SelectCharacter(string character)
    {
        if (SelectedCharacter == character) return;
        SelectedCharacter = character;
        RevealedLines.Clear();
        _peekedThisRun.Clear();
        FocusMode = false;
        ResetRedirects();
        QueueProjectSave();
    }

    private string GetVoiceGender(string character) => CharacterVoiceGenders.TryGetValue(character, out var gender) ? gender : InferVoiceGender(character);

    private static string InferVoiceGender(string character)
    {
        var firstName = character.Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault()?.Trim('.', '-', '_') ?? "";
        return MaleNames.Contains(firstName) ? "male" : "female";
    }

    private static bool IsValidVoiceGender(string? gender) => gender is "female" or "male";

    private async Task SetCharacterVoiceGenderAsync(string character, string gender)
    {
        if (!IsValidVoiceGender(gender)) return;
        CharacterVoiceGenders[character] = gender;
        CharacterVoices.Remove(character);
        if (_module is not null)
        {
            await _module.InvokeVoidAsync("saveVoiceGenders", CharacterVoiceGenders);
            VoiceStatus = await _module.InvokeAsync<string>("saveCharacterVoices", CharacterVoices);
        }
    }

    private string GetCharacterVoice(string character) => CharacterVoices.TryGetValue(character, out var voice) ? voice : "";

    private async Task SetCharacterVoiceAsync(string character, string? voice)
    {
        if (string.IsNullOrEmpty(voice)) CharacterVoices.Remove(character);
        else if (AvailableVoices.Any(item => item.Id == voice)) CharacterVoices[character] = voice;
        else return;
        if (_module is not null) VoiceStatus = await _module.InvokeAsync<string>("saveCharacterVoices", CharacterVoices);
    }

    private async Task PreviewCharacterVoiceAsync(string character)
    {
        if (_module is null) return;
        await StopPreviewAsync();
        var line = Lines.FirstOrDefault(item => item.Speaker == character);
        var text = line is null ? "" : CleanText(line.Text);
        if (string.IsNullOrWhiteSpace(text)) text = "Dit is een voorbeeld van mijn stem.";
        VoiceStatus = await _module.InvokeAsync<string>("speak", text, GetVoiceGender(character), null, 0, GetCharacterVoice(character), SpeechRate) ?? "";
    }

    private async Task SetSpeechRateAsync(double rate)
    {
        if (!PracticeTools.SpeechRates.Contains(rate)) return;
        SpeechRate = rate;
        if (_module is not null) await _module.InvokeVoidAsync("saveSpeechRate", rate);
    }

    // WebAssembly runs with invariant globalization, so the Dutch decimal comma is applied explicitly.
    private static string FormatRate(double rate) => rate.ToString("0.##", CultureInfo.InvariantCulture).Replace('.', ',') + "×";

    private bool IsMine(int index) => index >= 0 && index < Lines.Count && Lines[index].Speaker == SelectedCharacter;

    private bool IsDifficult(int index) => IsMine(index) && DifficultKeys.Contains(PracticeTools.LineKey(Lines[index].Speaker, Lines[index].Text));

    private bool ShowsInitials(int index) => Visibility == "initials" && IsMine(index) && !RevealedLines.Contains(index);

    private string DisplayText(int index) => ShowsInitials(index) ? PracticeTools.FirstLetters(Lines[index].Text) : Lines[index].Text;

    private async Task ToggleDifficultAsync(int index)
    {
        if (!IsMine(index)) return;
        var key = PracticeTools.LineKey(Lines[index].Speaker, Lines[index].Text);
        if (!DifficultKeys.Remove(key)) DifficultKeys.Add(key);
        await SaveDifficultAsync();
    }

    private async Task MarkDifficultAsync(int index)
    {
        if (IsMine(index) && DifficultKeys.Add(PracticeTools.LineKey(Lines[index].Speaker, Lines[index].Text))) await SaveDifficultAsync();
    }

    private async Task SaveDifficultAsync()
    {
        if (FocusMode && FocusPlan.Count == 0) FocusMode = false;
        // Wrapped so the array is sent as one argument instead of being expanded into params.
        if (_module is not null) DifficultStatus = await _module.InvokeAsync<string>("saveDifficultLines", [DifficultKeys.ToArray()]);
    }

    private async Task ToggleFocusAsync()
    {
        if (FocusMode)
        {
            FocusMode = false;
            return;
        }
        var plan = FocusPlan;
        if (plan.Count == 0) return;
        FocusMode = true;
        CurrentLineIndex = plan[0];
        RevealedLines.Clear();
        _peekedThisRun.Clear();
        await StartCurrentCueAsync();
    }

    private async Task StartFocusPracticeAsync()
    {
        if (FocusPlan.Count == 0) return;
        await SwitchTabAsync("runner");
        FocusMode = false;
        _focusStage = true;
        await ToggleFocusAsync();
    }

    private async Task StartFromLineAsync(int index)
    {
        if (index < 0 || index >= Lines.Count) return;
        await SwitchTabAsync("runner");
        FocusMode = false;
        CurrentLineIndex = index;
        RevealedLines.Clear();
        _peekedThisRun.Clear();
        _focusStage = true;
        await StartCurrentCueAsync();
    }

    [JSInvokable]
    public Task OnVoicesChanged(BrowserVoice[] voices) => InvokeAsync(() =>
    {
        AvailableVoices = voices;
        VoiceStatus = voices.Length == 0 ? "Er zijn nog geen browserstemmen beschikbaar. Controleer de spraakinstellingen van je apparaat." : "";
        StateHasChanged();
    });

    private void SetVisibility(string visibility)
    {
        Visibility = visibility;
        RevealedLines.Clear();
    }

    private void ToggleVisibility() => SetVisibility(Visibility == "hidden" ? "full" : "hidden");

    private void CycleVisibility()
    {
        var order = new[] { "full", "dimmed", "initials", "hidden" };
        SetVisibility(order[(Array.IndexOf(order, Visibility) + 1) % order.Length]);
    }

    private void ToggleReveal(int index)
    {
        if (Visibility is not ("hidden" or "initials") || !IsMine(index)) return;
        if (!RevealedLines.Add(index)) RevealedLines.Remove(index);
    }

    // Peeking during a run counts as a struggle, so the line is marked as difficult automatically.
    private async Task ToggleActiveRevealAsync()
    {
        if (Visibility is not ("hidden" or "initials") || Lines.Count == 0) return;
        ToggleReveal(CurrentLineIndex);
        if (!RevealedLines.Contains(CurrentLineIndex)) return;
        _peekedThisRun.Add(CurrentLineIndex);
        if (IsPro) await MarkDifficultAsync(CurrentLineIndex);
    }

    private async Task SwitchTabAsync(string tab)
    {
        var leavingScript = ActiveTab == "script" && tab != "script";
        ActiveTab = tab;
        if (leavingScript) await LeaveRecordingAsync();
        if (tab != "runner" || leavingScript)
        {
            await StopAutoRunAsync();
            AutoRunStatus = "";
        }
    }

    private async Task StartPracticeAsync()
    {
        if (Lines.Count == 0) return;
        await SwitchTabAsync("runner");
        CurrentLineIndex = 0;
        RevealedLines.Clear();
        _focusStage = true;
        await StartCurrentCueAsync();
    }

    private Task BackToTextAsync() => SwitchTabAsync("script");

    private void ResetRedirects()
    {
        ActiveRedirect = "";
        _redirectGenerator.Reset(Lines.Select(line => new RedirectLine(line.Speaker, line.Text)), SelectedCharacter);
    }

    private async Task TriggerRedirectAsync()
    {
        var redirect = _redirectGenerator.Next();
        if (redirect is null) return;
        ActiveRedirect = redirect;
        if (_module is not null) await _module.InvokeVoidAsync("chime", 660);
    }

    private void DismissRedirect() => ActiveRedirect = "";

    private async Task AdvanceCueAsync()
    {
        if (Lines.Count == 0) return;
        if (FocusMode && FocusPlan is { Count: > 0 } plan)
        {
            var next = PracticeTools.NextInPlan(plan, CurrentLineIndex);
            if (next <= CurrentLineIndex) _peekedThisRun.Clear();
            CurrentLineIndex = next;
        }
        else if (CurrentLineIndex < Lines.Count - 1) CurrentLineIndex++;
        else
        {
            CurrentLineIndex = 0;
            _peekedThisRun.Clear();
        }
        await StartCurrentCueAsync();
    }

    private async Task PreviousCueAsync()
    {
        var previous = FocusMode ? PracticeTools.PreviousInPlan(FocusPlan, CurrentLineIndex) : CurrentLineIndex - 1;
        if (previous < 0) return;
        CurrentLineIndex = previous;
        await StartCurrentCueAsync();
    }

    private async Task JumpToMyCueAsync()
    {
        if (Lines.Count == 0 || string.IsNullOrWhiteSpace(SelectedCharacter)) return;
        var next = Enumerable.Range(CurrentLineIndex + 1, Math.Max(0, Lines.Count - CurrentLineIndex - 1)).FirstOrDefault(index => Lines[index].Speaker == SelectedCharacter, -1);
        if (next < 0) next = Lines.FindIndex(line => line.Speaker == SelectedCharacter);
        if (next >= 0) CurrentLineIndex = next;
        await StartCurrentCueAsync();
    }

    private async Task RestartRunnerAsync()
    {
        CurrentLineIndex = FocusMode && FocusPlan is { Count: > 0 } plan ? plan[0] : 0;
        _peekedThisRun.Clear();
        RevealedLines.Clear();
        await StartCurrentCueAsync();
    }

    private async Task HandleRunnerKeyDownAsync(KeyboardEventArgs args)
    {
        if (args.Key is " " or "Spacebar" or "ArrowRight") await AdvanceCueAsync();
        else if (args.Key == "ArrowLeft") await PreviousCueAsync();
        else if (IsPro && args.Key is "l" or "L") await ToggleDifficultAsync(CurrentLineIndex);
    }

    private async Task ToggleSpeechAsync()
    {
        if (AutoRunEnabled)
        {
            await StopAutoRunAsync();
            AutoRunStatus = "";
            TtsEnabled = false;
            return;
        }
        TtsEnabled = !TtsEnabled;
        await StartCurrentCueAsync();
    }

    private async Task ToggleAutoRunAsync()
    {
        if (AutoRunEnabled)
        {
            await StopAutoRunAsync();
            AutoRunStatus = IsPro ? "Automatisch doorspelen gestopt." : "";
            return;
        }
        if (Lines.Count == 0) return;
        if (_module is null)
        {
            AutoRunStatus = "Even geduld, de spraak wordt nog geladen. Probeer het zo opnieuw.";
            return;
        }
        var support = await _module.InvokeAsync<string>("automationSupport");
        if (!string.IsNullOrEmpty(support))
        {
            AutoRunStatus = support;
            return;
        }
        _selfReference ??= DotNetObjectReference.Create(this);
        AutoRunEnabled = true;
        TtsEnabled = true;
        await StartCurrentCueAsync();
    }

    private static string CleanText(string text) => Regex.Replace(text, @"\([^)]*\)", "").Trim();

    private async Task StartCurrentCueAsync()
    {
        var generation = ++_cueGeneration;
        if (_module is null) return;
        await _module.InvokeVoidAsync("stopListening");
        if (generation != _cueGeneration) return;
        await _module.InvokeVoidAsync("stopSpeech");
        if (generation != _cueGeneration) return;
        _previewGeneration++;
        PreviewKey = null;
        if (_projects is not null) await _projects.InvokeVoidAsync("stopPlayback");
        if (generation != _cueGeneration || ActiveTab != "runner" || Lines.Count == 0) return;

        var line = Lines[CurrentLineIndex];
        var cleanText = CleanText(line.Text);
        var mine = line.Speaker == SelectedCharacter;
        var recorded = HasRecording(CurrentLineIndex) && ProjectsReady;
        if (!AutoRunEnabled && (mine || !TtsEnabled)) return;
        if (!recorded && string.IsNullOrWhiteSpace(cleanText))
        {
            AutoRunStatus = "Deze zin heeft geen gesproken tekst. Ga handmatig naar de volgende.";
            return;
        }

        if (AutoRunEnabled && mine)
        {
            AutoRunStatus = "Ik luister… zeg je zin. Je kunt ook zelf op Volgende drukken.";
            await _module.InvokeVoidAsync("startListening", cleanText, _selfReference, generation);
            return;
        }

        if (recorded && _projects is not null)
        {
            if (AutoRunEnabled) AutoRunStatus = $"{line.Speaker} praat (jouw opname)…";
            var playError = await _projects.InvokeAsync<string?>("playRecording", ActiveProjectId, LineKeyAt(CurrentLineIndex), AutoRunEnabled ? _selfReference : null, generation, SpeechRate);
            if (generation != _cueGeneration || string.IsNullOrEmpty(playError)) return;
            if (string.IsNullOrWhiteSpace(cleanText))
            {
                if (AutoRunEnabled) await StopAutoRunAsync();
                AutoRunStatus = playError;
                return;
            }
            AutoRunStatus = $"{playError} De computerstem leest de zin nu voor.";
        }
        else if (AutoRunEnabled) AutoRunStatus = $"{line.Speaker} praat…";
        var error = await _module.InvokeAsync<string?>("speak", cleanText, GetVoiceGender(line.Speaker), AutoRunEnabled ? _selfReference : null, generation, GetCharacterVoice(line.Speaker), SpeechRate);
        if (generation != _cueGeneration || string.IsNullOrEmpty(error)) return;
        if (AutoRunEnabled) await StopAutoRunAsync();
        AutoRunStatus = error;
    }

    [JSInvokable]
    public async Task OnAutoCueEvent(int generation, string eventName, string? detail)
    {
        if (!AutoRunEnabled || ActiveTab != "runner" || generation != _cueGeneration) return;
        if (eventName == "error")
        {
            await StopAutoRunAsync();
            AutoRunStatus = detail ?? "Automatisch doorspelen is gestopt door een spraakfout.";
        }
        else if (eventName == "complete")
        {
            if (IsLastInRun)
            {
                await StopAutoRunAsync();
                AutoRunStatus = FocusMode ? "Klaar! Je hebt al je lastige regels doorlopen." : "Klaar! Je bent aan het einde van de scène.";
            }
            else
            {
                CurrentLineIndex = FocusMode ? PracticeTools.NextInPlan(FocusPlan, CurrentLineIndex) : CurrentLineIndex + 1;
                await StartCurrentCueAsync();
            }
        }
        await InvokeAsync(StateHasChanged);
    }

    private async Task StopAutoRunAsync()
    {
        AutoRunEnabled = false;
        var generation = ++_cueGeneration;
        if (_module is not null)
        {
            await _module.InvokeVoidAsync("stopListening");
            if (generation == _cueGeneration) await _module.InvokeVoidAsync("stopSpeech");
        }
        if (generation != _cueGeneration) return;
        _previewGeneration++;
        PreviewKey = null;
        if (_projects is not null) await _projects.InvokeVoidAsync("stopPlayback");
    }

    public async ValueTask DisposeAsync()
    {
        if (_module is not null)
        {
            try
            {
                await StopAutoRunAsync();
                await _module.InvokeVoidAsync("unwatchVoices");
                await _module.DisposeAsync();
            }
            catch (JSDisconnectedException)
            {
                // The browser has already disconnected and released its microphone.
            }
        }
        await DisposeProjectsAsync();
        _selfReference?.Dispose();
    }

    public sealed record BrowserVoice(string Id, string Name, string Language);
    public sealed record BrowserVoiceInfo(bool Supported, BrowserVoice[] Voices);
    public sealed record VoiceStorageResult(Dictionary<string, string> Voices, string Message);
}
