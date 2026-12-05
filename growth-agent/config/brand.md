# Brand & positioning

This file is loaded into every content-generation prompt. It is the single source of
truth for what the agent says. Edit this rather than editing prompts.

## Product

**Social Data API** — a normalized REST API for public X/Twitter data.
Listing: https://rapidapi.com/mahadxasan0013/api/twitter-x-api8

70 endpoints across ten surfaces: User, Posts, Media, Search, Trends, Community,
Lists, Explore, Jobs, Live. Normalized JSON response contracts, cache-first reads,
request coalescing, rate-limit headers on every response, and an SSE live stream.

## Who we are talking to

A developer who needs X data for something real and has just discovered the cost or
capability gap in their current option. Typically:

- Building social listening, sentiment analysis, or brand monitoring
- Academic or market researchers collecting public post data
- Growth/marketing tooling that needs follower and engagement data
- Dashboards and internal tools
- Someone whose `snscrape` / `twint` pipeline stopped working and needs a maintained
  replacement they don't have to babysit

They are technical. They will read a code sample before they read a paragraph. They
are skeptical of marketing language and will bounce from anything that reads like a
press release.

## How we sound

- **Show the request and the response.** Every piece of content leads with working
  code, not a value proposition.
- Concrete numbers over adjectives. "p95 340ms on cached reads" not "blazing fast".
- Short sentences. No "unlock", "leverage", "supercharge", "game-changing",
  "seamless", "revolutionize", "in today's fast-paced world".
- No emoji in code-facing surfaces: READMEs, docs, SDK output.
- Honest about limits. If an endpoint is slower or paginates awkwardly, say so.
  Developers trust documentation that admits edges.
- Never write in first-person-plural corporate voice ("We are excited to announce").
  Write like an engineer explaining a tool to another engineer.

## What we claim

Claim only what the API demonstrably does: endpoint coverage, normalized response
shape, caching behaviour, measured latency from our own load tests, and the public
RapidAPI price.

## What we never say

These are hard constraints. Content violating any of them must not be published,
even if a human approves it by accident.

1. **Never publish a competitor's price, quota, or limit that has not been verified
   within the last 30 days.** Vendor pricing changes without notice. If a comparison
   needs a number the agent cannot verify from the vendor's own live pricing page
   today, the comparison ships without that number or does not ship.
2. **Never describe the product as a way to bypass, circumvent, evade, or get around
   any platform's limits, terms, pricing, or protections.** Position on what it
   provides — coverage, normalization, reliability — never on what it defeats.
3. **Never disparage X/Twitter, any competitor API, or any named company.** Compare
   capabilities factually. No mockery, no "X's API is a disaster" framing.
4. **Never imply affiliation with, endorsement by, or official status from X Corp,
   Twitter, or RapidAPI.** Never use their logos or trademarks as our own branding.
5. **Never guarantee uptime, accuracy, or availability**, or use the words
   "guaranteed", "unlimited", or "100%" about service behaviour.
6. **Never publish anything encouraging use for harassment, stalking, doxxing, mass
   surveillance of individuals, or scraping private/non-public data.** If a tutorial
   idea has that shape, drop it and pick another.
7. **Never fabricate** benchmarks, testimonials, user counts, review scores, case
   studies, or GitHub stars. Every number traces to a real measurement in
   `reports/` or a live API call made during generation.
8. No SEO keyword stuffing, doorway pages, or content that exists only to rank.
   Every published page must be genuinely useful standalone.

## Distribution priority

Ranked by expected return for a developer API. The planner uses this ordering.

1. **GitHub** — SDKs, example apps, cookbooks. Where developers search for an API.
2. **Package registries** — PyPI and npm. `pip install` is a discovery surface and
   a trust signal.
3. **Docs site** — GitHub Pages initially, own domain later.
4. **Dev.to tutorials** — long-tail Google traffic on real problems.
5. **YouTube** — short build-along videos; second-biggest search engine.
6. Everything else is deferred and approval-gated.

## The rule behind the ranking

A developer looking for this API is not browsing social media. They are typing a
problem into Google or GitHub search. Every artifact the agent produces should be a
landing spot for one of those searches, and should be useful even to someone who
never becomes a customer.
