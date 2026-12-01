namespace BlazorIDB;

/// <summary>How entities are laid out in IndexedDB.</summary>
public enum StorageMode
{
    /// <summary>
    /// The 4.x format (default): each table is one array stored under the table name in the
    /// "keyval-store" database. Compatible with data written by 4.x. Every operation reads and
    /// rewrites the whole table inside IndexedDB, duplicate Ids are allowed and an update moves
    /// the entity to the end of the table.
    /// </summary>
    Legacy = 0,

    /// <summary>
    /// Each entity is its own record in the "blazor-idb" database. Much faster for single-entity
    /// operations on large tables, Ids are unique (adding an existing Id fails with
    /// <see cref="ErrorCode.DuplicateId"/>) and an update keeps the entity's position.
    /// The first time it runs, existing <see cref="Legacy"/> data is moved into it; that move is
    /// one-way, so switching back to <see cref="Legacy"/> afterwards shows empty tables.
    /// </summary>
    PerEntity = 1,
}
