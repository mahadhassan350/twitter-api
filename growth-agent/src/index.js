/**
 * The loop.
 *
 * One cycle: drain approvals -> read state -> plan one action -> either execute it
 * (autonomous) or ask for permission (gated) -> record what happened.
 *
 *   npm run once     a single cycle, then exit
 *   npm start        forever, one cycle every CYCLE_MINUTES
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config, actionPolicy, halted, haltReason, validate, OUT_DIR } from './config.js';
import memory from './memory/store.js';
import { planNextAction } from './brain/planner.js';
import * as telegram from './adapters/telegram.js';
import { executeAction } from './executor.js';

const log = (...args) => console.log(new Date().toISOString(), ...args);

/** Human-readable status, used by the Telegram /status command. */
async function statusLine() {
  const snapshot = await memory.snapshot();
  return [
    halted() ? `HALTED — ${haltReason()}` : 'Running.',
    `Assets: ${snapshot.assets.length}`,
    `Pending approvals: ${snapshot.pendingApprovals.length}`,
    snapshot.recentActions[0]
      ? `Last action: ${snapshot.recentActions[0].kind} — ${snapshot.recentActions[0].summary}`
      : 'No actions yet.',
  ].join('\n');
}

/** Applies decisions the operator made since the last cycle. */
async function processApprovals() {
  let decisions = [];
  let commands = [];
  try {
    ({ decisions, commands } = await telegram.collectDecisions());
  } catch (error) {
    log('telegram poll failed:', error.message);
    return 0;
  }

  await telegram.applyCommands(commands, statusLine).catch((e) => log('command failed:', e.message));

  let executed = 0;
  const pending = await memory.pendingProposals();

  for (const decision of decisions) {
    const proposal = pending.find((p) => Number(p.id) === Number(decision.proposalId));
    if (!proposal) continue;

    if (!decision.approved) {
      await memory.decideProposal(proposal.id, 'rejected');
      await memory.recordAction({
        kind: proposal.kind,
        summary: proposal.summary,
        status: 'rejected',
        payload: proposal.payload,
      });
      log(`rejected: ${proposal.kind} — ${proposal.summary}`);
      continue;
    }

    await memory.decideProposal(proposal.id, 'approved');
    log(`approved: ${proposal.kind} — ${proposal.summary}`);

    try {
      const result = await executeAction(proposal.kind, proposal.payload || {});
      await memory.recordAction({
        kind: proposal.kind,
        summary: proposal.summary,
        payload: proposal.payload,
        status: 'done',
        result,
      });
      await telegram.notify(`Done: ${proposal.summary}${result?.url ? `\n${result.url}` : ''}`);
      executed += 1;
    } catch (error) {
      await memory.recordAction({
        kind: proposal.kind,
        summary: proposal.summary,
        payload: proposal.payload,
        status: 'failed',
        result: { error: error.message },
      });
      await telegram.notify(`Failed: ${proposal.summary}\n${error.message}`);
      log('execution failed:', error.message);
    }
  }

  return executed;
}

/** Decides whether a planned action may run now. Exported for tests. */
export async function permit(kind) {
  const policy = actionPolicy(kind);
  const usedToday = await memory.countToday(kind);
  if (usedToday >= policy.perDay) {
    return { allowed: false, gated: false, reason: `daily cap reached (${usedToday}/${policy.perDay})` };
  }
  if (!policy.auto) {
    const proposalsToday = await memory.proposalsToday();
    if (proposalsToday >= config.maxProposalsPerDay) {
      return { allowed: false, gated: true, reason: `proposal cap reached (${proposalsToday})` };
    }
    return { allowed: false, gated: true, reason: 'requires approval' };
  }
  return { allowed: true, gated: false, reason: 'autonomous' };
}

export async function runCycle() {
  if (halted()) {
    log(`halted — ${haltReason()}`);
    return { status: 'halted' };
  }

  const executed = await processApprovals();
  if (halted()) return { status: 'halted' };

  const snapshot = await memory.snapshot();

  let plan;
  try {
    plan = await planNextAction({ snapshot });
  } catch (error) {
    log('planning failed:', error.message);
    return { status: 'plan-failed', error: error.message, executed };
  }

  log(`plan: ${plan.kind} — ${plan.summary}`);

  const verdict = await permit(plan.kind);

  if (verdict.allowed) {
    if (config.dryRun) {
      log(`dry run — would execute ${plan.kind}`);
      await memory.recordAction({
        kind: plan.kind,
        summary: plan.summary,
        payload: plan.payload,
        status: 'dry-run',
      });
      return { status: 'dry-run', plan };
    }

    try {
      const result = await executeAction(plan.kind, plan.payload || {});
      await memory.recordAction({
        kind: plan.kind,
        summary: plan.summary,
        payload: plan.payload,
        status: 'done',
        result,
      });
      log(`done: ${plan.summary}`);
      return { status: 'executed', plan, result };
    } catch (error) {
      await memory.recordAction({
        kind: plan.kind,
        summary: plan.summary,
        payload: plan.payload,
        status: 'failed',
        result: { error: error.message },
      });
      log('execution failed:', error.message);
      return { status: 'failed', plan, error: error.message };
    }
  }

  if (verdict.gated && verdict.reason === 'requires approval') {
    const proposal = await memory.createProposal({
      kind: plan.kind,
      summary: plan.summary,
      payload: plan.payload,
    });
    try {
      await telegram.askApproval({
        proposalId: proposal.id,
        kind: plan.kind,
        summary: `${plan.summary}\n\n_${plan.rationale}_`,
        detail: JSON.stringify(plan.payload, null, 2),
      });
      log(`awaiting approval: ${plan.summary}`);
      return { status: 'proposed', plan, proposalId: proposal.id };
    } catch (error) {
      await memory.decideProposal(proposal.id, 'unsent');
      log('could not request approval:', error.message);
      return { status: 'proposal-failed', plan, error: error.message };
    }
  }

  log(`skipped: ${plan.kind} — ${verdict.reason}`);
  await memory.note({ kind: 'skipped', summary: `${plan.kind}: ${verdict.reason}` });
  return { status: 'skipped', plan, reason: verdict.reason };
}

async function main() {
  const once = process.argv.includes('--once');

  const problems = validate();
  if (problems.length) {
    console.error('Configuration problems:\n');
    for (const p of problems) console.error(`  - ${p}`);
    console.error('\nFix these in growth-agent/.env, then run `npm run doctor`.');
    process.exit(1);
  }

  const info = await memory.init();
  log(`memory: ${info.backend} (${info.location})`);
  log(`mode: ${config.dryRun ? 'DRY RUN' : 'live'} | cycle: ${config.cycleMinutes}m`);

  if (once) {
    const result = await runCycle();
    log('cycle result:', result.status);
    await memory.close();
    return;
  }

  await telegram.notify('Growth agent started.').catch(() => {});

  for (;;) {
    try {
      await runCycle();
    } catch (error) {
      log('cycle error:', error.message);
    }
    await new Promise((resolve) => setTimeout(resolve, config.cycleMinutes * 60 * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
