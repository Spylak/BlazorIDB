# BlazorIDB

A small IndexedDB wrapper for Blazor applications. It is designed to be used similar to Entity Framework Database.
Targets .NET 8 and works in any .NET 8+ Blazor app (WebAssembly, Server, Hybrid).
You can have a look at it [here](https://spylak.github.io/BlazorIDB/).
## What's new in 5.0

The C# API is unchanged from 4.x (checked with package validation), but storage was redesigned:

- **Each entity is stored as its own IndexedDB record** instead of the whole table living in one value.
  Reading, adding, updating or removing a single entity no longer loads and rewrites the whole table
  (40-50x faster on a 2,000-entity table). Loading or inserting an entire table at once is somewhat slower
  (tens of milliseconds on 2,000 entities).
- **Writes are atomic and safe to run concurrently.** A range operation either fully succeeds or writes nothing,
  and parallel calls no longer overwrite each other.
- **Existing 4.x data is migrated automatically** the first time 5.0 runs, keeping its order.
- `GetAllAsync` returns entities in insertion order; `UpdateAsync` now keeps an entity in its position.
- `AddAsync`/`AddRangeAsync` with an Id that already exists fail with `ErrorCode.DuplicateId`
  (4.x silently stored a second copy).
- Fixed: `AddRangeAsync` with a plain `IEnumerable<T>` (e.g. a LINQ query) always failed with "Nothing to add".
- Fixed: a failed write (e.g. storage quota exceeded) was reported as success.
- `int`/`long` and `Guid` Ids work too; empty string and `Guid` Ids get a new Guid on add.
- `GetKeysAsync` returns the names of tables that contain entities.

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

// Blazor Server / interactive server render mode: IJSRuntime is per circuit, so register it scoped
builder.Services.AddBlazorIDB<IndexedDb>(ServiceLifetime.Scoped);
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
