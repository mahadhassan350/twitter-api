import { generateAuthorizedBrowserSession } from './sessionGenerator.js';
import { setRefillHandler } from '../services/tokenPool.js';

export function registerBrowserRefill() {
  if (process.env.BROWSER_REFILL_ENABLED !== 'true') {
    return false;
  }

  setRefillHandler(generateAuthorizedBrowserSession);
  return true;
}
