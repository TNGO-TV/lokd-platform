import {createHash} from 'node:crypto';
import {createReadStream, lstatSync, readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';

async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function installFingerprint(root, seed, npmVersion) {
  const hash = createHash('sha256');
  const record = item => hash.update(JSON.stringify(item) + '\n');
  record([process.version, process.platform, process.arch, npmVersion]);
  async function visit(path, label) {
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      for (const entry of readdirSync(path).sort()) await visit(join(path,entry), label+'/'+entry);
    } else if (stat.isFile()) {
      record([label, stat.mode & 0o111, await digest(path)]);
    } else throw new Error('Unsupported install input');
  }
  for (const name of ['package.json','package-lock.json','scripts','vendor']) await visit(join(root,name),name);
  await visit(seed,'seed');
  if (readFileSync(join(seed,'.sites-lockfile-sha256'),'utf8').trim() !== await digest(join(root,'package-lock.json')))
    throw new Error('Seed lockfile mismatch');
  return hash.digest('hex');
}

export async function requireApproval(root, seed, npmVersion, expected) {
  if (!/^[a-f0-9]{64}$/.test(expected ?? '')) throw new Error('Independent seed approval required');
  if (expected !== await installFingerprint(root,seed,npmVersion)) throw new Error('Unapproved install inputs');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await requireApproval(process.env.SITES_PROJECT_ROOT, process.argv[2],
    execFileSync('npm',['--version'],{encoding:'utf8'}).trim(), process.env.LOKD_APPROVED_INSTALL_SHA256);
}
