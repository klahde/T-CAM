/**
 * push.mjs — an alert on the phone's lock screen.
 *
 * The phone hands over an address at its maker's notification service (Apple's
 * for an iPhone) and two keys. Each alert is encrypted to those keys here, so
 * the service in the middle passes on something it cannot read (RFC 8291). It is
 * signed with this computer's own key, so nobody else can send to that address
 * (RFC 8292). No account, no third party and no cost.
 *
 * What the service does learn: that this computer sent that phone something, and
 * when. The text is an alert's own title and body, which never hold a location.
 */

import crypto from 'node:crypto';
import { fact, saveFact } from './history.mjs';

const b64 = b => Buffer.from(b).toString('base64url');
const KEYS = 'push-keys', PHONES = 'push-phones', DEAD = 'push-dead';
/** Who the notice is from, for the service to look up if it misbehaves. A page, not an address. */
const CONTACT = 'https://github.com/klahde/T-CAM';
// The makers' own services and nothing else: the address comes from a browser,
// and this computer should not be talked into calling anything it is handed.
const SERVICES = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];

export function pushKeys(db) {
  const held = fact(db, KEYS);
  if (held) return held;
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const j = privateKey.export({ format: 'jwk' });
  const made = { publicKey: b64(Buffer.concat([Buffer.from([4]), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')])), jwk: j };
  saveFact(db, KEYS, made);
  return made;
}

export const phones = db => fact(db, PHONES) ?? [];

export function addPhone(db, sub, now = Date.now()) {
  let url;
  try { url = new URL(sub?.endpoint); } catch { throw new Error('that is not a phone’s alert address'); }
  if (url.protocol !== 'https:' || url.port || !SERVICES.some(s => s.test(url.hostname))) throw new Error('that alert service is not one this app sends to');
  const p256dh = Buffer.from(String(sub.keys?.p256dh ?? ''), 'base64url'), auth = Buffer.from(String(sub.keys?.auth ?? ''), 'base64url');
  if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length !== 16) throw new Error('the phone’s keys are not complete');
  const rest = phones(db).filter(p => p.endpoint !== url.href);
  saveFact(db, PHONES, [...rest, { endpoint: url.href, p256dh: b64(p256dh), auth: b64(auth), at: new Date(now).toISOString() }].slice(-10));
}

/** An address its own service has said is finished. The phone has to sign up again. */
export const isDead = (db, endpoint) => (fact(db, DEAD) ?? []).includes(endpoint);

export function dropPhone(db, endpoint) {
  const before = phones(db), left = before.filter(p => p.endpoint !== endpoint);
  if (left.length < before.length) saveFact(db, PHONES, left);
  return before.length - left.length;
}

/** RFC 8291, one record. `own` and `salt` are only ever given by the test against the RFC's own example. */
export function encrypt(text, phone, { own = null, salt = crypto.randomBytes(16) } = {}) {
  const theirs = Buffer.from(phone.p256dh, 'base64url'), ecdh = crypto.createECDH('prime256v1');
  if (own) ecdh.setPrivateKey(own); else ecdh.generateKeys();
  const mine = ecdh.getPublicKey();
  const hkdf = (ikm, s, info, n) => Buffer.from(crypto.hkdfSync('sha256', ikm, s, info, n));
  const ikm = hkdf(ecdh.computeSecret(theirs), Buffer.from(phone.auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32);
  const key = hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), nonce = hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12);
  const c = crypto.createCipheriv('aes-128-gcm', key, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const size = Buffer.alloc(4); size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, body]);
}

export function signature(keys, endpoint, now = Date.now()) {
  const part = o => b64(JSON.stringify(o));
  const said = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: CONTACT });
  const key = crypto.createPrivateKey({ key: keys.jwk, format: 'jwk' });
  return `vapid t=${said}.${b64(crypto.sign('sha256', Buffer.from(said), { key, dsaEncoding: 'ieee-p1363' }))}, k=${keys.publicKey}`;
}

/** Long names and bodies are cut well short of the service's 4 KB limit. */
const message = a => JSON.stringify({ title: String(a.title).slice(0, 120), body: String(a.body ?? '').slice(0, 300),
  url: /^\/(?!\/)/.test(a.href ?? '') ? a.href : '/reports', tag: String(a.key ?? a.id ?? 'trailcam').slice(0, 80) });

/**
 * One alert to every phone. A phone whose service says it is gone is forgotten.
 * Never throws: a phone that cannot be reached must not cost the sync anything.
 */
export async function push(db, alert, { fetchImpl = fetch, only = null, pause = 2000 } = {}) {
  const keys = pushKeys(db), out = { sent: 0, gone: 0, failed: [] };
  for (const p of phones(db).filter(x => !only || x.endpoint === only)) {
    let why = null;
    for (let go = 0; go < 2; go++) {
      try {
        const r = await fetchImpl(p.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), body: encrypt(message(alert), p),
          headers: { authorization: signature(keys, p.endpoint), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' } });
        if (r.ok) { why = null; out.sent++; break; }
        if (r.status === 404 || r.status === 410) { dropPhone(db, p.endpoint); saveFact(db, DEAD, [...(fact(db, DEAD) ?? []), p.endpoint].slice(-20)); why = null; out.gone++; break; }
        why = `the alert service answered ${r.status}`;
        if (r.status < 500 && r.status !== 429) break;       // asking again would get the same answer
      } catch (err) { why = err.name === 'TimeoutError' ? 'the alert service did not answer' : 'the alert service could not be reached'; }
      if (!go) await new Promise(done => setTimeout(done, pause));
    }
    if (why) out.failed.push(why);
  }
  return out;
}

/** A day's new alerts. More than three become one, so the phone buzzes once and not all evening. */
export async function pushAll(db, alerts, options) {
  if (!alerts.length || !phones(db).length) return null;
  const list = alerts.length <= 3 ? alerts : [{ key: 'several', title: `${alerts.length} new alerts`, body: alerts.map(a => a.title).join('. ') + '.', href: '/reports' }];
  const total = { sent: 0, gone: 0, failed: [] };
  for (const a of list) { const r = await push(db, a, options); total.sent += r.sent; total.gone += r.gone; total.failed.push(...r.failed); }
  return total;
}
