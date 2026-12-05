# Browser parity: every account talks to X through its own Chrome-fingerprinted
# client (impit), keeps the cookies X sets, builds transaction IDs from its own
# page and makes the background requests a real tab makes. Same base image and
# file list as operation-guard, plus the new modules and the impit install.
param(
  [ValidateSet('Stage','Activate','Rollback','Cleanup')][string]$Mode='Stage',
  [ValidatePattern('^browser-parity-[0-9]{8}-[0-9]{6}$')][string]$Release
)
$ErrorActionPreference='Stop'
if(!$Release){throw 'Explicit release name required'}
$root=Split-Path -Parent $PSScriptRoot
$ssh=@('-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-i','C:\Users\mahad\.ssh\twitter_api_deploy_ed25519')
$server='root@167.233.133.202'
$releasePath="/opt/twitter-api/.deploy-$Release"
$backupPath="/opt/twitter-api/backups/$Release"
# Releases are built on social-data-api:operation-guard-base, a single-layer
# flattening of production taken on 30 Nov 2026, not on the image currently
# running. Building each release on the last one added ~28 layers per deploy,
# and at 465 layers Docker refused to build ("mount options is too long"). Every
# file a release changes is in the list below, so base + list is the complete
# application, and the layer count stays fixed. pre-<release> is still tagged
# from the running image, so Rollback is unchanged.
$files=@(
  'src/services/xGraphqlProvider.js',
  'src/services/xOperationRefresh.js',
  'src/services/operationStore.js',
  'src/services/accountEgress.js',
  'src/services/accountPool.js',
  'src/services/readiness.js',
  'src/api/plugins/businessControls.js',
  'scripts/applyVerifiedOperations.js',
  'scripts/mergeStagedUpstreamAccounts.js',
  'scripts/auditSessionIsolation.js',
  'scripts/backfillAccountProfiles.js',
  'scripts/probeOperationWithTransaction.js',
  'scripts/setAccountProtectionTiers.js',
  'src/services/xFeatureDefaults.js',
  'src/services/xFeatureDefaults.data.js',
  'src/services/responseCachePolicy.js',
  'src/api/readThrough.js',
  'src/workers/fetchWorker.js',
  'src/services/batchWebX.js',
  'src/services/browserHeaders.js',
  'src/services/accountStore.js',
  'src/browser/transactionHeaderPool.js',
  'src/services/accountAdmission.js',
  'scripts/auditAccountSuspensions.js',
  'scripts/captureAttachedXSession.js',
  'src/services/normalizer.js',
  'src/services/searchCircuit.js',
  'src/api/server.js',
  'src/services/tweetBatchLookup.js',
  'src/api/routes/tweet.js',
  'src/services/browserClient.js',
  'src/services/accountCookies.js',
  'src/services/accountBrowserSession.js',
  'src/services/xWebBundle.js'
)
function Remote([string]$Command){& ssh @ssh $server $Command;if($LASTEXITCODE -ne 0){throw "Remote $Mode failed: $LASTEXITCODE"}}
function Upload([string]$Source,[string]$Target){& scp @ssh $Source "${server}:$Target";if($LASTEXITCODE -ne 0){throw "Upload failed: $Source"}}

if($Mode -eq 'Stage'){
  Remote "set -eu; test ! -e '$releasePath'; test ! -e '$backupPath'; install -d -m 700 '$releasePath/src/services' '$releasePath/src/browser' '$backupPath/src/browser' '$releasePath/src/api' '$releasePath/src/workers' '$releasePath/src/api/plugins' '$releasePath/src/api/routes' '$backupPath/src/api/routes' '$releasePath/scripts' '$backupPath/src/services' '$backupPath/src/api' '$backupPath/src/workers' '$backupPath/src/api/plugins' '$backupPath/scripts'; docker inspect twitter-api-api-1 --format '{{.Image}}' > '$backupPath/image-id'; docker tag `$(cat '$backupPath/image-id') 'social-data-api:pre-$Release'"
  foreach($file in $files){
    Remote "if docker exec twitter-api-api-1 test -f '/app/$file'; then docker cp 'twitter-api-api-1:/app/$file' '$backupPath/$file'; else touch '$backupPath/$file.absent'; fi"
    Upload (Join-Path $root $file) "$releasePath/$file"
  }
  Upload (Join-Path $root 'deploy\Dockerfile.browser-parity') "$releasePath/Dockerfile"
  Remote "set -eu; docker build --build-arg BASE_IMAGE='social-data-api:operation-guard-base' -t 'social-data-api:$Release' '$releasePath' 2>&1; docker run -d --name '$Release-staging' --network twitter-api_default --env-file /opt/twitter-api/.env.production -e X_BROWSER_BACKGROUND_ENABLED=false -e X_COOKIE_PERSIST_ENABLED=false --read-only --tmpfs /tmp:size=128m,mode=1777 --security-opt no-new-privileges:true --cap-drop ALL --cpus 0.5 --memory 768m -v /opt/twitter-api/production-data:/data:rw -p 127.0.0.1:3012:3000 'social-data-api:$Release'; for n in 1 2 3 4 5 6; do curl -fsS --max-time 10 http://127.0.0.1:3012/readiness >/dev/null && break; sleep 2; done; curl -fsS --max-time 10 http://127.0.0.1:3012/readiness >/dev/null; curl -fsS --max-time 20 -o /tmp/endpoint-readiness.json http://127.0.0.1:3012/endpoint-readiness; head -c 400 /tmp/endpoint-readiness.json"
}
elseif($Mode -eq 'Activate'){
  Remote "set -eu; test -f '$backupPath/image-id'; curl -fsS --max-time 10 http://127.0.0.1:3012/readiness >/dev/null"
  foreach($file in $files){Remote "install -m 644 '$releasePath/$file' '/opt/twitter-api/$file'"}
  Remote "set -eu; docker tag 'social-data-api:$Release' social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api worker 2>&1; for n in 1 2 3 4 5 6; do curl -fsS --max-time 10 http://127.0.0.1:3000/readiness >/dev/null && break; sleep 2; done; curl -fsS --max-time 10 http://127.0.0.1:3000/readiness; docker rm -f '$Release-staging'"
}
elseif($Mode -eq 'Rollback'){
  foreach($file in $files){Remote "if test -f '$backupPath/$file.absent'; then rm -f '/opt/twitter-api/$file'; else install -m 644 '$backupPath/$file' '/opt/twitter-api/$file'; fi"}
  Remote "set -eu; docker tag `$(cat '$backupPath/image-id') social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api worker"
}
elseif($Mode -eq 'Cleanup'){Remote "if docker container inspect '$Release-staging' >/dev/null 2>&1; then docker rm -f '$Release-staging'; fi"}
