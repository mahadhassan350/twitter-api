param(
 [ValidateSet('Stage','Activate','Rollback','Cleanup')][string]$Mode='Stage',
 [ValidatePattern('^fresh-responses-[0-9]{8}-[0-9]{6}$')][string]$Release
)
$ErrorActionPreference='Stop'
if(!$Release){throw 'Explicit release required'}
$projectRoot=Split-Path -Parent $PSScriptRoot
$sshOptions=@('-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-i','C:\Users\mahad\.ssh\twitter_api_deploy_ed25519')
$remoteHost='root@167.233.133.202'
$releasePath="/opt/twitter-api/.deploy-$Release"
$backupPath="/opt/twitter-api/backups/$Release"
$files=@('src/api/server.js','src/api/readThrough.js','src/services/batchWebX.js','src/workers/fetchWorker.js')
$protected='src/services/xGraphqlProvider.js src/services/normalizer.js src/services/apiKeys.js src/services/accountPool.js src/services/customerStore.js src/api/routes/batchX.js src/services/batchThrottle.js src/services/batchStateStore.js src/api/routes/user.js src/api/routes/tweet.js'
function Remote([string]$Command){& ssh @sshOptions $remoteHost $Command;if($LASTEXITCODE -ne 0){throw "Remote $Mode failed: $LASTEXITCODE"}}
if($Mode -eq 'Stage'){
 Remote "set -eu; test ! -e '$releasePath'; test ! -e '$backupPath'; install -d -m 700 '$releasePath' '$backupPath'; install -d '$releasePath/src/api' '$releasePath/src/services' '$releasePath/src/workers' '$backupPath/src/api' '$backupPath/src/services' '$backupPath/src/workers'; docker inspect twitter-api-api-1 --format '{{.Image}}' > '$backupPath/api-image'; docker inspect twitter-api-worker-1 --format '{{.Image}}' > '$backupPath/worker-image'; docker tag `$(cat '$backupPath/api-image') 'social-data-api:pre-$Release'; cp -p /opt/twitter-api/.env.production '$backupPath/env.production'; cp -p /opt/twitter-api/docker-compose.production.yml '$backupPath/compose.yml'; docker exec -w /app twitter-api-api-1 sha256sum $protected > '$backupPath/protected.before.sha256'"
 foreach($file in $files){Remote "docker cp 'twitter-api-api-1:/app/$file' '$backupPath/$file'"}
 foreach($file in ($files+@('src/services/responseCachePolicy.js'))){& scp @sshOptions (Join-Path $projectRoot $file) "${remoteHost}:$releasePath/$file";if($LASTEXITCODE -ne 0){throw "Upload failed: $file"}}
 foreach($pair in @(@('deploy/Dockerfile.fresh-responses','Dockerfile'),@('scripts/configureFreshResponses.py','configure.py'))){& scp @sshOptions (Join-Path $projectRoot $pair[0]) "${remoteHost}:$releasePath/$($pair[1])";if($LASTEXITCODE -ne 0){throw 'Helper upload failed'}}
 Remote "set -eu; docker build --build-arg BASE_IMAGE='social-data-api:pre-$Release' -t 'social-data-api:$Release' '$releasePath'; docker run -d --name '$Release-staging' --network twitter-api_default --env-file /opt/twitter-api/.env.production -e READ_THROUGH_CACHE_ENABLED=false -e LIVE_DATA_PLANE_ENABLED=false -e X_TRANSACTION_HEADER_REFRESH_ENABLED=true -e X_TRANSACTION_HEADER_GENERATOR_ENABLED=true -e X_TRANSACTION_HEADER_OPERATIONS=SearchTimeline,UserTweetsAndReplies --read-only --tmpfs /tmp:size=128m,mode=1777 --security-opt no-new-privileges:true --cap-drop ALL --cpus 0.5 --memory 768m -v /opt/twitter-api/production-data:/data:rw -p 127.0.0.1:3011:3000 'social-data-api:$Release'; docker exec -w /app '$Release-staging' sha256sum $protected > '$backupPath/protected.staging.sha256'; cmp '$backupPath/protected.before.sha256' '$backupPath/protected.staging.sha256'"
}elseif($Mode -eq 'Activate'){
 Remote "set -eu; curl -fsS --max-time 15 http://127.0.0.1:3011/readiness > /dev/null; python3 '$releasePath/configure.py'"
 foreach($file in ($files+@('src/services/responseCachePolicy.js'))){Remote "install -m 644 '$releasePath/$file' '/opt/twitter-api/$file'"}
 Remote "set -eu; docker tag 'social-data-api:$Release' social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api worker; docker exec -w /app twitter-api-api-1 sha256sum $protected > '$backupPath/protected.after.sha256'; cmp '$backupPath/protected.before.sha256' '$backupPath/protected.after.sha256'"
}elseif($Mode -eq 'Rollback'){
 foreach($file in $files){Remote "install -m 644 '$backupPath/$file' '/opt/twitter-api/$file'"}
 Remote "set -eu; cp -p '$backupPath/env.production' /opt/twitter-api/.env.production; cp -p '$backupPath/compose.yml' /opt/twitter-api/docker-compose.production.yml; docker tag `$(cat '$backupPath/api-image') social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api"
 Remote "set -eu; docker tag `$(cat '$backupPath/worker-image') social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build worker; docker tag `$(cat '$backupPath/api-image') social-data-api:latest"
}else{Remote "docker rm -f '$Release-staging'"}
