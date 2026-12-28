import assert from "node:assert/strict";
import test from "node:test";
import { env } from "cloudflare:workers";
import { requireApiRole, principalForEmail } from "../app/lib/platform-runtime.ts";

test("supplemental Operations configuration retains authentication, workspace, MFA and role boundaries", async () => {
  const keys = ["LOKD_APP_STAGE", "LOKD_ROLE_ACCESS_JSON", "LOKD_OPERATIONS_ACCESS_JSON", "LOKD_OPERATIONS_MFA_REQUIRED"];
  const previous = Object.fromEntries(keys.map(key => [key, env[key]]));
  try {
    env.LOKD_APP_STAGE = "production";
    env.LOKD_ROLE_ACCESS_JSON = JSON.stringify({ operations: ["existing@example.test"] });
    env.LOKD_OPERATIONS_ACCESS_JSON = '["new@example.test"]';
    env.LOKD_OPERATIONS_MFA_REQUIRED = "true";
    // These headers represent the Worker boundary in a local simulated test only.
    const request = (email, method = "GET", host = "operations.lokd.co.za") => new Request(`https://${host}/api/operational-delivery`, {
      method, headers: email ? { "x-lokd-verified-email": email, "x-lokd-verified-user-id": "user_test" } : {},
    });
    for (const email of ["existing@example.test", "new@example.test"]) {
      const principal = principalForEmail(email);
      await assert.rejects(() => requireApiRole(request(email), "operations"), /second factor/);
      assert.equal(principal.owner, false);
      assert.deepEqual(principal.roles, ["operations"]);
    }
    await assert.rejects(() => requireApiRole(request(null), "operations"), /Sign in/);
    await assert.rejects(() => requireApiRole(request("other@example.test"), "operations"), /does not have access/);
    await assert.rejects(() => requireApiRole(request("new@example.test", "POST"), "operations"), /second factor/);
    await assert.rejects(() => requireApiRole(request("new@example.test", "GET", "portal.lokd.co.za"), "operations"), /correct LOKD workspace/);
    await assert.rejects(() => requireApiRole(request("new@example.test", "GET", "localhost"), "reviewer"), /does not have access/);
    env.LOKD_OPERATIONS_ACCESS_JSON = "[]";
    await assert.rejects(() => requireApiRole(request("new@example.test"), "operations"), /does not have access/);
    assert.equal(principalForEmail("existing@example.test").email, "existing@example.test");
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete env[key]; else env[key] = previous[key];
    }
  }
});

test('supplemental owner authority retains authentication, workspace and MFA checks', async () => {
  const keys=['LOKD_APP_STAGE','LOKD_ROLE_ACCESS_JSON','LOKD_OPERATIONS_ACCESS_JSON','LOKD_OWNER_ACCESS_JSON','LOKD_OPERATIONS_MFA_REQUIRED'];
  const previous=Object.fromEntries(keys.map(k=>[k,env[k]]));
  try {
    Object.assign(env,{LOKD_APP_STAGE:'production',LOKD_ROLE_ACCESS_JSON:'{}',LOKD_OPERATIONS_ACCESS_JSON:'["ordinary@example.test"]',LOKD_OWNER_ACCESS_JSON:'["approver@example.test"]',LOKD_OPERATIONS_MFA_REQUIRED:'true'});
    const request=(email,method='GET',host='operations.lokd.co.za')=>new Request(`https://${host}/api/quotes?scope=operations`,{method,headers:email?{'x-lokd-verified-email':email,'x-lokd-verified-user-id':'fixture'}:{}});
    assert.equal(principalForEmail('approver@example.test').owner,true);
    assert.equal(principalForEmail('ordinary@example.test').owner,false);
    await assert.rejects(()=>requireApiRole(request(null),'operations'),/Sign in/);
    await assert.rejects(()=>requireApiRole(request('unknown@example.test'),'operations'),/does not have access/);
    await assert.rejects(()=>requireApiRole(request('approver@example.test','POST'),'operations'),/second factor/);
    await assert.rejects(()=>requireApiRole(request('approver@example.test','GET','portal.lokd.co.za'),'operations'),/correct LOKD workspace/);
    await assert.rejects(()=>requireApiRole(request('approver@example.test'),'operations'),/second factor/);
    env.LOKD_OWNER_ACCESS_JSON='[]';
    await assert.rejects(()=>requireApiRole(request('approver@example.test'),'operations'),/does not have access/);
  } finally {for(const k of keys){if(previous[k]===undefined)delete env[k];else env[k]=previous[k];}}
});
