param([switch]$Full, [switch]$Relationships100, [switch]$ColdProfiles100, [switch]$FollowingOnly)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$batchSource = Get-Content -Raw -LiteralPath (Join-Path $projectRoot 'src/services/batchWebX.js')
$proofSource = Get-Content -Raw -LiteralPath (Join-Path $projectRoot 'scripts/batchWebLiveProof.js')
$helperSource = @'
function validId(value) { return typeof value === 'string' && /^[0-9]{1,19}$/.test(value); }
function apiError(statusCode, code, message, extras = {}) {
  return Object.assign(new Error(message), { statusCode, code, publicMessage: true, ...extras });
}
'@
$batchSource = $batchSource.Replace("import { apiError, validId } from './batchX.js';", $helperSource)
foreach ($module in @('accountPool', 'operationStore', 'cache', 'xOperationRefresh', 'metrics')) {
  $batchSource = $batchSource.Replace("'./$module.js'", "'file:///app/src/services/$module.js'")
}
$proofSource = $proofSource.Replace("import { createLiveWebBatchService } from '../src/services/batchWebX.js';", '')
$proofSource = $proofSource.Replace("'../src/services/metrics.js'", "'file:///app/src/services/metrics.js'")
$remoteCommand = 'docker exec -i'
if ($Full) { $remoteCommand += ' -e BATCH_WEB_PROOF_FULL=true' }
if ($Relationships100) { $remoteCommand += ' -e BATCH_WEB_PROOF_RELATIONSHIPS=100' }
if ($ColdProfiles100) { $remoteCommand += ' -e BATCH_WEB_PROOF_COLD_100=true' }
if ($FollowingOnly) { $remoteCommand += ' -e BATCH_WEB_PROOF_ONLY_FOLLOWING=true' }
$remoteCommand += ' twitter-api-api-1 node --input-type=module'
($batchSource + [Environment]::NewLine + $proofSource) | ssh -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=yes -i C:\Users\mahad\.ssh\twitter_api_deploy_ed25519 root@167.233.133.202 $remoteCommand
if ($LASTEXITCODE -ne 0) { throw "Isolated live proof exited with status $LASTEXITCODE." }
