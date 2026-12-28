// Isolated qualification only. No live bindings, grant issuer or scheduled deletion.
// Principal and time come from the trusted caller, never the page or cursor.
export async function delegatedRead(db, principal, now, {org, action, id=null, after=''}) {
  const reply=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
  const deny=()=>reply(null,404);
  if(!principal?.subject || principal.freshFactor!==true || !org || !Number.isSafeInteger(now))return deny();
  const projection={
    list:'SELECT json_group_array(id) FROM (SELECT id FROM visible WHERE id > ? ORDER BY id LIMIT 2)',
    count:'SELECT count(*) FROM visible',
    detail:"SELECT json_object('id',id,'state',state) FROM visible WHERE id=?"
  };
  if(!Object.hasOwn(projection,action))return deny();
  const args=action==='list'?[after]:action==='detail'?[id]:[];
  // Authorization, membership and projection share a single primary read.
  const result=await db.withSession('first-primary').prepare(`
    WITH permitted AS (
      SELECT g.org FROM q_grants g JOIN q_accounts a ON a.subject=g.subject
      WHERE g.subject=? AND g.org=? AND a.active=1 AND a.role='reviewer'
      AND g.purpose='review' AND g.revoked=0 AND g.starts<=? AND g.expires>?
    ), visible AS (
      SELECT id,state FROM q_cases WHERE org IN (SELECT org FROM permitted)
    )
    SELECT (${projection[action]}) AS body WHERE EXISTS(SELECT 1 FROM permitted)
  `).bind(principal.subject,org,now,now,...args).first();
  if(result?.body==null)return deny();
  return reply(typeof result.body==='string'?JSON.parse(result.body):result.body,200);
}

// Synthetic journal lives outside the restored application snapshot. Approval
// fixes the exact immutable object generation. Block re-exposure before I/O.
// Failed removals remain quarantined and retry against the same generation.
export async function reconcile(db, journal, objects, org, id, now) {
  const primary=db.withSession('first-primary');
  const run=(sql,...args)=>primary.prepare(sql).bind(...args).run();
  const row=await primary.prepare('SELECT * FROM q_private WHERE org=? AND id=?').bind(org,id).first();
  if(!row || !Number.isSafeInteger(now))return 'refused';
  const key=JSON.stringify([org,id,row.generation]);
  const receipt=journal.get(key);
  if(!receipt || receipt.action!=='dispose' || !receipt.approver || receipt.approver===row.owner ||
     receipt.purpose!==row.purpose || receipt.revision!==row.revision ||
     !Number.isSafeInteger(receipt.approved) || receipt.approved<row.review || receipt.approved>now)return 'refused';
  const match='org=? AND id=? AND generation=? AND revision=? AND held=0 AND review<=?';
  const args=[org,id,row.generation,row.revision,now];
  const claim=await run("UPDATE q_private SET state='removing' WHERE "+match+" AND state IN ('live','failed','removing')",...args);
  if(claim.meta.changes!==1)return 'refused';
  let state='failed';
  try {
    await objects.remove(key);
    if(await objects.absent(key)===true)state='disposed';
  } catch {
    // Never record object contents, keys or provider errors.
  }
  const done=await run("UPDATE q_private SET state=?, body=CASE WHEN ?='disposed' THEN NULL ELSE body END WHERE "+match+" AND state='removing'",state,state,...args);
  return done.meta.changes===1?state:'review';
}
