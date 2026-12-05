/**
 * The planner — the part that decides what to do next.
 *
 * Calls the Messages API directly rather than through the SDK so the agent has no
 * npm dependency beyond `pg`, which matters when it has to survive unattended on a
 * small server for months.
 *
 * The planner does not execute anything. It returns one action; the loop decides
 * whether that action is allowed, and the executor carries it out. Keeping those
 * three concerns apart is what stops a persuasive-sounding plan from becoming a
 * privileged action.
 */

import { config, ACTIONS, brandGuide } from '../config.js';

const ENDPOINT = 'https://api.anthropic.com/v1/messages';

const PLAN_TOOL = {
  name: 'choose_next_action',
  description:
    'Choose exactly one next action for the growth agent, with the reasoning that justifies it.',
  input_schema: {
    type: 'object',
    properties: {
      kind: {
        type: 'string',
        enum: Object.keys(ACTIONS),
        description: 'The action to take. Must be one of the known action kinds.',
      },
      summary: {
        type: 'string',
        description:
          'One sentence describing the concrete action, specific enough to approve or reject without further context.',
      },
      rationale: {
        type: 'string',
        description: 'Why this is the highest-leverage next action given current state.',
      },
      payload: {
        type: 'object',
        description:
          'Action-specific parameters. For github.repo.create: name, description, topics. For github.repo.sync: repo, source. For blog.publish: title, body_markdown, tags.',
        additionalProperties: true,
      },
      expected_outcome: {
        type: 'string',
        description: 'What observable thing should be true afterwards, so the result can be judged later.',
      },
    },
    required: ['kind', 'summary', 'rationale', 'payload', 'expected_outcome'],
  },
};

function systemPrompt() {
  return `You plan developer-distribution work for a commercial API. You are one step in
an automated loop: you choose a single next action, and separate code decides whether
you are permitted to take it and then executes it.

${brandGuide()}

## Action kinds available to you

${Object.entries(ACTIONS)
  .map(([kind, policy]) => `- \`${kind}\` (${policy.auto ? 'autonomous' : 'needs human approval'}): ${policy.description}`)
  .join('\n')}

## How to choose

Prefer, in order:
1. Finishing something already started over beginning something new.
2. Durable assets that keep working — an SDK, an example repo, reference docs —
   over one-off posts that decay in a day.
3. Actions that answer a question a developer is actually searching for.

Do not repeat work listed as already done in the state snapshot. Do not queue another
approval when several are already pending — the operator is the bottleneck, so use
autonomous actions while you wait.

Be concrete. "Publish a Python SDK" is not an action; "create the repository
social-data-api-python with the generated client and a README showing a working
lookup call" is.`;
}

function extractToolUse(content) {
  for (const block of content || []) {
    if (block.type === 'tool_use' && block.name === PLAN_TOOL.name) return block.input;
  }
  return null;
}

/**
 * Asks the model for the next action.
 *
 * Returns `{ kind, summary, rationale, payload, expected_outcome }`, or throws when
 * the API is unreachable — the loop treats that as "idle this cycle", never as
 * permission to improvise.
 */
export async function planNextAction({ snapshot, notes = [] }) {
  if (!config.anthropicKey) throw new Error('ANTHROPIC_API_KEY is not set.');

  const userMessage = [
    '## Current state',
    '',
    '```json',
    JSON.stringify(snapshot, null, 2),
    '```',
    notes.length ? `\n## Observations from this cycle\n\n${notes.map((n) => `- ${n}`).join('\n')}` : '',
    '',
    'Choose the single highest-leverage next action.',
  ].join('\n');

  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'x-api-key': config.anthropicKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 2000,
      system: systemPrompt(),
      tools: [PLAN_TOOL],
      tool_choice: { type: 'tool', name: PLAN_TOOL.name },
      messages: [{ role: 'user', content: userMessage }],
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Planner request failed (${response.status}): ${detail.slice(0, 400)}`);
  }

  const data = await response.json();
  const plan = extractToolUse(data.content);
  if (!plan) throw new Error('Planner returned no action.');
  if (!ACTIONS[plan.kind]) throw new Error(`Planner chose an unknown action kind: ${plan.kind}`);

  return plan;
}

/**
 * Generates content in the brand voice.
 *
 * Separate from planning so that the thing deciding what to do and the thing
 * writing the words never share a prompt — a planner that can also write tends to
 * justify whatever it already wrote.
 */
export async function writeContent({ instruction, context = '', maxTokens = 4000 }) {
  if (!config.anthropicKey) throw new Error('ANTHROPIC_API_KEY is not set.');

  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'x-api-key': config.anthropicKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: maxTokens,
      system: `You write developer-facing content for a commercial API.\n\n${brandGuide()}\n\nReturn only the requested content. No preamble, no commentary, no meta-explanation of what you wrote.`,
      messages: [
        { role: 'user', content: context ? `${instruction}\n\n## Context\n\n${context}` : instruction },
      ],
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Content request failed (${response.status}): ${detail.slice(0, 400)}`);
  }

  const data = await response.json();
  return (data.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
}

export default { planNextAction, writeContent };
