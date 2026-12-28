import test from 'node:test';
import assert from 'node:assert/strict';
import {readOperationsWorkspace} from '../app/lib/operations-workspace.ts';

test('an unrelated reviewer does not query private dashboard rows or counts',async()=>{
 const db={prepare:()=>{throw Error('unexpected private query');}};
 const actor={roles:['compliance_reviewer'],email:'reviewer@example.invalid',approvalLimitCents:0};
 const result=await readOperationsWorkspace(db,actor);
 for(const key of ['applications','enquiries','shifts','audit','payroll'])assert.deepEqual(result[key],[]);
 assert.deepEqual(result.presence.areas,[]);
 assert.equal(result.auditNext,null);
});
