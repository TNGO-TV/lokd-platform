import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

test('configured seeds require independent input approval before copying and offline installation',()=>{
 const install=readFileSync('scripts/install-ci.sh','utf8');
 const block=install.slice(install.indexOf('seed_cache='),install.indexOf('locked_vinext_output='));
 assert.ok(block.indexOf('verify-install-seed.mjs')>=0 && block.indexOf('verify-install-seed.mjs')<block.indexOf('cp -a'));
 assert.doesNotMatch(block,/using the network path/);
 assert.match(install,/npm_ci_args\+=\(--offline\)/);
});

import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {installFingerprint,requireApproval} from '../scripts/verify-install-seed.mjs';

test('seed, toolchain, vendor patch and review evidence are bound together', async()=>{
 const root=mkdtempSync(join(tmpdir(),'lokd-fixture-')),seed=join(root,'seed');
 try {
  for (const dir of ['scripts','seed','vendor']) mkdirSync(join(root,dir));
  for (const file of ['package-lock.json','package.json','scripts/install-ci.sh','vendor/patch','seed/data']) writeFileSync(join(root,file),'{}');
  const marker=join(seed,'.sites-lockfile-sha256');
  writeFileSync(marker,createHash('sha256').update('{}').digest('hex'));
  const approval=await installFingerprint(root,seed,'fixture');
  await requireApproval(root,seed,'fixture',approval);
  await assert.rejects(requireApproval(root,seed,'fixture',undefined),/approval required/);
  await assert.rejects(requireApproval(root,seed,'different',approval),/Unapproved/);
  for(const file of ['vendor/patch','seed/data','scripts/install-ci.sh']){
   writeFileSync(join(root,file),'changed');
   await assert.rejects(requireApproval(root,seed,'fixture',approval),/Unapproved/);
   writeFileSync(join(root,file),'{}');
  }
  writeFileSync(marker,'wrong');
  await assert.rejects(requireApproval(root,seed,'fixture',approval),/lockfile mismatch/);
 } finally { rmSync(root,{recursive:true,force:true}); }
});
