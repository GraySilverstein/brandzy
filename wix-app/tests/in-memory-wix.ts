import type { ElevatedDataClient } from "../src/lib/wix-server";

export function createInMemoryDataClient(): ElevatedDataClient & {
  dump: (col: string) => any[];
} {
  const store = new Map<string, any[]>();
  let seq = 1;

  function bucket(col: string): any[] {
    if (!store.has(col)) store.set(col, []);
    return store.get(col)!;
  }

  function makeQuery(col: string) {
    const filters: Array<(row: any) => boolean> = [];
    let limitN = 50;
    let sortField: string | null = null;
    let sortDir: "asc" | "desc" = "asc";

    const builder: any = {
      eq(field: string, value: unknown) {
        filters.push((row) => row[field] === value);
        return builder;
      },
      descending(field: string) {
        sortField = field;
        sortDir = "desc";
        return builder;
      },
      ascending(field: string) {
        sortField = field;
        sortDir = "asc";
        return builder;
      },
      limit(n: number) {
        limitN = n;
        return builder;
      },
      async find() {
        let rows = bucket(col).filter((r) => filters.every((f) => f(r)));
        if (sortField) {
          rows = [...rows].sort((a, b) => {
            const av = a[sortField!] ?? "";
            const bv = b[sortField!] ?? "";
            if (av === bv) return 0;
            return sortDir === "desc" ? (av > bv ? -1 : 1) : av < bv ? -1 : 1;
          });
        }
        return { items: rows.slice(0, limitN), totalCount: rows.length };
      },
      async count() {
        return bucket(col).filter((r) => filters.every((f) => f(r))).length;
      },
    };
    return builder;
  }

  return {
    query: ((col: string) => makeQuery(col)) as any,
    get: (async (col: string, id: string) => {
      return bucket(col).find((r) => r._id === id) || null;
    }) as any,
    insert: (async (col: string, item: Record<string, unknown>) => {
      const record = {
        ...item,
        _id: (item._id as string) || `${col}_${seq++}`,
        _createdDate: new Date().toISOString(),
      };
      bucket(col).push(record);
      return record;
    }) as any,
    update: (async (col: string, item: Record<string, unknown>) => {
      const rows = bucket(col);
      const idx = rows.findIndex((r) => r._id === item._id);
      if (idx < 0) throw new Error(`Record ${item._id} not found in ${col}`);
      rows[idx] = { ...rows[idx], ...item, _updatedDate: new Date().toISOString() };
      return rows[idx];
    }) as any,
    remove: (async (col: string, id: string) => {
      const rows = bucket(col);
      const idx = rows.findIndex((r) => r._id === id);
      if (idx >= 0) {
        const [removed] = rows.splice(idx, 1);
        return removed;
      }
      return null;
    }) as any,
    dump: (col: string) => bucket(col),
  };
}
