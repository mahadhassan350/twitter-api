import { createHash } from 'node:crypto';

export function stableHash(value) {
  return createHash('sha256')
    .update(JSON.stringify(sortObject(value)))
    .digest('hex')
    .slice(0, 24);
}

function sortObject(value) {
  if (Array.isArray(value)) {
    return value.map(sortObject);
  }

  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        acc[key] = sortObject(value[key]);
        return acc;
      }, {});
  }

  return value;
}
