using System.Diagnostics.CodeAnalysis;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

namespace BlazorIDB;

public static class ServiceCollectionExtensions
{
    /// <summary>
    /// Registers the database as a singleton using <see cref="StorageMode.Legacy"/> storage (the 4.x format).
    /// </summary>
    public static void AddBlazorIDB<[DynamicallyAccessedMembers(DynamicallyAccessedMemberTypes.PublicConstructors)] T>(
        this IServiceCollection serviceCollection) where T : BlazorIndexedDb
    {
        serviceCollection.AddSingleton<T>();
    }

    /// <summary>
    /// Registers the database with the given options, e.g. to opt in to <see cref="StorageMode.PerEntity"/>
    /// storage or to use a scoped lifetime on Blazor Server. One storage mode applies to the whole app.
    /// </summary>
    public static IServiceCollection AddBlazorIDB<[DynamicallyAccessedMembers(DynamicallyAccessedMemberTypes.PublicConstructors)] T>(
        this IServiceCollection serviceCollection, Action<BlazorIdbOptions> configure) where T : BlazorIndexedDb
    {
        ArgumentNullException.ThrowIfNull(configure);
        var options = new BlazorIdbOptions();
        configure(options);
        var storageMode = options.StorageMode;

        serviceCollection.Add(new ServiceDescriptor(typeof(T), provider =>
        {
            // Tables are created inside T's constructor and share this module, so the mode must be set first.
            IndexedDbModule.For(provider.GetRequiredService<IJSRuntime>()).Configure(storageMode);
            return ActivatorUtilities.CreateInstance<T>(provider);
        }, options.ServiceLifetime));

        return serviceCollection;
    }
}
