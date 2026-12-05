# One-time setup

Everything here is work only you can do. Budget about two hours. After this the agent
has permanent hands and you never touch these screens again.

Nothing in this file should ever be committed. Secrets live in `growth-agent/.env`,
which is gitignored.

---

## 1. Accounts to create by hand

Platforms gate signup behind CAPTCHA and phone verification, and automated signup
violates their terms — accounts made that way get removed within days. Create these
yourself, once, with your real phone number for verification.

| # | Account | Why the agent needs it | Cost |
|---|---------|------------------------|------|
| 1 | **GitHub org** (e.g. `socialdata-api`) | Primary distribution surface. SDKs, examples, cookbooks. | Free |
| 2 | **PyPI** account | Publish the Python SDK. `pip install` is a discovery channel. | Free |
| 3 | **npm** account | Publish the TypeScript SDK. | Free |
| 4 | **Dev.to** account | Long-form tutorials that rank in Google. | Free |
| 5 | **YouTube** (you have this) | Tutorial + demo uploads via Data API v3. | Free |
| 6 | **Google Cloud project** | Enables YouTube Data API + Search Console API. | Free tier |

Deferred until later — not needed for the content engine:
Reddit, LinkedIn, X developer account, Google Ads, Twilio.

---

## 2. Tokens to collect

Paste each into `growth-agent/.env` (copy `.env.example` first).

### GitHub — `GITHUB_TOKEN`
github.com → Settings → Developer settings → Personal access tokens → **Fine-grained**.
- Resource owner: your new org
- Repository access: **All repositories**
- Permissions: `Contents: Read and write`, `Administration: Read and write`
  (needed to create repos), `Pull requests: Read and write`, `Issues: Read and write`
- Expiry: 1 year

### PyPI — `PYPI_TOKEN`
pypi.org → Account settings → API tokens → Add token → scope "Entire account".
Starts with `pypi-`.

### npm — `NPM_TOKEN`
npmjs.com → Access Tokens → Generate → **Granular**, Read and write on packages.

### Dev.to — `DEVTO_API_KEY`
dev.to → Settings → Extensions → DEV Community API Keys → Generate.

### YouTube — `YOUTUBE_*` (do this last, it's the fiddliest)
1. console.cloud.google.com → new project → APIs & Services → Library
2. Enable **YouTube Data API v3** and **Google Search Console API**
3. Credentials → Create OAuth client ID → type **Desktop app**
4. Copy client ID + secret into `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET`
5. Run `npm run auth:youtube` — it prints a URL, you approve in a browser once,
   and it writes `YOUTUBE_REFRESH_TOKEN` to `.env` for you.

### Telegram approval gate — `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`
1. Telegram → message **@BotFather** → `/newbot` → follow prompts → copy the token
2. Send your new bot any message
3. Run `npm run auth:telegram` — it finds and writes your chat ID

### Claude — `ANTHROPIC_API_KEY`
console.anthropic.com → API keys. This is what the agent thinks with.

---

## 3. Things worth buying

| Item | Cost | Why |
|---|---|---|
| A domain | ~$10/yr | Not blocking — GitHub Pages gives you a free docs site. But a real domain makes the SDK READMEs, PyPI page, and email look legitimate. Buy one when convenient. |

---

## 4. Deploy to your server

```bash
git clone <this repo> && cd growth-agent
npm install
cp .env.example .env     # paste your tokens
npm run db:init          # creates agent memory tables
npm run doctor           # verifies every token works before you rely on it
npm run once             # single supervised cycle, nothing publishes without approval
```

Once `npm run once` looks right:

```bash
npm run install:service  # installs a systemd unit, runs forever, restarts on boot
```

---

## 5. Kill switch

```bash
touch growth-agent/HALT      # agent finishes current action, then idles
rm growth-agent/HALT         # resumes
```

The agent checks for this file before every action. Telegram `/halt` does the same
thing remotely.
