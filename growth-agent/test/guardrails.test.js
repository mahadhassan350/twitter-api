import path from 'node:path';
import os from 'node:os';

// Must be set before ../src/config.js is imported anywhere in the graph.
process.env.GROWTH_MEMORY_FILE = path.join(os.tmpdir(), `growth-agent-test-${process.pid}.json`);
process.env.GROWTH_POSTGRES_DSN = '';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { ACTIONS, actionPolicy, halted, HALT_FILE } from '../src/config.js';
import { implementedActions, executeAction } from '../src/executor.js';
import { permit } from '../src/index.js';
import memory from '../src/memory/store.js';

test('every action kind has an explicit policy', () => {
  for (const [kind, policy] of Object.entries(ACTIONS)) {
    assert.equal(typeof policy.auto, 'boolean', `${kind} must declare auto`);
    assert.ok(policy.perDay > 0, `${kind} must declare a daily cap`);
  }
});

test('unknown action kinds default to gated', () => {
  const policy = actionPolicy('totally.made.up');
  assert.equal(policy.auto, false);
});

test('publishing actions are never autonomous', () => {
  const mustBeGated = [
    'github.repo.create', 'registry.publish', 'blog.publish',
    'youtube.upload', 'email.send', 'social.post', 'community.post', 'spend.money',
  ];
  for (const kind of mustBeGated) {
    assert.equal(ACTIONS[kind].auto, false, `${kind} must require approval`);
  }
});

test('autonomous actions only touch surfaces we own', () => {
  const autoKinds = Object.entries(ACTIONS).filter(([, p]) => p.auto).map(([k]) => k);
  for (const kind of autoKinds) {
    assert.ok(
      /^(sdk|github|example|research)\./.test(kind),
      `${kind} is autonomous but is not a local/owned-surface action`,
    );
  }
});

test('gated actions are reported as gated, not allowed', async () => {
  const verdict = await permit('github.repo.create');
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.gated, true);
});

test('autonomous action under its cap is allowed', async () => {
  const verdict = await permit('research.read');
  assert.equal(verdict.allowed, true);
});

test('daily cap blocks an autonomous action once exhausted', async () => {
  const kind = 'sdk.generate';
  const cap = ACTIONS[kind].perDay;
  const already = await memory.countToday(kind);
  for (let i = already; i < cap; i += 1) {
    await memory.recordAction({ kind, summary: 'cap test' });
  }
  const verdict = await permit(kind);
  assert.equal(verdict.allowed, false, 'should be blocked at the cap');
  assert.match(verdict.reason, /daily cap/);
});

test('unbuilt actions fail loudly rather than silently succeeding', async () => {
  await assert.rejects(() => executeAction('youtube.upload', {}), /not built yet/);
  await assert.rejects(() => executeAction('spend.money', {}), /never spends money/);
});

test('executor refuses action kinds it has no handler for', async () => {
  await assert.rejects(() => executeAction('delete.everything', {}), /No executor/);
});

test('implemented actions are a subset of declared actions', () => {
  for (const kind of implementedActions) {
    assert.ok(ACTIONS[kind], `${kind} is implemented but not declared in ACTIONS`);
  }
});

test('HALT file is detected', () => {
  const existed = fs.existsSync(HALT_FILE);
  if (!existed) fs.writeFileSync(HALT_FILE, 'test\n');
  assert.equal(halted(), true);
  if (!existed) fs.unlinkSync(HALT_FILE);
});

test.after(async () => {
  await memory.close();
  try {
    fs.unlinkSync(process.env.GROWTH_MEMORY_FILE);
  } catch {
    // Nothing to clean up.
  }
});
