import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && !/^0+$/.test(value);
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);

export function checkApproval(approval, {head, current, checkout, tree, run, stage, receipt, provenance, recovery, now}) {
  if (!['install', 'migration', 'publish'].includes(stage) || !sha(head) ||
      head !== current || head !== checkout || head !== approval?.commit ||
      !sha(tree) || tree !== approval.tree || !/^[1-9]\d*$/.test(run) || approval.run !== run)
    throw new Error('Release source or validation run is no longer approved.');
  if (!Number.isSafeInteger(approval.expiresAt) || approval.expiresAt <= now ||
      approval.expiresAt > now + 3600000 || approval.forwardCompatible !== true ||
      !digest(approval.recoverySha256) || !digest(approval.receiptSha256) ||
      !digest(approval.provenanceSha256) || approval.provenanceSha256 !== provenance || approval.recoverySha256 !== recovery)
    throw new Error('Current recovery, compatibility and provenance approval required.');
  if (stage !== 'install' && receipt !== approval.receiptSha256)
    throw new Error('Candidate receipt does not match independent approval.');
}

// The reviewed digest covers Git object identities, paths and executable modes.
export function sourceProvenance() {
  const inventory = execFileSync('git', ['ls-tree','-rz','HEAD','--','package.json','package-lock.json','.npmrc','scripts','vendor','drizzle','.github/workflows'], {maxBuffer:8*1024*1024});
  if (!inventory.length) throw new Error('Missing release inventory.');
  return createHash('sha256').update(inventory).digest('hex');
}

export function recoveryDigest(raw, head, now) {
  let record;
  try { record = JSON.parse(raw); }
  catch { throw new Error('Recovery receipt missing or malformed.'); }
  if (!sha(head) || record?.candidate !== head || !digest(record.databaseSha256) ||
      !digest(record.objectsSha256) || !digest(record.configReferencesSha256) ||
      record.restoreVerified !== true || !Number.isSafeInteger(record.verifiedAt) ||
      record.verifiedAt > now || now - record.verifiedAt >= 3600000)
    throw new Error('A recent recovery receipt for this candidate is required.');
  return createHash('sha256').update(raw).digest('hex');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , stage, current] = process.argv;
  const git = ref => execFileSync('git', ['rev-parse', ref], {encoding:'utf8'}).trim();
  let approval;
  try { approval = JSON.parse(process.env.APPROVAL); }
  catch { throw new Error('Missing or invalid independent approval.'); }
  checkApproval(approval, {stage, current, head:process.env.HEAD_SHA, run:process.env.VALIDATION_RUN,
    provenance:sourceProvenance(), recovery:recoveryDigest(process.env.RECOVERY_RECEIPT,process.env.HEAD_SHA,Date.now()),
    checkout:git('HEAD'), tree:git('HEAD^{tree}'), now:Date.now(),
    receipt:stage === 'install' ? undefined : createHash('sha256').update(readFileSync('.sites-runtime/release/candidate.json')).digest('hex')});
}
