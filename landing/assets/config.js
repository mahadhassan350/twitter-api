/* ------------------------------------------------------------------
 * Social Pulse API — landing page configuration
 *
 * This is the ONLY file you normally need to edit.
 * Everything else reads from here.
 * ------------------------------------------------------------------ */

window.SP_CONFIG = {
  /* ---------- Where "Subscribe" sends people ---------- */
  rapidApiUrl: 'https://rapidapi.com/mahadxasan0013/api/twitter-x-api8',
  rapidApiPricingUrl: 'https://rapidapi.com/mahadxasan0013/api/twitter-x-api8/pricing',

  /* Open RapidAPI in a new tab instead of navigating away.
     false = same tab (recommended: most reliable conversion tracking). */
  openInNewTab: false,

  /* ---------- Google Ads conversion tracking ---------- */
  // Your Google Ads tag. Already filled in.
  googleAdsId: 'AW-18453901035',

  // PASTE YOUR CONVERSION LABEL HERE.
  // Google Ads > Goals > Conversions > "RapidAPI Subscribe Click" > Tag setup
  // > "Use Google tag" — you'll see send_to: 'AW-18453901035/AbC-D_efGhIJklmno'
  // Copy ONLY the part after the slash.
  conversionLabel: '',

  // Optional second label for the "qualified visit" micro-conversion
  // (30s on page + scrolled past the endpoints). Leave '' to disable.
  qualifiedVisitLabel: '',

  // Value Google Ads assigns to one outbound click. This is NOT revenue —
  // it is your estimate of what a click to RapidAPI is worth, so Smart
  // Bidding has something to optimise toward. Tune it as real data arrives.
  conversionValue: 4.0,
  conversionCurrency: 'USD',

  /* Optional: GA4 measurement ID (e.g. 'G-XXXXXXXXXX'). Leave '' to skip. */
  ga4Id: '',

  /* ---------- Site ---------- */
  // Replace after you buy your domain. Used for canonical + Open Graph tags.
  siteUrl: 'https://example.com',
  contactEmail: 'support@example.com'
};
