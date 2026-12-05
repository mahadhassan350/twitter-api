/**
 * Agent memory.
 *
 * Two backends behind one interface: Postgres when GROWTH_POSTGRES_DSN is set,
 * otherwise a JSON file. The JSON backend is genuinely sufficient for a single
 * server — this is a few thousand rows a year, not a workload — and it means the
 * agent runs before you have provisioned anything.
 *
 * What memory is for: the agent must not re-do work it already did, must know what
 * it published and where, and must be able to tell whether last month's decisions
 * actually worked.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config, OUT_DIR } from '../config.js';

/**
 * Resolved lazily, not at module load.
 *
 * ES module imports are hoisted, so a test that sets GROWTH_MEMORY_FILE at the top
 * of its file still runs *after* this module has been evaluated. Reading the
 * variable at call time is what actually keeps test runs out of the live agent's
 * memory — and therefore out of its daily action budget.
 */
const jsonFile = () =>
  process.env.GROWTH_MEMORY_FILE
    ? path.resolve(process.env.GROWTH_MEMORY_FILE)
    : path.join(OUT_DIR, 'memory.json');

const EMPTY = { actions: [], proposals: [], assets: [], notes: [], seq: 0 };

/* ------------------------------------------------------------------ JSON --- */

function readJson() {
  try {
    const raw = fs.readFileSync(jsonFile(), 'utf8');
    return { ...EMPTY, ...JSON.parse(raw) };
  } catch {
    return { ...EMPTY };
  }
}

