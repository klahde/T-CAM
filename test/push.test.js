import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../db.mjs';
import { encrypt, signature, pushKeys, addPhone, dropPhone, isDead, phones, push, pushAll } from '../push.mjs';
import { createServer } from '../serve.mjs';
import { swSource } from '../offline.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-push-'));
function phone(endpoint = 'https://web.push.apple.com/abc') {
  const e = crypto.createECDH('prime256v1'); e.generateKeys(); const auth = crypto.randomBytes(16);
  return { e, auth, sub: { endpoint, keys: { p256dh: e.getPublicKey('base64url'), auth: auth.toString('base64url') } } };
}
/** What the phone does with it. */
function read({ e, auth }, b) {
  const salt = b.subarray(0, 16), mine = b.subarray(21, 86), h = (i, s, n, l) => Buffer.from(crypto.hkdfSync('sha256', i, s, n, l));
  const ikm = h(e.computeSecret(mine), auth, Buffer.concat([Buffer.from('WebPush: info\0'), e.getPublicKey(), mine]), 32);
  const d = crypto.createDecipheriv('aes-128-gcm', h(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), h(ikm, salt, 'Content-Encoding: nonce\0', 12));
  d.setAuthTag(b.subarray(-16));
  const t = Buffer.concat([d.update(b.subarray(86, -16)), d.final()]);
  assert.equal(t.at(-1), 2);
  return t.subarray(0, -1).toString();
}

