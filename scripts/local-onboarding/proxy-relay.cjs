// Local-only relays: Chrome connects to 127.0.0.1:<port> with no login, and each
// relay forwards to one Webshare proxy with the proxy login attached. Listens on
// loopback only, so nothing else on the network can use it.
//   node proxy-relay.cjs <proxies.json> <localPort>=<proxyAddress> ...
const fs = require('fs');
const net = require('net');
const http = require('http');

const [, , listFile, ...mappings] = process.argv;
const proxies = JSON.parse(fs.readFileSync(listFile, 'utf8'));

for (const mapping of mappings) {
  const [localPort, address] = mapping.split('=');
  const p = proxies.find((item) => item.proxy_address === address);
  if (!p) { console.error('unknown proxy', address); process.exit(1); }
  const auth = 'Basic ' + Buffer.from(`${p.username}:${p.password}`).toString('base64');

  const server = http.createServer((req, res) => {
    // Plain HTTP: send the absolute-URL request on to the upstream proxy.
    const upstream = http.request({
      host: p.proxy_address, port: p.port, method: req.method, path: req.url,
      headers: { ...req.headers, 'proxy-authorization': auth }
    }, (up) => { res.writeHead(up.statusCode, up.headers); up.pipe(res); });
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });

  // HTTPS: open a tunnel through the upstream proxy, then splice the sockets.
  server.on('connect', (req, client, head) => {
    const upstream = net.connect(p.port, p.proxy_address, () => {
      upstream.write(`CONNECT ${req.url} HTTP/1.1\r\nHost: ${req.url}\r\nProxy-Authorization: ${auth}\r\n\r\n`);
    });
    let buffered = Buffer.alloc(0);
    const onData = (chunk) => {
      buffered = Buffer.concat([buffered, chunk]);
      const end = buffered.indexOf('\r\n\r\n');
      if (end === -1) return;
      upstream.removeListener('data', onData);
      const status = buffered.slice(0, buffered.indexOf('\r\n')).toString();
      if (!/ 200 /.test(status)) { client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); upstream.destroy(); return; }
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      const rest = buffered.slice(end + 4);
      if (rest.length) client.write(rest);
      if (head && head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    };
    upstream.on('data', onData);
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });

  server.listen(Number(localPort), '127.0.0.1', () => console.log(`relay 127.0.0.1:${localPort} -> ${address}`));
}
