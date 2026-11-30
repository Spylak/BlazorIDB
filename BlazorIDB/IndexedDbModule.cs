using System.Diagnostics.CodeAnalysis;
using System.Runtime.CompilerServices;
using Microsoft.JSInterop;

namespace BlazorIDB;

/// <summary>
/// Loads the JavaScript module once per <see cref="IJSRuntime"/> (once per app in WebAssembly,
/// once per circuit in Server) and shares it between the database and all of its tables.
/// </summary>
internal sealed class IndexedDbModule
{
    private static readonly ConditionalWeakTable<IJSRuntime, IndexedDbModule> Modules = new();

    private readonly IJSRuntime _jsRuntime;
    private Task<IJSObjectReference>? _module;

    private IndexedDbModule(IJSRuntime jsRuntime) => _jsRuntime = jsRuntime;

    public static IndexedDbModule For(IJSRuntime jsRuntime) =>
        Modules.GetValue(jsRuntime, static js => new IndexedDbModule(js));

    public async ValueTask<TValue> InvokeAsync<[DynamicallyAccessedMembers(JsonSerialized)] TValue>(
        string identifier, params object?[] args)
    {
        var module = await GetModuleAsync();
        return await module.InvokeAsync<TValue>(identifier, args);
    }

    public async ValueTask InvokeVoidAsync(string identifier, params object?[] args)
    {
        var module = await GetModuleAsync();
        await module.InvokeVoidAsync(identifier, args);
    }

    private async Task<IJSObjectReference> GetModuleAsync()
    {
        var import = _module ??= _jsRuntime
            .InvokeAsync<IJSObjectReference>("import", Constants.ImportPath)
            .AsTask();
        try
        {
            return await import;
        }
        catch
        {
            // Don't cache a failed import (e.g. called during prerendering); retry next time.
            if (ReferenceEquals(_module, import))
                _module = null;
            throw;
        }
    }

    internal const DynamicallyAccessedMemberTypes JsonSerialized =
        DynamicallyAccessedMemberTypes.PublicConstructors |
        DynamicallyAccessedMemberTypes.PublicFields |
        DynamicallyAccessedMemberTypes.PublicProperties;
}
