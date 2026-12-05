param(
  [ValidateSet('Stage','Activate','Rollback','Cleanup')][string]$Mode='Stage',
  [ValidatePattern('^scoped-upstreams-[0-9]{8}-[0-9]{6}$')][string]$Release
)
$ErrorActionPreference='Stop'
if(!$Release){throw 'Explicit release name required'}
$root=Split-Path -Parent $PSScriptRoot
$ssh=@('-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-i','C:\Users\mahad\.ssh\twitter_api_deploy_ed25519')
$hostName='root@167.233.133.202'
$releasePath="/opt/twitter-api/.deploy-$Release"
$backupPath="/opt/twitter-api/backups/$Release"
$account17=Join-Path $root 'sessions\suspended-audit-20261101-033859-17\accounts.json'
$account18=Join-Path $root 'sessions\suspended-audit-20261101-033859-18\accounts.json'
$code=@('src/services/accountPool.js','src/services/accountStore.js')
$helpers=@('scripts/prepareScopedUpstreamAccounts.js','scripts/verifyScopedUpstreamStore.js','scripts/verifyScopedUpstreamRuntime.js','scripts/mergeOnboardingAccounts.js')
function Remote([string]$Command){& ssh @ssh $hostName $Command;if($LASTEXITCODE -ne 0){throw "Remote $Mode failed: $LASTEXITCODE"}}
function Upload([string]$Source,[string]$Target){& scp @ssh $Source "${hostName}:$Target";if($LASTEXITCODE -ne 0){throw "Upload failed: $Source"}}

if($Mode -eq 'Stage'){
  Remote "set -eu; test ! -e '$releasePath'; test ! -e '$backupPath'; install -d -m 700 '$releasePath' '$releasePath/src/services' '$releasePath/scripts' '$releasePath/candidate-data' '$backupPath/src/services'; docker inspect twitter-api-api-1 --format '{{.Image}}' > '$backupPath/image-id'; docker tag `$(cat '$backupPath/image-id') 'social-data-api:pre-$Release'; cp -p /opt/twitter-api/production-data/accounts.json '$backupPath/accounts.json'; cp -a /opt/twitter-api/production-data/. '$releasePath/candidate-data/'"
  foreach($file in $code){Remote "docker cp 'twitter-api-api-1:/app/$file' '$backupPath/$file'";Upload (Join-Path $root $file) "$releasePath/$file"}
  foreach($file in $helpers){Upload (Join-Path $root $file) "$releasePath/$file"}
  Upload (Join-Path $root 'deploy\Dockerfile.scoped-upstreams') "$releasePath/Dockerfile"
  Upload $account17 "$releasePath/account17.json"
  Upload $account18 "$releasePath/account18.json"
  Remote "set -eu; chmod 600 '$releasePath/account17.json' '$releasePath/account18.json'; docker run --rm --user 0:0 --entrypoint node -e ACCOUNT17_STORE_PATH=/work/account17.json -e ACCOUNT18_STORE_PATH=/work/account18.json -e SCOPED_UPSTREAM_STORE_PATH=/work/scoped.json -v '${releasePath}:/work' 'social-data-api:pre-$Release' /work/scripts/prepareScopedUpstreamAccounts.js; docker run --rm --user 0:0 --entrypoint node -e ACCOUNT_STORE_PATH=/data/accounts.json -e ONBOARDING_STORE_PATH=/work/scoped.json -v '${releasePath}:/work' -v '${releasePath}/candidate-data:/data' 'social-data-api:pre-$Release' /work/scripts/mergeOnboardingAccounts.js; docker run --rm --user 0:0 --entrypoint node -e ACCOUNT_STORE_PATH=/data/accounts.json -e EXPECTED_ACCOUNT_TOTAL=20 -v '${releasePath}:/work' -v '${releasePath}/candidate-data:/data' 'social-data-api:pre-$Release' /work/scripts/verifyScopedUpstreamStore.js; chown 1000:1000 '$releasePath/candidate-data/accounts.json'; docker build --build-arg BASE_IMAGE='social-data-api:pre-$Release' -t 'social-data-api:$Release' '$releasePath'; docker run -d --name '$Release-staging' --network twitter-api_default --env-file /opt/twitter-api/.env.production -e X_ACCOUNT_POOL_OFFSET=18 -e X_ACCOUNT_POOL_LIMIT=2 -e X_TRANSACTION_HEADER_REFRESH_ENABLED=true -e X_TRANSACTION_HEADER_GENERATOR_ENABLED=true -e X_TRANSACTION_HEADER_OPERATIONS=SearchTimeline,UserTweetsAndReplies --read-only --tmpfs /tmp:size=128m,mode=1777 --security-opt no-new-privileges:true --cap-drop ALL --cpus 0.5 --memory 768m -v '${releasePath}/candidate-data:/data:rw' -p 127.0.0.1:3011:3000 'social-data-api:$Release'; for n in 1 2 3 4 5 6; do curl -fsS --max-time 10 http://127.0.0.1:3011/readiness >/dev/null && break; sleep 2; done; curl -fsS --max-time 10 http://127.0.0.1:3011/readiness >/dev/null; docker exec -w /app '$Release-staging' node scripts/verifyScopedUpstreamRuntime.js"
}
elseif($Mode -eq 'Activate'){
  Remote "set -eu; test -f '$backupPath/image-id'; curl -fsS --max-time 10 http://127.0.0.1:3011/readiness >/dev/null; docker run --rm --user 0:0 --entrypoint node -e ACCOUNT_STORE_PATH=/data/accounts.json -e EXPECTED_ACCOUNT_TOTAL=20 -v '${releasePath}:/work' -v '${releasePath}/candidate-data:/data' 'social-data-api:$Release' /work/scripts/verifyScopedUpstreamStore.js; install -m 644 '$releasePath/src/services/accountPool.js' /opt/twitter-api/src/services/accountPool.js; install -m 644 '$releasePath/src/services/accountStore.js' /opt/twitter-api/src/services/accountStore.js; install -m 600 '$releasePath/candidate-data/accounts.json' /opt/twitter-api/production-data/accounts.json.new; chown 1000:1000 /opt/twitter-api/production-data/accounts.json.new; mv /opt/twitter-api/production-data/accounts.json.new /opt/twitter-api/production-data/accounts.json; docker tag 'social-data-api:$Release' social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api worker; for n in 1 2 3 4 5 6; do curl -fsS --max-time 10 https://api.xapihub.com/readiness >/dev/null && break; sleep 2; done; docker exec -e EXPECTED_ACCOUNT_TOTAL=20 -w /app twitter-api-api-1 node scripts/verifyScopedUpstreamStore.js; test `$(docker inspect twitter-api-worker-1 --format '{{.State.Status}}')` = running; docker rm -f '$Release-staging'; rm -f '$releasePath/account17.json' '$releasePath/account18.json' '$releasePath/scoped.json'; rm -rf '$releasePath/candidate-data'"
}
elseif($Mode -eq 'Rollback'){
  foreach($file in $code){Remote "install -m 644 '$backupPath/$file' '/opt/twitter-api/$file'"}
  Remote "set -eu; install -m 600 '$backupPath/accounts.json' /opt/twitter-api/production-data/accounts.json; docker tag `$(cat '$backupPath/image-id') social-data-api:latest; cd /opt/twitter-api; docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --no-build api worker"
}
elseif($Mode -eq 'Cleanup'){Remote "if docker container inspect '$Release-staging' >/dev/null 2>&1; then docker rm -f '$Release-staging'; fi"}
