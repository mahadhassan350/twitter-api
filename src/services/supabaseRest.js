export function supabaseRestEnabled() {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
}

export async function supabaseRequest(path, options = {}) {
  if (!supabaseRestEnabled()) {
    throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY are required.');
  }

  const baseUrl = process.env.SUPABASE_URL.replace(/\/$/, '');
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  const authorization = secretKey.startsWith('sb_secret_')
    ? {}
    : { authorization: `Bearer ${secretKey}` };
  const response = await fetch(`${baseUrl}/rest/v1${path}`, {
    ...options,
    headers: {
      apikey: secretKey,
      ...authorization,
      'content-type': 'application/json',
      prefer: 'return=representation',
      ...(options.headers || {})
    }
  });

  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(`Supabase REST failed with HTTP ${response.status}`);
    error.statusCode = response.status;
    error.body = data;
    throw error;
  }
  return data;
}
