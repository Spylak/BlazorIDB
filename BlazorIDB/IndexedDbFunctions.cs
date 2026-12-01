using System.Diagnostics.CodeAnalysis;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.JSInterop;

namespace BlazorIDB
{
    public class IndexedDbFunctions<[DynamicallyAccessedMembers(IndexedDbModule.JsonSerialized)] T> where T : class
    {
        private const string NoEntitiesInTable = "There are no entities in the table.";
        private const string MissingIdMessage = "Entity type has not Id property.";

        private static readonly PropertyInfo? IdProperty = typeof(T).GetProperty("Id");

        // Name of the Id property in the stored JSON (Blazor's interop serializer uses camelCase).
        private static readonly string IdField =
            IdProperty?.GetCustomAttribute<JsonPropertyNameAttribute>()?.Name ?? JsonNamingPolicy.CamelCase.ConvertName("Id");

        private readonly IndexedDbModule _module;
        private readonly string _tableName;

        public IndexedDbFunctions(IJSRuntime jsRuntime, string tableName)
        {
            _module = IndexedDbModule.For(jsRuntime);
            _tableName = tableName;
        }

        public Task<ResponseIDB> AddAsync(T? entity)
        {
            if (entity is null)
                return Fail("Nothing to add", ErrorCode.NullInput);

            return AddCoreAsync(new[] { entity });
        }

        public Task<ResponseIDB> AddRangeAsync(IEnumerable<T>? entitiesIn) =>
            Guard(() => AddRangeCoreAsync(entitiesIn?.ToList()));

        public Task<ResponseIDB> AddRangeAsync(ICollection<T>? entitiesIn) =>
            Guard(() => AddRangeCoreAsync(entitiesIn?.ToList()));

        public Task<ResponseIDB> UpdateAsync(T? entity)
        {
            if (entity is null)
                return Fail("Entity is null.", ErrorCode.NullInput);

            return Guard(async () =>
            {
                if (IdProperty is null)
                    return Failure(MissingIdMessage, ErrorCode.MissingIdProperty);

                if (!TryGetKey(entity, assignIfMissing: false, out var key))
                    return Failure("No entity to update in table.", ErrorCode.EntityNotFound);

                var found = await _module.InvokeAsync<int>("putItems", _tableName, IdField, new[] { key }, new[] { entity });

                return found switch
                {
                    < 0 => Failure(NoEntitiesInTable, ErrorCode.EntityNotFound),
                    0 => Failure("No entity to update in table.", ErrorCode.EntityNotFound),
                    _ => Success(),
                };
            });
        }

        public Task<ResponseIDB> UpdateRangeAsync(ICollection<T>? entitiesIn) =>
            Guard(() => UpdateRangeCoreAsync(entitiesIn?.ToList()));

        public Task<ResponseIDB> UpdateRangeAsync(IEnumerable<T>? entitiesIn) =>
            Guard(() => UpdateRangeCoreAsync(entitiesIn?.ToList()));

        public Task<ResponseIDB<IEnumerable<T>>> GetAllAsync() => Guard<IEnumerable<T>>(async () =>
        {
            var entities = await _module.InvokeAsync<List<T>?>("getAll", _tableName);

            // null = table does not exist (an existing but empty legacy table returns an empty list).
            if (entities is null)
                return new ResponseIDB<IEnumerable<T>>(null, false, NoEntitiesInTable, ErrorCode.EntityNotFound);

            return new ResponseIDB<IEnumerable<T>>(entities, true);
        });

        public Task<ResponseIDB<T>> GetByIdAsync(string? id)
        {
            if (id is null)
                return Task.FromResult(new ResponseIDB<T>(null, false, "Id is null", ErrorCode.NullInput));

            return Guard<T>(async () =>
            {
                var lookup = await _module.InvokeAsync<ItemLookup<T>>("getItem", _tableName, IdField, id);

                return lookup.Status switch
                {
                    < 0 => new ResponseIDB<T>(null, false, NoEntitiesInTable, ErrorCode.EntityNotFound),
                    > 0 when lookup.Item is not null => new ResponseIDB<T>(lookup.Item, true),
                    _ => new ResponseIDB<T>(null, false, "No entity with that id.", ErrorCode.EntityNotFound),
                };
            });
        }

        public Task<ResponseIDB> RemoveAsync(T? entity)
        {
            if (entity is null)
                return Fail("Entity is null", ErrorCode.NullInput);

            return Guard(async () =>
            {
                if (IdProperty is null)
                    return Failure(MissingIdMessage, ErrorCode.MissingIdProperty);

                if (!TryGetKey(entity, assignIfMissing: false, out var key))
                    return Failure("No entity to remove in table.", ErrorCode.EntityNotFound);

                var found = await _module.InvokeAsync<int>("deleteItems", _tableName, IdField, new[] { key });

                return found switch
                {
                    < 0 => Failure(NoEntitiesInTable, ErrorCode.EntityNotFound),
                    0 => Failure("No entity to remove in table.", ErrorCode.EntityNotFound),
                    _ => Success(),
                };
            });
        }

        public Task<ResponseIDB> RemoveRangeAsync(ICollection<T>? entitiesIn) =>
            Guard(() => RemoveRangeCoreAsync(entitiesIn?.ToList()));

        public Task<ResponseIDB> RemoveRangeAsync(IEnumerable<T>? entitiesIn) =>
            Guard(() => RemoveRangeCoreAsync(entitiesIn?.ToList()));

