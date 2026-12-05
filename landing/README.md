# Social Pulse API — bridge landing page

A static landing page that sits between your Google Ads and your RapidAPI listing, so you can
measure which clicks actually turn into subscription intent.

You can't put the Google tag (`AW-18453901035`) on `rapidapi.com`. This page solves that: ads point
here, the tag lives here, and every click through to RapidAPI fires a conversion.

```
Google Ads ──▶ your domain (tag lives here) ──▶ rapidapi.com/.../twitter-x-api8
                     │
                     └── conversion: rapidapi_outbound
```

---

## Files

| Path | What it is |
| --- | --- |
| `index.html` | The landing page |
| `privacy.html`, `terms.html` | Required for Google Ads landing-page policy |
| `assets/config.js` | **The only file you normally edit** |
| `assets/tag.js` | Google tag bootstrap |
| `assets/app.js` | Tracking + interactions |
| `assets/endpoints.js` | Generated from `../openapi.rapidapi.json` — do not hand-edit |
| `assets/styles.css` | All styling |
| `_headers`, `netlify.toml`, `vercel.json` | Host configs (harmless on hosts that ignore them) |

Regenerate the endpoint list after changing the API surface — the command is at the bottom of this
file.

---

## 1. Preview locally

```bash
python -m http.server 4321 --directory landing
```

Then open <http://localhost:4321>. Add `?sp_debug=1` to log every tracked event to the console.

---

## 2. Deploy

**Recommended: Cloudflare Pages.** Free hosting, free SSL, and Cloudflare Registrar sells domains at
wholesale cost with no first-year-discount games — so the domain and the hosting live in one
account.

1. Sign in at <https://dash.cloudflare.com> → **Workers & Pages** → **Create** → **Pages** →
   **Upload assets**.
2. Drag the `landing` folder in. Name the project, click **Deploy**.
3. You get a live `*.pages.dev` URL in about 30 seconds.

