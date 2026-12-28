import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ownerBackup, BACKUP_PATH } from '../worker/owner-backup.ts';

const read = path => readFileSync(path, 'utf8');
async function backup(action, extra = {}) {
  const token = 'a'.repeat(64);
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString('hex');
  const request = new Request('https://example.invalid' + BACKUP_PATH, { method: 'POST', headers: { 'x-owner-backup-token': token }, body: JSON.stringify({action}) });
  return ownerBackup(request, {LOKD_BACKUP_ENABLED:'true', LOKD_BACKUP_TOKEN_SHA256:hash, LOKD_BACKUP_EXPIRES_AT:String(Date.now()+30000), ...extra});
}

test('backup carries references only, even with configured provider and access lists', async () => {
  const result = await backup('runtime', { VERIFYNOW_API_KEY:'dummy-secret', LOKD_ROLE_ACCESS_JSON:'["private@example.invalid"]' });
  assert.equal(result.status, 200);
  const data = await result.json();
  assert.doesNotMatch(JSON.stringify(data), /dummy-secret|private@|values/);
  assert.deepEqual(data.references, ['LOKD_ROLE_ACCESS_JSON','VERIFYNOW_API_KEY']);
});

test('capture never deletes evidence on uncertain acknowledgement', () => {
  assert.doesNotMatch(read('app/lib/applicant-identity.ts'), /BUCKET!\.delete\(objectKey\)/);
});

test('watch registration checks the original generation after awaiting consent', () => {
  const source = read('app/components/zone-location-sharing.tsx');
  assert.match(source.slice(source.indexOf('const c = await send'), source.indexOf('watchPosition')), /current !== generation.current/);
  assert.match(source, /role="status"/);
});
