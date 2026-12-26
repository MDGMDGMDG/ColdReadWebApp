namespace ColdReadWebApp.Services;

public sealed record ProjectSummary(string Id, string Name, double UpdatedAt);

public sealed record ProjectData(string Id, string Name, string Script, string Character);

/// <summary>Result of a project operation in browser storage. Null collections mean "unchanged".</summary>
public sealed record ProjectState(bool Ok, string Message, ProjectSummary[]? Projects, ProjectData? Active, string[]? RecordedKeys);

public sealed record RecordingStartResult(bool Started, string Message);
