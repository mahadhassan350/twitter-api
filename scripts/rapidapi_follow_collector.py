"""Collect accessible RapidAPI follows with checkpoints and a numeric-lookup preflight.

Uses Python's standard library. Does not send messages or infer paid subscriptions.
"""
import argparse
import http.cookiejar
import json
import os
import re
from pathlib import Path
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from http.cookies import SimpleCookie

BASE = 'https://rapidapi.com'
PROFILE_QUERY = '''query FollowAudit($where: EntityWhereInput) {
  entity(where: $where) { id username followedApis { api {
    id name slugifiedName category apiCategory { name }
    owner { slugifiedName }
  } } }
}'''
ID_QUERY = 'query ResolveAccount($id: ID!) { entityById(id: $id) { id username type } }'


class StopCollection(RuntimeError):
    pass


def infer_api_type(name):
    """Name-based label only; retain the official marketplace category separately."""
    for label, pattern in [
        ('Twitter-X', r'\btwitter\b|twttr|\bx\s*(?:/|\s)?\s*api\b'),
        ('YouTube', r'youtube|ytstream'), ('TikTok', r'tiktok'),
        ('LinkedIn', r'linkedin'), ('Instagram', r'instagram'),
        ('Facebook', r'facebook'), ('Maps', r'\bmaps?\b|geocod'),
        ('Finance', r'yfinance|tradingview|\bstocks?\b|\bfinance\b'),
        ('Travel', r'airbnb|\bflights?\b|\bhotels?\b'),
        ('Jobs', r'\bjobs?\b'), ('Weather', r'\bweather\b'),
    ]:
        if re.search(pattern, name or '', re.IGNORECASE):
            return label
    return 'Other-or-unknown'


class Client:
    def __init__(self, interval=2):
        self.interval = interval
        self.last_request = 0
        self.csrf = None
        jar = http.cookiejar.CookieJar()
        # Optional existing session supplied by the operator; never stored in output.
        raw_cookie = os.environ.get('RAPIDAPI_SESSION_COOKIE', '')
        parsed = SimpleCookie()
        parsed.load(raw_cookie)
        for name, morsel in parsed.items():
            jar.set_cookie(http.cookiejar.Cookie(
                0, name, morsel.value, None, False, 'rapidapi.com', False,
                False, '/', True, True, None, True, None, None, {}))
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

    def request(self, path, payload=None):
        for attempt in range(3):
            time.sleep(max(0, self.interval - (time.monotonic() - self.last_request)))
            headers = {'Accept': 'application/json', 'rapid-client': 'hub-service',
                       'Origin': BASE, 'User-Agent': 'RapidAPI-follow-audit/1.0'}
            if self.csrf:
                headers['csrf-token'] = self.csrf
            data = None
            if payload is not None:
                data = json.dumps(payload).encode()
                headers['Content-Type'] = 'application/json'
            req = urllib.request.Request(BASE + path, data=data, headers=headers)
            self.last_request = time.monotonic()
            try:
                with self.opener.open(req, timeout=40) as response:
                    return json.load(response)
            except urllib.error.HTTPError as exc:
                if exc.code in (401, 403, 419, 429):
                    raise StopCollection(f'HTTP {exc.code}: stopped; fix session/access or wait for the service limit. No bypass attempted.') from None
                if exc.code < 500 or attempt == 2:
                    raise StopCollection(f'HTTP {exc.code}; collection stopped without marking this account complete.') from None
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                if attempt == 2:
                    raise StopCollection('Network request failed after three attempts; rerun to resume.') from None
            except (ValueError, UnicodeError):
                raise StopCollection('Response was not valid JSON; collection stopped.') from None
            time.sleep(2 ** (attempt + 1))

    def connect(self):
        result = self.request('/gateway/csrf')
        self.csrf = result.get('csrfToken')
        if not self.csrf:
            raise StopCollection('No CSRF token returned.')

    def query(self, query, variables):
        result = self.request('/gateway/graphql', {'query': query, 'variables': variables})
        if result.get('errors'):
            # Do not print arbitrary server bodies, which may contain session details.
            codes = sorted({e.get('extensions', {}).get('code', 'GRAPHQL_ERROR') for e in result['errors']})
            raise StopCollection('GraphQL error: ' + ', '.join(codes))
        if not isinstance(result.get('data'), dict):
            raise StopCollection('Missing GraphQL data; not treating this as zero follows.')
        return result['data']

    def profile(self, username):
        return self.query(PROFILE_QUERY, {'where': {'username': username, 'type': 'User'}}).get('entity')

    def resolve(self, account_id):
        return self.query(ID_QUERY, {'id': str(account_id)}).get('entityById')

    def check_numeric_lookup(self, control_username):
        control = self.profile(control_username)
        if not control or not control.get('id'):
            raise StopCollection('The known control profile could not be read; ID scanning disabled.')
        resolved = self.resolve(control['id'])
        if not resolved or str(resolved.get('id')) != str(control['id']) or resolved.get('username') != control.get('username'):
            raise StopCollection('NUMERIC LOOKUP UNAVAILABLE: the ID resolver did not return the known control account. No ID range was scanned. Use --usernames with known public usernames, or a session where this lookup is available.')


