import { failureIncidentSnapshot } from '../src/services/failureIncidentMonitor.js';

const snapshot = await failureIncidentSnapshot();
process.stdout.write(`${JSON.stringify(snapshot)}\n`);
