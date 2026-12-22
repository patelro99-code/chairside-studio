/** Rebuilds a database from a backup file: structure from the migrations, rows from the export. Test and recovery use only. */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { MIGRATIONS_DIR } from "../test/helpers";

export type Backup = Record<string, string[]>;
export const NEW_FROM = "20261223";
export const migrationFiles = () => readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
export const sqlOf = (f: string) => readFileSync(join(MIGRATIONS_DIR, f), "utf8");

export const CATALOG = `select json_object_agg(k, d) as j from (
select 'fn '||p.oid::regprocedure::text k, regexp_replace(pg_get_functiondef(p.oid),'\\s+',' ','g')||' '||coalesce((select string_agg(distinct case when a.grantee=0 then 'public' else a.grantee::regrole::text end, ',') from aclexplode(p.proacl) a where a.grantee=0 or a.grantee::regrole::text in ('anon','authenticated','service_role')),'-') d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','billing','kb','audit','private') and p.prokind='f' and not exists (select 1 from pg_depend dd where dd.objid=p.oid and dd.deptype='e')
union all select 'col '||n.nspname||'.'||c.relname||'.'||a.attname, format_type(a.atttypid,a.atttypmod)||' '||a.attnotnull::text||' '||coalesce(pg_get_expr(ad.adbin,ad.adrelid),'') from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace left join pg_attrdef ad on ad.adrelid=c.oid and ad.adnum=a.attnum where c.relkind in ('r','v') and a.attnum>0 and not a.attisdropped and n.nspname in ('public','billing','kb','audit','private')
union all select 'con '||conrelid::regclass::text||'.'||conname, pg_get_constraintdef(oid) from pg_constraint where connamespace::regnamespace::text in ('public','billing','kb','audit','private') and contype<>'n' and conrelid<>0
union all select 'trg '||t.tgrelid::regclass::text||'.'||t.tgname, pg_get_triggerdef(t.oid)||' '||t.tgenabled::text from pg_trigger t where not t.tgisinternal and t.tgrelid in (select c.oid from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','billing','kb','audit','private'))
union all select 'pol '||schemaname||'.'||tablename||'.'||policyname, cmd||roles::text||coalesce(qual,'')||coalesce(with_check,'') from pg_policies where schemaname in ('public','billing','kb','audit','private')
union all select 'rls '||c.oid::regclass::text, c.relrowsecurity::text||c.relforcerowsecurity::text||coalesce((select string_agg(a.grantee::regrole::text||':'||a.privilege_type, ',' order by a.grantee::regrole::text||':'||a.privilege_type) from aclexplode(c.relacl) a where a.grantee in (select oid from pg_roles where rolname in ('anon','authenticated','service_role')) and a.privilege_type in ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE')),'-') from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','v') and n.nspname in ('public','billing','kb','audit','private')
) z`;
export const catalog = async (db: PGlite) => (await db.query<{ j: Record<string, string> }>(CATALOG)).rows[0].j;

export async function rowsOf(db: PGlite, t: string): Promise<string[]> {
  const [s, n] = t.split(".");
  return (await db.query<{ r: string }>(`select to_jsonb(q)::text as r from "${s}"."${n}" q order by 1`)).rows.map((x) => x.r).sort();
}

export async function restore(backup: Backup): Promise<PGlite> {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(readFileSync(join(import.meta.dirname, "../test/supabase-shim.sql"), "utf8"));
  for (const f of migrationFiles().filter((x) => x < NEW_FROM)) await db.exec(sqlOf(f));
  await db.exec(`set session_replication_role = replica; set timezone = 'UTC'`);
  for (const t of Object.keys(backup)) {
    const [s, n] = t.split(".");
    await db.exec(`delete from "${s}"."${n}"`);
  }
  for (const r of backup["public.profiles"] ?? []) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [JSON.parse(r).id, `${JSON.parse(r).id}@restored.invalid`]);
  for (const [t, rows] of Object.entries(backup)) {
    const [s, n] = t.split(".");
    const cols = (await db.query<{ c: string }>(`select quote_ident(attname) c from pg_attribute where attrelid = '"${s}"."${n}"'::regclass and attnum > 0 and not attisdropped and attgenerated = ''`)).rows.map((x) => x.c).join(", ");
    for (const r of rows) await db.query(`insert into "${s}"."${n}" (${cols}) overriding system value select ${cols} from jsonb_populate_record(null::"${s}"."${n}", $1::jsonb)`, [r]);
  }
  const ids = (await db.query<{ t: string; c: string }>(`select attrelid::regclass::text t, attname c from pg_attribute a join pg_class k on k.oid = a.attrelid where k.relkind = 'r' and attidentity <> ''`)).rows;
  for (const i of ids) await db.exec(`select setval(pg_get_serial_sequence('${i.t}', '${i.c}'), greatest((select coalesce(max("${i.c}"), 0) from ${i.t}), 1))`);
  await db.exec(`set session_replication_role = origin`);
  return db;
}
