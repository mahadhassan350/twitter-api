import { spawnSync } from 'node:child_process';

const steps = parseSteps(process.env.PROGRESSIVE_PROBE_STEPS || '1x10,3x12,5x20,10x40');
const stopOnFailure = process.env.PROGRESSIVE_PROBE_STOP_ON_FAILURE !== 'false';
const summaries = [];

for (const step of steps) {
  const env = {
    ...process.env,
    LIVE_PROBE_REQUESTS: String(step.requests),
    LIVE_PROBE_CONCURRENCY: String(step.concurrency)
  };

  console.log(JSON.stringify({ stage: 'start', ...step }));
  const result = spawnSync(process.execPath, ['scripts/liveProbe.js'], {
    cwd: process.cwd(),
    env,
    encoding: 'utf8',
    timeout: Number(process.env.PROGRESSIVE_PROBE_STAGE_TIMEOUT_MS || 10 * 60 * 1000)
  });

  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);

  const summary = extractSummary(result.stdout);
  summaries.push({ ...step, summary, exitCode: result.status });

  if (result.status !== 0 || result.error || (stopOnFailure && summary?.failures > 0)) {
    console.log(JSON.stringify({
      stage: 'stopped',
      reason: result.error?.message || (summary?.failures > 0 ? 'failures_detected' : `exit_${result.status}`),
      summaries
    }, null, 2));
    process.exit(result.status || 1);
  }
}

console.log(JSON.stringify({ stage: 'complete', summaries }, null, 2));

function parseSteps(value) {
  return value.split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [concurrency, requests] = part.split('x').map((item) => Number(item));
      if (!Number.isFinite(concurrency) || !Number.isFinite(requests)) {
        throw new Error(`Invalid probe step: ${part}. Use format concurrencyxrequests, e.g. 3x30.`);
      }
      return { concurrency, requests };
    });
}

function extractSummary(stdout) {
  const marker = '"summary"';
  const index = stdout.lastIndexOf(marker);
  if (index === -1) return null;
  const start = stdout.lastIndexOf('{', index);
  if (start === -1) return null;

  try {
    return JSON.parse(stdout.slice(start)).summary;
  } catch {
    return null;
  }
}
