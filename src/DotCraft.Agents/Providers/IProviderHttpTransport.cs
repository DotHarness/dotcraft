namespace DotCraft.Agents;

/// <summary>Replaces network access while preserving provider-native request and response processing.</summary>
public interface IProviderHttpTransport
{
    /// <summary>Whether only providers supplied by a model service use this transport.</summary>
    bool RemoteOnly => false;

    HttpClient CreateClient(string providerId, Uri providerEndpoint);
}
