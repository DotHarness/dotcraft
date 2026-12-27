namespace DotCraft.Agents;

public enum ProviderConnectionStatus
{
    Connected,
    Unavailable,
    Unauthorized
}

public interface IProviderConnectionLifecycle
{
    ProviderConnectionStatus? Status { get; }

    Task InitializeAsync(CancellationToken cancellationToken);

    Task ApplyAsync(CancellationToken cancellationToken);
}
