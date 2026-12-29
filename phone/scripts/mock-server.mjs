#!/usr/bin/env node
// Minimal receiver for the v0.1.1 emulator smoke test.
// Listens on 8790 (override with XPIN_MOCK_PORT), accepts PUT /v1/segments/<id>, stores the body in
// /tmp/xpin-mock (override with XPIN_MOCK_DIR) and prints the received headers plus byte count.
import {createServer} from 'node:http';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

const port = Number(process.env.XPIN_MOCK_PORT ?? 8790);
const outDir = process.env.XPIN_MOCK_DIR ?? '/tmp/xpin-mock';
mkdirSync(outDir, {recursive: true});

const loggedHeaders = [
  'authorization',
  'content-type',
  'x-xpin-device-id',
  'x-xpin-started-at',
  'x-xpin-duration-ms',
  'x-xpin-format',
  'x-xpin-sample-rate',
  'x-xpin-trigger',
  'x-xpin-prev-gap-ms',
  'x-xpin-interruption-before',
];

const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', chunk => chunks.push(chunk));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const url = new URL(req.url ?? '/', `http://localhost:${port}`);
    const prefix = '/v1/segments/';
    if (req.method === 'PUT' && url.pathname.startsWith(prefix)) {
      const segmentId = decodeURIComponent(url.pathname.slice(prefix.length));
      writeFileSync(join(outDir, `${segmentId}.wav`), body);
      const headers = {};
      for (const name of loggedHeaders) {
        const value = req.headers[name];
        if (value !== undefined) {
          headers[name] =
            name === 'authorization' && typeof value === 'string' && value.startsWith('Bearer ')
              ? 'Bearer <redacted>'
              : value;
        }
      }
      console.log(
        JSON.stringify({
          result: 'PUT 200',
          segmentId,
          bytes: body.length,
          headers,
        }),
      );
      res.writeHead(200, {'content-type': 'application/json'});
      res.end(JSON.stringify({ok: true, segmentId, bytes: body.length}));
      return;
    }
    console.log(`unexpected ${req.method} ${req.url ?? url.pathname}`);
    res.writeHead(404, {'content-type': 'application/json'});
    res.end(JSON.stringify({error: 'not found'}));
  });
});

server.listen(port, '0.0.0.0', () => {
  console.log(`xpin mock server listening on ${port} -> ${outDir}`);
});
