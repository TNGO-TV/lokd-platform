// Owner backup service: disabled by default, bounded by a configured expiry, read-only.
// The raw backup credential is never stored in source or hosted settings; only its SHA-256 verifier.
export const BACKUP_PATH = "/api/internal/owner-backup";
export interface BackupEnv { DB: D1Database; BUCKET: R2Bucket; LOKD_BACKUP_ENABLED?: string; LOKD_BACKUP_TOKEN_SHA256?: string; LOKD_BACKUP_EXPIRES_AT?: string }
const headers = { "cache-control": "private, no-store, max-age=0", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
type Schema = { type: string; name: string; tbl_name: string; sql: string | null };
type Column = { name: string; type: string; pk: number; hidden: number };
async function schema(db: D1Database | D1DatabaseSession) {
  const result = await db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name").all<Schema>();
  if (!result.success) throw new Error("Schema read failed");
  return result.results;
}
function rowSql(table: string, cols: Column[], rowid: string | null) {
  const cells = [...(rowid ? [{name:rowid}] : []), ...cols].map(c => {
    const q = quote(c.name);
    return `json_array(typeof(${q}),CASE typeof(${q}) WHEN 'blob' THEN hex(${q}) WHEN 'integer' THEN CAST(${q} AS TEXT) WHEN 'real' THEN printf('%!.26g',${q}) ELSE ${q} END)`;
  });
  const groups = [];
  for (let i=0;i<cells.length;i+=24) groups.push(`json_array(${cells.slice(i,i+24).join(',')})`);
  return `SELECT json_array(${groups.join(',')}) AS encoded FROM ${quote(table)}`;
}
export async function ownerBackup(request: Request, env: BackupEnv): Promise<Response | null> {
  if (new URL(request.url).pathname !== BACKUP_PATH) return null;
  const absent = () => new Response("Not found", { status: 404, headers });
  const expiresAt = Number(env.LOKD_BACKUP_EXPIRES_AT);
  const expectedHash = env.LOKD_BACKUP_TOKEN_SHA256 || "";
  if (env.LOKD_BACKUP_ENABLED !== "true" || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + 3600000 || !/^[a-f0-9]{64}$/.test(expectedHash)) return absent();
  if (request.method !== "POST" || request.headers.has("origin")) return absent();
  const token = request.headers.get("x-owner-backup-token") || "";
  if (!/^[a-f0-9]{64}$/.test(token)) return absent();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))), b => b.toString(16).padStart(2,"0")).join("");
  let difference = 0;
  for (let i=0;i<64;i++) difference |= digest.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  if (difference !== 0) return absent();
  if (Number(request.headers.get("content-length") || "0") > 8192) return json({error:"Request too large"},413);
  try {
    const reader = request.body?.getReader();
    let body = "", bytes = 0;
    const decoder = new TextDecoder();
    if (reader) while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 8192) { await reader.cancel(); return json({error:"Request too large"},413); }
      body += decoder.decode(part.value, {stream:true});
    }
    body += decoder.decode();
    const input = JSON.parse(body) as { action?: string; cursor?: string; key?: string; etag?: string; version?: string };
    if (input.action === "health") return json({ok:true,expires_at:expiresAt,read_only:true});
    if (input.action === "runtime") {
      const keys = ["LOKD_APP_STAGE","LOKD_LIVE_SHIFT_SCAN","LOKD_OPERATIONS_MFA_REQUIRED","LOKD_ROLE_ACCESS_JSON","LOKD_OPERATIONS_ACCESS_JSON","VERIFYNOW_API_KEY"];
      const references = keys.filter(key => Object.hasOwn(env, key)).sort();
      return json({references,captured_at:new Date().toISOString()});
    }
    if (input.action === "database") {
      const db = env.DB.withSession("first-primary");
      const before = await schema(db);
      const tables = before.filter(s => s.type === "table" && !s.name.toLowerCase().startsWith("_cf_") && (s.name === "sqlite_sequence" || !s.name.startsWith("sqlite_")));
      if (tables.length > 256 || tables.some(t => /CREATE\s+VIRTUAL\s+TABLE/i.test(t.sql || ""))) return json({error:"Snapshot requires provider export: unsupported schema"},422);
      const definitions: Array<{name:string;columns:Column[];rowid:string|null}> = [];
      // One metadata query avoids one network round trip per table.
      const metadata = await db.prepare("SELECT m.name AS table_name,p.name,p.type,p.pk,p.hidden FROM sqlite_schema m JOIN pragma_table_xinfo(m.name) p WHERE m.type='table' AND substr(lower(m.name),1,4)!='_cf_' ORDER BY m.name,p.cid").all<Column & {table_name:string}>();
      if (!metadata.success) throw new Error("Column metadata read failed");
      for (const table of tables) {
        const cols = metadata.results.filter(c=>c.table_name===table.name).map(({name,type,pk,hidden})=>({name,type,pk,hidden}));
        if (!cols.length) throw new Error("Column metadata absent");
        const rowid = /WITHOUT\s+ROWID/i.test(table.sql || "") ? null : ["rowid","_rowid_","oid"].find(n => !cols.some(c => c.name.toLowerCase() === n));
        if (rowid === undefined || cols.length > 100) return json({error:"Snapshot requires provider export: unsupported table"},422);
        definitions.push({name:table.name,columns:cols,rowid});
      }
      // D1 batch is transactional: all data reads and the final schema are one batch.
      // Bound the entire encoded result inside SQLite, before it enters Worker memory.
      const chunks: string[][] = [[]];
      for (const [i,t] of definitions.entries()) {
        const sql = `SELECT ${i} AS table_id, encoded FROM (${rowSql(t.name,t.columns,t.rowid)})`;
        if (new TextEncoder().encode(sql).length > 60000) return json({error:"Table export query exceeds supported size"},422);
        const last = chunks[chunks.length-1];
        if (last.length >= 4 || new TextEncoder().encode(last.join(" UNION ALL ")+sql).length > 60000) chunks.push([sql]); else last.push(sql);
      }
      const byteLimit = Math.floor(4194304/chunks.length);
      // Refuse oversized groups before issuing any payload query. Repeat the
      // bounds in the snapshot transaction in case data changed after preflight.
      const estimates = await db.batch(chunks.map(parts => {
        const union = parts.join(" UNION ALL ") || "SELECT '' AS encoded WHERE 0";
        return db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(length(CAST(encoded AS BLOB))),0) AS bytes FROM (${union})`);
      }));
      let estimatedRows = 0;
      if (estimates.length !== chunks.length) return json({error:"Incomplete snapshot estimates"},503);
      for (const estimate of estimates) {
        const row = estimate.results[0] as {n:number;bytes:number};
        if (!estimate.success || !row || !Number.isSafeInteger(row.n) || !Number.isSafeInteger(row.bytes)) return json({error:"Snapshot estimate failed"},503);
        estimatedRows += row.n;
        if (estimatedRows > 20000 || row.bytes > byteLimit) return json({error:"Snapshot exceeds bounded export limit; provider export required"},422);
      }
      const statements = chunks.map(parts => {
        const union = parts.join(" UNION ALL ") || "SELECT 0 AS table_id, '' AS encoded WHERE 0";
        return db.prepare(`WITH cells AS (${union}), stats AS (SELECT COUNT(*) AS n, COALESCE(SUM(length(CAST(encoded AS BLOB))),0) AS bytes FROM cells) SELECT n, bytes, CASE WHEN bytes <= ${byteLimit} AND n <= 20000 THEN (SELECT json_group_array(json_array(table_id,json(encoded))) FROM cells) ELSE NULL END AS payload FROM stats`);
      });
      statements.push(db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name"));
      const results = await db.batch(statements);
      if (results.length !== statements.length || results.some(r => !r.success)) return json({error:"Snapshot query failed"},503);
      if (JSON.stringify(before) !== JSON.stringify(results[results.length-1].results)) return json({error:"Schema changed; retry snapshot"},409);
      const output = definitions.map(t => ({...t,rows:[] as unknown[][]}));
      let rowCount = 0;
      for (const result of results.slice(0,-1)) {
        const data = result.results[0] as {n:number;bytes:number;payload:string|null};
        rowCount += data.n;
        if (data.payload === null || rowCount > 20000) return json({error:"Snapshot exceeds bounded export limit; provider export required"},422);
        const rows = JSON.parse(data.payload) as Array<[number,unknown[][]]>;
        if (rows.length !== data.n) return json({error:"Incomplete snapshot rows"},503);
        for (const [index,groups] of rows) output[index].rows.push(groups.flat());
      }
      return json({format:"sqlite-typed-cells-v2",captured_at:new Date().toISOString(),schema:before.filter(s => !s.name.toLowerCase().startsWith("_cf_") && !s.tbl_name.toLowerCase().startsWith("_cf_")),excluded_provider_internal:before.filter(s => s.name.toLowerCase().startsWith("_cf_")).map(s=>s.name),tables:output});
    }
    if (input.action === "objects") {
      const options: R2ListOptions & {include: ("httpMetadata" | "customMetadata")[]} = {limit:500,include:["httpMetadata","customMetadata"],...(input.cursor?{cursor:input.cursor}:{})};
      const result = await env.BUCKET.list(options);
      return json(result);
    }
    if (input.action === "object") {
      if (typeof input.key !== "string" || !input.key || typeof input.etag !== "string" || typeof input.version !== "string") return json({error:"Key and etag required"},400);
      const object = await env.BUCKET.get(input.key,{onlyIf:{etagMatches:input.etag}});
      if (!object) return json({error:"Object absent"},404);
      if (!("body" in object) || object.version !== input.version) return json({error:"Object changed"},412);
      return new Response(object.body,{headers:{...headers,"content-type":"application/octet-stream","content-length":String(object.size),"x-backup-etag":object.etag,"x-backup-version":object.version}});
    }
    return json({error:"Unknown action"},400);
  } catch (error) { return json({error:"Backup read failed; no application data was modified",diagnostic: error instanceof Error ? error.message.slice(0,500) : "Unknown runtime error"},503); }
}
