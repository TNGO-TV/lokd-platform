// Only opaque, server-generated references enter the intent ledger.
// Unmatched intents stay available for review. Absence is not permission to delete.
export async function recordIdentityIntent(db:D1Database,kind:'capture'|'evidence',reference:string) {
  const result=await db.prepare(`INSERT INTO audit_events
    (id,actor_type,actor_id,event_type,entity_type,entity_id,detail,created_at)
    VALUES(?,'system','identity-storage','identity_object_intent',?,?,'Private identity storage',?)`)
    .bind('intent:'+reference,'identity_'+kind,reference,new Date().toISOString()).run();
  if(result.meta.changes!==1)throw new Error('Identity storage intent could not be confirmed');
}

export async function commitIdentityEvidence(db:D1Database,reference:string,caseId:string,objectKey:string,digest:string) {
  try {
    const result=await db.prepare('INSERT INTO officer_identity_evidence(reference,case_id,object_key,sha256,recorded_at) VALUES(?,?,?,?,?)')
      .bind(reference,caseId,objectKey,digest,new Date().toISOString()).run();
    if(result.meta.changes!==1)throw new Error('Identity evidence write not confirmed');
  } catch (error) {
    const match=await db.prepare('SELECT reference FROM officer_identity_evidence WHERE reference=? AND case_id=? AND object_key=? AND sha256=?')
      .bind(reference,caseId,objectKey,digest).first<{reference:string}>();
    if(match?.reference!==reference)throw error;
  }
}
