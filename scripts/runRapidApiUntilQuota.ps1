$ErrorActionPreference = 'Stop'

$workspace = Split-Path -Parent $PSScriptRoot
$keyFile = $env:RAPIDAPI_KEY_FILE
if ([string]::IsNullOrWhiteSpace($keyFile) -or -not (Test-Path -LiteralPath $keyFile)) {
  throw 'RAPIDAPI_KEY_FILE must point to a temporary file containing the customer key.'
}

$env:RAPIDAPI_KEY = (Get-Content -Raw -LiteralPath $keyFile).Trim()
Remove-Item -LiteralPath $keyFile -Force
$env:RAPIDAPI_KEY_FILE = $null
$env:RAPIDAPI_REQUESTS_PER_SECOND = if ($env:RAPIDAPI_REQUESTS_PER_SECOND) {
  $env:RAPIDAPI_REQUESTS_PER_SECOND
} else {
  '4'
}
$env:RAPIDAPI_LOAD_REQUESTS = if ($env:RAPIDAPI_LOAD_REQUESTS) {
  $env:RAPIDAPI_LOAD_REQUESTS
} else {
  '200000'
}
$env:RAPIDAPI_SKIP_PATHS = if ($null -ne $env:RAPIDAPI_SKIP_PATHS) {
  $env:RAPIDAPI_SKIP_PATHS
} else {
  '/media/download'
}
$env:RAPIDAPI_CUSTOMER_REPORT = if ($env:RAPIDAPI_CUSTOMER_REPORT) {
  $env:RAPIDAPI_CUSTOMER_REPORT
} else {
  'reports/rapidapi-load-until-quota.json'
}

$stdoutPath = Join-Path $workspace 'tmp\rapidapi-load-until-quota.stdout.log'
$stderrPath = Join-Path $workspace 'tmp\rapidapi-load-until-quota.stderr.log'
$supervisorPath = Join-Path $workspace 'tmp\rapidapi-load-until-quota.supervisor.log'
$reportPath = Join-Path $workspace $env:RAPIDAPI_CUSTOMER_REPORT
$attempt = 0

Set-Location $workspace
while ($true) {
  $attempt += 1
  Add-Content -LiteralPath $supervisorPath -Value "$(Get-Date -Format o) starting attempt $attempt"
  & node scripts/rapidApiCustomerAudit.js --load 1>> $stdoutPath 2>> $stderrPath
  $exitCode = $LASTEXITCODE

  $quotaExhausted = $false
  if (Test-Path -LiteralPath $reportPath) {
    try {
      $report = Get-Content -Raw -LiteralPath $reportPath | ConvertFrom-Json
      $quotaExhausted = $report.quota_exhausted -eq $true
    } catch {
      Add-Content -LiteralPath $supervisorPath -Value "$(Get-Date -Format o) report read failed: $($_.Exception.Message)"
    }
  }

  Add-Content -LiteralPath $supervisorPath -Value "$(Get-Date -Format o) attempt $attempt exited $exitCode; quota_exhausted=$quotaExhausted"
  if ($quotaExhausted) {
    Add-Content -LiteralPath $supervisorPath -Value "$(Get-Date -Format o) completed"
    break
  }

  Start-Sleep -Seconds 5
}
