/* ------------------------------------------------------------------
 * Google tag bootstrap.
 * Loaded synchronously in <head> so conversions can fire as early as
 * possible. Reads everything from assets/config.js.
 * ------------------------------------------------------------------ */
(function () {
  var C = window.SP_CONFIG || {};

  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = gtag;

  var ids = [];
  if (C.googleAdsId) ids.push(C.googleAdsId);
  if (C.ga4Id) ids.push(C.ga4Id);
  if (!ids.length) return;

  gtag('js', new Date());

  // Google Ads: allow the tag to read gclid from the URL and store it.
  if (C.googleAdsId) {
    gtag('config', C.googleAdsId, { allow_enhanced_conversions: false });
  }
  if (C.ga4Id) {
    gtag('config', C.ga4Id);
  }

  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ids[0]);
  document.head.appendChild(s);
})();
