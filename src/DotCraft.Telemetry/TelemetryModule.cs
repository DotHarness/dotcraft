using DotCraft.Configuration;
using DotCraft.Core.Telemetry;
using DotCraft.Modules;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace DotCraft.Telemetry;

[DotCraftModule("telemetry", Description = "OpenTelemetry export of DotCraft runtime telemetry")]
public sealed partial class TelemetryModule : ModuleBase
{
    public override bool IsEnabled(AppConfig config) =>
        TelemetryServiceRegistration.HasExporters(config.GetSection<TelemetryConfig>(TelemetryConfig.SectionKey));

    public override IReadOnlyList<string> ValidateConfig(AppConfig config) =>
        config.GetSection<TelemetryConfig>(TelemetryConfig.SectionKey).Validate() is { } error ? [error] : [];

    public override void ConfigureServices(IServiceCollection services, ModuleContext context) =>
        services.AddDotCraftTelemetry(context.Config);
}

public static class TelemetryServiceRegistration
{
    /// <summary>Registers export using the host's trusted configuration. Pass the host's generated descriptors to <see cref="AppConfig.LoadWithGlobalFallback(string, string, IConfigDescriptorRegistry)"/> for a layered load.</summary>
    /// <remarks>For live content settings and user-layer enforcement in <see cref="ConfigurationService"/>, register a host-generated <see cref="IConfigDescriptorRegistry"/> that includes the telemetry section.</remarks>
    public static IServiceCollection AddDotCraftTelemetry(this IServiceCollection services, AppConfig config)
    {
        var settings = config.GetSection<TelemetryConfig>(TelemetryConfig.SectionKey);
        if (!HasExporters(settings))
            return services;

        if (settings.Validate() is { } error)
            throw new ArgumentException(error, nameof(config));

        services.TryAddSingleton<ITelemetryEventSink>(_ => new OpenTelemetryEventSink(settings));
        return services;
    }

    internal static bool HasExporters(TelemetryConfig config) =>
        config.Exporter is not null || config.TraceExporter is not null || config.MetricsExporter is not null;
}
