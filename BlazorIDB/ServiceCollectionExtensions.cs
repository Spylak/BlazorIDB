using System.Diagnostics.CodeAnalysis;
using Microsoft.Extensions.DependencyInjection;

namespace BlazorIDB;

public static class ServiceCollectionExtensions
{
    /// <summary>
    /// Registers the database as a singleton. Fine for Blazor WebAssembly; for Blazor Server or
    /// interactive server render modes use the overload with <see cref="ServiceLifetime.Scoped"/>.
    /// </summary>
    public static void AddBlazorIDB<[DynamicallyAccessedMembers(DynamicallyAccessedMemberTypes.PublicConstructors)] T>(
        this IServiceCollection serviceCollection) where T : BlazorIndexedDb
    {
        serviceCollection.AddSingleton<T>();
    }

    /// <summary>
    /// Registers the database with the given lifetime. Use <see cref="ServiceLifetime.Scoped"/> when
    /// running on Blazor Server, where each circuit has its own <c>IJSRuntime</c>.
    /// </summary>
    public static IServiceCollection AddBlazorIDB<[DynamicallyAccessedMembers(DynamicallyAccessedMemberTypes.PublicConstructors)] T>(
        this IServiceCollection serviceCollection, ServiceLifetime lifetime) where T : BlazorIndexedDb
    {
        serviceCollection.Add(new ServiceDescriptor(typeof(T), typeof(T), lifetime));
        return serviceCollection;
    }
}
