/** Who the server answers, now that a phone can reach it from outside. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openDb, createStand } from '../db.mjs';
import { createServer } from '../serve.mjs';

test('it answers its own names and a Tailscale name, and changes only from its own pages', async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-phone-'));
  openDb(out).close();
  fs.writeFileSync(path.join(out, 'owner.txt'), '\ufeffMe\r\n');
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

test('someone it is shared with sees everything and changes nothing', async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-guest-'));
  const db = openDb(out);
  const stand = createStand(db, { name: 'Ladder', lat: 44.12, lng: -90.65 });
  db.close();
  const owner = path.join(out, 'owner.txt');
  fs.writeFileSync(owner, 'me@example.com\n');
  const server = createServer({ out });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const ask = (p, who, method = 'GET', body) => new Promise((yes, no) => {
    const headers = who === null ? {} : { host: 'camp.example.ts.net', 'x-forwarded-for': '100.64.0.9', ...(who && { 'tailscale-user-login': who }) };
    const r = http.request({ host: '127.0.0.1', port: server.address().port, path: p, method, headers: { ...headers, 'content-type': 'application/json' } }, res => {
      let text = ''; res.on('data', d => { text += d; }); res.on('end', () => yes({ code: res.statusCode, text, to: res.headers.location }));
    });
    r.on('error', no); r.end(body);
  });
  const guest = 'friend@example.com';

  for (const p of ['/', '/tonight', '/plan', '/bucks', '/reports', '/journal', '/spots', '/almanac']) {
    const seen = await ask(p, guest);
    assert.equal(seen.code, 200, p);
    assert.match(seen.text, /<html lang="en" class="visitor">/, p);
    assert.doesNotMatch((await ask(p, 'Me@Example.com')).text, /<html[^>]*visitor/, p + ', as the owner');
  }
  assert.match((await ask('/api/stands', guest)).text, /Ladder/);
  assert.deepEqual([(await ask('/review', guest)).to, (await ask('/import', guest)).to], ['/', '/']);
  assert.doesNotMatch((await ask('/api/health', guest)).text, /"out"/, 'nor where it is kept on this computer');

  for (const [method, p] of [['POST', '/api/stands'], ['PATCH', '/api/stands/' + stand.id], ['DELETE', '/api/stands/' + stand.id],
    ['PUT', '/api/cameras/x'], ['POST', '/api/detections'], ['DELETE', '/api/tiles'], ['POST', '/api/something-new']]) {
    const r = await ask(p, guest, method, '{"name":"Gone"}');
    assert.deepEqual([r.code, /view only/.test(r.text)], [403, true], method + ' ' + p);
  }
  const rename = (who, name) => ask('/api/stands/' + stand.id, who, 'PATCH', JSON.stringify({ name })).then(r => r.code);
  assert.equal(await rename('', 'No name given'), 403, 'sent on from elsewhere by nobody in particular');
  assert.equal(await rename('me@example.com.evil.test', 'x'), 403);
  assert.match((await ask('/api/stands', guest)).text, /Ladder/, 'untouched by any of it');
  assert.equal(await rename('me@example.com', 'From the phone'), 200);
  assert.equal(await rename(null, 'At the desk'), 200);
  fs.rmSync(owner);
  assert.equal(await rename('me@example.com', 'x'), 403, 'with no owner on file, nobody outside is the owner');
});
