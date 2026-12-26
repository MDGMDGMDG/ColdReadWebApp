using ColdReadWebApp.Services;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace ColdReadWebApp.Components.Pages;

// Local projects and self-recorded partner lines, stored in the browser's IndexedDB by voice-recordings.js.
public partial class Home
{
    private IJSObjectReference? _projects;
    private ProjectSummary[] Projects = [];
    private string ActiveProjectId = "";
    private string ProjectName = "";
    private string ProjectStatus = "";
    private bool ProjectStatusIsError;
    private bool _saveFailed;
    private bool _projectStorageAvailable;
    private bool _projectBusy;
    private bool _applyingProject;
    private string RecordingSupport = "";
    private readonly HashSet<string> RecordedKeys = new(StringComparer.Ordinal);
    private string? RecordingKey;
    private int _recordingAttempt;
    private bool RecordingStarting;
    private bool RecordingStopping;
    private string RecordingStatus = "";
    private bool RecordingStatusIsError;
    private string? PreviewKey;
    private int _previewGeneration;

    private bool ProjectsReady => _projects is not null && _projectStorageAvailable && !string.IsNullOrEmpty(ActiveProjectId);
    private bool CanRecord => ProjectsReady && string.IsNullOrEmpty(RecordingSupport);
    private string RecordingDisabledReason => !ProjectsReady
        ? (_projects is null && string.IsNullOrEmpty(ProjectStatus) ? "Projecten worden nog geladen…" : "Opnames kunnen in deze browser niet worden bewaard.")
        : RecordingSupport;
    private bool RecordingBusy => RecordingKey is not null || _projectBusy;
    private string RecordingSpeaker => RecordingKey is null ? "" : Lines.FirstOrDefault(line => KeyOf(line) == RecordingKey)?.Speaker ?? "";
    private int PartnerLineCount => Enumerable.Range(0, Lines.Count).Count(index => !IsMine(index));
    private int RecordedPartnerCount => Enumerable.Range(0, Lines.Count).Count(HasRecording);
    private int OrphanCount
    {
        get
        {
            if (RecordedKeys.Count == 0) return 0;
            var current = Lines.Select(KeyOf).ToHashSet(StringComparer.Ordinal);
            return RecordedKeys.Count(key => !current.Contains(key));
        }
    }

    private static string KeyOf(ScriptLine line) => PracticeTools.LineKey(line.Speaker, line.Text);

    private string LineKeyAt(int index) => KeyOf(Lines[index]);

    private bool HasRecording(int index) => index >= 0 && index < Lines.Count && !IsMine(index) && RecordedKeys.Contains(LineKeyAt(index));

    private bool IsRecordingLine(int index) => RecordingKey is not null && index >= 0 && index < Lines.Count && RecordingKey == LineKeyAt(index);

    private bool IsPreviewing(int index) => PreviewKey is not null && index >= 0 && index < Lines.Count && PreviewKey == LineKeyAt(index);

    private async Task InitializeProjectsAsync()
    {
        try
        {
            _projects = await JS.InvokeAsync<IJSObjectReference>("import", "./voice-recordings.js");
            RecordingSupport = await _projects.InvokeAsync<string>("recordingSupport");
            var state = await _projects.InvokeAsync<ProjectState>("openProjects", ScriptText, SelectedCharacter);
            _projectStorageAvailable = state.Ok;
            ApplyProjectState(state);
        }
        catch (JSException error)
        {
            Logger.LogWarning(error, "Lokale projecten konden niet worden geladen");
            _projectStorageAvailable = false;
            SetProjectStatus("Projecten en opnames konden niet worden geladen. Je kunt wel gewoon oefenen, maar wijzigingen worden niet bewaard.", true);
        }
    }

