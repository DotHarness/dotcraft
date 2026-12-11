using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace DotCraft.Agents;

public static class GoogleModelProviderServiceCollectionExtensions
{
    public static IServiceCollection AddGoogleModelProvider(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.TryAddEnumerable(ServiceDescriptor.Singleton<IModelProvider, GoogleClientProvider>());
        services.TryAddSingleton(sp => sp.GetServices<IModelProvider>().OfType<GoogleClientProvider>().Single());
        return services;
    }
}
