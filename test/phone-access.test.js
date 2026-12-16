/** Who the server answers, now that a phone can reach it from outside. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../db.mjs';
import { createServer } from '../serve.mjs';

test('it answers its own names and a Tailscale name, and changes only from its own pages', async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-phone-'));
  openDb(out).close();
  const server = createServer({ out });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const port = server.address().port;
  const ask = (p, headers = {}, method = 'GET', body) => new Promise((yes, no) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => { res.resume(); res.on('end', () => yes(res.statusCode)); });
    r.on('error', no); r.end(body);
  });
  const phone = { host: 'camp.example.ts.net', 'x-forwarded-for': '100.64.0.2', 'tailscale-user-login': 'me' };
  assert.equal(await ask('/tonight', { host: 'localhost:' + port }), 200);
  assert.equal(await ask('/tonight', phone), 200);
  assert.equal(await ask('/tonight', { host: 'evil.example' }), 403);
  assert.equal(await ask('/tonight', { host: 'evilts.net' }), 403);
  assert.equal(await ask('/tonight', { host: 'a b' }), 400, 'and nonsense does not stop the server');

  const json = { 'content-type': 'application/json' };
  const add = headers => ask('/api/bucks', { ...json, ...headers }, 'POST', '{"name":"Tall' + Math.random() + '"}');
  assert.equal(await add({ ...phone, origin: 'https://camp.example.ts.net' }), 201);
  assert.equal(await add({ host: '127.0.0.1:' + port, origin: 'http://127.0.0.1:' + port }), 201);
  assert.equal(await add({ host: '127.0.0.1:' + port, origin: 'https://evil.example' }), 403);
  assert.equal(await add({ host: '127.0.0.1:' + port, origin: 'null' }), 403);

  assert.equal(await ask('/api/cards', { host: '127.0.0.1:' + port }), 200);
  assert.equal(await ask('/api/cards', phone), 403, 'folders on this computer are not for the phone');
  assert.equal(await ask('/api/cards', { ...phone, host: 'localhost' }), 403, 'whatever name it gives');
});
