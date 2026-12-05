// Keeps one Chrome's timezone matched to its proxy's city.
//
// Chrome on Windows ignores the TZ environment variable, so the zone is set the
// way DevTools does it: Emulation.setTimezoneOverride on every target. Every
// tab, frame and worker is caught at creation and held paused until its zone is
// set, so no page script ever sees the machine's real zone. The override lasts
// only while this process stays connected, so it must keep running while the
// window is in use. On start it opens the given URL only after the first tab's
// zone is set.
//   node tz-keeper.cjs <devtoolsPort> <IANA timezone> <startUrl>
const http = require('http');
const WebSocket = require(require.resolve('ws', { paths: ['D:/mahad1/twitter api'] }));

const [, , port, timezoneId, startUrl] = process.argv;

function versionInfo() {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}/json/version`, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

(async () => {
  let info;
  for (let i = 0; i < 30 && !info; i += 1) {
    try { info = await versionInfo(); } catch { await new Promise((r) => setTimeout(r, 500)); }
  }
  if (!info) { console.log(`[${port}] no browser`); process.exit(1); }

  const ws = new WebSocket(info.webSocketDebuggerUrl, { perMessageDeflate: false });
  let nextId = 0;
  const pending = new Map();
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

  let opened = false;
  async function onAttached({ sessionId, targetInfo, waitingForDebugger }) {
    try { await send('Emulation.setTimezoneOverride', { timezoneId }, sessionId); } catch { /* target type without Emulation */ }
    // Children of this target (frames, dedicated workers) are caught the same way.
    try { await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId); } catch { /* not supported */ }
    if (waitingForDebugger) { try { await send('Runtime.runIfWaitingForDebugger', {}, sessionId); } catch { /* already running */ } }
    console.log(`[${port}] ${timezoneId} set on ${targetInfo.type} ${targetInfo.url.slice(0, 60)}`);
    if (!opened && targetInfo.type === 'page' && startUrl) {
      opened = true;
      try { await send('Page.navigate', { url: startUrl }, sessionId); } catch (e) { console.log(`[${port}] could not open start page: ${e.message}`); }
    }
  }

  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      return;
    }
    if (msg.method === 'Target.attachedToTarget') onAttached(msg.params).catch(() => {});
  });
  ws.on('close', () => { console.log(`[${port}] browser closed`); process.exit(0); });
  ws.on('open', async () => {
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    console.log(`[${port}] keeping timezone ${timezoneId}`);
  });
})();
