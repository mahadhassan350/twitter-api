param(
  [ValidateSet('Stage','Refresh','Activate','Rollback','Cleanup')][string]$Mode='Stage',
  [ValidatePattern('^batch-reliability-[0-9]{8}-[0-9]{6}$')][string]$Release
)
$ErrorActionPreference='Stop'
if(!$Release){throw 'An explicit release name is required.'}
$projectRoot=Split-Path -Parent $PSScriptRoot
$sshOptions=@('-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-i','C:\Users\mahad\.ssh\twitter_api_deploy_ed25519')
$remoteHost='root@167.233.133.202'
$releasePath="/opt/twitter-api/.deploy-$Release"
$backupPath="/opt/twitter-api/backups/$Release"
$legacyFiles='src/api/server.js src/api/routes/user.js src/api/routes/tweet.js src/api/routes/search.js src/api/routes/community.js src/api/routes/list.js src/api/routes/explore.js src/api/routes/misc.js src/api/routes/live.js'
function Remote([string]$Command){
  & ssh @sshOptions $remoteHost $Command
  if($LASTEXITCODE -ne 0){throw "Remote $Mode step failed: $LASTEXITCODE"}
}
function CopyPayload([string]$Source,[string]$Target){
  & scp @sshOptions (Join-Path $projectRoot $Source) "${remoteHost}:$releasePath/$Target"
  if($LASTEXITCODE -ne 0){throw "Upload failed: $Source"}
}
if($Mode -eq 'Stage'){
  Remote "set -eu; test ! -e '$releasePath'; test ! -e '$backupPath'; install -d -m 700 '$releasePath' '$backupPath'; install -d '$releasePath/src/api/routes' '$releasePath/src/services'; docker inspect twitter-api-api-1 --format '{{.Image}}' > '$backupPath/image-id'; docker tag `$(cat '$backupPath/image-id') 'social-data-api:pre-$Release'; cp -a /opt/twitter-api/src/api/routes/batchX.js '$backupPath/batchX.js'; cp -a /opt/twitter-api/src/services/batchWebX.js '$backupPath/batchWebX.js'; docker exec -w /app twitter-api-api-1 sha256sum $legacyFiles > '$backupPath/legacy.before.sha256'"
  foreach($file in @('src/api/routes/batchX.js','src/services/batchWebX.js','src/services/batchThrottle.js','src/services/batchStateStore.js')){CopyPayload $file $file}
  CopyPayload 'deploy/Dockerfile.batch-reliability' 'Dockerfile'
  Remote "set -eu; docker build --build-arg BASE_IMAGE='social-data-api:pre-$Release' -t 'social-data-api:$Release' '$releasePath'; docker run -d --name '$Release-staging' --network twitter-api_default --env-file /opt/twitter-api/.env.production -e X_TRANSACTION_HEADER_REFRESH_ENABLED=true -e X_TRANSACTION_HEADER_GENERATOR_ENABLED=true -e X_TRANSACTION_HEADER_OPERATIONS=SearchTimeline,UserTweetsAndReplies --read-only --tmpfs /tmp:size=128m,mode=1777 --security-opt no-new-privileges:true --cap-drop ALL --cpus 0.5 --memory 768m -v /opt/twitter-api/production-data:/data:rw -p 127.0.0.1:3011:3000 'social-data-api:$Release'; docker exec -w /app '$Release-staging' sha256sum $legacyFiles > '$backupPath/legacy.staged.sha256'; cmp '$backupPath/legacy.before.sha256' '$backupPath/legacy.staged.sha256'"
}elseif($Mode -eq 'Refresh'){
  Remote "set -eu; test -f '$backupPath/image-id'; test -d '$releasePath'"
  foreach($file in @('src/api/routes/batchX.js','src/services/batchWebX.js','src/services/batchThrottle.js','src/services/batchStateStore.js')){CopyPayload $file $file}
  CopyPayload 'deploy/Dockerfile.batch-reliability' 'Dockerfile'
  Remote "set -eu; docker build --build-arg BASE_IMAGE='social-data-api:pre-$Release' -t 'social-data-api:$Release' '$releasePath'; if docker container inspect '$Release-staging' > /dev/null 2>&1; then docker rm -f '$Release-staging'; fi; docker run -d --name '$Release-staging' --network twitter-api_default --env-file /opt/twitter-api/.env.production -e X_TRANSACTION_HEADER_REFRESH_ENABLED=true -e X_TRANSACTION_HEADER_GENERATOR_ENABLED=true -e X_TRANSACTION_HEADER_OPERATIONS=SearchTimeline,UserTweetsAndReplies --read-only --tmpfs /tmp:size=128m,mode=1777 --security-opt no-new-privileges:true --cap-drop ALL --cpus 0.5 --memory 768m -v /opt/twitter-api/production-data:/data:rw -p 127.0.0.1:3011:3000 'social-data-api:$Release'; docker exec -w /app '$Release-staging' sha256sum $legacyFiles > '$backupPath/legacy.staged.sha256'; cmp '$backupPath/legacy.before.sha256' '$backupPath/legacy.staged.sha256'"
}elseif($Mode -eq 'Activate'){
  Remote "set -eu; test -f '$backupPath/image-id'; curl -fsS --max-time 15 http://127.0.0.1:3011/readiness > /dev/null; install -m 644 '$releasePath/src/api/routes/batchX.js' /opt/twitter-api/src/api/routes/batchX.js; install -m 644 '$releasePath/src/services/batchWebX.js' /opt/twitter-api/src/services/batchWebX.js; install -m 644 '$releasePath/src/services/batchThrottle.js' /opt/twitter-api/src/services/batchThrottle.js; install -m 644 '$releasePath/src/services/batchStateStore.js' /opt/twitter-api/src/services/batchStateStore.js; docker tag 'social-data-api:$Release' social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api; docker exec -w /app twitter-api-api-1 sha256sum $legacyFiles > '$backupPath/legacy.after.sha256'; cmp '$backupPath/legacy.before.sha256' '$backupPath/legacy.after.sha256'"
}elseif($Mode -eq 'Rollback'){
  Remote "set -eu; test -f '$backupPath/image-id'; docker tag `$(cat '$backupPath/image-id') social-data-api:latest; cp -a '$backupPath/batchX.js' /opt/twitter-api/src/api/routes/batchX.js; cp -a '$backupPath/batchWebX.js' /opt/twitter-api/src/services/batchWebX.js; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api"
}else{
  Remote "docker rm -f '$Release-staging'"
}
