# Tracking plan

## Primary conversion

`rapidapi_outbound`: visitor clicks from the landing page to the RapidAPI listing.

The landing page pushes conversion events to `window.dataLayer` when a tag manager is
present and stores the latest event locally for debugging.

## Secondary conversions

- `tutorial_open`
- `endpoint_interest`
- `pricing_select`
- `video_complete`

## UTM convention

- `utm_source`: google, x, linkedin, reddit, devto, hashnode, founder_outreach
- `utm_medium`: cpc, social, community, tutorial, email
- `utm_campaign`: public_launch, education, feedback
- `utm_content`: precise creative or tutorial name

## Google Ads measurement

Use the landing-page outbound click as the initial conversion. Do not optimize against
page views. Once RapidAPI subscription reporting has enough volume, import subscription
outcomes into the weekly campaign report and compare them with outbound clicks.

## Weekly scorecard

Record spend, impressions, clicks, landing-page sessions, outbound clicks, RapidAPI
free subscribers, paid subscribers, and revenue. Pause any keyword after 30–50 clicks
with no qualified outbound engagement.
