param(
  [ValidateSet('Stage', 'Activate', 'Rollback')][string]$Mode = 'Stage',
  [ValidatePattern('^batch-weighted-[0-9]{8}-[0-9]{6}$')][string]$Release
)
$ErrorActionPreference = 'Stop'
if (!$Release) { throw 'Provide a unique, explicit release name.' }
$projectRoot = Split-Path -Parent $PSScriptRoot
$keyPath = 'C:\Users\mahad\.ssh\twitter_api_deploy_ed25519'
$remoteHost = 'root@167.233.133.202'
$sshOptions = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes', '-i', $keyPath)
$releasePath = "/opt/twitter-api/.deploy-$Release"
$backupPath = "/opt/twitter-api/backups/$Release"
function Remote([string]$Command) {
  & ssh @sshOptions $remoteHost $Command
  if ($LASTEXITCODE -ne 0) { throw "Remote $Mode step failed with exit $LASTEXITCODE." }
}
function CopyPayload([string]$Source, [string]$Target) {
  & scp @sshOptions (Join-Path $projectRoot $Source) "${remoteHost}:$releasePath/payload/$Target"
  if ($LASTEXITCODE -ne 0) { throw "Upload failed: $Source" }
}
if ($Mode -eq 'Stage') {
  Remote "set -eu; test ! -e '$releasePath'; test ! -e '$backupPath'; install -d -m 700 '$releasePath' '$backupPath'; install -d '$releasePath/payload/src/api/routes' '$releasePath/payload/src/services' '$releasePath/build'; cp -a /opt/twitter-api/Dockerfile /opt/twitter-api/package.json /opt/twitter-api/package-lock.json /opt/twitter-api/src /opt/twitter-api/scripts '$releasePath/build/'; docker inspect twitter-api-api-1 --format '{{.Image}}' > '$backupPath/image-id'; docker tag `$(cat '$backupPath/image-id') 'social-data-api:pre-$Release'; cp -a /opt/twitter-api/src/api/server.js '$backupPath/server.js'; cp -a /opt/twitter-api/.env.production '$backupPath/env.production'; cp -a /etc/nginx/snippets/twitter-api-proxy.conf '$backupPath/nginx-proxy.conf'"
  Remote "set -eu; cd /opt/twitter-api; tar -cf '$backupPath/batch-source.tar' src/api/server.js; for file in src/api/routes/batchX.js src/services/batchX.js src/services/batchWebX.js; do if test -f `$file; then tar -rf '$backupPath/batch-source.tar' `$file; fi; done"
  foreach ($file in @('src/api/server.js', 'src/api/routes/batchX.js', 'src/services/batchX.js', 'src/services/batchWebX.js')) { CopyPayload $file $file }
  CopyPayload 'deploy/nginx-batch-location.conf' 'nginx-batch-location.conf'
  CopyPayload 'openapi.rapidapi.json' 'openapi.rapidapi.json'
  Remote "set -eu; cp -a '$releasePath/payload/src/.' '$releasePath/build/src/'; docker build -t 'social-data-api:$Release' '$releasePath/build'; docker run -d --name '$Release-staging' --network twitter-api_default --env-file /opt/twitter-api/.env.production --env BATCH_X_READ_PROVIDER=web --env BATCH_X_MAX_CONCURRENT=2 --read-only --tmpfs /tmp:size=128m,mode=1777 --security-opt no-new-privileges:true --cap-drop ALL --cpus 0.5 --memory 768m -v /opt/twitter-api/production-data:/data:rw -p 127.0.0.1:3001:3000 'social-data-api:$Release'; printf 'Staged release: %s\n' '$Release'"
} elseif ($Mode -eq 'Activate') {
  Remote "set -eu; test -f '$backupPath/image-id'; docker image inspect 'social-data-api:$Release' >/dev/null; cp -a '$releasePath/payload/src/.' /opt/twitter-api/src/; install -m 644 '$releasePath/payload/nginx-batch-location.conf' /etc/nginx/snippets/twitter-api-batch-location.conf; grep -q '^include /etc/nginx/snippets/twitter-api-batch-location.conf;' /etc/nginx/snippets/twitter-api-proxy.conf || printf '\ninclude /etc/nginx/snippets/twitter-api-batch-location.conf;\n' >> /etc/nginx/snippets/twitter-api-proxy.conf; grep -q '^BATCH_X_MAX_CONCURRENT=' /opt/twitter-api/.env.production || printf '\nBATCH_X_MAX_CONCURRENT=2\n' >> /opt/twitter-api/.env.production; nginx -t; docker tag 'social-data-api:$Release' social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api; systemctl reload nginx; printf 'Activated release: %s\n' '$Release'"
} else {
  Remote "set -eu; test -f '$backupPath/image-id'; docker tag `$(cat '$backupPath/image-id') social-data-api:latest; if test -f '$backupPath/batch-source.tar'; then tar -xf '$backupPath/batch-source.tar' -C /opt/twitter-api; else cp -a '$backupPath/server.js' /opt/twitter-api/src/api/server.js; fi; cp -a '$backupPath/env.production' /opt/twitter-api/.env.production; cp -a '$backupPath/nginx-proxy.conf' /etc/nginx/snippets/twitter-api-proxy.conf; nginx -t; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api; systemctl reload nginx; printf 'Rolled back release: %s\n' '$Release'"
}
