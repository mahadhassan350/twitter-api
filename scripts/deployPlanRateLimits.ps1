param(
  [ValidateSet('Stage','Activate','Rollback','Cleanup')][string]$Mode='Stage',
  [ValidatePattern('^plan-rate-limits-[0-9]{8}-[0-9]{6}$')][string]$Release
)
$ErrorActionPreference='Stop'
if(!$Release){throw 'Explicit release name required'}
$root=Split-Path -Parent $PSScriptRoot
$ssh=@('-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-i','C:\Users\mahad\.ssh\twitter_api_deploy_ed25519')
$server='root@167.233.133.202'
$releasePath="/opt/twitter-api/.deploy-$Release"
$backupPath="/opt/twitter-api/backups/$Release"
$files=@('src/services/plans.js','src/api/plugins/businessControls.js')
function Remote([string]$Command){& ssh @ssh $server $Command;if($LASTEXITCODE -ne 0){throw "Remote $Mode failed: $LASTEXITCODE"}}
function Upload([string]$Source,[string]$Target){& scp @ssh $Source "${server}:$Target";if($LASTEXITCODE -ne 0){throw "Upload failed: $Source"}}

if($Mode -eq 'Stage'){
  Remote "set -eu; test ! -e '$releasePath'; test ! -e '$backupPath'; install -d -m 700 '$releasePath/src/services' '$releasePath/src/api/plugins' '$backupPath/src/services' '$backupPath/src/api/plugins'; docker inspect twitter-api-api-1 --format '{{.Image}}' > '$backupPath/image-id'; docker tag `$(cat '$backupPath/image-id') 'social-data-api:pre-$Release'"
  foreach($file in $files){Remote "docker cp 'twitter-api-api-1:/app/$file' '$backupPath/$file'";Upload (Join-Path $root $file) "$releasePath/$file"}
  Upload (Join-Path $root 'deploy\Dockerfile.plan-rate-limits') "$releasePath/Dockerfile"
  Remote "set -eu; docker build --build-arg BASE_IMAGE='social-data-api:pre-$Release' -t 'social-data-api:$Release' '$releasePath'; docker run -d --name '$Release-staging' --network twitter-api_default --env-file /opt/twitter-api/.env.production --read-only --tmpfs /tmp:size=128m,mode=1777 --security-opt no-new-privileges:true --cap-drop ALL --cpus 0.5 --memory 768m -v /opt/twitter-api/production-data:/data:rw -p 127.0.0.1:3011:3000 'social-data-api:$Release'; for n in 1 2 3 4 5 6; do curl -fsS --max-time 10 http://127.0.0.1:3011/readiness >/dev/null && break; sleep 2; done; curl -fsS --max-time 10 http://127.0.0.1:3011/readiness >/dev/null"
}
elseif($Mode -eq 'Activate'){
  Remote "set -eu; test -f '$backupPath/image-id'; curl -fsS --max-time 10 http://127.0.0.1:3011/readiness >/dev/null"
  foreach($file in $files){Remote "install -m 644 '$releasePath/$file' '/opt/twitter-api/$file'"}
  Remote "set -eu; docker tag 'social-data-api:$Release' social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api; for n in 1 2 3 4 5 6; do curl -fsS --max-time 10 http://127.0.0.1:3000/readiness >/dev/null && break; sleep 2; done; curl -fsS --max-time 10 http://127.0.0.1:3000/readiness >/dev/null; docker rm -f '$Release-staging'"
}
elseif($Mode -eq 'Rollback'){
  foreach($file in $files){Remote "install -m 644 '$backupPath/$file' '/opt/twitter-api/$file'"}
  Remote "set -eu; docker tag `$(cat '$backupPath/image-id') social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api"
}
elseif($Mode -eq 'Cleanup'){Remote "if docker container inspect '$Release-staging' >/dev/null 2>&1; then docker rm -f '$Release-staging'; fi"}
