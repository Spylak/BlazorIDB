using System.Diagnostics.CodeAnalysis;

namespace BlazorIDB;

/// <summary>Result of a single-entity lookup in JS. Status: 1 found, 0 not found, -1 no such table.</summary>
internal sealed class ItemLookup<[DynamicallyAccessedMembers(IndexedDbModule.JsonSerialized)] T> where T : class
{
    public int Status { get; set; }
    public T? Item { get; set; }
}
