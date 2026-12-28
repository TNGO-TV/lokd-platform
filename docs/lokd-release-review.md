# Review evidence for a held release

The existing independent reviewer must verify the exact source commit, candidate receipt, toolchain, recovery evidence and forward compatibility before authorizing a release. Unset or incomplete approval keeps release closed. This check does not provide a recovery drill, a signature, or protected-ref enforcement.

The release guard consumes two independently supplied, non-secret repository variable values. No customer, account, credential or location values belong in either record.

- `LOKD_RECOVERY_RECEIPT` is a JSON object. It binds the candidate commit in `candidate` to lowercase SHA-256 digests of the database, object inventory and configuration references in `databaseSha256`, `objectsSha256` and `configReferencesSha256`. It requires `restoreVerified` to be true and `verifiedAt` to be an epoch millisecond timestamp less than an hour old. Only record a verified isolated restore.
- `LOKD_RELEASE_APPROVAL` binds the exact commit and tree in `commit` and `tree`, the validation run ID as a decimal string in `run`, a future epoch millisecond `expiresAt` within one hour, and a true `forwardCompatible` after testing the previous reader against the migrated schema. `receiptSha256` covers the candidate file bytes. `recoverySha256` covers the exact UTF-8 bytes of the recovery record. `provenanceSha256` covers the raw output of `git ls-tree -rz HEAD -- package.json package-lock.json .npmrc scripts vendor drizzle .github/workflows` on the independently reviewed commit.

The source inventory includes tracked paths, modes and Git object IDs. Review the contents separately. The install cache approval, when a seed is supplied, is separate. Approval values are never generated from the deployment job itself. If a check fails after migration, keep publication stopped and verify the existing application against the changed schema before considering another release.
