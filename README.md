# BlazorIDB

A small IndexedDB wrapper for Blazor applications. It is designed to be used similar to Entity Framework Database.
Targets .NET 8 and works in any .NET 8+ Blazor app (WebAssembly, Server, Hybrid).
You can have a look at it [here](https://spylak.github.io/BlazorIDB/).
## What's new in 5.0

5.0 is a drop-in upgrade: the C# API is unchanged from 4.x (checked with package validation) and,
by default, data stays in the 4.x format.

### Fixes and improvements (all apps)
- Only the affected entities cross the JS interop boundary, and the read-modify-write happens inside one
  IndexedDB transaction: single-entity operations are 12-17x faster on a 2,000-entity table, and concurrent
  writes can no longer overwrite each other.
- A failed write (e.g. storage quota exceeded) is reported as a failure instead of success.
- `AddRangeAsync` with a plain `IEnumerable<T>` (e.g. a LINQ query) no longer fails with "Nothing to add".
- `int`/`long` and `Guid` Ids work too; empty string and `Guid` Ids get a new Guid on add.
- Targets .NET 8 and is trimming-safe.

### Opt-in: per-entity storage
Stores each entity as its own IndexedDB record instead of one array per table:

```c#
builder.Services.AddBlazorIDB<IndexedDb>(options => options.StorageMode = StorageMode.PerEntity);
```

- Single-entity operations no longer depend on table size (30-50x faster than 4.x on a 2,000-entity table).
  Loading or inserting a whole table at once is somewhat slower (tens of milliseconds on 2,000 entities).
- Ids are unique: adding an existing Id fails with `ErrorCode.DuplicateId` (the default storage allows duplicates).
- `UpdateAsync` keeps an entity in its position (the default storage moves it to the end).
- `GetKeysAsync` lists tables that contain entities; a table whose entities were all removed behaves like one
  that never existed.
- Existing 4.x-format data is moved into the new storage automatically the first time it runs, keeping its order.
  **This is one-way:** switching back to the default storage, or downgrading to 4.x, afterwards shows empty tables.
- One storage mode applies to the whole app.

### Create an entity Class

```c#
//A property called Id is needed (string recommended; int, long and Guid also work)
public class MyEntity
{
    public string Id {get; set;}
    public string Property {get; set;}
    public int Property2 {get; set;}
    public List<int> Property3 {get; set;}
    public InnerClass InnerProperty {get; set;}

    public class InnerClass
    {
        public string Property {get; set;}
    }
}

```

### Create Database Class

```c#
using BlazorIDB;

public class IndexedDb : BlazorIndexedDb
{
    public IndexedDbTable<MyEntity> Entity;
    public IndexedDb(IJSRuntime jsRuntime) : base(jsRuntime)
    {
        //for each entity you have to provide different key, in this case we provide <<myentity>> as key
        Entity = new IndexedDbTable<MyEntity>(jsRuntime , "myentity");
    }
}
```

### Add Database Class to Services in Program.cs

```c#
builder.Services.AddBlazorIDB<IndexedDb>();

or
    
builder.Services.AddSingleton<IndexedDb>();

// With options (storage mode, lifetime). On Blazor Server / interactive server render mode
// IJSRuntime is per circuit, so register the database as scoped:
builder.Services.AddBlazorIDB<IndexedDb>(options =>
{
    options.StorageMode = StorageMode.PerEntity; // opt-in, default is StorageMode.Legacy
    options.ServiceLifetime = ServiceLifetime.Scoped;
});
```

### Inject the database class to any Blazor page you want to use it

```c#
@inject IndexedDb _indexedDb
```

### Use it as follows

```c#
//Get all
var allEntities = await _indexedDb.Entity.GetAllAsync();

//GetById, the id used is a string
var getEntity = await _indexedDb.Entity.GetByIdAsync(id);

//When adding either single entity or many they generate a new Guid that is then saved as string.
//AddAsync
var entity=new MyEntity()
{
    Props...
}
await _indexedDb.Entity.AddAsync(entity);
//AddRangeAsync
var entityList = new List<MyEntity>()
{
    new MyEntity()
        {
            Props...
        },
    new MyEntity()
        {
            Props...
        }
}
await _indexedDb.Entity.AddRangeAsync(entityList);

//UpdateAsync
entity.Prop = SomethingNew;
await _indexedDb.Entity.UpdateAsync(entity);

//UpdateRangeAsync
entityList.FirstOrDefault().Prop = SomethingNew;
await _indexedDb.Entity.UpdateRangeAsync(entityList);

//RemoveAsync
await _indexedDb.Entity.RemoveAsync(entity);

//RemoveRangeAsync
await _indexedDb.Entity.RemoveRangeAsync(entityList);

//DropTableAsync, this deletes the key provided to the entity and its values
await _indexedDb.Entity.DropTableAsync();
```