test('the encryption matches the worked example in RFC 8291', () => {
  const out = encrypt('When I grow up, I want to be a watermelon',
    { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    { own: Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'), salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url') });
  assert.equal(out.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('the signature is the computer’s own, for that service, and names no person', () => {
  const db = openDb(tmp()), keys = pushKeys(db), s = signature(keys, 'https://web.push.apple.com/abc', 1e12);
  const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(s), [a, b, sig] = t.split('.');
  assert.equal(k, keys.publicKey); assert.deepEqual(pushKeys(db), keys, 'kept, or every phone would have to sign up again');
  const claims = JSON.parse(Buffer.from(b, 'base64url'));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.ok(claims.exp > 1e9 && claims.exp < 1e9 + 86400);
  assert.match(claims.sub, /^https:/);
  const { d, ...pub } = keys.jwk;
  assert.ok(crypto.verify('sha256', Buffer.from(a + '.' + b), { key: crypto.createPublicKey({ key: pub, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  db.close();
});

test('only a phone maker’s service is ever called', () => {
  const db = openDb(tmp()), ok = phone();
  for (const bad of ['http://web.push.apple.com/a', 'https://127.0.0.1/a', 'https://push.apple.com.evil.test/a', 'https://evilpush.apple.com.test/', 'https://web.push.apple.com:8787/a', 'nope', undefined]) {
    assert.throws(() => addPhone(db, { ...ok.sub, endpoint: bad }), /alert/, String(bad));
  }
  assert.throws(() => addPhone(db, { endpoint: ok.sub.endpoint, keys: { p256dh: 'AA', auth: 'AA' } }), /keys/);
  addPhone(db, ok.sub); addPhone(db, ok.sub);
  assert.equal(phones(db).length, 1);
  assert.equal(dropPhone(db, ok.sub.endpoint), 1);
  db.close();
});

test('an alert arrives readable; a dead phone is forgotten; a bad day is tried twice and reported', async () => {
  const db = openDb(tmp()), p = phone(), dead = phone('https://web.push.apple.com/dead'), got = [];
  addPhone(db, p.sub); addPhone(db, dead.sub);
  const svc = async (u, o) => { got.push([u, o]); return { ok: !u.endsWith('dead'), status: u.endsWith('dead') ? 410 : 201 }; };
  assert.deepEqual(await push(db, { key: 'k', title: 'Split G2 was out in hunting light', body: 'Friday', href: '/bucks#1' }, { fetchImpl: svc }), { sent: 1, gone: 1, failed: [] });
  assert.equal(phones(db).length, 1);
  assert.ok(isDead(db, dead.sub.endpoint) && !isDead(db, p.sub.endpoint), 'so the page can say so, not claim it is on');
  assert.deepEqual(JSON.parse(read(p, got[0][1].body)), { title: 'Split G2 was out in hunting light', body: 'Friday', url: '/bucks#1', tag: 'k' });
  assert.doesNotMatch(got[0][1].body.toString('latin1'), /Split|hunting/);
  let n = 0;
  const down = await push(db, { title: 'x', href: 'https://elsewhere.test' }, { fetchImpl: async () => { n++; return { ok: false, status: 503 }; }, pause: 1 });
  assert.equal(n, 2); assert.match(down.failed[0], /503/); assert.equal(phones(db).length, 1);
  n = 0; await push(db, { title: 'x' }, { fetchImpl: async () => { n++; return { ok: false, status: 403 }; }, pause: 1 }); assert.equal(n, 1);
  db.close();
});

test('four new alerts buzz once', async () => {
  const db = openDb(tmp()), p = phone(), got = []; addPhone(db, p.sub);
  const svc = { fetchImpl: async (u, o) => { got.push(JSON.parse(read(p, o.body))); return { ok: true, status: 201 }; } };
  await pushAll(db, [1, 2].map(i => ({ key: 'a' + i, title: 'T' + i })), svc); assert.equal(got.length, 2);
  await pushAll(db, [1, 2, 3, 4].map(i => ({ key: 'a' + i, title: 'T' + i })), svc);
  assert.equal(got.length, 3); assert.equal(got[2].title, '4 new alerts');
  assert.equal(await pushAll(db, [], svc), null);
  db.close();
});

test('the private key and phone addresses never leave; a visitor gets nothing', async t => {
  const out = tmp(); openDb(out).close(); fs.writeFileSync(path.join(out, 'owner.txt'), 'me@example.test');
  const server = createServer({ out }); await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const u = `http://127.0.0.1:${server.address().port}/api/push`, p = phone();
  const g = await (await fetch(u)).json();
  assert.deepEqual(Object.keys(g), ['key', 'phones']); assert.equal(Buffer.from(g.key, 'base64url').length, 65);
  const send = (method, body, headers = {}) => fetch(u, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
  assert.equal((await send('POST', { ...p.sub, quiet: true })).status, 200);
  assert.equal((await (await fetch(u)).json()).phones, 1);
  assert.equal((await send('POST', { endpoint: 'https://127.0.0.1/x', keys: p.sub.keys })).status, 400);
  const guest = { 'tailscale-user-login': 'you@example.test', 'x-forwarded-for': '1.1.1.1' };
  assert.equal((await fetch(u, { headers: guest })).status, 403);
  assert.equal((await send('POST', p.sub, guest)).status, 403);
  assert.equal((await (await send('DELETE', { endpoint: p.sub.endpoint })).json()).removed, 1);
});

test('the worker always shows something, and opens only this app', async () => {
  const on = {}, shown = [], opened = [];
  const self = { addEventListener: (k, f) => { on[k] = f; }, location: { origin: 'https://home.test' }, registration: { showNotification: async (...a) => shown.push(a) },
    clients: { matchAll: async () => [], openWindow: async x => opened.push(x) } };
  new Function('self', 'caches', swSource())(self, {});
  let w; const ev = x => ({ ...x, waitUntil: p => { w = p; } });
  on.push(ev({ data: { json: () => { throw new Error('bad'); } } })); await w;
  on.push(ev({ data: { json: () => ({ title: 'A', body: 'B', url: '/bucks#1', tag: 't' }) } })); await w;
  assert.equal(shown[0][0], 'TrailCam has something new'); assert.equal(shown[1][1].data.url, '/bucks#1');
  on.notificationclick(ev({ notification: { close() {}, data: shown[1][1].data } })); await w;
  assert.deepEqual(opened, ['https://home.test/bucks#1']);
});
