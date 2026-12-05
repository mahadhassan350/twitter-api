# Launch posts

All links should use the campaign-specific UTM parameters from `tracking-plan.md`.

## RapidAPI / X launch

I built the social-data API I wanted when prototyping monitoring and analytics tools.

It now covers 55 endpoints across profiles, posts, replies, search, trends,
communities, and media—through one RapidAPI subscription.

Every published endpoint has a working playground example, so you can inspect the
response before writing integration code.

Start free: {{LANDING_URL}}?utm_source=x&utm_medium=social&utm_campaign=public_launch&utm_content=launch

Independent developer API; not affiliated with X Corp.

## LinkedIn launch

Today I’m launching Social Data API on RapidAPI.

The goal is simple: give developers broad social-data coverage without forcing them
to assemble a different integration for profiles, conversations, discovery, trends,
communities, and media.

What is available today:

- 55 published endpoints
- Pre-filled playground examples
- cURL, JavaScript, and Python quickstarts
- Plans from free evaluation to 1.5 million requests
- HTTPS production delivery

If you build social listening, creator analytics, research, or trend-monitoring
products, I would value your feedback:

{{LANDING_URL}}?utm_source=linkedin&utm_medium=social&utm_campaign=public_launch&utm_content=launch

## Reddit / community version

I’ve been building a normalized social-data API and would appreciate technical
feedback from people who have shipped monitoring or research tools.

Current coverage includes profiles, posts, replies, search, trends, communities,
and media (55 endpoints total). I also made the playground examples use stable,
pre-filled inputs so evaluation does not begin with hunting for IDs.

The implementation guide is here:
{{LANDING_URL}}/tutorials?utm_source={{COMMUNITY}}&utm_medium=community&utm_campaign=public_launch

I’m especially interested in which response shapes or endpoints are still awkward
for real integrations. This is an independent API and is not affiliated with X Corp.

## Follow-up: search use case

A useful social-search integration needs more than one search box:

1. A durable query
2. Normalized result handling
3. Empty-state and rate-limit behavior
4. Caching appropriate to the product

I wrote the small integration pattern I use here:
{{LANDING_URL}}/tutorials#search?utm_source=x&utm_medium=social&utm_campaign=education&utm_content=search

## Follow-up: media use case

Large media files should not pass through your API server when they do not have to.
Resolve the media metadata, then redirect the client to the selected variant.

The pattern is included in tutorial 5:
{{LANDING_URL}}/tutorials#media?utm_source=linkedin&utm_medium=social&utm_campaign=education&utm_content=media
