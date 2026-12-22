/**
 * Minimal in-memory stand-in for the Supabase query builder: enough for lib/ingest and lib/push.
 * Each table is an array of rows; filters are applied to select/update; upsert honours a unique key.
 */
type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

export interface FakeDb {
  tables: Record<string, Row[]>;
  log: Array<{ table: string; op: string; payload?: unknown }>;
  from(table: string): Builder;
  schema: (name: string) => FakeDb;
  uniques: Record<string, string[]>;
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: null | { message: string } }>;
}

function get(r: Row, path: string): unknown {
  const m = /^(\w+)->>(\w+)$/.exec(path);
  if (m) return (r[m[1]] as Row | null)?.[m[2]];
  if (path.includes(".")) {
    const [a, b] = path.split(".");
    const nested = r[a] as Row | Row[] | null;
    return Array.isArray(nested) ? nested.map((n) => n[b]) : nested?.[b];
  }
  return r[path];
}

class Builder {
  private filters: Filter[] = [];
  private op: "select" | "update" | "upsert" | "insert" | "delete" = "select";
  private payload: Row | null = null;
  private singleMode: "one" | "maybe" | null = null;
  private returning = false;
  private limitN: number | null = null;
  private opts: { onConflict?: string; ignoreDuplicates?: boolean } = {};
  constructor(private db: FakeDb, private table: string) {}

  select() {
    this.returning = this.op !== "select";
    return this;
  }
  update(p: Row) {
    this.op = "update";
    this.payload = p;
    return this;
  }
  insert(p: Row) {
    this.op = "insert";
    this.payload = p;
    return this;
  }
  upsert(p: Row, opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.op = "upsert";
    this.payload = p;
    this.opts = opts;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(k: string, v: unknown) {
    this.filters.push((r) => {
      const x = get(r, k);
      return Array.isArray(x) ? x.includes(v) : x === v;
    });
    return this;
  }
  neq(k: string, v: unknown) {
    this.filters.push((r) => get(r, k) !== v);
    return this;
  }
  in(k: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(get(r, k)));
    return this;
  }
  lt(k: string, v: number) {
    this.filters.push((r) => (get(r, k) as number) < v);
    return this;
  }
  lte(k: string, v: string) {
    this.filters.push((r) => get(r, k) != null && String(get(r, k)) <= v);
    return this;
  }
  is(k: string, v: unknown) {
    this.filters.push((r) => (get(r, k) ?? null) === v);
    return this;
  }
  not(k: string, op: string, v: unknown) {
    if (op === "is" && v === null) this.filters.push((r) => get(r, k) != null);
    return this;
  }
  like(k: string, pattern: string) {
    const re = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`);
    this.filters.push((r) => re.test(String(get(r, k) ?? "")));
    return this;
  }
  gte(k: string, v: string) {
    this.filters.push((r) => get(r, k) != null && String(get(r, k)) >= v);
    return this;
  }
  single() {
    this.singleMode = "one";
    return this;
  }
  order() {
    return this;
  }
  limit(n: number) {
    this.limitN = n;
    return this;
  }
  maybeSingle() {
    this.singleMode = "maybe";
    return this;
  }
  // Awaitable like the real builder.
  then(ok?: (v: { data: unknown; error: null | { message: string } }) => unknown, bad?: (e: unknown) => unknown) {
    return Promise.resolve(this.run()).then(ok, bad);
  }

  private run(): { data: unknown; error: null | { message: string } } {
    const rows = (this.db.tables[this.table] ??= []);
    this.db.log.push({ table: this.table, op: this.op, payload: this.payload });
    const match = rows.filter((r) => this.filters.every((f) => f(r)));
    const out = (list: Row[]) => {
      const l = this.limitN ? list.slice(0, this.limitN) : list;
      return { data: this.singleMode ? (l[0] ?? null) : l, error: null };
    };
    if (this.op === "select") return out(match);
    if (this.op === "update") {
      for (const r of match) Object.assign(r, this.payload);
      return this.returning ? out(match) : { data: null, error: null };
    }
    if (this.op === "delete") {
      this.db.tables[this.table] = rows.filter((r) => !match.includes(r));
      return { data: null, error: null };
    }
    const keys = this.opts.onConflict?.split(",") ?? this.db.uniques[this.table] ?? [];
    const existing = keys.length ? rows.find((r) => keys.every((k) => r[k] === this.payload![k])) : undefined;
    if (existing) {
      if (this.op === "insert") return { data: null, error: { message: "duplicate key value violates unique constraint" } };
      if (this.opts.ignoreDuplicates) return { data: null, error: null };
      Object.assign(existing, this.payload);
      return this.returning ? out([existing]) : { data: null, error: null };
    }
    const row = { id: crypto.randomUUID(), ...this.payload };
    rows.push(row);
    return this.returning ? out([row]) : { data: null, error: null };
  }
}

export function fakeDb(tables: Record<string, Row[]> = {}, uniques: Record<string, string[]> = {}): FakeDb {
  const db: FakeDb = { tables, uniques, log: [], from: (t) => new Builder(db, t), schema: () => db, rpc: async () => ({ data: null, error: null }) };
  return db;
}
