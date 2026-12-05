const host = "twitter-x-api8.p.rapidapi.com";
const key = process.env.RAPIDAPI_KEY;

if (!key) throw new Error("Set RAPIDAPI_KEY before running this example.");

async function api(path, params) {
  const url = new URL(`https://${host}${path}`);
  Object.entries(params).forEach(([name, value]) => url.searchParams.set(name, value));
  const response = await fetch(url, {
    headers: { "x-rapidapi-host": host, "x-rapidapi-key": key },
  });
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
  return response.json();
}

const [profile, search] = await Promise.all([
  api("/user/by-username", { username: "elonmusk" }),
  api("/explore/search-twitter-v2", { q: "artificial intelligence" }),
]);

console.log(JSON.stringify({ profile: profile.data, search: search.data }, null, 2));