Any static host works identically — Netlify (drag-and-drop at <https://app.netlify.com/drop>),
Vercel, GitHub Pages, S3 + CloudFront. There is no build step and no server runtime.

---

## 3. Buy the domain and connect it

Buy at Cloudflare Registrar (**Domain Registration → Register Domain**), Namecheap, or Porkbun.
Something short and descriptive: `socialpulseapi.com`, `xdataapi.com`, `twitterdata.dev`.

Then in Cloudflare Pages: **your project → Custom domains → Set up a domain**. If the domain is
registered with Cloudflare, DNS and SSL are configured automatically. Elsewhere, add the CNAME
Cloudflare shows you at your registrar.

**After the domain is live, update three things in `assets/config.js` and the HTML:**

- `siteUrl` in `assets/config.js`
- `contactEmail` in `assets/config.js` (used on the privacy and terms pages)
- Search for `https://example.com` in `index.html`, `privacy.html`, `terms.html`, `robots.txt` and
  `sitemap.xml`, and replace it with your real domain.

```bash
cd landing
grep -rl 'https://example.com' . | xargs sed -i 's|https://example.com|https://YOURDOMAIN.com|g'
```

---

## 4. Wire up the Google Ads conversion — the important part

The page is already loading tag `AW-18453901035`. It needs one more value: the **conversion label**.

1. Google Ads → **Goals → Conversions → Summary → + New conversion action → Website**.
2. Enter your domain, then **Add a conversion action manually**.
3. Configure it:
   - **Goal category:** Submit lead form (or Sign-up)
   - **Conversion name:** `RapidAPI Subscribe Click`
   - **Value:** Use the same value for each conversion → `4` USD. This is not revenue; it is what
     one qualified click to RapidAPI is worth to you. Adjust it once you know your real
     click-to-paid-subscriber rate.
   - **Count:** **One** (one person subscribing once is one conversion)
   - **Click-through conversion window:** 30 days
4. Save, then open **Tag setup → Use Google tag → Install the tag yourself**. You'll see:

   ```js
   gtag('event', 'conversion', {'send_to': 'AW-18453901035/AbC-D_efGhIJklmno'});
   ```

5. Copy **only the part after the slash** and paste it into `assets/config.js`:

   ```js
   conversionLabel: 'AbC-D_efGhIJklmno',
   ```

6. Redeploy.

### Verify it fires

Install the [Google Tag Assistant](https://tagassistant.google.com/) extension, load your live page
with `?sp_debug=1`, open DevTools, and click **Subscribe on RapidAPI**. You should see
`[sp:conversion]` in the console and the conversion in Tag Assistant. Google Ads shows the
conversion as "Recording conversions" within a few hours.

---

## 5. Point your ads at the landing page

Your existing `marketing/google-ads.csv` uses a `{{LANDING_URL}}` placeholder. Replace it with your
domain, keeping the UTM parameters — the page reads them and forwards the campaign labels to
RapidAPI.

```
https://YOURDOMAIN.com/?utm_source=google&utm_medium=cpc&utm_campaign=public_launch&utm_content=twitter_api
```

Also turn on **auto-tagging** in Google Ads (Settings → Account settings → Auto-tagging). Conversion
attribution depends on it.

### ⚠️ Fix your ad copy before you relaunch

Two rows in `marketing/google-ads.csv` say **"Plans From $0"** and **"Start Free"**, and your
RapidAPI overview text still says "A free plan is available". Your Basic plan is **$1.00/month** —
there is no free tier. That mismatch is a Google Ads misrepresentation-policy risk and will drag
your Quality Score down because the ad promise doesn't match the landing page. Either restore a
genuine free tier on RapidAPI or change that copy. This page deliberately says "Plans from $1/month".

---

## 6. What gets tracked

| Event | Fires when | Use it for |
| --- | --- | --- |
| `rapidapi_outbound` | **Primary conversion.** Any click through to RapidAPI | Smart Bidding target |
| `pricing_select` | Click on a specific plan | Which tier the traffic wants |
| `qualified_visit` | 30s on page **and** scrolled past 50% | Secondary conversion while volume is low |
| `endpoint_interest` | Opens an endpoint group | Which data people came for |
| `code_view`, `code_copy` | Switches or copies a code sample | Real integration intent |
| `scroll_depth` | 25 / 50 / 75 / 100% | Where the page loses people |
| `faq_open` | Opens an FAQ item | Unanswered objections |

All events go to `window.dataLayer` (so GTM works if you add it later) and to `gtag`. Only
`rapidapi_outbound` — and optionally `qualified_visit` — is sent to Google Ads as a conversion.

### Optimisation notes

- Don't optimise against page views. Outbound clicks are the signal.
- Smart Bidding needs roughly **30 conversions in 30 days** per campaign. At 104 clicks you are not
  there yet — run **Manual CPC** or **Maximise Clicks** until the conversion data accumulates, then
  switch to Maximise Conversions.
- If outbound clicks stay too sparse to bid on, set `qualifiedVisitLabel` to a second conversion
  action and optimise toward that as a proxy, marked **Secondary** so it doesn't distort reporting.
- Pause any keyword after 30–50 clicks with zero outbound clicks.
- Once RapidAPI shows real subscribers, compare its subscriber count against outbound clicks to get
  your true click-to-subscription rate, and set `conversionValue` to
  `(monthly revenue per subscriber) × (click → subscriber rate)`.

---

## 7. EEA traffic and consent

The page currently loads the Google tag for everyone. If you advertise to the EEA or UK, Google
requires **Consent Mode v2** and a consent banner, which means conversions only fire after the
visitor accepts. If you're targeting the US and other non-EEA markets, what's here is fine as is.
If you need EEA coverage, add a CMP (Cookiebot, Osano, Cookieyes all have free tiers) and set
`gtag('consent', 'default', ...)` in `assets/tag.js` before the `config` call.

---

## 8. Regenerating the endpoint list

`assets/endpoints.js` is generated from the published RapidAPI spec so the page can never claim
endpoints you don't ship. After changing the API surface, re-run from the repo root:

```bash
node -e "const fs=require('fs');const s=require('./openapi.rapidapi.json');const comps=(s.components&&s.components.parameters)||{};const resolve=p=>p['\$ref']?(comps[p['\$ref'].split('/').pop()]||{}):p;const g={};for(const[path,ms]of Object.entries(s.paths))for(const[m,op]of Object.entries(ms)){const t=(op.tags&&op.tags[0])||'Other';(g[t]=g[t]||[]).push({m:m.toUpperCase(),p:path,s:op.summary||'',d:(op.description||'').trim(),params:(op.parameters||[]).map(resolve).map(p=>({n:p.name,r:!!p.required,ex:p.example!=null?String(p.example):''}))});}const order=['User Endpoint','Posts Endpoint','Search Endpoint','Media Endpoint','Trends Endpoint','Community Endpoint','Lists Endpoint','Explore Endpoint','Jobs Endpoint','Live Endpoint'];const out=order.filter(t=>g[t]).map(t=>({tag:t,label:t.replace(' Endpoint',''),endpoints:g[t]}));for(const t of Object.keys(g))if(!order.includes(t))out.push({tag:t,label:t.replace(' Endpoint',''),endpoints:g[t]});fs.writeFileSync('landing/assets/endpoints.js','/* Generated from openapi.rapidapi.json — do not edit by hand. */\nwindow.SP_ENDPOINTS = '+JSON.stringify(out,null,1)+';\nwindow.SP_ENDPOINT_COUNT = '+out.reduce((a,x)=>a+x.endpoints.length,0)+';\n');"
```

Everywhere the page says "55", it's reading `SP_ENDPOINT_COUNT` at runtime — the copy updates itself.
