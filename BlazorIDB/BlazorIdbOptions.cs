using Microsoft.Extensions.DependencyInjection;

namespace BlazorIDB;

/// <summary>Options for <see cref="ServiceCollectionExtensions.AddBlazorIDB{T}(IServiceCollection, Action{BlazorIdbOptions})"/>.</summary>
public sealed class BlazorIdbOptions
{
    /// <summary>Storage layout. Defaults to <see cref="StorageMode.Legacy"/> (the 4.x format).</summary>
    public StorageMode StorageMode { get; set; } = StorageMode.Legacy;

    /// <summary>
    /// Lifetime of the database service. Defaults to <see cref="ServiceLifetime.Singleton"/>, which suits
    /// Blazor WebAssembly. Use <see cref="ServiceLifetime.Scoped"/> on Blazor Server, where each circuit
    /// has its own <c>IJSRuntime</c>.
    /// </summary>
    public ServiceLifetime ServiceLifetime { get; set; } = ServiceLifetime.Singleton;
}
