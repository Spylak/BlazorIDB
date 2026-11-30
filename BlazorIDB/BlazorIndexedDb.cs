using Microsoft.JSInterop;

namespace BlazorIDB;

public class BlazorIndexedDb
{
    private readonly IndexedDbModule _module;

    public BlazorIndexedDb(IJSRuntime jsRuntime)
    {
        _module = IndexedDbModule.For(jsRuntime);
    }

    /// <summary>Deletes every entity in every table.</summary>
    public async Task<ResponseIDB> ClearStoreAsync()
    {
        try
        {
            await _module.InvokeVoidAsync("clearStore");
            return new ResponseIDB(true);
        }
        catch (Exception ex)
        {
            return new ResponseIDB(false, ex.Message, ErrorCode.ExceptionError);
        }
    }

    /// <summary>Returns the names of all tables that contain at least one entity.</summary>
    public async Task<ResponseIDB<List<string>>> GetKeysAsync()
    {
        try
        {
            var keys = await _module.InvokeAsync<List<string>>("getTables");
            return new ResponseIDB<List<string>>(keys, true);
        }
        catch (Exception ex)
        {
            return new ResponseIDB<List<string>>(null, false, ex.Message, ErrorCode.ExceptionError);
        }
    }

    public async Task<ResponseIDB> DropTable(string? tableName)
    {
        try
        {
            if (tableName is null)
                return new ResponseIDB(false, "Table name doesn't exist.", ErrorCode.TableNameDoesNotExist);

            await _module.InvokeVoidAsync("dropTable", tableName);
            return new ResponseIDB(true);
        }
        catch (Exception ex)
        {
            return new ResponseIDB(false, ex.Message, ErrorCode.ExceptionError);
        }
    }
}
