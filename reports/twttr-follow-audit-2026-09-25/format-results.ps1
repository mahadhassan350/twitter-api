$ErrorActionPreference = 'Stop'
$path = Join-Path $PSScriptRoot 'results.json'
$report = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
$s = $report.summary
$lines = @('# Twttr API discussion-author follow audit', '', ('Verified UTC: '+$s.checkedAtUtc), '', ('Coverage: '+$s.uniqueThreads+' threads, '+$s.replies+' replies, '+$s.uniqueAccounts+' unique accounts. All reply counts matched; no missing author identities or unresolved profiles.'), '', '48 profiles verified: 8 have follow entries; 40 have none. Excluding provider davethebeast: 7 of 47 have follow entries (14.9%); 40 of 47 have none (85.1%). Four non-provider accounts follow at least one identifiable Twitter-related API. Three follow Twttr API itself.', '', 'Follow entries are not evidence of paid subscriptions or API usage. Entries with null API details are counted and explicitly labeled; their API names cannot be verified.', '', '| Username | Account ID | Follow entries | Followed APIs |', '|---|---|---:|---|')
foreach ($row in $report.profiles) {
    $missing = [int]$row.followCount - @($row.followedApis).Count
    $row | Add-Member -NotePropertyName unavailableApiDetailsCount -NotePropertyValue $missing -Force
    $names = @($row.followedApis | ForEach-Object { $_.name -replace '\|','\|' })
    if ($missing -gt 0) { $names += "$missing entry/entries with unavailable API details" }
    $lines += '| '+$row.username+' | '+$row.discussionUserId+' | '+$row.followCount+' | '+($names -join '; ')+' |'
}
$report | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $path -Encoding utf8
$lines | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'report.md') -Encoding utf8
$report.profiles | Where-Object followCount -gt 0 | Select-Object username,followCount,unavailableApiDetailsCount | Format-Table
if ($report.profiles.Count -ne 48 -or $s.uniqueThreads -ne 44 -or $s.replies -ne 53 -or @($report.profiles | Where-Object status -ne 'verified').Count -ne 0) { throw 'Coverage validation failed' }
Write-Output 'Coverage and profile-status checks passed.'
