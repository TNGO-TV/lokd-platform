import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

test('independent approval before install and fresh main immediately before both release effects', () => {
  const workflow = readFileSync('.github/workflows/deploy.yml','utf8');
  const steps = workflow.split('      - ');
  for (const effect of ['npm install --global', 'd1 migrations apply', '--deploy-candidate']) {
    const index = steps.findIndex(step => step.includes(effect));
    assert.ok(index > 0);
    assert.match(steps[index-1], /gh api .*git\/ref\/heads\/main/);
    assert.match(steps[index-1], /node scripts\/release-approval.mjs/);
  }
});

import {checkApproval,recoveryDigest} from '../scripts/release-approval.mjs';

test('moved source, replayed runs, incomplete recovery or changed candidate refuse before effects', () => {
  const commit = 'a'.repeat(40), tree = 'b'.repeat(40), receipt = 'c'.repeat(64);
  const approval = {commit, tree, run:'42', expiresAt:4000, forwardCompatible:true,
    receiptSha256:receipt, recoverySha256:'d'.repeat(64), provenanceSha256:'e'.repeat(64)};
  const state = {head:commit, current:commit, checkout:commit, tree, run:'42', stage:'migration', receipt, provenance:'e'.repeat(64), recovery:'d'.repeat(64), now:1000};
  for (const change of [{provenance:'9'.repeat(64)},{recovery:undefined},{current:tree},{checkout:tree},{tree:commit},{run:'41'},{receipt:undefined},{now:4000}])
    assert.throws(() => checkApproval(approval, {...state, ...change}));
  for (const change of [{forwardCompatible:false},{recoverySha256:null},{provenanceSha256:''}])
    assert.throws(() => checkApproval({...approval, ...change}, state));
  const effects = [];
  checkApproval(approval, state);
  effects.push('migration');
  assert.throws(() => {
    checkApproval(approval, {...state, stage:'publish', current:tree});
    effects.push('publication');
  });
  assert.deepEqual(effects, ['migration']);
});

test('recovery receipt covers this candidate and each independent store',()=>{
  const candidate='a'.repeat(40), now=5000000;
  const valid={candidate,verifiedAt:now-1,restoreVerified:true,databaseSha256:'b'.repeat(64),
    objectsSha256:'c'.repeat(64),configReferencesSha256:'d'.repeat(64)};
  const verify=change=>recoveryDigest(JSON.stringify({...valid,...change}),candidate,now);
  assert.match(verify({}),/^[a-f0-9]{64}$/);
  for(const change of [{candidate:'f'.repeat(40)},{verifiedAt:now+1},{verifiedAt:1},{restoreVerified:false},
    {databaseSha256:''},{objectsSha256:null},{configReferencesSha256:undefined}]) assert.throws(()=>verify(change));
  assert.throws(()=>recoveryDigest(undefined,candidate,now));
});