def open_db(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.executescript('''
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY, username TEXT NOT NULL, follow_count INTEGER NOT NULL,
        unknown_api_count INTEGER NOT NULL, checked_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS follows (
        account_id TEXT NOT NULL, api_id TEXT NOT NULL, api_name TEXT,
        category TEXT NOT NULL, api_slug TEXT, owner_slug TEXT,
        PRIMARY KEY(account_id, api_id));
      CREATE INDEX IF NOT EXISTS follows_category ON follows(category);
      CREATE TABLE IF NOT EXISTS checkpoints (
        source_key TEXT PRIMARY KEY, status TEXT NOT NULL, account_id TEXT,
        checked_at TEXT NOT NULL);
    ''')
    if 'api_type' not in {row[1] for row in db.execute('PRAGMA table_info(follows)')}:
        db.execute('ALTER TABLE follows ADD COLUMN api_type TEXT')
    for api_id, name in db.execute('SELECT DISTINCT api_id,api_name FROM follows WHERE api_type IS NULL').fetchall():
        db.execute('UPDATE follows SET api_type=? WHERE api_id=?', (infer_api_type(name), api_id))
    db.commit()
    return db


def record(db, key, profile, expected_id=None):
    now = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    if profile is None or profile.get('followedApis') is None:
        with db:
            db.execute('INSERT OR REPLACE INTO checkpoints VALUES (?,?,?,?)',
                       (key, 'unavailable', None, now))
        return 'unavailable'
    account_id = str(profile.get('id', ''))
    username = profile.get('username')
    entries = profile['followedApis']
    if not account_id or not username or not isinstance(entries, list):
        raise StopCollection('Malformed profile response; not marking it complete.')
    if expected_id is not None and account_id != str(expected_id):
        raise StopCollection('Profile ID mismatch; not recording a follow result.')
    known = [entry['api'] for entry in entries if entry and entry.get('api')]
    with db:
        db.execute('INSERT OR REPLACE INTO accounts VALUES (?,?,?,?,?)',
                   (account_id, username, len(entries), len(entries)-len(known), now))
        db.execute('DELETE FROM follows WHERE account_id=?', (account_id,))
        for api in known:
            category = (api.get('apiCategory') or {}).get('name') or api.get('category') or 'Uncategorized'
            db.execute('INSERT OR REPLACE INTO follows (account_id,api_id,api_name,category,api_slug,owner_slug,api_type) VALUES (?,?,?,?,?,?,?)',
                       (account_id, api['id'], api.get('name'), str(category),
                        api.get('slugifiedName'), (api.get('owner') or {}).get('slugifiedName'), infer_api_type(api.get('name'))))
        db.execute('INSERT OR REPLACE INTO checkpoints VALUES (?,?,?,?)',
                   (key, 'verified', account_id, now))
    return 'verified'


def export(db, directory):
    directory.mkdir(parents=True, exist_ok=True)
    queries = {
        'accounts-with-follows.jsonl': 'SELECT * FROM accounts WHERE follow_count>0 ORDER BY CAST(id AS INTEGER)',
        'follows-by-category.jsonl': '''SELECT f.category, a.id AS account_id, a.username,
            f.api_id, f.api_name, f.owner_slug, f.api_slug FROM follows f
            JOIN accounts a ON a.id=f.account_id ORDER BY f.category, f.api_name, a.username''',
        'unavailable-lookups.jsonl': "SELECT * FROM checkpoints WHERE status='unavailable'",
        'follows-by-type.jsonl': '''SELECT f.api_type AS inferred_api_type, f.category,
            a.id AS account_id, a.username, f.api_id, f.api_name FROM follows f
            JOIN accounts a ON a.id=f.account_id ORDER BY f.api_type, f.api_name, a.username''',
    }
    for filename, query in queries.items():
        target = directory / filename
        temp = target.with_suffix('.tmp')
        with temp.open('w', encoding='utf-8') as output:
            cursor = db.execute(query)
            columns = [column[0] for column in cursor.description]
            for row in cursor:
                output.write(json.dumps(dict(zip(columns, row)), ensure_ascii=False) + '\n')
        temp.replace(target)
    print('Exported JSONL files to', directory)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db', type=Path, default=Path('reports/rapidapi-follow-collector/follows.sqlite'))
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--usernames', type=Path, help='UTF-8 file, one public username per line')
    source.add_argument('--start-id', type=int)
    source.add_argument('--export-only', action='store_true')
    parser.add_argument('--end-id', type=int)
    parser.add_argument('--max-accounts', type=int, default=1000, help='New lookups this run; 0 means no cap')
    parser.add_argument('--interval', type=float, default=2, help='Seconds between requests (minimum 1)')
    parser.add_argument('--control-username', default='davethebeast')
    parser.add_argument('--refresh', action='store_true', help='Recheck entries already checkpointed')
    parser.add_argument('--export-dir', type=Path)
    args = parser.parse_args()
    if args.interval < 1 or args.max_accounts < 0:
        parser.error('interval must be >= 1 and max-accounts must be >= 0')
    if args.start_id is not None and (args.start_id < 1 or args.end_id is None or args.end_id < args.start_id):
        parser.error('ID mode requires 1 <= start-id <= end-id')
    db = open_db(args.db)
    output = args.export_dir or args.db.parent
    processed = 0
    try:
        if args.export_only:
            export(db, output)
            return 0
        client = Client(args.interval)
        client.connect()
        if args.start_id is not None:
            client.check_numeric_lookup(args.control_username)
            items = ((f'id:{i}', i) for i in range(args.start_id, args.end_id+1))
        else:
            with args.usernames.open(encoding='utf-8-sig') as source_file:
                names = dict.fromkeys(line.strip() for line in source_file if line.strip() and not line.lstrip().startswith('#'))
            items = ((f'user:{name}', name) for name in names)
        missing_streak = 0
        for key, value in items:
            if not args.refresh and db.execute('SELECT 1 FROM checkpoints WHERE source_key=?', (key,)).fetchone():
                continue
            if args.max_accounts and processed >= args.max_accounts:
                break
            expected = None
            if args.start_id is not None:
                resolved = client.resolve(value)
                if resolved and str(resolved.get('id')) != str(value):
                    raise StopCollection('ID resolver returned a different account; stopped.')
                profile = client.profile(resolved['username']) if resolved and resolved.get('username') else None
                expected = value
            else:
                profile = client.profile(value)
            status = record(db, key, profile, expected)
            processed += 1
            missing_streak = missing_streak+1 if status == 'unavailable' else 0
            print(f'{processed}: {key}: {status}', flush=True)
            if args.start_id is not None and missing_streak >= 20:
                raise StopCollection('20 consecutive unavailable IDs; stopped to avoid collecting misleading empty results. Use --refresh to retry them after investigating.')
        export(db, output)
        return 0
    except (StopCollection, OSError) as exc:
        print(str(exc), file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print('Stopped. Completed accounts are checkpointed; rerun the same command to resume.', file=sys.stderr)
        return 130
    finally:
        db.close()


if __name__ == '__main__':
    sys.exit(main())
