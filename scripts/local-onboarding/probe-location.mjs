// Reads, from inside each browser, every signal a page can use to place the
// user: exit IP, timezone (page, clock text, worker), language and the header
// actually sent, date/number formatting, WebRTC-exposed addresses, automation
// flag. Runs in a separate tab that it closes again, so the X tab is untouched.
import puppeteer from 'puppeteer';
const [, , ...specs] = process.argv; // port=expectedIp=expectedZone
for (const spec of specs) {
  const [port, expectIp, expectZone] = spec.split('=');
  try {
    const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}` });
    const tab = await browser.newPage();
    await tab.goto('https://ipv4.webshare.io/', { timeout: 30000 });
    const exitIp = (await tab.evaluate(() => document.body.innerText)).trim();
    await tab.goto('https://httpbin.org/headers', { timeout: 30000 });
    const sentLanguage = JSON.parse(await tab.evaluate(() => document.body.innerText)).headers['Accept-Language'];
    const page = await tab.evaluate(async () => {
      const worker = new Worker(URL.createObjectURL(new Blob(['postMessage(Intl.DateTimeFormat().resolvedOptions().timeZone)'])));
      const workerZone = await new Promise((r) => { worker.onmessage = (e) => r(e.data); });
      const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      pc.createDataChannel('probe');
      await pc.setLocalDescription(await pc.createOffer());
      const candidates = [];
      await new Promise((r) => { pc.onicecandidate = (e) => { if (!e.candidate) r(); else candidates.push(e.candidate.candidate); }; setTimeout(r, 5000); });
      pc.close();
      const exposed = candidates.map((c) => c.split(' ')[4]).filter((a) => a && !a.endsWith('.local'));
      return {
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        clock: new Date().toString().slice(25),
        workerZone,
        languages: navigator.languages.join(','),
        dateLocale: Intl.DateTimeFormat().resolvedOptions().locale,
        sampleDate: new Date(2026, 11, 31).toLocaleDateString(),
        sampleNumber: (1234567.89).toLocaleString(),
        webrtcExposed: exposed.length ? exposed.join(',') : 'none',
        webdriver: navigator.webdriver
      };
    });
    await tab.close();
    const xTab = (await browser.pages()).find((p) => /x\.com/.test(p.url()));
    if (xTab) await xTab.bringToFront();
    const ok = (v) => (v ? 'OK ' : 'BAD');
    console.log(`\nbrowser ${port}`);
    console.log(`  ${ok(exitIp === expectIp)} exit IP            ${exitIp}`);
    console.log(`  ${ok(page.zone === expectZone && page.workerZone === expectZone)} timezone           page ${page.zone} | worker ${page.workerZone} | clock "${page.clock}"`);
    console.log(`  ${ok(!/;q=[^,]*;q=/.test(sentLanguage || ""))} language           navigator ${page.languages} | header "${sentLanguage}"`);
    console.log(`  OK  formatting         ${page.dateLocale}: ${page.sampleDate}, ${page.sampleNumber}`);
    console.log(`  ${ok(page.webrtcExposed === 'none')} WebRTC exposes     ${page.webrtcExposed}`);
    console.log(`  ${ok(page.webdriver === false)} automation flag    ${page.webdriver}`);
    console.log(`  X tab              ${xTab ? new URL(xTab.url()).pathname : 'MISSING'}`);
    await browser.disconnect();
  } catch (error) {
    console.log(`\nbrowser ${port} ERROR ${error.message.slice(0, 90)}`);
  }
}