function writeJson(db) {
  const file = jsonFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function jsonBackend() {
  return {
    kind: 'json',
    async init() {
      if (!fs.existsSync(jsonFile())) writeJson({ ...EMPTY });
      return { created: true, location: jsonFile() };
    },
    async insert(table, row) {
      const db = readJson();
      db.seq += 1;
      const record = { id: db.seq, created_at: new Date().toISOString(), ...row };
      db[table].push(record);
      writeJson(db);
      return record;
    },
    async update(table, id, patch) {
      const db = readJson();
      const row = db[table].find((r) => r.id === id);
      if (!row) return null;
      Object.assign(row, patch, { updated_at: new Date().toISOString() });
      writeJson(db);
      return row;
    },
    async all(table) {
      return readJson()[table] || [];
    },
    async close() {},
  };
}

/* -------------------------------------------------------------- Postgres --- */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS growth_actions (
  id          BIGSERIAL PRIMARY KEY,
  kind        TEXT NOT NULL,
  summary     TEXT,
  payload     JSONB NOT NULL DEFAULT '{}'::jsonb,
  status      TEXT NOT NULL DEFAULT 'done',
  result      JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS growth_actions_kind_created
  ON growth_actions (kind, created_at DESC);

CREATE TABLE IF NOT EXISTS growth_proposals (
  id          BIGSERIAL PRIMARY KEY,
  kind        TEXT NOT NULL,
  summary     TEXT NOT NULL,
  payload     JSONB NOT NULL DEFAULT '{}'::jsonb,
  status      TEXT NOT NULL DEFAULT 'pending',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS growth_proposals_status
  ON growth_proposals (status, created_at DESC);

CREATE TABLE IF NOT EXISTS growth_assets (
  id          BIGSERIAL PRIMARY KEY,
  kind        TEXT NOT NULL,
  name        TEXT NOT NULL,
  url         TEXT,
  payload     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS growth_notes (
  id          BIGSERIAL PRIMARY KEY,
  kind        TEXT NOT NULL DEFAULT 'observation',
  summary     TEXT NOT NULL,
  payload     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ
);
`;

const TABLE_MAP = {
  actions: 'growth_actions',
  proposals: 'growth_proposals',
  assets: 'growth_assets',
  notes: 'growth_notes',
};

const COLUMNS = {
  growth_actions: ['kind', 'summary', 'payload', 'status', 'result'],
  growth_proposals: ['kind', 'summary', 'payload', 'status'],
  growth_assets: ['kind', 'name', 'url', 'payload'],
  growth_notes: ['kind', 'summary', 'payload'],
};

async function postgresBackend(dsn) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: dsn, max: 2 });

  const table = (name) => {
    const t = TABLE_MAP[name];
    if (!t) throw new Error(`Unknown memory table: ${name}`);
    return t;
  };

  return {
    kind: 'postgres',
    async init() {
      await pool.query(SCHEMA);
      return { created: true, location: dsn.replace(/:[^:@/]*@/, ':***@') };
    },
    async insert(name, row) {
      const t = table(name);
      const cols = COLUMNS[t].filter((c) => row[c] !== undefined);
      const values = cols.map((c) => (c === 'payload' || c === 'result' ? JSON.stringify(row[c]) : row[c]));
      const placeholders = cols.map((_, i) => `$${i + 1}`);
      const { rows } = await pool.query(
        `INSERT INTO ${t} (${cols.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING *`,
        values,
      );
      return rows[0];
    },
    async update(name, id, patch) {
      const t = table(name);
      const cols = COLUMNS[t].filter((c) => patch[c] !== undefined);
      if (!cols.length) return null;
      const values = cols.map((c) => (c === 'payload' || c === 'result' ? JSON.stringify(patch[c]) : patch[c]));
      const sets = cols.map((c, i) => `${c} = $${i + 1}`);
      sets.push('updated_at = now()');
      const { rows } = await pool.query(
        `UPDATE ${t} SET ${sets.join(', ')} WHERE id = $${cols.length + 1} RETURNING *`,
        [...values, id],
      );
      return rows[0] || null;
    },
    async all(name) {
      const { rows } = await pool.query(`SELECT * FROM ${table(name)} ORDER BY created_at DESC LIMIT 2000`);
      return rows;
    },
    async close() {
      await pool.end();
    },
  };
}

/* ----------------------------------------------------------------- Store --- */

let backendPromise = null;

function backend() {
  if (!backendPromise) {
    backendPromise = config.postgresDsn ? postgresBackend(config.postgresDsn) : Promise.resolve(jsonBackend());
  }
  return backendPromise;
}

const sinceMs = (iso) => Date.now() - new Date(iso).getTime();
const DAY = 24 * 60 * 60 * 1000;

export const memory = {
  async init() {
    const b = await backend();
    const info = await b.init();
    return { backend: b.kind, ...info };
  },

  /** Records something the agent actually did. */
  async recordAction({ kind, summary, payload = {}, status = 'done', result = null }) {
    const b = await backend();
    return b.insert('actions', { kind, summary, payload, status, result });
  },

  /** Records something the agent published, so it is never rebuilt from scratch. */
  async recordAsset({ kind, name, url = null, payload = {} }) {
    const b = await backend();
    return b.insert('assets', { kind, name, url, payload });
  },

  async note({ kind = 'observation', summary, payload = {} }) {
    const b = await backend();
    return b.insert('notes', { kind, summary, payload });
  },

  async createProposal({ kind, summary, payload = {} }) {
    const b = await backend();
    return b.insert('proposals', { kind, summary, payload, status: 'pending' });
  },

  async decideProposal(id, status, extra = {}) {
    const b = await backend();
    return b.update('proposals', id, { status, ...extra });
  },

  async pendingProposals() {
    const b = await backend();
    const rows = await b.all('proposals');
    return rows.filter((r) => r.status === 'pending');
  },

  async assets() {
    const b = await backend();
    return b.all('assets');
  },

  async recentActions(limit = 50) {
    const b = await backend();
    const rows = await b.all('actions');
    return rows
      .slice()
      .sort((a, b2) => new Date(b2.created_at) - new Date(a.created_at))
      .slice(0, limit);
  },

  /** How many times an action kind ran in the last 24h. Drives the daily caps. */
  async countToday(kind) {
    const b = await backend();
    const rows = await b.all('actions');
    return rows.filter((r) => r.kind === kind && sinceMs(r.created_at) < DAY).length;
  },

  async proposalsToday() {
    const b = await backend();
    const rows = await b.all('proposals');
    return rows.filter((r) => sinceMs(r.created_at) < DAY).length;
  },

  /**
   * Compact state summary handed to the planner. Deliberately small: the planner
   * needs to know what exists and what recently happened, not the full history.
   */
  async snapshot() {
    const [assets, actions, pending] = await Promise.all([
      this.assets(),
      this.recentActions(30),
      this.pendingProposals(),
    ]);
    return {
      assets: assets.map((a) => ({ kind: a.kind, name: a.name, url: a.url })),
      recentActions: actions.map((a) => ({
        kind: a.kind,
        summary: a.summary,
        status: a.status,
        at: a.created_at,
      })),
      pendingApprovals: pending.map((p) => ({ id: p.id, kind: p.kind, summary: p.summary })),
    };
  },

  async close() {
    const b = await backend();
    await b.close();
  },
};

export default memory;
