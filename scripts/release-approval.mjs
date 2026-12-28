import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && !/^0+$/.test(value);
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);

export function checkApproval(approval, {head, current, checkout, tree, run, stage, receipt, now}) {
  if (!['install', 'migration', 'publish'].includes(stage) || !sha(head) ||
      head !== current || head !== checkout || head !== approval?.commit ||
      !sha(tree) || tree !== approval.tree || !/^[1-9]\d*$/.test(run) || approval.run !== run)
    throw new Error('Release source or validation run is no longer approved.');
  if (!Number.isSafeInteger(approval.expiresAt) || approval.expiresAt <= now ||
      approval.expiresAt > now + 3600000 || approval.forwardCompatible !== true ||
      !digest(approval.recoverySha256) || !digest(approval.receiptSha256) ||
      !digest(approval.provenanceSha256))
    throw new Error('Current recovery, compatibility and provenance approval required.');
  if (stage !== 'install' && receipt !== approval.receiptSha256)
    throw new Error('Candidate receipt does not match independent approval.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , stage, current] = process.argv;
  const git = ref => execFileSync('git', ['rev-parse', ref], {encoding:'utf8'}).trim();
  let approval;
  try { approval = JSON.parse(process.env.APPROVAL); }
  catch { throw new Error('Missing or invalid independent approval.'); }
  checkApproval(approval, {stage, current, head:process.env.HEAD_SHA, run:process.env.VALIDATION_RUN,
    checkout:git('HEAD'), tree:git('HEAD^{tree}'), now:Date.now(),
    receipt:stage === 'install' ? undefined : createHash('sha256').update(readFileSync('.sites-runtime/release/candidate.json')).digest('hex')});
}
