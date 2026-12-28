"""Offline transport only. Exercise the real owner capture, SQLite, tar and GPG."""
import hashlib, io, json, runpy, secrets, sys, tempfile, urllib.request
from pathlib import Path
from unittest.mock import patch

capture = runpy.run_path('scripts/owner-backup-capture.py')
snapshot = json.load(sys.stdin)
payload = b'synthetic-object'
key = 'synthetic/key'
metadata = dict(key=key, version='v1', etag='fixture', size=len(payload))

class Fixture:
    def open(self, request, timeout):
        assert request.full_url == 'https://fixture.invalid/'
        data = json.loads(request.data)
        action = data['action']
        if action == 'object':
            assert data == dict(action='object', key=key, version='v1', etag='fixture')
            body = payload
        else:
            body = json.dumps({
                'health': {'ok': True, 'read_only': True},
                'runtime': {'references': [], 'captured_at': 'fixture'},
                'database': snapshot,
                'objects': {'objects': [metadata], 'truncated': False}
            }[action]).encode()
        response = io.BytesIO(body)
        response.headers = {'Cache-Control': 'private, no-store', 'x-backup-version': 'v1'}
        return response

with tempfile.TemporaryDirectory() as temp, patch.object(urllib.request, 'build_opener', return_value=Fixture()):
    root = Path(temp)
    (root/'control').write_text(json.dumps(dict(token='fixture', expected_runtime_keys=[])))
    (root/'key').write_text(secrets.token_hex(32))
    def run(name):
        out = root/name
        with patch.object(sys, 'argv', ['capture','--url','https://fixture.invalid/','--output',str(out),'--control',str(root/'control'),'--key',str(root/'key')]):
            capture['main']()
        return out

    def refuse(name, reason):
        try:
            run(name)
        except ValueError as error:
            assert reason in str(error), str(error)
            assert not list((root/name).iterdir())
        else:
            raise AssertionError(name)

    table = next(t for t in snapshot['tables'] if t['name']=='officer_identity_evidence')
    row = table['rows'][0]
    row[-2][1] = 'absent'
    refuse('missing','uncaptured')
    row[-2][1] = key
    digest = row[-1][1]
    row[-1][1] = '0'*64
    refuse('corrupt','digest')
    row[-1][1] = digest
    snapshot['tables'].remove(table)
    refuse('partial','coverage')
    snapshot['tables'].append(table)
    out = run('complete')
    assert sorted(p.name for p in out.iterdir()) == ['LOKD-Production-Capture.tar.gpg','VERIFICATION.json']
    receipt = json.loads((out/'VERIFICATION.json').read_text())
    assert receipt['application_data_restore_verified'] and receipt['decrypted_files_match']
    assert receipt['full_production_recovery_complete'] is False
    assert receipt['archive_sha256'] == hashlib.sha256((out/'LOKD-Production-Capture.tar.gpg').read_bytes()).hexdigest()
    assert receipt['tables']==256 and receipt['rows']==256 and receipt['database_object_references']==1

    # Independently reopen the published archive. Apply the later, out-of-band
    # disposition to the actual restored SQLite bytes and captured object.
    import subprocess, tarfile
    home = root/'check'
    home.mkdir(mode=0o700)
    plain = subprocess.run(['gpg','--homedir',str(home),'--batch','--no-symkey-cache',
        '--pinentry-mode','loopback','--passphrase-file',str(root/'key'),
        '--decrypt',str(out/'LOKD-Production-Capture.tar.gpg')],check=True,capture_output=True).stdout
    with tarfile.open(fileobj=io.BytesIO(plain)) as archive:
        (root/'restored.sqlite').write_bytes(archive.extractfile('./restored.sqlite').read())
        body = archive.extractfile('./objects/00000000.bin').read()
    subprocess.run(['node',str(Path('tests/fixtures/replay-disposition.mjs').resolve())],
                   cwd=root,check=True,input=body)
    print('Verified disposition replay on independently decrypted SQLite and object bytes')
