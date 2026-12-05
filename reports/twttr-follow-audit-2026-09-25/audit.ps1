$ErrorActionPreference = 'Stop'
$apiId = 'api_dd5c329f-aa81-4b89-bc63-8d0511e8c725'
$outDir = $PSScriptRoot
$csrf = Invoke-RestMethod -Uri 'https://rapidapi.com/gateway/csrf' -SessionVariable rapidAuditSession -TimeoutSec 25
$headers = @{'csrf-token'=$csrf.csrfToken; 'rapid-client'='hub-service'; Origin='https://rapidapi.com'}
function Query($query, $variables) {
    $payload = @{query=$query; variables=$variables} | ConvertTo-Json -Depth 15 -Compress
    Invoke-RestMethod -Uri 'https://rapidapi.com/gateway/graphql' -Method Post -WebSession $rapidAuditSession -Headers $headers -ContentType 'application/json' -Body $payload -TimeoutSec 40
}
$threads = @{}
$offset = 0
$totals = @()
do {
    $r = Query 'query auditDiscussions($apiIds: [String!], $pagingArgs: PagingArgs) { getIssuesByApiIdsV2(apiIds: $apiIds, pagingArgs: $pagingArgs) { total data { id title commentsCount user { id username } comments { user { id username } } } } }' @{apiIds=@($apiId); pagingArgs=@{orderBy='createdAt'; offset=$offset; limit=20}}
    if ($r.errors) { throw ($r.errors.message -join '; ') }
    $page = $r.data.getIssuesByApiIdsV2
    $totals += [int]$page.total
    if (@($page.data).Count -eq 0 -and $offset -lt $page.total) { throw 'Unexpected empty discussion page' }
    foreach ($thread in $page.data) { $threads[[string]$thread.id] = $thread }
    $offset += @($page.data).Count
    Write-Output "Discussions collected: $($threads.Count)/$($page.total)"
} while ($offset -lt $page.total)
$missingReplies = @()
foreach ($thread in @($threads.Values)) {
    if (@($thread.comments).Count -ne [int]$thread.commentsCount -or -not $thread.user.username -or @($thread.comments | Where-Object { $null -ne $_ -and -not $_.user.username }).Count -gt 0) {
        $r = Query 'query auditDiscussion($issueId: Int) { getIssueByIdV2(issueId: $issueId) { id title commentsCount user { id username } comments { user { id username } } } }' @{issueId=[int]$thread.id}
        if ($r.errors) { throw ($r.errors.message -join '; ') }
        $detail = $r.data.getIssueByIdV2
        if ($null -eq $detail) { throw "No detail for discussion $($thread.id)" }
        $threads[[string]$thread.id] = $detail
        if (@($detail.comments).Count -ne [int]$detail.commentsCount) { $missingReplies += $detail.id }
    }
}
$accounts = @{}
$missingAuthors = 0
$replyCount = 0
foreach ($thread in $threads.Values) {
    $replyCount += @($thread.comments).Count
    $authors = @($thread.user) + @($thread.comments | ForEach-Object { $_.user })
    foreach ($author in $authors) {
        if (-not $author.username) { $missingAuthors++; continue }
        $key = [string]$author.username
        if (-not $accounts.ContainsKey($key)) { $accounts[$key] = @{id=[string]$author.id; username=$key; threadIds=@()} }
        $accounts[$key].threadIds += $thread.id
    }
}
$users = @($accounts.Values | Sort-Object username)
$results = @()
for ($i=0; $i -lt $users.Count; $i+=5) {
    $batch = @($users[$i..([Math]::Min($i+4,$users.Count-1))])
    $definitions = @(); $fields = @(); $variables = @{}
    for ($j=0; $j -lt $batch.Count; $j++) {
        $definitions += ('$w'+$j+': EntityWhereInput')
        $fields += ('p'+$j+': entity(where: $w'+$j+') { id username followedApis { api { id name slugifiedName owner { slugifiedName } } } }')
        $variables['w'+$j] = @{username=$batch[$j].username; type='User'}
    }
    $query = 'query auditProfiles('+($definitions -join ',')+') { '+($fields -join ' ')+' }'
    $response = $null; $failure = $null
    try { $response = Query $query $variables } catch { $failure = $_.Exception.Message }
    for ($j=0; $j -lt $batch.Count; $j++) {
        $alias = 'p'+$j
        $profile = if ($response.data) { $response.data.$alias } else { $null }
        $errors = @($response.errors | Where-Object { $null -ne $_ -and (-not $_.path -or $_.path[0] -eq $alias) })
        $status = if ($failure -or $errors.Count) {'error'} elseif ($null -eq $profile) {'unavailable'} elseif ([string]$profile.id -ne $batch[$j].id) {'identity_mismatch'} elseif ($null -eq $profile.followedApis) {'unavailable'} else {'verified'}
        $apis = @($profile.followedApis | Where-Object { $null -ne $_.api } | ForEach-Object { $_.api })
        $results += [pscustomobject]@{username=$batch[$j].username; discussionUserId=$batch[$j].id; profileId=$profile.id; status=$status; followCount=$(if($status -eq 'verified'){@($profile.followedApis).Count}else{$null}); unavailableApiDetailsCount=(@($profile.followedApis).Count-$apis.Count); followedApis=$apis; threadIds=@($batch[$j].threadIds|Sort-Object -Unique); error=$(if($failure){$failure}else{$errors.message -join '; '})}
    }
    Write-Output "Profiles checked: $($results.Count)/$($users.Count)"
}
$summary = [ordered]@{checkedAtUtc=[DateTime]::UtcNow.ToString('o'); apiId=$apiId; reportedThreadTotals=$totals; uniqueThreads=$threads.Count; replies=$replyCount; threadsWithReplyCountMismatch=$missingReplies; missingAuthorOccurrences=$missingAuthors; uniqueAccounts=$users.Count; verified=@($results|Where-Object status -eq 'verified').Count; followingAny=@($results|Where-Object {$_.status -eq 'verified' -and $_.followCount -gt 0}).Count; followingNone=@($results|Where-Object {$_.status -eq 'verified' -and $_.followCount -eq 0}).Count; unresolved=@($results|Where-Object status -ne 'verified').Count}
$report = [ordered]@{summary=$summary; profiles=$results; discussions=@($threads.Values|Sort-Object id)}
$report | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath (Join-Path $outDir 'results.json') -Encoding utf8
$lines = @('# Twttr API discussion-author follow audit', '', ('Checked UTC: '+$summary.checkedAtUtc), '', ('Coverage: '+$summary.uniqueThreads+' threads; '+$replyCount+' replies; '+$users.Count+' unique accounts.'), ('Verified profiles: '+$summary.verified+'. Following any API: '+$summary.followingAny+'. Following none: '+$summary.followingNone+'. Unresolved: '+$summary.unresolved+'.'), '', 'Includes discussion starters, reply authors, and the provider. Counts describe public profile responses, not subscriptions, API usage, or payment. Deleted/inaccessible content is outside this snapshot.', '', '| Username | Account ID | Status | Follow count | Followed APIs |', '|---|---|---|---:|---|')
foreach ($row in $results) {
    $names = ($row.followedApis | ForEach-Object { $_.name -replace '\|','\|' }) -join '; '
    if ($row.unavailableApiDetailsCount -gt 0) { $names += '; '+$row.unavailableApiDetailsCount+' additional follow entry/entries with unavailable API details' }
    $lines += '| '+$row.username+' | '+$row.discussionUserId+' | '+$row.status+' | '+$row.followCount+' | '+$names+' |'
}
$lines += @('', ('Author identities unavailable on '+$missingAuthors+' posts/replies, including after fetching individual thread details. These are occurrences, not necessarily distinct people.'))
$lines | Set-Content -LiteralPath (Join-Path $outDir 'report.md') -Encoding utf8
$summary | ConvertTo-Json -Depth 6
$results | Where-Object {$_.followCount -gt 0 -or $_.status -ne 'verified'} | Select-Object username,status,followCount,@{name='apis';expression={$_.followedApis.name -join '; '}} | ConvertTo-Json -Depth 5
