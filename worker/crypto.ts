// Web Crypto API Ed25519 signing & constant-time auth helpers for Cloudflare Workers.
// Uses ZERO Node.js built-in modules (100% Workers V8 runtime compatible).

function decodeBase64Bytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function encodeBase64Bytes(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function parsePkcs8PrivateKeyDer(pemOrBase64: string): Uint8Array {
  const raw = (pemOrBase64 || '').trim();
  if (!raw) {
    throw new Error('LICENSE_ED25519_PRIVATE_KEY secret is not configured.');
  }
  const stripped = raw
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  return decodeBase64Bytes(stripped);
}

export async function importEd25519PrivateKey(pemOrBase64: string): Promise<CryptoKey> {
  const derBytes = parsePkcs8BytesCopy(pemOrBase64);
  return await crypto.subtle.importKey(
    'pkcs8',
    derBytes,
    { name: 'Ed25519' },
    false,
    ['sign']
  );
}

function parsePkcs8BytesCopy(pemOrBase64: string): ArrayBuffer {
  const u8 = parsePkcs8PrivateKeyDer(pemOrBase64);
  const buf = new ArrayBuffer(u8.byteLength);
  new Uint8Array(buf).set(u8);
  return buf;
}

export async function signEd25519Base64(payload: string, pemOrBase64: string): Promise<string> {
  const key = await importEd25519PrivateKey(pemOrBase64);
  const payloadBytes = new TextEncoder().encode(payload);
  const sigBuf = await crypto.subtle.sign({ name: 'Ed25519' }, key, payloadBytes);
  return encodeBase64Bytes(new Uint8Array(sigBuf));
}

export async function timingSafeTokenMatches(provided: string, expected: string): Promise<boolean> {
  if (!provided || !expected) return false;
  const enc = new TextEncoder();
  const [h1, h2] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(provided)),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ]);
  const a = new Uint8Array(h1);
  const b = new Uint8Array(h2);
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function hashIdentifier(rawValue: string): Promise<string> {
  if (!rawValue) return '';
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`alsadiq-ip-v1:${rawValue}`)
  );
  const bytes = new Uint8Array(digest);
  return Array.from(bytes.subarray(0, 8))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateLicenseId(nowMs: number): string {
  const rnd = new Uint8Array(4);
  crypto.getRandomValues(rnd);
  const hex = Array.from(rnd)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  const datePart = new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '');
  return `LIC-${datePart}-${hex}`;
}
