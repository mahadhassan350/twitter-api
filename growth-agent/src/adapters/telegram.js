/**
 * Telegram approval gate.
 *
 * This is the piece that makes "fully autonomous" safe to actually run. Anything
 * irreversible, public, or paid becomes a message on your phone with two buttons.
 * Approving is one tap; the agent blocks on nothing else.
 *
 * Run `node src/adapters/telegram.js --auth` once to capture your chat ID.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config, ROOT, HALT_FILE } from '../config.js';

const API = 'https://api.telegram.org';

async function tg(method, body, token = config.telegram.token) {
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not set.');
  const response = await fetch(`${API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await response.json();
  if (!data.ok) throw new Error(`Telegram ${method} failed: ${data.description || response.status}`);
  return data.result;
}

export const available = () => Boolean(config.telegram.token && config.telegram.chatId);

/** Plain notification. Never blocks. */
export async function notify(text) {
  if (!available()) return null;
  return tg('sendMessage', {
    chat_id: config.telegram.chatId,
    text: text.slice(0, 4000),
    parse_mode: 'Markdown',
    disable_web_page_preview: true,
  });
}

/**
 * Posts a proposal with Approve / Reject buttons.
 *
 * Returns the Telegram message id; the decision arrives later via
 * `collectDecisions`, so a slow human never stalls the loop.
 */
export async function askApproval({ proposalId, kind, summary, detail = '' }) {
  if (!available()) {
    throw new Error('Telegram is not configured, so approval cannot be requested.');
  }

  const body = [
    `*Approval needed* — \`${kind}\``,
    '',
    summary,
    detail ? `\n\`\`\`\n${detail.slice(0, 1200)}\n\`\`\`` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const message = await tg('sendMessage', {
    chat_id: config.telegram.chatId,
    text: body.slice(0, 4000),
    parse_mode: 'Markdown',
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [
        [
          { text: 'Approve', callback_data: `ok:${proposalId}` },
          { text: 'Reject', callback_data: `no:${proposalId}` },
        ],
      ],
    },
  });

  return message.message_id;
}

/**
 * Drains pending Telegram updates and returns decisions plus control commands.
 *
 * Telegram's getUpdates is a queue: acknowledging with an offset removes items,
 * so each decision is delivered exactly once.
 */
export async function collectDecisions() {
  if (!available()) return { decisions: [], commands: [] };

  const offsetFile = path.join(ROOT, 'out', 'telegram-offset');
  let offset = 0;
  try {
    offset = Number(fs.readFileSync(offsetFile, 'utf8').trim()) || 0;
  } catch {
    offset = 0;
  }

  const updates = await tg('getUpdates', { offset: offset || undefined, timeout: 0, limit: 100 });
  const decisions = [];
  const commands = [];
  let maxUpdateId = offset;

  for (const update of updates) {
    maxUpdateId = Math.max(maxUpdateId, update.update_id + 1);

    if (update.callback_query) {
      const data = String(update.callback_query.data || '');
      const [verb, rawId] = data.split(':');
      const proposalId = Number(rawId);
      if ((verb === 'ok' || verb === 'no') && Number.isFinite(proposalId)) {
        decisions.push({ proposalId, approved: verb === 'ok' });
        // Clear the spinner on the user's button.
        await tg('answerCallbackQuery', {
          callback_query_id: update.callback_query.id,
          text: verb === 'ok' ? 'Approved' : 'Rejected',
        }).catch(() => {});
      }
      continue;
    }

    const text = update.message && typeof update.message.text === 'string' ? update.message.text.trim() : '';
    if (text.startsWith('/')) commands.push(text.split(/\s+/)[0].toLowerCase());
  }

  if (maxUpdateId !== offset) {
    fs.mkdirSync(path.dirname(offsetFile), { recursive: true });
    fs.writeFileSync(offsetFile, String(maxUpdateId), 'utf8');
  }

  return { decisions, commands };
}

/** Handles /halt, /resume and /status without needing a web server. */
export async function applyCommands(commands, statusFn) {
  for (const command of commands) {
    if (command === '/halt') {
      fs.writeFileSync(HALT_FILE, `Halted from Telegram at ${new Date().toISOString()}\n`, 'utf8');
      await notify('Halted. The agent will finish the current action and then idle. Send /resume to restart.');
    } else if (command === '/resume') {
      if (fs.existsSync(HALT_FILE)) fs.unlinkSync(HALT_FILE);
      await notify('Resumed.');
    } else if (command === '/status' && statusFn) {
      await notify(await statusFn());
    }
  }
}

/* ------------------------------------------------------------------ auth --- */

async function runAuth() {
  const token = config.telegram.token;
  if (!token) {
    console.error('Set TELEGRAM_BOT_TOKEN in growth-agent/.env first.');
    console.error('Get one by messaging @BotFather on Telegram and running /newbot.');
    process.exit(1);
  }

  const me = await tg('getMe', {}, token);
  console.log(`Bot: @${me.username}`);

  const updates = await tg('getUpdates', { timeout: 0, limit: 100 }, token);
  const chats = new Map();
  for (const update of updates) {
    const chat = update.message?.chat || update.callback_query?.message?.chat;
    if (chat) chats.set(chat.id, chat);
  }

  if (!chats.size) {
    console.error('\nNo messages found. Open Telegram, send your bot any message, then run this again.');
    process.exit(1);
  }

  const [id, chat] = [...chats.entries()][0];
  const label = chat.username ? `@${chat.username}` : chat.title || chat.first_name || 'chat';
  console.log(`Chat: ${label} (${id})`);

  const envFile = path.join(ROOT, '.env');
  let text = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
  if (/^TELEGRAM_CHAT_ID=.*$/m.test(text)) {
    text = text.replace(/^TELEGRAM_CHAT_ID=.*$/m, `TELEGRAM_CHAT_ID=${id}`);
  } else {
    text += `${text.endsWith('\n') || !text ? '' : '\n'}TELEGRAM_CHAT_ID=${id}\n`;
  }
  fs.writeFileSync(envFile, text, 'utf8');
  console.log(`\nWrote TELEGRAM_CHAT_ID=${id} to ${envFile}`);

  await tg(
    'sendMessage',
    { chat_id: id, text: 'Approval gate connected. This is where the agent will ask permission.' },
    token,
  );
  console.log('Sent a test message — check Telegram.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--auth')) {
    runAuth().catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
  } else {
    console.log('Usage: node src/adapters/telegram.js --auth');
  }
}
