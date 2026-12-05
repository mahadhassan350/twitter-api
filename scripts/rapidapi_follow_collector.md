# RapidAPI follow collector

Collects public profile follow relationships into SQLite and exports JSONL sorted by RapidAPI's own API category. One user can appear under several categories. Category is the marketplace category, not a guess that a person is a paying customer or a Twitter user. API names and identifiers are retained for narrower filtering. Null API details are counted separately rather than discarded.

## Current limitation

Public username lookups work. Numeric `entityById` lookups have returned null for known valid accounts in the tested session. Sequential IDs do not establish a working account directory, continuous allocation, or the existence of 13 million accessible profiles. Range mode is implemented but guarded: it compares a known username's profile ID against the ID resolver before scanning. If they do not match, it stops without scanning the range. It does not bypass unavailable access.

Live-site inspection on 2026-09-25 found these lookup paths:

- `entity(where: { username, type: "User" })` and `userByUsername(username:)` return public profiles, but require the username.
- `entityById(id:)` exists, but returned `null` for multiple verified ID/username pairs, with and without an `x-entity-id` context header. `getEntityProjects` uses the same resolver and behaved the same way.
- `searchUsersV2(where:)` accepts `{ term, limit, status }`. Its current UI says "Search by Username or Email" and uses `{ term, limit: 15, status: "ACTIVE" }`; `id`, `userId`, and `ids` are not fields of its input type. It is used in organization teammate management, not as a public numeric-ID directory.
- Inbox search filters already-existing message threads by display name. Those threads can contain `entity.id` and `entity.username`, but do not resolve arbitrary IDs.
- Discussions expose IDs and usernames for discussion participants. Provider consumer lists expose the same mapping only for consumers the signed-in provider is allowed to view.
- Numeric `/user/`, `/profile/`, and `/users/` paths did not resolve a known ID to its verified username.

Accordingly, the currently verified collection path starts from known public usernames or from an authorized, bounded source that already returns both ID and username (for example, discussions on a specific API or consumers of your own API).

## Run from the project directory

Python 3.10+; no external packages required.

```powershell
python scripts/rapidapi_follow_collector.py --usernames reports/rapidapi-follow-collector/pilot-usernames.txt
```

Supply your own UTF-8 file with one known public username per line for a larger collection. Repeating a command skips checkpointed lookups. Use `--refresh` to recheck them, including unavailable results.

Range mode, **only when the numeric lookup preflight succeeds**:

```powershell
python scripts/rapidapi_follow_collector.py --start-id 1 --end-id 13000000 --max-accounts 1000
```

The default cap is 1,000 new lookups per run. `--max-accounts 0` removes that cap; it does not bypass preflight. No 13-million-account scan has been launched or verified. At the default 2-second request interval, 13 million ID requests alone take about 301 days; resolving and fetching every profile takes roughly 602 days, before network delays, interruptions, and service limits. A public, permitted account directory or export would be far more practical.

An optional existing session cookie can be supplied through the `RAPIDAPI_SESSION_COOKIE` environment variable. The script loads it into an in-memory cookie jar and obtains a fresh CSRF token. It never saves session credentials in results. A session does not guarantee that numeric lookup is available.

## Outputs and stopping

Default output directory: `reports/rapidapi-follow-collector/`.

- `follows.sqlite`: accounts, follow relationships, categories, and per-input checkpoints.
- `accounts-with-follows.jsonl`: accounts with any follow entries, including entries whose API details are unavailable.
- `follows-by-category.jsonl`: one known user/API relationship per line, sorted by marketplace category.
- `follows-by-type.jsonl`: relationships sorted by inferred topic (Twitter-X, YouTube, TikTok, etc.). These are transparent name-based labels, not verified provider metadata; unmatched names remain Other-or-unknown. Official categories are retained because many unrelated APIs are simply categorized as Data.
- `unavailable-lookups.jsonl`: unavailable responses, kept distinct from confirmed zero follows.

Exports are generated at successful completion and can be regenerated after an interruption:

```powershell
python scripts/rapidapi_follow_collector.py --export-only
```

The script stops on authentication/access errors, HTTP 429, malformed responses, and account ID mismatches. Temporary network/server failures receive at most three attempts. Range scans also stop after 20 consecutive unavailable IDs. Ctrl+C preserves completed checkpoints. No messages are sent.

Run local tests:

```powershell
python -m unittest discover -s scripts -p test_rapidapi_follow_collector.py
```
