// Web Push sender: RFC 8291 payload encryption (checked by an independent receiver-side decrypt),
// VAPID ES256 JWT (checked by verifying the signature), and HTTP headers. fetch is stubbed.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  b64uDecode, b64uEncode, encryptPayload, sendWebPush, vapidJwt, type VapidKeys,
} from '../../supabase/functions/send-reminders/webpush';

const enc = new TextEncoder();
const dec = new TextDecoder();

async function receiverKeys() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { priv: kp.privateKey, pub, auth };
}

/** Receiver side of RFC 8291 + RFC 8188, written independently of the sender. */
async function decryptPayload(body: Uint8Array<ArrayBuffer>, uaPriv: CryptoKey, uaPub: Uint8Array<ArrayBuffer>, auth: Uint8Array<ArrayBuffer>): Promise<string> {
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPub = body.slice(21, 21 + idlen);
  const ct = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, uaPriv, 256));
  const hk = async (s: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, n: number) => {
    const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, k, n * 8));
  };
  const cat = (...p: Uint8Array<ArrayBuffer>[]) => new Uint8Array(p.reduce<number[]>((a, x) => a.concat(Array.from(x)), []));
  const ikm = await hk(auth, ecdh, cat(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const cek = await hk(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hk(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, ct));
  expect(plain[plain.length - 1]).toBe(2); // last-record padding delimiter
  return dec.decode(plain.slice(0, -1));
}

async function vapidKeys(subject = 'mailto:test@example.invalid'): Promise<{ keys: VapidKeys; pub: CryptoKey }> {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return { keys: { publicKey: b64uEncode(raw), privateKey: jwk.d as string, subject }, pub: kp.publicKey };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RFC 8291 payload encryption', () => {
  it('receiver decrypts the sender output to the same text', async () => {
    const ua = await receiverKeys();
    const body = await encryptPayload(enc.encode('{"title":"Gym","body":"Starts at 09:00"}'), ua.pub, ua.auth);
    expect(await decryptPayload(body, ua.priv, ua.pub, ua.auth)).toBe('{"title":"Gym","body":"Starts at 09:00"}');
  });

  it('header layout: 16-byte salt, record size 4096, 65-byte sender key', async () => {
    const ua = await receiverKeys();
    const body = await encryptPayload(enc.encode('x'), ua.pub, ua.auth);
    expect(new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0)).toBe(4096);
    expect(body[20]).toBe(65);
  });

  it('a wrong auth secret cannot decrypt', async () => {
    const ua = await receiverKeys();
    const body = await encryptPayload(enc.encode('secret'), ua.pub, ua.auth);
    const other = crypto.getRandomValues(new Uint8Array(16));
    await expect(decryptPayload(body, ua.priv, ua.pub, other)).rejects.toThrow();
  });
});

describe('VAPID JWT', () => {
  it('ES256 signature verifies with the public key; aud is the push origin; exp <= 24 h', async () => {
    const { keys, pub } = await vapidKeys();
    const endpoint = 'https://fcm.example.test/send/abc123';
    const now = Date.parse('2026-12-10T12:00:00Z');
    const jwt = await vapidJwt(endpoint, keys, now);
    const [h, c, s] = jwt.split('.');
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, b64uDecode(s), enc.encode(`${h}.${c}`));
    expect(ok).toBe(true);
    const claims = JSON.parse(dec.decode(b64uDecode(c)));
    expect(claims.aud).toBe('https://fcm.example.test');
    expect(claims.sub).toBe('mailto:test@example.invalid');
    expect(claims.exp - Math.floor(now / 1000)).toBe(12 * 3600);
    expect(JSON.parse(dec.decode(b64uDecode(h)))).toEqual({ typ: 'JWT', alg: 'ES256' });
  });
});

describe('sendWebPush', () => {
  it('sends the encrypted body with VAPID and aes128gcm headers, returns the status', async () => {
    const { keys } = await vapidKeys();
    const ua = await receiverKeys();
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const status = await sendWebPush(
      { endpoint: 'https://push.example.test/x', p256dh: b64uEncode(ua.pub), auth: b64uEncode(ua.auth) },
      '{"title":"T"}', keys, 600,
    );
    expect(status).toBe(201);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://push.example.test/x');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toMatch(/^vapid t=[^,]+\.[^,]+\.[^,]+, k=/);
    expect(headers.Authorization.endsWith(`k=${keys.publicKey}`)).toBe(true);
    expect(headers['Content-Encoding']).toBe('aes128gcm');
    expect(headers.TTL).toBe('600');
    expect(await decryptPayload(init.body as Uint8Array<ArrayBuffer>, ua.priv, ua.pub, ua.auth)).toBe('{"title":"T"}');
  });

  it('returns 410 so the caller can drop the subscription', async () => {
    const { keys } = await vapidKeys();
    const ua = await receiverKeys();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 410 })));
    const status = await sendWebPush(
      { endpoint: 'https://push.example.test/gone', p256dh: b64uEncode(ua.pub), auth: b64uEncode(ua.auth) }, 'x', keys,
    );
    expect(status).toBe(410);
  });
});
