param(
  [ValidateSet('Stage','Activate','Rollback','Cleanup')][string]$Mode='Stage',
  [ValidatePattern('^failure-monitor-[0-9]{8}-[0-9]{6}$')][string]$Release
)
$ErrorActionPreference='Stop'
if(!$Release){throw 'Explicit release name required'}
$root=Split-Path -Parent $PSScriptRoot
$ssh=@('-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-i','C:\Users\mahad\.ssh\twitter_api_deploy_ed25519')
$server='root@167.233.133.202'
$releasePath="/opt/twitter-api/.deploy-$Release"
$backupPath="/opt/twitter-api/backups/$Release"
$files=@('src/services/failureIncidentMonitor.js','src/api/plugins/businessControls.js','scripts/productionFailureIncidentSnapshot.js')
function Remote([string]$Command){& ssh @ssh $server $Command;if($LASTEXITCODE -ne 0){throw "Remote $Mode failed: $LASTEXITCODE"}}
function Upload([string]$Source,[string]$Target){& scp @ssh $Source "${server}:$Target";if($LASTEXITCODE -ne 0){throw "Upload failed: $Source"}}

if($Mode -eq 'Stage'){
  Remote "set -eu; test ! -e '$releasePath'; test ! -e '$backupPath'; install -d -m 700 '$releasePath/src/services' '$releasePath/src/api/plugins' '$releasePath/scripts' '$backupPath/src/services' '$backupPath/src/api/plugins' '$backupPath/scripts'; docker inspect twitter-api-api-1 --format '{{.Image}}' > '$backupPath/image-id'; docker tag `$(cat '$backupPath/image-id') 'social-data-api:pre-$Release'"
  foreach($file in $files){
    Remote "if docker exec twitter-api-api-1 test -f '/app/$file'; then docker cp 'twitter-api-api-1:/app/$file' '$backupPath/$file'; else touch '$backupPath/$file.absent'; fi"
    Upload (Join-Path $root $file) "$releasePath/$file"
  }
  Upload (Join-Path $root 'deploy\Dockerfile.failure-monitor') "$releasePath/Dockerfile"
  Remote "set -eu; docker build --build-arg BASE_IMAGE='social-data-api:pre-$Release' -t 'social-data-api:$Release' '$releasePath'; docker run -d --name '$Release-staging' --network twitter-api_default --env-file /opt/twitter-api/.env.production -e FAILURE_ALERT_THRESHOLD=10 --read-only --tmpfs /tmp:size=128m,mode=1777 --security-opt no-new-privileges:true --cap-drop ALL --cpus 0.5 --memory 768m -v /opt/twitter-api/production-data:/data:rw -p 127.0.0.1:3011:3000 'social-data-api:$Release'; for n in 1 2 3 4 5 6; do curl -fsS --max-time 10 http://127.0.0.1:3011/readiness >/dev/null && break; sleep 2; done; curl -fsS --max-time 10 http://127.0.0.1:3011/readiness >/dev/null; docker exec '$Release-staging' node scripts/productionFailureIncidentSnapshot.js"
}
elseif($Mode -eq 'Activate'){
  Remote "set -eu; test -f '$backupPath/image-id'; curl -fsS --max-time 10 http://127.0.0.1:3011/readiness >/dev/null"
  foreach($file in $files){Remote "install -m 644 '$releasePath/$file' '/opt/twitter-api/$file'"}
  Remote "set -eu; grep -q '^FAILURE_ALERT_THRESHOLD=' /opt/twitter-api/.env.production && sed -i 's/^FAILURE_ALERT_THRESHOLD=.*/FAILURE_ALERT_THRESHOLD=10/' /opt/twitter-api/.env.production || printf '\nFAILURE_ALERT_THRESHOLD=10\n' >> /opt/twitter-api/.env.production; docker tag 'social-data-api:$Release' social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api; for n in 1 2 3 4 5 6; do curl -fsS --max-time 10 http://127.0.0.1:3000/readiness >/dev/null && break; sleep 2; done; curl -fsS --max-time 10 http://127.0.0.1:3000/readiness >/dev/null; docker exec twitter-api-api-1 node scripts/productionFailureIncidentSnapshot.js; docker rm -f '$Release-staging'"
}
elseif($Mode -eq 'Rollback'){
  foreach($file in $files){Remote "if test -f '$backupPath/$file.absent'; then rm -f '/opt/twitter-api/$file'; else install -m 644 '$backupPath/$file' '/opt/twitter-api/$file'; fi"}
  Remote "set -eu; docker tag `$(cat '$backupPath/image-id') social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api"
}
elseif($Mode -eq 'Cleanup'){Remote "if docker container inspect '$Release-staging' >/dev/null 2>&1; then docker rm -f '$Release-staging'; fi"}
