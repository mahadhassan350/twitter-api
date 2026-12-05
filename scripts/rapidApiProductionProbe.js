const origin = process.env.PROBE_ORIGIN || 'http://127.0.0.1:3000';
const secret = process.env.RAPIDAPI_PROXY_SECRET;

if (!secret) {
  throw new Error('RAPIDAPI_PROXY_SECRET is required');
}

const paths = process.argv.slice(2);
if (!paths.length) {
  throw new Error('Pass one or more API paths to probe');
}

for (const path of paths) {
  const response = await fetch(`${origin}${path}`, {
    headers: {
      'X-RapidAPI-Proxy-Secret': secret,
      'X-RapidAPI-User': 'production-probe',
      'X-RapidAPI-Subscription': 'PRO'
    }
  });
  const body = await response.text();
  console.log(JSON.stringify({
    path,
    status: response.status,
    preview: body.slice(0, 160)
  }));
}
