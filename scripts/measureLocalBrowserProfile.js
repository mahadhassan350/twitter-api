// Local measurement only: no X access, identity overrides, or production sessions.
import puppeteer from 'puppeteer';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

const root = resolve('tmp/fingerprint-audit');
const profileArgument = process.argv.find(argument => argument.startsWith('--profile='));
const profileName = profileArgument ? profileArgument.slice('--profile='.length) : 'measurement-profile';
if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(profileName)) throw new Error('Profile name must contain lowercase letters, numbers, or hyphens.');
const profile = resolve(root, profileName);
const suffix = profileName === 'measurement-profile' ? '' : '-' + profileName;
const output = resolve(`reports/local-profile-fingerprint-2026-11-21${suffix}.json`);
const htmlOutput = output.replace(/\.json$/, '.html');
await mkdir(profile, { recursive: true });
const library = await readFile(resolve(root, 'package/dist/fp.umd.min.js'));
const httpObservations = [];
const server = createServer((req, res) => {
  httpObservations.push({ path: req.url, method: req.method, remoteAddress: req.socket.remoteAddress,
    headers: Object.fromEntries(Object.entries(req.headers).filter(([key]) => !/cookie|authorization/i.test(key))) });
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Accept-CH', 'Sec-CH-UA-Full-Version-List, Sec-CH-UA-Platform-Version, Sec-CH-UA-Arch, Sec-CH-UA-Bitness, Sec-CH-UA-Model');
  if (req.url === '/fp.js') {
    res.setHeader('Content-Type', 'application/javascript');
    res.end(library);
  } else {
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Local browser measurement</title><body><h1>Local browser measurement</h1><script src="/fp.js"></script></body></html>');
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
const blocked = new Set();
try {
  browser = await puppeteer.launch({ channel: 'chrome', headless: true, userDataDir: profile });
  const browserSession = await browser.target().createCDPSession();
  const browserRuntime = await browserSession.send('Browser.getVersion');
  await browserSession.detach();
  const samples = [];
  for (let index = 0; index < 2; index += 1) {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (request.url().startsWith(base + '/') || request.url().startsWith('data:')) request.continue();
      else { blocked.add(new URL(request.url()).origin); request.abort(); }
    });
    await page.goto(base, { waitUntil: 'load' });
    const measured = await page.evaluate(async () => {
      const agent = await FingerprintJS.load({ monitoring: false });
      const result = await agent.get();
      const attempt = async fn => {
        try { return { status: 'measured', value: await fn() }; }
        catch (error) { return { status: 'unavailable', error: `${error.name}: ${error.message}` }; }
      };
      const permissions = {};
      for (const name of ['geolocation', 'notifications', 'camera', 'microphone', 'clipboard-read', 'clipboard-write', 'persistent-storage', 'midi']) {
        permissions[name] = await attempt(async () => (await navigator.permissions.query({ name })).state);
      }
      const clientHints = await attempt(async () => {
        if (!navigator.userAgentData) throw new Error('User-Agent Client Hints unavailable');
        return { lowEntropy: navigator.userAgentData.toJSON(), highEntropy:
          await navigator.userAgentData.getHighEntropyValues(['architecture', 'bitness', 'model', 'platformVersion', 'fullVersionList', 'wow64']) };
      });
      const mediaDevices = await attempt(async () => (await navigator.mediaDevices.enumerateDevices()).map(device => ({
        kind: device.kind, labelAvailable: Boolean(device.label), identifierExposed: Boolean(device.deviceId), groupExposed: Boolean(device.groupId) })));
      const webGpu = await attempt(async () => {
        if (!navigator.gpu) throw new Error('WebGPU unavailable');
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) throw new Error('No WebGPU adapter returned');
        return { info: adapter.info ? { vendor: adapter.info.vendor, architecture: adapter.info.architecture,
          device: adapter.info.device, description: adapter.info.description } : null,
          features: [...adapter.features] };
      });
      const mediaQueries = Object.fromEntries([
        '(prefers-color-scheme: dark)', '(prefers-reduced-motion: reduce)', '(forced-colors: active)',
        '(prefers-contrast: more)', '(pointer: fine)', '(pointer: coarse)', '(hover: hover)',
        '(any-pointer: coarse)', '(color-gamut: p3)', '(dynamic-range: high)'
      ].map(query => [query, matchMedia(query).matches]));
      const video = document.createElement('video');
      const audio = document.createElement('audio');
      const codecs = Object.fromEntries([
        'video/mp4; codecs="avc1.42E01E"', 'video/webm; codecs="vp9"', 'video/mp4; codecs="av01.0.05M.08"',
        'audio/mpeg', 'audio/ogg; codecs="opus"', 'audio/mp4; codecs="mp4a.40.2"'
      ].map(type => [type, (type.startsWith('video') ? video : audio).canPlayType(type)]));
      const extended = {
        clientHints, permissions, mediaDevices, webGpu,
        storage: { estimate: await attempt(() => navigator.storage.estimate()),
          persistent: await attempt(() => navigator.storage.persisted()),
          localStorageAvailable: await attempt(() => typeof localStorage === 'object'),
          sessionStorageAvailable: await attempt(() => typeof sessionStorage === 'object'),
          indexedDBAvailable: typeof indexedDB !== 'undefined', cookiesEnabled: navigator.cookieEnabled },
        display: { availableWidth: screen.availWidth, availableHeight: screen.availHeight,
          colorDepth: screen.colorDepth, pixelDepth: screen.pixelDepth,
          orientation: screen.orientation?.type, viewport: { innerWidth, innerHeight, outerWidth, outerHeight },
          visualViewport: window.visualViewport ? { width: visualViewport.width, height: visualViewport.height,
            scale: visualViewport.scale } : null, mediaQueries },
        locale: { dateTime: Intl.DateTimeFormat().resolvedOptions(), numbers: Intl.NumberFormat().resolvedOptions(),
          timezoneOffsetMinutes: new Date().getTimezoneOffset() },
        capabilities: { maxTouchPoints: navigator.maxTouchPoints, pdfViewerEnabled: navigator.pdfViewerEnabled,
          plugins: [...navigator.plugins].map(plugin => ({ name: plugin.name, filename: plugin.filename })),
          mimeTypes: [...navigator.mimeTypes].map(type => type.type), codecs,
          serviceWorker: 'serviceWorker' in navigator, webAssembly: typeof WebAssembly !== 'undefined',
          webRTC: typeof RTCPeerConnection !== 'undefined', crossOriginIsolated, secureContext: isSecureContext },
        network: navigator.connection ? { effectiveType: navigator.connection.effectiveType,
          downlink: navigator.connection.downlink, rtt: navigator.connection.rtt, saveData: navigator.connection.saveData } : null,
        privacy: { doNotTrack: navigator.doNotTrack, globalPrivacyControl: navigator.globalPrivacyControl ?? null },
        automation: { webdriverReported: navigator.webdriver }
      };
      return { visitorId: result.visitorId, version: result.version, components: result.components,
        extended,
        browser: { userAgent: navigator.userAgent, platform: navigator.platform,
          languages: navigator.languages, hardwareConcurrency: navigator.hardwareConcurrency,
          deviceMemory: navigator.deviceMemory, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          screen: { width: screen.width, height: screen.height, pixelRatio: devicePixelRatio } } };
    });
    const components = Object.fromEntries(Object.entries(measured.components).map(([key, component]) => {
      if (component.error) return [key, { error: String(component.error.message || component.error) }];
      const value = component.value;
      // Store a digest for rendering outputs rather than large Canvas data URLs.
      if (/canvas|audio|webglExtensions/i.test(key)) return [key, {
        sha256: createHash('sha256').update(JSON.stringify(value) ?? 'undefined').digest('hex') }];
      return [key, { value }];
    }));
    samples.push({ visitorId: measured.visitorId, version: measured.version, browser: measured.browser, components,
      extended: measured.extended });
    await page.close();
  }
  const report = { measuredAt: new Date().toISOString(), profile, mode: 'local headless Chrome test profile',
    productionProfilesUsed: false, identityOverridesApplied: false,
    browserRuntime, httpObservations,
    limitations: ['This is one local headless test profile, not a production profile.',
      'Fingerprint identifiers are library-specific and are not X device IDs.',
      'No external sites were contacted by the measurement pages; remote IP, TLS and HTTP/2 fingerprints were not measured.',
      'No camera, microphone, geolocation, local-font, or other permission was requested; permission-gated data remains unmeasured.',
      'No WebRTC peer connection or STUN server was contacted; candidate IP exposure was not tested.',
      'No account history, cross-site tracking, private platform checks, or behavioral risk scoring can be measured here.',
      'Canvas/audio digests are measurements, not raw recordings; no login cookies, storage contents, or device IDs are exported.',
      'Browser reports can be rounded, virtualized or withheld; they are not proof of physical hardware.',
      'Two page measurements test within-run stability only, not stability across restarts or browser updates.'],
    matchingAcrossTwoPages: samples[0].visitorId === samples[1].visitorId,
    blockedExternalOrigins: [...blocked], samples };
  await writeFile(output, JSON.stringify(report, null, 2));
  const escape = value => JSON.stringify(value, null, 2).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const sections = { 'Scope and limitations': report.limitations, 'Browser-reported attributes': samples[0].browser,
    'Browser runtime (local diagnostic access)': browserRuntime, 'HTTP headers received by localhost': httpObservations,
    'Additional browser measurements': samples[0].extended, 'FingerprintJS components': samples[0].components };
  await writeFile(htmlOutput, '<!doctype html><html lang="en"><meta charset="utf-8"><title>Local browser profile audit</title>'
    + '<style>body{font:16px system-ui;max-width:1050px;margin:40px auto;padding:0 24px;color:#172334}h1{font-size:28px}summary{cursor:pointer;font-weight:600;padding:14px;background:#edf2f7}details{margin:16px 0;border:1px solid #d5dde5;border-radius:8px;overflow:hidden}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:16px;font-size:13px}p{line-height:1.6}</style>'
    + '<h1>Local browser profile audit</h1><p>Measured ' + report.measuredAt + '. Headless Chrome test profile. Identity settings unchanged.</p>'
    + '<p>FingerprintJS ID: <code>' + samples[0].visitorId + '</code>. Matching across two pages: ' + report.matchingAcrossTwoPages + '.</p>'
    + Object.entries(sections).map(([title, value], index) => '<details' + (index === 0 ? ' open' : '') + '><summary>' + title + '</summary><pre>' + escape(value) + '</pre></details>').join('') + '</html>');
  console.log(JSON.stringify({ output, htmlOutput, fingerprint: samples[0].visitorId,
    matchingAcrossTwoPages: report.matchingAcrossTwoPages, browser: samples[0].browser,
    webglBasics: samples[0].components.webGlBasics || null, componentCount: Object.keys(samples[0].components).length,
    extendedCategories: Object.keys(samples[0].extended), blockedExternalOrigins: [...blocked] }));
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
