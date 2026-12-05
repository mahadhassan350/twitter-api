const r=await fetch('https://twitter-x-api8.p.rapidapi.com/posts/details-by-ids',{
 headers:{'x-rapidapi-key':process.env.RAPIDAPI_KEY,'x-rapidapi-host':'twitter-x-api8.p.rapidapi.com'},signal:AbortSignal.timeout(20000)});
const b=await r.json();
console.log(JSON.stringify({status:r.status,body_keys:Object.keys(b),messages_type:typeof b.messages,message_type:typeof b.message,
  required_input_indicated:/required|missing|query parameter|invalid parameter/i.test(JSON.stringify(b))}));
