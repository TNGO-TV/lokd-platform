import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

function definitions(db) {
  return db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' ORDER BY type,name").all();
}

// Use SQLite's own stored SQL. Whitespace inside quoted strings is significant.
export function checkAdditive(db, proposal) {
  const before = definitions(db);
  const writes = db.prepare('SELECT total_changes() AS n').get().n;
  db.exec(proposal);
  const after = new Map(definitions(db).map(row => [row.type + ':' + row.name,row.sql]));
  for (const row of before) {
    const key = row.type + ':' + row.name;
    if (after.get(key) !== row.sql) throw new Error('Changed or missing definition ' + key);
  }
  if (db.prepare('SELECT total_changes() AS n').get().n !== writes)
    throw new Error('Unexpected data mutation in schema-only proposal');
  if (db.prepare('PRAGMA foreign_keys').get().foreign_keys !== 1 ||
      db.prepare('PRAGMA foreign_key_check').get() || db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
    throw new Error('Schema integrity check failed');
  return before.map(({type,name,sql}) => ({type,name,sha256:createHash('sha256').update(sql).digest('hex')}));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = new URL('../drizzle/',import.meta.url);
  const files = readdirSync(root).filter(name => name.endsWith('.sql')).sort();
  const tags = JSON.parse(readFileSync(new URL('meta/_journal.json',root),'utf8')).entries.map(entry => entry.tag + '.sql');
  if (!files.length || tags.some(name => !files.includes(name))) throw new Error('Missing migration history');
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys=ON');
    for (const name of files) db.exec(readFileSync(new URL(name,root),'utf8'));
    const inventory = checkAdditive(db,process.argv[2] ? readFileSync(process.argv[2],'utf8') : '');
    console.log(JSON.stringify({migrations:files.length,journal:tags.length,manual:files.filter(name=>!tags.includes(name)),inventory}));
  } finally { db.close(); }
}
