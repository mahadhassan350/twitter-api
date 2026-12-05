/* ------------------------------------------------------------------
 * Social Pulse API — landing page behaviour + conversion tracking
 * ------------------------------------------------------------------ */
(function () {
  'use strict';

  var C = window.SP_CONFIG || {};
  var DEBUG = /[?&]sp_debug=1/.test(location.search);
  var $  = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ================================================================
   * 1. Attribution — remember how this visitor arrived
   * ================================================================ */

  var UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];

  var attribution = (function () {
    var params = new URLSearchParams(location.search);
    var fresh = {};
    UTM_KEYS.forEach(function (k) { if (params.get(k)) fresh[k] = params.get(k); });
    if (params.get('gclid')) fresh.gclid = params.get('gclid');

    var stored = {};
    try { stored = JSON.parse(sessionStorage.getItem('sp_attribution') || '{}'); } catch (e) { /* private mode */ }

    // First touch in this session wins, unless the current URL carries new params.
    var merged = Object.keys(fresh).length ? fresh : stored;
    if (!merged.landing_page) merged.landing_page = location.pathname;
    if (!merged.referrer) merged.referrer = document.referrer || '(direct)';

    try { sessionStorage.setItem('sp_attribution', JSON.stringify(merged)); } catch (e) { /* ignore */ }
    return merged;
  })();

  /* ================================================================
   * 2. Event tracking
   * ================================================================ */

  function track(name, params) {
    var payload = Object.assign({ event: name }, attribution, params || {});
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(payload);

    if (typeof window.gtag === 'function') {
      var p = Object.assign({}, params || {});
      delete p.event;
      window.gtag('event', name, p);
    }

    try { sessionStorage.setItem('sp_last_event', JSON.stringify(payload)); } catch (e) { /* ignore */ }
    if (DEBUG) console.log('[sp:track]', name, payload);
  }

  /**
   * Fire a Google Ads conversion, then run `next()`.
   * Uses event_callback so the beacon lands before we navigate away,
   * with a timeout so a blocked/slow tag never traps the visitor.
   */
  function conversion(label, params, next) {
    var done = false;
    function go() {
      if (done) return;
      done = true;
      if (typeof next === 'function') next();
    }

    if (!C.googleAdsId || !label || typeof window.gtag !== 'function') {
      if (DEBUG) console.warn('[sp:conversion] skipped — no conversion label configured');
      return go();
    }

    var data = Object.assign({
      send_to: C.googleAdsId + '/' + label,
      value: C.conversionValue,
      currency: C.conversionCurrency || 'USD'
    }, params || {});

    if (DEBUG) console.log('[sp:conversion]', data);

    data.event_callback = go;
    window.gtag('event', 'conversion', data);
    setTimeout(go, 1200);
  }

  /* ================================================================
   * 3. Outbound to RapidAPI — the primary conversion
   * ================================================================ */

  function rapidApiUrl(base) {
    var url;
    try { url = new URL(base || C.rapidApiUrl); } catch (e) { return base || C.rapidApiUrl; }
    // Forward only our own campaign labels. Never forward gclid or
    // anything that identifies the visitor to a third party.
    UTM_KEYS.forEach(function (k) {
      if (attribution[k]) url.searchParams.set(k, attribution[k]);
    });
    if (!url.searchParams.get('utm_source')) url.searchParams.set('utm_source', 'landing_page');
    return url.toString();
  }

  function handleOutbound(el, evt) {
    var placement = el.getAttribute('data-cta') || 'unknown';
    var plan = el.getAttribute('data-plan') || '';
    var href = rapidApiUrl(el.getAttribute('href'));
    var newTab = C.openInNewTab || evt.metaKey || evt.ctrlKey || evt.shiftKey || evt.button === 1;

    track('rapidapi_outbound', {
      cta_placement: placement,
      plan: plan || undefined,
      destination: href
    });
    if (plan) track('pricing_select', { plan: plan, cta_placement: placement });

    if (newTab) {
      // The page stays alive, so the beacon completes on its own.
      conversion(C.conversionLabel, { cta_placement: placement, plan: plan });
      window.open(href, '_blank', 'noopener');
      return;
    }

    evt.preventDefault();
    conversion(C.conversionLabel, { cta_placement: placement, plan: plan }, function () {
      window.location.href = href;
    });
  }

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-cta]');
    if (el) handleOutbound(el, e);
  });

  // Middle-click / "open in new tab" via keyboard still counts.
  document.addEventListener('auxclick', function (e) {
    if (e.button !== 1) return;
    var el = e.target.closest('[data-cta]');
    if (!el) return;
    track('rapidapi_outbound', {
      cta_placement: el.getAttribute('data-cta') || 'unknown',
      plan: el.getAttribute('data-plan') || undefined,
      destination: el.href
    });
    conversion(C.conversionLabel, { cta_placement: el.getAttribute('data-cta') });
  });

  /* ================================================================
   * 4. Secondary signals — engagement quality
   * ================================================================ */

  var reached = {}, deepestScroll = 0, qualified = false;
  var landedAt = Date.now();

  function scrollDepth() {
    var doc = document.documentElement;
    var scrollable = doc.scrollHeight - window.innerHeight;
    if (scrollable <= 0) return;
    var pct = Math.min(100, Math.round((window.scrollY / scrollable) * 100));
    if (pct > deepestScroll) deepestScroll = pct;

    [25, 50, 75, 100].forEach(function (mark) {
      if (pct >= mark && !reached[mark]) {
        reached[mark] = true;
        track('scroll_depth', { percent: mark });
      }
    });

    maybeQualify();
  }

  function maybeQualify() {
    if (qualified) return;
    if (deepestScroll < 50) return;
    if (Date.now() - landedAt < 30000) return;
    qualified = true;
    track('qualified_visit', { seconds_on_page: Math.round((Date.now() - landedAt) / 1000) });
    if (C.qualifiedVisitLabel) conversion(C.qualifiedVisitLabel, { engagement: 'qualified' });
  }

  var scrollTick = false;
  window.addEventListener('scroll', function () {
    if (scrollTick) return;
    scrollTick = true;
    requestAnimationFrame(function () { scrollDepth(); scrollTick = false; });
  }, { passive: true });

  setTimeout(maybeQualify, 30500);

  /* ================================================================
   * 5. Syntax highlighting (tiny — escape first, then tokenise)
   * ================================================================ */

  function esc(s) {
    return s.replace(/[&<>]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c];
    });
  }

  function highlight(code, lang) {
    var out = esc(code);

    if (lang === 'json') {
      return out.replace(
        /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?)/g,
        function (m, str, colon, bool, num) {
          if (str) {
            return colon
              ? '<span class="t-key">' + str + '</span><span class="t-punc">' + colon + '</span>'
              : '<span class="t-str">' + str + '</span>';
          }
          if (bool) return '<span class="t-bool">' + bool + '</span>';
          return '<span class="t-num">' + num + '</span>';
        }
      );
    }

    if (lang === 'bash') {
      return out.replace(
        /(#[^\n]*)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|(^|\s)(--?[a-zA-Z][\w-]*)|\b(curl)\b/gm,
        function (m, com, str, pre, flag, cmd) {
          if (com) return '<span class="t-com">' + com + '</span>';
          if (str) return '<span class="t-str">' + str + '</span>';
          if (flag) return pre + '<span class="t-flag">' + flag + '</span>';
          return '<span class="t-cmd">' + cmd + '</span>';
        }
      );
    }

    // js / python
    return out.replace(
      /(#[^\n]*|\/\/[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(const|let|var|async|await|function|return|import|export|from|def|print|new|for|of|if|else|with|as|class)\b|\b(\d+(?:\.\d+)?)\b/g,
      function (m, com, str, kw, num) {
        if (com) return '<span class="t-com">' + com + '</span>';
        if (str) return '<span class="t-str">' + str + '</span>';
        if (kw)  return '<span class="t-bool">' + kw + '</span>';
        return '<span class="t-num">' + num + '</span>';
      }
    );
  }

  /* ================================================================
   * 6. Code sample tabs
   * ================================================================ */

  $$('[data-codeblock]').forEach(function (block) {
    var samples = {};
    $$('script[type="text/plain"]', block).forEach(function (tpl) {
      samples[tpl.getAttribute('data-lang')] = {
        code: tpl.textContent.replace(/^\n/, '').replace(/\s+$/, ''),
        hl: tpl.getAttribute('data-hl') || 'bash'
      };
    });

    var tabs = $$('.code-tab', block);
    var target = $('[data-code-out]', block);
    var copy = $('.copy-btn', block);
    var current = tabs.length ? tabs[0].getAttribute('data-lang') : null;

    function render(lang) {
      var s = samples[lang];
      if (!s || !target) return;
      current = lang;
      target.innerHTML = highlight(s.code, s.hl);
      tabs.forEach(function (t) {
        t.setAttribute('aria-selected', String(t.getAttribute('data-lang') === lang));
      });
    }

    tabs.forEach(function (t) {
      t.addEventListener('click', function () {
        var lang = t.getAttribute('data-lang');
        render(lang);
        track('code_view', { language: lang, block: block.getAttribute('data-codeblock') });
      });
    });

    if (current) render(current);

    if (copy) {
      copy.addEventListener('click', function () {
        var s = samples[current];
        if (!s) return;
        var write = navigator.clipboard && navigator.clipboard.writeText
          ? navigator.clipboard.writeText(s.code)
          : Promise.reject();

        write.then(function () {
          copy.textContent = 'Copied';
          copy.classList.add('done');
          setTimeout(function () { copy.textContent = 'Copy'; copy.classList.remove('done'); }, 1800);
        }).catch(function () {
          copy.textContent = 'Press Ctrl+C';
          setTimeout(function () { copy.textContent = 'Copy'; }, 1800);
        });

        track('code_copy', { language: current, block: block.getAttribute('data-codeblock') });
      });
    }
  });

  /* ================================================================
   * 7. Endpoint explorer
   * ================================================================ */

  (function () {
    var groups = window.SP_ENDPOINTS;
    var side = $('#ex-side');
    var main = $('#ex-main');
    if (!groups || !side || !main) return;

    function renderGroup(i) {
      var g = groups[i];
      main.innerHTML = g.endpoints.map(function (ep) {
        var params = (ep.params || []).map(function (p) {
          return '<span class="ep-param' + (p.r ? ' req' : '') + '">' + esc(p.n) + (p.r ? '' : '?') + '</span>';
        }).join('');
        return '<div class="ep">' +
          '<span class="ep-m">' + esc(ep.m) + '</span>' +
          '<span class="ep-p">' + esc(ep.p) + '</span>' +
          '<span class="ep-s">' + esc(ep.s) + '</span>' +
          (params ? '<span class="ep-params">' + params + '</span>' : '') +
        '</div>';
      }).join('');
      main.scrollTop = 0;

      $$('.ex-group', side).forEach(function (b, bi) {
        b.setAttribute('aria-selected', String(bi === i));
      });
    }

    side.innerHTML = groups.map(function (g, i) {
      return '<button class="ex-group" role="tab" aria-selected="' + (i === 0) + '" data-i="' + i + '">' +
        esc(g.label) +
        '<span class="ex-count">' + g.endpoints.length + '</span>' +
      '</button>';
    }).join('');

    $$('.ex-group', side).forEach(function (b) {
      b.addEventListener('click', function () {
        var i = Number(b.getAttribute('data-i'));
        renderGroup(i);
        track('endpoint_interest', { group: groups[i].label, endpoints: groups[i].endpoints.length });
      });
    });

    renderGroup(0);

    // Fill in any "55 endpoints" style counters from the real spec.
    $$('[data-endpoint-count]').forEach(function (el) {
      el.textContent = String(window.SP_ENDPOINT_COUNT || '');
    });
  })();

  /* ================================================================
   * 8. Navigation
   * ================================================================ */

  (function () {
    var nav = $('.nav');
    var toggle = $('.nav-toggle');
    var links = $('.nav-links');

    if (nav) {
      var onScroll = function () { nav.classList.toggle('scrolled', window.scrollY > 8); };
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();
    }

    if (toggle && links) {
      toggle.addEventListener('click', function () {
        var open = links.classList.toggle('open');
        toggle.setAttribute('aria-expanded', String(open));
      });
      links.addEventListener('click', function (e) {
        if (e.target.closest('a')) {
          links.classList.remove('open');
          toggle.setAttribute('aria-expanded', 'false');
        }
      });
    }
  })();

  /* ================================================================
   * 9. Reveal on scroll
   * ================================================================ */

  (function () {
    var items = $$('.reveal');
    if (!items.length) return;

    if (!('IntersectionObserver' in window)) {
      items.forEach(function (el) { el.classList.add('in'); });
      return;
    }

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('in');
        io.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });

    items.forEach(function (el) { io.observe(el); });
  })();

  /* ================================================================
   * 10. FAQ + misc
   * ================================================================ */

  $$('.faq details').forEach(function (d) {
    d.addEventListener('toggle', function () {
      if (d.open) track('faq_open', { question: (d.querySelector('summary') || {}).textContent });
    });
  });

  $$('[data-year]').forEach(function (el) { el.textContent = String(new Date().getFullYear()); });

  if (DEBUG) {
    console.log('[sp:debug] attribution', attribution);
    console.log('[sp:debug] conversion label configured:', Boolean(C.conversionLabel));
    console.log('[sp:debug] endpoints:', window.SP_ENDPOINT_COUNT);
  }
})();