        public Task<ResponseIDB> DropTableAsync() => Guard(async () =>
        {
            await _module.InvokeVoidAsync("dropTable", _tableName);
            return Success();
        });

        private Task<ResponseIDB> AddRangeCoreAsync(List<T>? entities)
        {
            if (entities is null)
                return Fail("Entities are null", ErrorCode.NullInput);

            if (entities.Count == 0)
                return Fail("Nothing to add", ErrorCode.NullInput);

            return AddCoreAsync(entities);
        }

        private Task<ResponseIDB> AddCoreAsync(IReadOnlyList<T> entities) => Guard(async () =>
        {
            if (IdProperty is null)
                return Failure(MissingIdMessage, ErrorCode.MissingIdProperty);

            var keys = new object[entities.Count];
            for (var i = 0; i < entities.Count; i++)
            {
                if (entities[i] is null)
                    return Failure("Entities contain a null entry.", ErrorCode.NullInput);

                if (!TryGetKey(entities[i], assignIfMissing: true, out var key))
                    return Failure("Entity Id is null.", ErrorCode.NullInput);

                keys[i] = key;
            }

            var duplicate = await _module.InvokeAsync<string?>("addItems", _tableName, keys, entities);

            return duplicate is null
                ? Success()
                : Failure($"An entity with Id '{duplicate}' already exists in the table.", ErrorCode.DuplicateId);
        });

        private Task<ResponseIDB> UpdateRangeCoreAsync(List<T>? entities)
        {
            if (entities is null)
                return Fail("Entities are null.", ErrorCode.NullInput);

            if (entities.Count == 0)
                return Fail("Nothing to update.", ErrorCode.NullInput);

            return Guard(async () =>
            {
                if (IdProperty is null)
                    return Failure(MissingIdMessage, ErrorCode.MissingIdProperty);

                var keys = new List<object>(entities.Count);
                var matched = new List<T>(entities.Count);
                foreach (var entity in entities)
                {
                    if (entity is not null && TryGetKey(entity, assignIfMissing: false, out var key))
                    {
                        keys.Add(key);
                        matched.Add(entity);
                    }
                }

                var found = await _module.InvokeAsync<int>("putItems", _tableName, IdField, keys, matched);

                return found < 0 ? Failure(NoEntitiesInTable, ErrorCode.EntityNotFound) : Success();
            });
        }

        private Task<ResponseIDB> RemoveRangeCoreAsync(List<T>? entities)
        {
            if (entities is null)
                return Fail("Entities are null", ErrorCode.NullInput);

            if (entities.Count == 0)
                return Fail("Nothing to remove", ErrorCode.NullInput);

            return Guard(async () =>
            {
                if (IdProperty is null)
                    return Failure(MissingIdMessage, ErrorCode.MissingIdProperty);

                var keys = new List<object>(entities.Count);
                foreach (var entity in entities)
                {
                    if (entity is not null && TryGetKey(entity, assignIfMissing: false, out var key))
                        keys.Add(key);
                }

                var found = await _module.InvokeAsync<int>("deleteItems", _tableName, IdField, keys);

                return found < 0 ? Failure(NoEntitiesInTable, ErrorCode.EntityNotFound) : Success();
            });
        }

        /// <summary>
        /// Reads the entity's Id as an IndexedDB key. String and Guid Ids that are empty get a new
        /// Guid when <paramref name="assignIfMissing"/> is set; other Id types (int, long, ...) are
        /// used as they are.
        /// </summary>
        private static bool TryGetKey(T entity, bool assignIfMissing, [NotNullWhen(true)] out object? key)
        {
            var property = IdProperty!;
            var value = property.GetValue(entity);
            var type = Nullable.GetUnderlyingType(property.PropertyType) ?? property.PropertyType;

            if (type == typeof(string))
            {
                if (!string.IsNullOrWhiteSpace((string?)value))
                {
                    key = value!;
                    return true;
                }

                if (assignIfMissing)
                {
                    var id = Guid.NewGuid().ToString();
                    property.SetValue(entity, id);
                    key = id;
                    return true;
                }

                key = null;
                return false;
            }

            if (type == typeof(Guid))
            {
                if (value is Guid guid && guid != Guid.Empty)
                {
                    key = guid.ToString();
                    return true;
                }

                if (assignIfMissing)
                {
                    var id = Guid.NewGuid();
                    property.SetValue(entity, id);
                    key = id.ToString();
                    return true;
                }

                key = null;
                return false;
            }

            key = value;
            return key is not null;
        }

        private static ResponseIDB Success() => new(true);

        private static ResponseIDB Failure(string message, ErrorCode code) => new(false, message, code);

        private static Task<ResponseIDB> Fail(string message, ErrorCode code) => Task.FromResult(Failure(message, code));

        private static async Task<ResponseIDB> Guard(Func<Task<ResponseIDB>> action)
        {
            try
            {
                return await action();
            }
            catch (Exception ex)
            {
                return Failure(ex.Message, ErrorCode.ExceptionError);
            }
        }

        private static async Task<ResponseIDB<TData>> Guard<TData>(Func<Task<ResponseIDB<TData>>> action) where TData : class?
        {
            try
            {
                return await action();
            }
            catch (Exception ex)
            {
                return new ResponseIDB<TData>(default, false, ex.Message, ErrorCode.ExceptionError);
            }
        }
    }
}
