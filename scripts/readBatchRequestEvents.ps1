param([ValidatePattern('^req-[a-zA-Z0-9]+$')][string]$RequestId)
$ErrorActionPreference='Stop'
if(!$RequestId){throw 'A specific request ID is required.'}
$filterCode=@'
const readline=require('node:readline');
const rows=readline.createInterface({input:process.stdin});
let count=0;
rows.on('line',line=>{let row;try{row=JSON.parse(line)}catch{return}
  if(row.reqId!==process.env.PROBE_REQUEST_ID)return;
  count++;
  console.log(JSON.stringify({time:row.time,request_id:row.reqId,event:row.msg,
    method:row.req?.method,route:row.req?.url?.split('?')[0],status:row.res?.statusCode??row.status,
    code:row.code,error_name:row.error_name,source:row.source}));
});
rows.on('close',()=>console.log(JSON.stringify({matching_log_events:count})));
'@
$encoded=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($filterCode))
$remoteCommand="docker logs --since 6h twitter-api-api-1 2>&1 | docker exec -i -e PROBE_REQUEST_ID=$RequestId twitter-api-api-1 node -e 'eval(Buffer.from(`"$encoded`",`"base64`" ).toString())'"
& ssh -i 'C:\Users\mahad\.ssh\twitter_api_deploy_ed25519' -o BatchMode=yes -o ConnectTimeout=10 root@167.233.133.202 $remoteCommand
if($LASTEXITCODE -ne 0){throw 'Request log inspection failed.'}
