param(
 [ValidateSet('Stage','Refresh','Activate','Rollback','Cleanup')][string]$Mode='Stage',
 [ValidatePattern('^endpoint-repair-[0-9]{8}-[0-9]{6}$')][string]$Release
)
$ErrorActionPreference='Stop'
if(!$Release){throw 'Explicit release name required'}
$projectRoot=Split-Path -Parent $PSScriptRoot
$sshOptions=@('-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-i','C:\Users\mahad\.ssh\twitter_api_deploy_ed25519')
$remoteHost='root@167.233.133.202'
$releasePath="/opt/twitter-api/.deploy-$Release"
$backupPath="/opt/twitter-api/backups/$Release"
$files=@('src/services/normalizer.js','src/services/xGraphqlProvider.js','src/services/xOperationRefresh.js','src/services/tweetBatchLookup.js','src/api/readThrough.js','src/api/routes/community.js')
$protected='src/api/server.js src/api/routes/user.js src/api/routes/tweet.js src/api/routes/search.js src/api/routes/list.js src/api/routes/explore.js src/api/routes/misc.js src/api/routes/live.js src/api/routes/batchX.js src/services/batchWebX.js src/services/batchThrottle.js src/services/batchStateStore.js'
function Remote([string]$Command){& ssh @sshOptions $remoteHost $Command;if($LASTEXITCODE -ne 0){throw "Remote $Mode failed: $LASTEXITCODE"}}
if($Mode -eq 'Stage'){
 Remote "set -eu; test ! -e '$releasePath'; test ! -e '$backupPath'; install -d -m 700 '$releasePath' '$backupPath'; install -d '$releasePath/src/services' '$releasePath/src/api/routes' '$backupPath/src/services' '$backupPath/src/api/routes'; docker inspect twitter-api-api-1 --format '{{.Image}}' > '$backupPath/image-id'; docker tag `$(cat '$backupPath/image-id') 'social-data-api:pre-$Release'; docker exec -w /app twitter-api-api-1 sha256sum $protected > '$backupPath/protected.before.sha256'"
 foreach($file in $files | Where-Object {$_ -ne 'src/services/tweetBatchLookup.js'}){Remote "docker cp 'twitter-api-api-1:/app/$file' '$backupPath/$file'"}
}
if($Mode -in @('Stage','Refresh')){
 Remote "set -eu; test -f '$backupPath/image-id'; test -d '$releasePath'"
 foreach($file in $files){& scp @sshOptions (Join-Path $projectRoot $file) "${remoteHost}:$releasePath/$file";if($LASTEXITCODE -ne 0){throw "Upload failed: $file"}}
 & scp @sshOptions (Join-Path $projectRoot 'deploy/Dockerfile.endpoint-repair') "${remoteHost}:$releasePath/Dockerfile";if($LASTEXITCODE -ne 0){throw 'Dockerfile upload failed'}
 Remote "set -eu; docker build --build-arg BASE_IMAGE='social-data-api:pre-$Release' -t 'social-data-api:$Release' '$releasePath'; if docker container inspect '$Release-staging' > /dev/null 2>&1; then docker rm -f '$Release-staging'; fi; docker run -d --name '$Release-staging' --network twitter-api_default --env-file /opt/twitter-api/.env.production -e X_TRANSACTION_HEADER_REFRESH_ENABLED=true -e X_TRANSACTION_HEADER_GENERATOR_ENABLED=true -e X_TRANSACTION_HEADER_OPERATIONS=SearchTimeline,UserTweetsAndReplies --read-only --tmpfs /tmp:size=128m,mode=1777 --security-opt no-new-privileges:true --cap-drop ALL --cpus 0.5 --memory 768m -v /opt/twitter-api/production-data:/data:rw -p 127.0.0.1:3011:3000 'social-data-api:$Release'; docker exec -w /app '$Release-staging' sha256sum $protected > '$backupPath/protected.staged.sha256'; cmp '$backupPath/protected.before.sha256' '$backupPath/protected.staged.sha256'"
}elseif($Mode -eq 'Activate'){
 Remote "set -eu; test -f '$backupPath/image-id'; curl -fsS --max-time 15 http://127.0.0.1:3011/readiness > /dev/null"
 foreach($file in $files){Remote "install -m 644 '$releasePath/$file' '/opt/twitter-api/$file'"}
 Remote "set -eu; docker tag 'social-data-api:$Release' social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api; docker exec -w /app twitter-api-api-1 sha256sum $protected > '$backupPath/protected.after.sha256'; cmp '$backupPath/protected.before.sha256' '$backupPath/protected.after.sha256'"
}elseif($Mode -eq 'Rollback'){
 foreach($file in $files | Where-Object {$_ -ne 'src/services/tweetBatchLookup.js'}){Remote "install -m 644 '$backupPath/$file' '/opt/twitter-api/$file'"}
 Remote "set -eu; docker tag `$(cat '$backupPath/image-id') social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api"
}elseif($Mode -eq 'Cleanup'){Remote "docker rm -f '$Release-staging'"}
