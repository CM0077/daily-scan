"""Upload encrypted PC snapshots to the fixed private branch. Verify every write."""
import argparse
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from cryptography.fernet import Fernet

REPO = 'CM0077/daily-scan'
REPO_ID = 1495913792
BRANCH = 'pc-archive'
API = 'repos/' + REPO


def gh(*args, input=None):
    result = subprocess.run(['gh', 'api', *args], input=input, text=True, encoding='utf-8',
                            capture_output=True, check=True, timeout=90)
    return json.loads(result.stdout)


def destination(api):
    repo = api(API)
    if repo.get('private') is not True or repo.get('id') != REPO_ID:
        raise ValueError('Wrong archive destination')
    if api(API + '/branches/' + BRANCH).get('name') != BRANCH:
        raise ValueError('Archive branch missing')


def read_blob(path, api):
    item = api(path + '?ref=' + BRANCH)
    if item.get('encoding') == 'none':
        # The Contents endpoint omits data on files above 1 MiB.
        sha = item.get('sha', '')
        if not re.fullmatch('[a-f0-9]{40}', sha):
            raise ValueError('Missing archive blob')
        item = api(API + '/git/blobs/' + sha)
    if item.get('encoding') != 'base64' or not item.get('content'):
        raise ValueError('Missing archive contents')
    return base64.b64decode(item['content'])


def save_once(path, raw, cipher, api):
    payload = {'message': 'Encrypted PC archive', 'branch': BRANCH,
               'content': base64.b64encode(cipher.encrypt(raw)).decode()}
    try:
        api('-X', 'PUT', path, '--input', '-', input=json.dumps(payload))
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        # A lost response or existing file requires the same read-back as success.
        pass
    if cipher.decrypt(read_blob(path, api)) != raw:
        raise ValueError('Archive did not match the original')


def check_archive(key, api=gh):
    """A fixed, synthetic encrypted record, isolated from dated scan history."""
    cipher = Fernet(key)
    destination(api)
    raw = b'{"check":"Daily Scan private archive v1"}'
    path = API + '/contents/pc-archive/checks/round-trip-v1.fernet'
    try:
        existing = read_blob(path, api)
    except subprocess.CalledProcessError as exc:
        if 'HTTP 404' not in str(exc.stderr):
            raise
        save_once(path, raw, cipher, api)
    else:
        if cipher.decrypt(existing) != raw:
            raise ValueError('Archive check failed')


def sync(state, key, api=gh):
    cipher = Fernet(key)
    destination(api)
    count = 0
    for day in sorted((state / 'archive').glob('????-??-??')):
        if not day.is_dir() or day.is_symlink() or day.is_junction() or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', day.name):
            continue
        for p in sorted(day.glob('*.json')):
            if p.is_symlink() or not p.is_file():
                continue
            raw = json.dumps({p.name: json.loads(p.read_text(encoding='utf-8'))}, sort_keys=True,
                             separators=(',', ':'), allow_nan=False).encode()
            ident = hmac.new(base64.urlsafe_b64decode(key), raw, hashlib.sha256).hexdigest()
            path = f'{API}/contents/pc-archive/{day.name}/{ident}.fernet'
            marker = state / 'synced' / day.name / ident
            if marker.is_file():
                continue
            save_once(path, raw, cipher, api)
            marker.parent.mkdir(parents=True, exist_ok=True)
            marker.touch()
            count += 1
    return count


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--state', type=Path, required=True)
    args = parser.parse_args()
    try:
        print('New encrypted snapshots verified:', sync(args.state, os.environ['DAILY_SCAN_ARCHIVE_KEY'].encode()))
    except Exception:
        print('Encrypted archive sync failed safely', file=sys.stderr)
        sys.exit(1)
