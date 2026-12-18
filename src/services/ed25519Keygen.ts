// Client-side ephemeral Ed25519 keypair + admin token generator for "مُفعِّل الصادق".
// SECURITY: Runs 100% locally inside the admin's browser using crypto.getRandomValues.
// Generates BRAND-NEW random credentials on demand — contains ZERO hardcoded keys or secrets,
// and NEVER sends generated private keys or admin tokens over any network.

import { BASE_POINT, ED25519_P, edMod, edModPow, scalarMult, sha512, type ExtPoint } from './ed25519';

export interface GeneratedEd25519Credentials {
  publicKeyHex: string;
  privateKeyBase64: string;
  adminToken: string;
}

// ASN.1 PKCS#8 Ed25519 private key header (RFC 8410): 16 bytes preceding the 32-byte seed
const PKCS8_ED25519_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06,
  0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

function littleEndianBytesToBigInt(bytes: Uint8Array): bigint {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    n = (n << 8n) | BigInt(bytes[i]);
  }
  return n;
}

function encodePoint(point: ExtPoint): Uint8Array {
  const zInv = edModPow(point.z, ED25519_P - 2n, ED25519_P);
  const x = edMod(point.x * zInv, ED25519_P);
  let y = edMod(point.y * zInv, ED25519_P);

  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = Number(y & 0xffn);
    y >>= 8n;
  }
  if ((x & 1n) === 1n) {
    out[31] |= 0x80;
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin);
  }
  return Buffer.from(bytes).toString('base64');
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(out);
    return out;
  }
  throw new Error('Secure WebCrypto random generator is unavailable in this environment.');
}

export function generateLocalEd25519Credentials(): GeneratedEd25519Credentials {
  const seed = randomBytes(32);
  const digest = sha512(seed);
  const scalarBytes = digest.slice(0, 32);
  // RFC 8032 clamping
  scalarBytes[0] &= 248;
  scalarBytes[31] &= 127;
  scalarBytes[31] |= 64;

  const scalar = littleEndianBytesToBigInt(scalarBytes);
  const pubPoint = scalarMult(BASE_POINT, scalar);
  const pubBytes = encodePoint(pubPoint);

  const pkcs8Der = new Uint8Array(PKCS8_ED25519_PREFIX.length + seed.length);
  pkcs8Der.set(PKCS8_ED25519_PREFIX, 0);
  pkcs8Der.set(seed, PKCS8_ED25519_PREFIX.length);

  const tokenBytes = randomBytes(24);
  const adminToken = `alsadiq_adm_${bytesToHex(tokenBytes)}`;

  return {
    publicKeyHex: bytesToHex(pubBytes),
    privateKeyBase64: bytesToBase64(pkcs8Der),
    adminToken,
  };
}