    private void ApplyProjectState(ProjectState state)
    {
        if (state.Projects is not null) Projects = state.Projects;
        if (!state.Ok)
        {
            if (!string.IsNullOrEmpty(state.Message)) SetProjectStatus(state.Message, true);
            return;
        }
        if (state.Active is { } active)
        {
            ActiveProjectId = active.Id;
            ProjectName = active.Name;
            ScriptText = active.Script;
            SelectedCharacter = active.Character;
            ImportMessage = "";
            _applyingProject = true;
            try
            {
                ParseScript();
            }
            finally
            {
                _applyingProject = false;
            }
        }
        if (state.RecordedKeys is not null)
        {
            RecordedKeys.Clear();
            RecordedKeys.UnionWith(state.RecordedKeys);
        }
        _saveFailed = false;
        SetProjectStatus(state.Message, false);
    }

    private void SetProjectStatus(string message, bool isError)
    {
        ProjectStatus = message;
        ProjectStatusIsError = isError && !string.IsNullOrEmpty(message);
    }

    private void SetRecordingStatus(string message, bool isError)
    {
        RecordingStatus = message;
        RecordingStatusIsError = isError && !string.IsNullOrEmpty(message);
    }

    // Saves immediately; IndexedDB applies the writes in the order they were started.
    private void QueueProjectSave()
    {
        if (_applyingProject || !ProjectsReady) return;
        _ = SaveProjectAsync();
    }

    private async Task SaveProjectAsync()
    {
        if (_projects is null || !ProjectsReady) return;
        var data = new ProjectData(ActiveProjectId, ProjectName, ScriptText, SelectedCharacter);
        try
        {
            var error = await _projects.InvokeAsync<string>("saveProject", data);
            if (!string.IsNullOrEmpty(error))
            {
                _saveFailed = true;
                SetProjectStatus(error, true);
                await InvokeAsync(StateHasChanged);
            }
            else if (_saveFailed)
            {
                _saveFailed = false;
                SetProjectStatus("Je wijzigingen zijn weer bewaard.", false);
                await InvokeAsync(StateHasChanged);
            }
        }
        catch (JSDisconnectedException)
        {
        }
        catch (Exception error) when (error is JSException or ObjectDisposedException)
        {
            Logger.LogWarning(error, "Project kon niet worden bewaard");
        }
    }

    private async Task RunProjectActionAsync(Func<IJSObjectReference, Task<ProjectState>> action)
    {
        if (_projects is null || !_projectStorageAvailable || _projectBusy) return;
        _projectBusy = true;
        try
        {
            await LeaveRecordingAsync();
            ApplyProjectState(await action(_projects));
        }
        catch (JSException error)
        {
            Logger.LogWarning(error, "Projectactie mislukt");
            SetProjectStatus("Er ging iets mis met de lokale opslag. Probeer het opnieuw.", true);
        }
        finally
        {
            _projectBusy = false;
        }
    }

    private Task SwitchProjectAsync(string id)
    {
        if (string.IsNullOrEmpty(id) || id == ActiveProjectId) return Task.CompletedTask;
        return RunProjectActionAsync(async projects =>
        {
            await SaveProjectAsync();
            return await projects.InvokeAsync<ProjectState>("loadProject", id);
        });
    }

    private Task CreateProjectAsync() => RunProjectActionAsync(async projects =>
    {
        await SaveProjectAsync();
        return await projects.InvokeAsync<ProjectState>("createProject", $"Project {Projects.Length + 1}", "", "");
    });

