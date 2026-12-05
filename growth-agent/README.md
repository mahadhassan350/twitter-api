# Growth agent

An autonomous developer-distribution agent for the Social Data API.

It runs on your server, decides what to build next, builds it, and asks permission
before anything reaches the public. The strategy is GitHub-first, because a
developer looking for an X/Twitter data API is searching GitHub and Google, not
scrolling social media.

## What it does on its own

- Regenerates the Python and TypeScript SDKs from `openapi.rapidapi.json`
- Commits them to their repositories as single, clean commits
- Rewrites READMEs when the API surface changes
- Reads its own repos and analytics to decide what is missing

## What it asks you first

Creating a public repo, publishing a package version, publishing an article,
uploading a video, sending email, posting anywhere social, and anything that costs
money. You get a Telegram message with two buttons. One tap.

This split is in [`src/config.js`](src/config.js) under `ACTIONS`, and it is
enforced in code, not in a prompt. The planner proposes action *kinds*; the
executor in [`src/executor.js`](src/executor.js) is the exhaustive list of what
those kinds can really do. An action with no handler cannot happen, however
confidently it was planned.

## Getting started

Work through [SETUP.md](SETUP.md) first — it is the ~2 hours of account creation
and token collection that only you can do.

```bash
npm install          # only optional pg; the agent has no required dependencies
cp .env.example .env # paste your tokens
npm run db:init
npm run doctor       # verifies every credential actually works
npm run once         # one supervised cycle
npm test             # guardrail tests
```

Set `DRY_RUN=1` in `.env` for the first week. The agent will plan and draft but
never execute, so you can read its decisions before trusting them.

## Running it forever

```bash
npm start
```

Behind systemd on your server, with `Restart=always`. One cycle every
`CYCLE_MINUTES` (default 60).

## Kill switch

```bash
touch HALT      # agent finishes the current action, then idles
rm HALT         # resumes
```

Telegram `/halt`, `/resume`, and `/status` do the same remotely.

## Layout

```
config/brand.md          positioning, voice, and the hard "never say this" list
src/config.js            action policy, daily caps, kill switch
src/index.js             the loop
src/executor.js          the only code that touches the outside world
src/brain/planner.js     chooses one action; cannot execute anything
src/memory/store.js      what was done, published, and approved
src/adapters/sdkgen.js   OpenAPI spec -> Python + TypeScript SDKs
src/adapters/github.js   repos, atomic multi-file commits
src/adapters/telegram.js the approval gate
```

## A strategy note on X

This product is built on unofficial access to X. Marketing it loudly *on X*, from
an account tied to your identity, is the highest-risk thing the agent could do: it
invites developer-account suspension, burns the session pool, and has drawn
litigation against others in this space.

`social.post` and `community.post` are therefore deliberately gated and
unimplemented. The demand is on Google and GitHub anyway — someone who just got
quoted $5,000/month is searching for an alternative, not browsing a feed. Keep the
agent pointed there.

## What is not built yet

`registry.publish` (npm/PyPI), `blog.publish` (Dev.to), `youtube.upload`,
`email.send`, and `example.build` are declared and gated but have no adapter. They
fail loudly with a message saying so rather than silently doing nothing. Build them
in [`src/executor.js`](src/executor.js) when the corresponding tokens are in place.
