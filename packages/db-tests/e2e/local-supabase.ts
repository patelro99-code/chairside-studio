/**
 * TEST ONLY. A small stand-in for Supabase (REST, sign-in and file storage) over an in-memory Postgres with
 * every real migration applied, so the real app can be run and attacked on a laptop with no cloud and no keys.
 * Row-level security, triggers and functions are the real ones: each request runs as the role in its token.
 */
import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { freshDb } from "../test/helpers";

export const SECRET = "local-test-only";
export const ANON_KEY = "sb_publishable_local_test_only_key";
export const SERVICE_KEY = "sb_secret_local_test_only_key";

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
export function jwt(claims: Record<string, unknown>): string {
  const h = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}`;
  return `${h}.${createHmac("sha256", SECRET).update(h).digest("base64url")}`;
}
function verify(token: string): Record<string, unknown> | null {
  const [h, p, s] = token.split(".");
  if (!s || createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url") !== s) return null;
  const c = JSON.parse(Buffer.from(p, "base64url").toString()) as Record<string, unknown>;
  return typeof c.exp === "number" && c.exp * 1000 < Date.now() ? null : c;
}

const id = (s: string) => `"${s.replace(/"/g, '""')}"`;
const lit = (v: unknown) => (v === null || v === undefined ? "null" : `'${String(v).replace(/'/g, "''")}'`);

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = false;
  let cur = "";
  for (const ch of s) {
    if (ch === '"') quote = !quote;
    if (!quote && (ch === "(" || ch === "{")) depth++;
    if (!quote && (ch === ")" || ch === "}")) depth--;
    if (ch === "," && !depth && !quote) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
const column = (c: string) => {
  const parts = c.split(/(->>|->)/);
  return id(parts[0]) + parts.slice(1).map((p, i) => (i % 2 ? lit(p) : p)).join("");
};
const unquote = (s: string) => (s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/\\"/g, '"') : s);

function condition(col: string, expr: string): string {
  const neg = expr.startsWith("not.");
  const e = neg ? expr.slice(4) : expr;
  const op = e.slice(0, e.indexOf("."));
  const v = e.slice(e.indexOf(".") + 1);
  const c = column(col);
  const simple: Record<string, string> = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", cs: "@>", cd: "<@", ov: "&&" };
  let sql: string;
  if (simple[op]) sql = `${c} ${simple[op]} ${lit(unquote(v))}`;
  else if (op === "like" || op === "ilike") sql = `${c} ${op} ${lit(v.replace(/\*/g, "%"))}`;
  else if (op === "is") sql = `${c} is ${/^(null|true|false)$/.test(v) ? v : "null"}`;
  else if (op === "in") sql = v === "()" ? "false" : `${c} in (${splitTop(v.slice(1, -1)).map((x) => lit(unquote(x))).join(",")})`;
  else throw new Error(`filter ${op} not supported`);
  return neg ? `not (${sql})` : `(${sql})`;
}
function orGroup(v: string, join: string): string {
  return `(${splitTop(v.slice(1, -1)).map((part) => {
    if (part.startsWith("and(")) return orGroup(part.slice(3), " and ");
    if (part.startsWith("or(")) return orGroup(part.slice(2), " or ");
    const m = /^((?:\w+)(?:->>?\w+)*)\.(.*)$/s.exec(part)!;
    return condition(m[1], m[2]);
  }).join(join)})`;
}

const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);
function where(q: URLSearchParams): string {
  const parts: string[] = [];
  for (const [k, v] of q) {
    if (RESERVED.has(k)) continue;
    if (k === "or") parts.push(orGroup(v, " or "));
    else if (k === "and") parts.push(orGroup(v, " and "));
    else if (!k.includes(".")) parts.push(condition(k, v));
  }
  return parts.length ? ` where ${parts.join(" and ")}` : "";
}

export async function startLocalSupabase(port = 54321) {
  const db: PGlite = await freshDb();
  const users = new Map<string, { id: string; email: string; password: string }>();
  const files = new Map<string, { bytes: Buffer; type: string }>();
  const refresh = new Map<string, string>();
  const log: string[] = [];

  async function selectList(tx: Transaction, schema: string, table: string, sel: string, alias: string): Promise<string> {
    const cols: string[] = [];
    for (const raw of splitTop(sel.replace(/\s+/g, ""))) {
      const m = /^(?:(\w+):)?(\w+)(?:!\w+)?\((.*)\)$/s.exec(raw);
      if (!m) {
        const [a, b] = raw.includes(":") ? raw.split(":") : [null, raw];
        cols.push(b === "*" ? `${alias}.*` : `${alias}.${column(b)}${a ? ` as ${id(a)}` : ""}`);
        continue;
      }
      const [, as, rel, inner] = m;
      const fk = (await tx.query<{ here: boolean; a: string; b: string }>(
        `select conrelid = $1::regclass as here, (select attname from pg_attribute where attrelid = conrelid and attnum = conkey[array_length(conkey,1)]) as a,
                (select attname from pg_attribute where attrelid = confrelid and attnum = confkey[array_length(confkey,1)]) as b
           from pg_constraint where contype = 'f' and ((conrelid = $1::regclass and confrelid = $2::regclass) or (conrelid = $2::regclass and confrelid = $1::regclass)) order by array_length(conkey,1) limit 1`,
        [`${schema}.${table}`, `${schema}.${rel}`],
      )).rows[0];
      if (!fk) throw new Error(`no relation ${table} -> ${rel}`);
      const sub = `${alias}x`;
      const list = await selectList(tx, schema, rel, inner, sub);
      cols.push(
        fk.here
          ? `(select row_to_json(j) from (select ${list} from ${id(schema)}.${id(rel)} ${sub} where ${sub}.${id(fk.b)} = ${alias}.${id(fk.a)}) j) as ${id(as ?? rel)}`
          : `(select coalesce(json_agg(j), '[]') from (select ${list} from ${id(schema)}.${id(rel)} ${sub} where ${sub}.${id(fk.a)} = ${alias}.${id(fk.b)}) j) as ${id(as ?? rel)}`,
      );
    }
    return cols.join(", ");
  }

  async function rest(req: IncomingMessage, url: URL, body: unknown, claims: Record<string, unknown>): Promise<{ status: number; body: unknown; headers?: Record<string, string> }> {
    const schema = String(req.headers[req.method === "GET" || req.method === "HEAD" ? "accept-profile" : "content-profile"] ?? "public");
    const prefer = String(req.headers.prefer ?? "");
    const single = String(req.headers.accept ?? "").includes("vnd.pgrst.object");
    const path = url.pathname.replace("/rest/v1/", "");
    return db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      await tx.exec(`set local role ${claims.role as string}`);
      let rows: unknown[] = [];
      let count: number | null = null;
      const q = url.searchParams;
      if (path.startsWith("rpc/")) {
        const fn = path.slice(4);
        const args = (body ?? {}) as Record<string, unknown>;
        await tx.exec("reset role");
        const f = (await tx.query<{ names: string[]; types: string[]; retset: boolean; comp: boolean; isvoid: boolean }>(
          `select p.proargnames as names, array(select format_type(t, null) from unnest(p.proargtypes::oid[]) t) as types, p.proretset as retset, t.typtype = 'c' as comp, t.typname = 'void' as isvoid
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_type t on t.oid = p.prorettype where n.nspname = $1 and p.proname = $2`,
          [schema, fn],
        )).rows[0];
        await tx.exec(`set local role ${claims.role as string}`);
        if (!f) return { status: 404, body: { message: `function ${fn} not found`, code: "PGRST202" } };
        const parts = Object.entries(args).map(([k, v]) => {
          const type = f.types[f.names.indexOf(k)];
          if (!type) throw new Error(`function ${fn} has no argument ${k}`);
          const val = v === null || v === undefined ? "null" : Array.isArray(v) && type.endsWith("[]") ? lit(`{${v.map((x) => `"${String(x).replace(/["\\]/g, "\\$&")}"`).join(",")}}`) : typeof v === "object" ? lit(JSON.stringify(v)) : lit(v);
          return `${id(k)} => ${val}::${type}`;
        });
        const call = `${id(schema)}.${id(fn)}(${parts.join(", ")})`;
        if (f.retset || f.comp) {
          rows = (await tx.query<{ j: unknown }>(`select row_to_json(r) as j from ${call} r`)).rows.map((r) => r.j);
          return { status: 200, body: single || !f.retset ? rows[0] ?? null : rows };
        }
        const v = (await tx.query<{ v: unknown }>(`select to_json(${call}) as v`)).rows[0].v;
        return { status: 200, body: f.isvoid ? null : v };
      }
      const table = path;
      const full = `${id(schema)}.${id(table)}`;
      const sel = q.get("select") ?? "*";
      const wantRows = prefer.includes("return=representation");
      if (req.method === "GET" || req.method === "HEAD") {
        const list = await selectList(tx, schema, table, sel, "t");
        const order = q.get("order") ? ` order by ${q.get("order")!.split(",").map((o) => { const [c, ...d] = o.split("."); return `${column(c)} ${d.includes("desc") ? "desc" : "asc"}${d.includes("nullsfirst") ? " nulls first" : d.includes("nullslast") ? " nulls last" : ""}`; }).join(", ")}` : "";
        const lim = `${q.get("limit") ? ` limit ${Number(q.get("limit"))}` : ""}${q.get("offset") ? ` offset ${Number(q.get("offset"))}` : ""}`;
        if (prefer.includes("count=")) count = Number((await tx.query<{ n: string }>(`select count(*) as n from ${full} t${where(q)}`)).rows[0].n);
        if (req.method === "GET") rows = (await tx.query<{ j: unknown }>(`select row_to_json(r) as j from (select ${list} from ${full} t${where(q)}${order}${lim}) r`)).rows.map((r) => r.j);
      } else {
        const list = wantRows ? await selectList(tx, schema, table, sel, "t") : "1 as x";
        let write: string;
        if (req.method === "POST") {
          const data = Array.isArray(body) ? body : [body];
          const cols = [...new Set(data.flatMap((d) => Object.keys(d as object)))];
          const target = q.get("on_conflict");
          const conflict = prefer.includes("resolution=")
            ? ` on conflict${target ? ` (${target.split(",").map(id).join(",")})` : prefer.includes("merge") ? ` (${(await primaryKey(tx, full)).map(id).join(",")})` : ""} do ${prefer.includes("ignore") ? "nothing" : `update set ${cols.map((c) => `${id(c)} = excluded.${id(c)}`).join(", ")}`}`
            : "";
          write = `insert into ${full} (${cols.map(id).join(",")}) select ${cols.map(id).join(",")} from json_populate_recordset(null::${full}, ${lit(JSON.stringify(data))})${conflict}`;
        } else if (req.method === "PATCH") {
          const cols = Object.keys(body as object);
          write = `update ${full} set ${cols.map((c) => `${id(c)} = p.${id(c)}`).join(", ")} from (select * from json_populate_record(null::${full}, ${lit(JSON.stringify(body))})) p${where(q).replace(/\((not \()?"/g, (m) => m.replace('"', `${id(table)}."`))}`;
        } else write = `delete from ${full}${where(q)}`;
        rows = (await tx.query<{ j: unknown }>(wantRows ? `with t as (${write} returning ${req.method === "PATCH" ? `${id(table)}.*` : "*"}) select row_to_json(r) as j from (select ${list} from t) r` : write)).rows.map((r) => r.j);
      }
      const headers: Record<string, string> = count !== null ? { "content-range": `0-${Math.max(0, rows.length - 1)}/${count}` } : {};
      if (single) {
        if (rows.length !== 1) return { status: 406, body: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: `The result contains ${rows.length} rows` }, headers };
        return { status: 200, body: rows[0], headers };
      }
      return { status: req.method === "POST" ? 201 : req.method === "GET" || req.method === "HEAD" || wantRows ? 200 : 204, body: rows, headers };
    });
  }
  async function primaryKey(tx: Transaction, full: string): Promise<string[]> {
    return (await tx.query<{ a: string }>(`select a.attname as a from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = $1::regclass and i.indisprimary`, [full])).rows.map((r) => r.a);
  }

  const session = (u: { id: string; email: string }, passwordAt: number) => {
    const now = Math.floor(Date.now() / 1000);
    const r = randomUUID();
    refresh.set(r, JSON.stringify({ email: u.email, passwordAt }));
    return { access_token: jwt({ sub: u.id, role: "authenticated", aud: "authenticated", email: u.email, exp: now + 3600, iat: now, amr: [{ method: "password", timestamp: passwordAt }] }), token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: r, user: userJson(u) };
  };
  const userJson = (u: { id: string; email: string }) => ({ id: u.id, aud: "authenticated", role: "authenticated", email: u.email, app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString() });

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(status === 204 || req.method === "HEAD" ? undefined : JSON.stringify(body));
    };
    try {
      const bearer = String(req.headers.authorization ?? "").replace(/^Bearer /i, "");
      const key = String(req.headers.apikey ?? "");
      const user = bearer.split(".").length === 3 ? verify(bearer) : null;
      const claims: Record<string, unknown> = user ?? (bearer === SERVICE_KEY || (!bearer && key === SERVICE_KEY) ? { role: "service_role" } : { role: "anon" });
      const json = () => (raw.length ? JSON.parse(raw.toString()) : null);

      if (url.pathname.startsWith("/auth/v1/")) {
        const p = url.pathname.slice(9);
        if (p === "token" && url.searchParams.get("grant_type") === "password") {
          const { email, password } = json();
          const u = users.get(email);
          return u && u.password === password ? send(200, session(u, Math.floor(Date.now() / 1000))) : send(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
        }
        if (p === "token") {
          const r = refresh.get(json().refresh_token);
          if (!r) return send(400, { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
          const { email, passwordAt } = JSON.parse(r);
          return send(200, session(users.get(email)!, passwordAt));
        }
        if (p === "user") return user ? send(200, userJson({ id: user.sub as string, email: user.email as string })) : send(401, { msg: "not signed in" });
        if (p.startsWith("admin/users/")) {
          const u = [...users.values()].find((x) => x.id === p.slice(12));
          return claims.role === "service_role" && u ? send(200, userJson(u)) : send(404, { msg: "User not found" });
        }
        return send(p === "logout" ? 204 : 200, { keys: [] });
      }
      if (url.pathname.startsWith("/storage/v1/object/")) {
        const p = decodeURIComponent(url.pathname.slice(19)).replace(/^(authenticated|info)\//, "");
        if (p.startsWith("sign/")) {
          if (req.method === "POST") return claims.role === "service_role" ? send(200, { signedURL: `/object/sign/${p.slice(5)}?token=t` }) : send(403, { message: "denied" });
          const f = files.get(p.slice(5));
          if (!f) return send(404, { message: "not found" });
          res.writeHead(200, { "content-type": f.type });
          return res.end(f.bytes);
        }
        if (claims.role !== "service_role") return send(403, { message: "denied" });
        if (req.method === "GET") {
          const f = files.get(p);
          if (!f) return send(404, { message: "not found" });
          res.writeHead(200, { "content-type": f.type });
          return res.end(f.bytes);
        }
        if (req.method === "DELETE") {
          for (const x of json().prefixes ?? []) files.delete(`${p}/${x}`);
          return send(200, []);
        }
        // supabase-js sends Blobs as multipart and raw bytes as they are.
        const type = String(req.headers["content-type"] ?? "application/octet-stream");
        const b = /boundary=(.+)$/.exec(type)?.[1];
        let bytes = raw;
        let ct = type;
        if (b) {
          const form = await new Response(new Uint8Array(raw), { headers: { "content-type": type } }).formData();
          const file = [...form.values()].find((v) => typeof v !== "string") as Blob;
          bytes = Buffer.from(await file.arrayBuffer());
          ct = file.type;
        }
        files.set(p, { bytes, type: ct });
        return send(200, { Key: p, path: p });
      }
      if (url.pathname.startsWith("/rest/v1/")) {
        const r = await rest(req, url, json(), claims);
        return send(r.status, r.body, r.headers);
      }
      send(404, { message: "not found" });
    } catch (e) {
      const err = e as { message: string; code?: string };
      log.push(`${req.method} ${url.pathname}${url.search.slice(0, 200)}: ${err.message}`);
      send(err.code === "42501" ? 403 : 400, { message: err.message, code: err.code ?? "XX000", details: null, hint: null });
    }
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));

  return {
    db,
    log,
    url: `http://127.0.0.1:${port}`,
    async addUser(email: string, password: string, fullName: string) {
      const u = { id: randomUUID(), email, password };
      users.set(email, u);
      await db.query(`insert into auth.users (id, email) values ($1, $2)`, [u.id, email]);
      await db.query(`update public.profiles set full_name = $2 where id = $1`, [u.id, fullName]);
      return u.id;
    },
    tokenFor: (userId: string, email: string) => jwt({ sub: userId, role: "authenticated", email, exp: Math.floor(Date.now() / 1000) + 3600, amr: [] }),
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
