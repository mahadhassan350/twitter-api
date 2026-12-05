// Existing onboarding CLI, isolated store. Credentials arrive only on stdin.
import {resolve,join,sep} from 'node:path';
import {access} from 'node:fs/promises';
import {appendFileSync} from 'node:fs';
import puppeteer from 'puppeteer';
const root=resolve(process.argv[2]||'');
const allowed=resolve('sessions')+sep;
if(!root.startsWith(allowed))throw new Error('Onboarding directory must be inside workspace sessions');
try{await access(join(root,'accounts.json'));throw new Error('Refusing to reuse an existing onboarding account store')}catch(e){if(e.code!=='ENOENT')throw e;}
Object.assign(process.env,{
 X_CREDENTIALS_PATH:'-',ACCOUNT_STORE_PATH:join(root,'accounts.json'),OPERATION_STORE_PATH:join(root,'operations.json'),
 X_AUTO_PROFILE_ROOT:join(root,'profiles'),X_PROFILE_DIRS_OUTPUT:join(root,'profile-dirs.local.txt'),
 X_AUTO_ACCOUNT_OFFSET:'0',X_AUTO_ACCOUNT_LIMIT:'1',X_AUTO_CLEAN_PROFILES:'false',X_OPERATION_DISCOVERY_ENABLED:'false',
 X_AUTO_LOGIN_HEADLESS:'true',X_BROWSER_HEADLESS:'true',X_AUTO_LOGIN_WAIT_MS:'45000',X_AUTO_INTERACTIVE_WAIT_MS:'0',
 X_BOOTSTRAP_BROWSER_CHANNEL:'',X_BROWSER_CHANNEL:'',
 X_BOOTSTRAP_URL:'https://x.com/login',X_BROWSER_REFRESH_URL:'https://x.com/home',
 X_BOOTSTRAP_EXECUTABLE_PATH:'C:/Program Files/Google/Chrome/Application/chrome.exe',
 X_BROWSER_EXECUTABLE_PATH:'C:/Program Files/Google/Chrome/Application/chrome.exe'
});
// Keep the normal Chromium sandbox for this Windows-only onboarding run.
const launch=puppeteer.launch.bind(puppeteer);
puppeteer.launch=options=>launch({...options,args:(options.args||[]).filter(arg=>!['--no-sandbox','--disable-setuid-sandbox'].includes(arg))});
const reasons=new Set(['logged_in','already_logged_in','login_timeout','manual_two_factor_required','manual_captcha_or_challenge_required',
 'account_locked','invalid_credentials','x_account_not_found','x_login_temporarily_rejected','manual_account_identifier_required','manual_verification_completed']);
const safeReason=value=>reasons.has(value)?value:/Timed out waiting/i.test(value||'')?'login_form_timeout':value?'onboarding_error':undefined;
const log=console.log.bind(console);
console.log=(...args)=>{
 for(const arg of args){
  let row;try{row=JSON.parse(arg)}catch{continue;}
  if(!row?.action)continue;
  const safe={action:row.action,...(row.stage?{stage:row.stage}:{}),...(row.ok===undefined?{}:{ok:row.ok}),
   ...(row.diagnostic?{diagnostic:row.diagnostic}:{}),
   ...(row.reason?{reason:safeReason(row.reason)}:{}),...(row.successfulAccounts===undefined?{}:{successfulAccounts:row.successfulAccounts,failedAccounts:row.failedAccounts}),
   ...(row.results?{results:row.results.map(r=>({ok:r.ok,reason:safeReason(r.reason)}))}: {})};
  appendFileSync(join(root,'status.jsonl'),JSON.stringify(safe)+'\n',{mode:0o600});log(JSON.stringify(safe));
 }
};
try{await import('./bootstrapXAccountsFromCredentials.js');}
catch(error){
 const safe={action:'onboarding_stopped',ok:false,reason:safeReason(error.message),error_type:error.name};
 appendFileSync(join(root,'status.jsonl'),JSON.stringify(safe)+'\n',{mode:0o600});log(JSON.stringify(safe));process.exitCode=1;
}
