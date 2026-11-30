using System.Diagnostics.CodeAnalysis;
using Microsoft.JSInterop;

namespace BlazorIDB
{
    public class IndexedDbTable<[DynamicallyAccessedMembers(IndexedDbModule.JsonSerialized)] T> : IndexedDbFunctions<T> where T : class
    {
        public IndexedDbTable(IJSRuntime jsRuntime, string TableName) : base(jsRuntime, TableName)
        {
        }
    }
}
