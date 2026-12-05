// X rejects a GraphQL request with HTTP 400 and "The following features cannot
// be null: ..." when its schema has gained a feature switch that the stored
// template does not carry. That is the other half of template drift: the
// refresh path replaces a query ID but never the feature set, so a retired ID
// whose replacement demands newer switches used to need a person.
//
// These helpers read the switch names out of X's own complaint and fill them
// from values actually observed in a signed-in browser, so a template that has
// merely fallen behind repairs itself.
import { X_FEATURE_DEFAULTS } from './xFeatureDefaults.data.js';

export { X_FEATURE_DEFAULTS };

const MISSING_FEATURES = /following features cannot be null:\s*([^"}\n]+)/i;

// Feature names X named in its error body. Anything that is not a plain switch
// name is dropped rather than echoed back into a request.
export function missingFeatureNames(body = '') {
  const match = MISSING_FEATURES.exec(String(body ?? ''));
  if (!match) return [];
  return [...new Set(match[1]
    .split(',')
    .map((name) => name.trim().replace(/[^A-Za-z0-9_.]/g, ''))
    .filter((name) => name.length > 2 && name.length < 120))];
}

// A feature set that satisfies the complaint, or null when there is nothing to
// add — so callers can tell "repairable" from "retry would change nothing".
// A switch absent from the observed table defaults to false: present, without
// turning on response shapes the normalizer has never parsed.
export function withMissingFeatures(features = {}, names = []) {
  if (!names.length) return null;
  const next = { ...(features || {}) };
  let added = 0;
  for (const name of names) {
    if (Object.hasOwn(next, name)) continue;
    next[name] = Object.hasOwn(X_FEATURE_DEFAULTS, name) ? X_FEATURE_DEFAULTS[name] : false;
    added += 1;
  }
  return added ? next : null;
}
