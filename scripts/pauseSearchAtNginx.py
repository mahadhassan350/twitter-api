"""Self-expiring search admission pause. Run on the production host."""
import argparse
import datetime
import email.utils
import json
import pathlib
import re
import shutil
import subprocess
import time

parser = argparse.ArgumentParser()
parser.add_argument('--hours', type=float, default=1)
parser.add_argument('--paths', nargs='+', default=['/search', '/explore/search-twitter',
    '/explore/search-twitter-v2', '/explore/search-twitter-v3', '/explore/autocomplete'])
args = parser.parse_args()
if not 0 < args.hours <= 24:
    raise SystemExit('--hours must be greater than zero and no more than 24')
if any(not re.fullmatch(r'/[A-Za-z0-9_./-]+', path) for path in args.paths):
    raise SystemExit('--paths contains an invalid path')

started = int(time.time())
expires = started + round(args.hours * 3600)
stamp = datetime.datetime.fromtimestamp(started, datetime.timezone.utc).strftime('%Y%m%d-%H%M%S')
proxy = pathlib.Path('/etc/nginx/snippets/twitter-api-proxy.conf')
mapping = pathlib.Path('/etc/nginx/conf.d/twitter-search-maintenance.conf')
guard = pathlib.Path('/etc/nginx/snippets/twitter-search-maintenance.conf')
backup = pathlib.Path('/opt/twitter-api/backups') / ('search-pause-' + stamp)
backup.mkdir(parents=True)
for file in (proxy, mapping, guard):
    if file.exists():
        shutil.copy2(file, backup / file.name)
previous = {file: file.read_bytes() if file.exists() else None for file in (proxy, mapping, guard)}
retry_date = email.utils.formatdate(expires, usegmt=True)
body = json.dumps({'error': {'code': 'search_temporarily_paused',
    'message': 'Search is temporarily paused for upstream recovery. Retry after the specified time.',
    'retry_at': datetime.datetime.fromtimestamp(expires, datetime.timezone.utc).isoformat()}}, separators=(',', ':'))
# Exact epoch-second entries expire naturally; no timer or later reload is required.
lines = ['map $msec $twitter_search_epoch { ~^([0-9]+) $1; }',
         'map $twitter_search_epoch $twitter_search_pause_active {', '    default 0;']
lines += [f'    {second} 1;' for second in range(started, expires)]
path_pattern = '|'.join(re.escape(path.lstrip('/')) for path in args.paths)
lines += ['}', 'map "$twitter_search_pause_active:$uri" $twitter_search_maintenance {',
          '    default 0;',
          f'    ~^1:/({path_pattern})$ 1;', '}']
try:
    mapping.write_text('\n'.join(lines) + '\n')
    guard.write_text('if ($twitter_search_maintenance) { return 418; }\n'
        'error_page 418 = @twitter_search_maintenance;\n'
        'location @twitter_search_maintenance {\n'
        '    internal;\n    default_type application/json;\n'
        '    add_header Cache-Control "no-store" always;\n'
        f'    add_header Retry-After "{retry_date}" always;\n'
        '    add_header X-Search-Maintenance "active" always;\n'
        f"    return 503 '{body}';\n" + '}\n')
    include = 'include /etc/nginx/snippets/twitter-search-maintenance.conf;'
    existing = proxy.read_text()
    if include not in existing:
        proxy.write_text(include + '\n\n' + existing)
    subprocess.run(['nginx', '-t'], check=True)
    subprocess.run(['systemctl', 'reload', 'nginx'], check=True)
except BaseException:
    for file, data in previous.items():
        if data is None:
            file.unlink(missing_ok=True)
        else:
            file.write_bytes(data)
    raise
report = {'started_at': datetime.datetime.fromtimestamp(started, datetime.timezone.utc).isoformat(),
          'expires_at': datetime.datetime.fromtimestamp(expires, datetime.timezone.utc).isoformat(),
          'backup': str(backup), 'blocked_paths': args.paths,
          'automatic_expiration': True}
(backup / 'pause.json').write_text(json.dumps(report, indent=2))
print(json.dumps(report))
