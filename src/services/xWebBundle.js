// Reading X's web app: where its application bundles live and which query ID
// each operation currently uses.
const MAIN_BUNDLE = /<script\b[^>]*\bsrc=["']([^"']*\/responsive-web\/client-web\/main\.[^"']+\.js)["']/i;
const QUERY_ID = /^[A-Za-z0-9_-]+$/;

export function mainBundleUrl(html) {
  const match = MAIN_BUNDLE.exec(html);
  if (!match) return null;
  const url = new URL(match[1], 'https://x.com');
  if (url.origin !== 'https://abs.twimg.com'
    || !/^\/responsive-web\/client-web\/main\.[A-Za-z0-9_-]+\.js$/.test(url.pathname)) {
    return null;
  }
  return url.toString();
}

export function queryIdFromBundle(bundle, operationName) {
  if (!QUERY_ID.test(operationName)) return null;
  const escaped = operationName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`queryId:"([A-Za-z0-9_-]+)",operationName:"${escaped}"`).exec(bundle);
  if (match) return match[1];
  const relay = new RegExp(`params:\\{id:"([A-Za-z0-9_-]+)",metadata:(?:\\{\\}|[A-Za-z_$][\\w$]*),name:"${escaped}",operationKind:"query"`).exec(bundle);
  return relay?.[1] || null;
}

export function communityBundleUrl(html) {
  return lazyBundleUrl(html, 'bundle.Communities');
}

export function jobSearchBundleUrl(html) {
  return lazyBundleUrl(html, 'bundle.JobSearch');
}

function lazyBundleUrl(html, name) {
  if (!mainBundleUrl(html)) return null;
  const escaped = name.replace(/\./g, '\\.');
  const chunk = new RegExp(`\\b([0-9]+):"${escaped}"`).exec(html)?.[1];
  if (!chunk) return null;
  const hash = new RegExp(`\\b${chunk}:"([a-f0-9]{16})"`).exec(html)?.[1];
  if (!hash || !/\)\[e\]\+"a\.js"/.test(html)) return null;
  return `https://abs.twimg.com/responsive-web/client-web/${name}.${hash}a.js`;
}
