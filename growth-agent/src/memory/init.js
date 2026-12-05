/** Creates the agent's memory tables (or the JSON file). Safe to re-run. */

import memory from './store.js';

const info = await memory.init();
console.log(`Memory ready: ${info.backend}`);
console.log(`Location:     ${info.location}`);
await memory.close();