    private async Task RenameProjectAsync(string name)
    {
        var cleaned = string.Join(' ', name.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (cleaned.Length > 80) cleaned = cleaned[..80].Trim();
        if (cleaned.Length == 0 || cleaned == ProjectName || !ProjectsReady) return;
        ProjectName = cleaned;
        Projects = Projects
            .Select(project => project.Id == ActiveProjectId ? project with { Name = cleaned } : project)
            .OrderBy(project => project.Name, StringComparer.OrdinalIgnoreCase)
            .ToArray();
        await SaveProjectAsync();
    }

    private async Task DeleteProjectAsync()
    {
        if (!ProjectsReady || _projectBusy) return;
        var recordings = RecordedKeys.Count == 1 ? "de opname" : $"alle {RecordedKeys.Count} opnames";
        var question = RecordedKeys.Count == 0
            ? $"Project “{ProjectName}” verwijderen? Dit kan niet ongedaan worden gemaakt."
            : $"Project “{ProjectName}” en {recordings} verwijderen? Dit kan niet ongedaan worden gemaakt.";
        if (!await JS.InvokeAsync<bool>("confirm", question)) return;
        var id = ActiveProjectId;
        await RunProjectActionAsync(async projects => await projects.InvokeAsync<ProjectState>("deleteProject", id));
    }

    private async Task ExportProjectAsync()
    {
        if (_projects is null || !ProjectsReady || _projectBusy) return;
        _projectBusy = true;
        SetProjectStatus("Project wordt ingepakt…", false);
        try
        {
            await SaveProjectAsync();
            var error = await _projects.InvokeAsync<string>("exportProject", ActiveProjectId);
            SetProjectStatus(string.IsNullOrEmpty(error) ? "Project geëxporteerd als ZIP-bestand. Bewaar het op een veilige plek of open het in een andere browser met Importeren." : error, !string.IsNullOrEmpty(error));
        }
        catch (JSException error)
        {
            Logger.LogWarning(error, "Project kon niet worden geëxporteerd");
            SetProjectStatus("Het project kon niet worden geëxporteerd.", true);
        }
        finally
        {
            _projectBusy = false;
        }
    }

    private Task ImportProjectAsync(ElementReference input) => RunProjectActionAsync(async projects =>
    {
        SetProjectStatus("Project wordt geïmporteerd…", false);
        StateHasChanged();
        await SaveProjectAsync();
        var state = await projects.InvokeAsync<ProjectState>("importProject", input);
        if (!state.Ok && string.IsNullOrEmpty(state.Message)) SetProjectStatus("", false);
        return state;
    });

    private async Task CleanupOrphansAsync()
    {
        var count = OrphanCount;
        if (_projects is null || !ProjectsReady || _projectBusy || count == 0) return;
        var question = count == 1
            ? "1 opname hoort bij een zin die niet meer in het script staat. Verwijderen?"
            : $"{count} opnames horen bij zinnen die niet meer in het script staan. Verwijderen?";
        if (!await JS.InvokeAsync<bool>("confirm", question)) return;
        var keep = Lines.Select(KeyOf).Distinct(StringComparer.Ordinal).ToArray();
        var id = ActiveProjectId;
        await RunProjectActionAsync(async projects => await projects.InvokeAsync<ProjectState>("deleteRecordingsExcept", id, keep));
    }

    private async Task StartRecordingAsync(int index)
    {
        if (_projects is null || !CanRecord || RecordingKey is not null || _projectBusy || index < 0 || index >= Lines.Count || IsMine(index)) return;
        await StopAutoRunAsync();
        await StopPreviewAsync();
        if (_module is not null) await _module.InvokeVoidAsync("stopSpeech");
        var line = Lines[index];
        var key = KeyOf(line);
        var attempt = ++_recordingAttempt;
        RecordingKey = key;
        RecordingStarting = true;
        RecordingStopping = false;
        SetRecordingStatus("Microfoon wordt gestart… geef zo nodig toestemming in je browser.", false);
        _selfReference ??= DotNetObjectReference.Create(this);
        try
        {
            var result = await _projects.InvokeAsync<RecordingStartResult>("startRecording", ActiveProjectId, key, line.Speaker, line.Text, _selfReference);
            if (attempt != _recordingAttempt) return;
            RecordingStarting = false;
            if (result.Started)
            {
                SetRecordingStatus($"● Opname loopt voor {line.Speaker}. Spreek de zin in en klik op Stop (max. 60 seconden).", false);
            }
            else
            {
                RecordingKey = null;
                SetRecordingStatus(result.Message, true);
            }
        }
        catch (JSException error)
        {
            Logger.LogWarning(error, "Opname kon niet starten");
            if (attempt != _recordingAttempt) return;
            RecordingKey = null;
            RecordingStarting = false;
            SetRecordingStatus("Opnemen kon niet starten.", true);
        }
    }

    private async Task StopRecordingAsync()
    {
        if (_projects is null || RecordingKey is null || RecordingStarting || RecordingStopping) return;
        RecordingStopping = true;
        SetRecordingStatus("Opname wordt bewaard…", false);
        if (!await _projects.InvokeAsync<bool>("stopRecording"))
        {
            RecordingKey = null;
            RecordingStopping = false;
            SetRecordingStatus("", false);
        }
    }

    private async Task CancelRecordingAsync()
    {
        _recordingAttempt++;
        if (RecordingKey is null) return;
        RecordingKey = null;
        RecordingStarting = false;
        RecordingStopping = false;
        SetRecordingStatus("", false);
        if (_projects is not null) await _projects.InvokeVoidAsync("cancelRecording");
    }

    private async Task LeaveRecordingAsync()
    {
        await CancelRecordingAsync();
        await StopPreviewAsync();
    }

    [JSInvokable]
    public Task OnRecordingFinished(string projectId, string lineKey, bool saved, string message) => InvokeAsync(() =>
    {
        if (saved && projectId == ActiveProjectId) RecordedKeys.Add(lineKey);
        if (RecordingKey == lineKey)
        {
            RecordingKey = null;
            RecordingStarting = false;
            RecordingStopping = false;
        }
        SetRecordingStatus(message, !saved);
        StateHasChanged();
    });

    private async Task TogglePreviewAsync(int index)
    {
        if (_projects is null || !ProjectsReady || !HasRecording(index)) return;
        var key = LineKeyAt(index);
        if (PreviewKey == key)
        {
            await StopPreviewAsync();
            return;
        }
        await StopPreviewAsync();
        if (_module is not null) await _module.InvokeVoidAsync("stopSpeech");
        var generation = ++_previewGeneration;
        PreviewKey = key;
        _selfReference ??= DotNetObjectReference.Create(this);
        var error = await _projects.InvokeAsync<string?>("playRecording", ActiveProjectId, key, _selfReference, generation, 1, nameof(OnPreviewEvent));
        if (generation != _previewGeneration || string.IsNullOrEmpty(error)) return;
        PreviewKey = null;
        SetRecordingStatus(error, true);
    }

    private async Task StopPreviewAsync()
    {
        _previewGeneration++;
        if (PreviewKey is null) return;
        PreviewKey = null;
        if (_projects is not null) await _projects.InvokeVoidAsync("stopPlayback");
    }

    [JSInvokable]
    public Task OnPreviewEvent(int generation, string eventName, string? detail) => InvokeAsync(() =>
    {
        if (generation != _previewGeneration) return;
        PreviewKey = null;
        if (eventName == "error") SetRecordingStatus(detail ?? "Je opname kon niet worden afgespeeld.", true);
        StateHasChanged();
    });

    private async Task DeleteRecordingAsync(int index)
    {
        if (_projects is null || !ProjectsReady || !HasRecording(index)) return;
        var key = LineKeyAt(index);
        if (PreviewKey == key) await StopPreviewAsync();
        var error = await _projects.InvokeAsync<string>("deleteRecording", ActiveProjectId, key);
        if (string.IsNullOrEmpty(error))
        {
            RecordedKeys.Remove(key);
            SetRecordingStatus($"Opname van {Lines[index].Speaker} verwijderd. Deze zin wordt weer door de computer voorgelezen.", false);
        }
        else SetRecordingStatus(error, true);
    }

    private async Task DisposeProjectsAsync()
    {
        if (_projects is null) return;
        try
        {
            await _projects.InvokeVoidAsync("cancelRecording");
            await _projects.InvokeVoidAsync("stopPlayback");
            await _projects.DisposeAsync();
        }
        catch (JSDisconnectedException)
        {
        }
    }
}
