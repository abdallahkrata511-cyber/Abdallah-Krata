// Client-side ephemeral Ed25519 keypair + admin token generator for "مُفعِّل الصادق".
// SECURITY: Runs 100% locally inside the admin's browser using Web Crypto API (crypto.subtle + crypto.getRandomValues).
// Contains ZERO hardcoded keys or secrets, keeps all generated values strictly in RAM,
// and NEVER transmits generated private keys or admin tokens over any network.

import {
  BASE_POINT,
  ED25519_P,
  decodeKeyOrSigBytes,
  edMod,
  edModPow,
  scalarMult,
  sha512,
  verifyEd25519Signature,
  type ExtPoint,
} from './ed25519';

export interface GeneratedEd25519Credentials {
  publicKeyHex: string;
  privateKeyBase64: string;
  adminToken: string;
}

export interface GeneratedWebCryptoEd25519Credentials extends GeneratedEd25519Credentials {
  engine: 'webcrypto' | 'fallback-rfc8032';
  selfVerified: boolean;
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

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const clean = b64
    .replace(/\\n/g, '\n')
    .replace(/-----[^-]+-----/g, '')
    .replace(/\s+/g, '');
  const bin =
    typeof atob === 'function'
      ? atob(clean)
      : Buffer.from(clean, 'base64').toString('binary');
  const buf = new ArrayBuffer(bin.length);
  const view = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) {
    view[i] = bin.charCodeAt(i);
  }
  return buf;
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

function hexToArrayBuffer(hex: string): ArrayBuffer | null {
  const bytes = decodeKeyOrSigBytes(hex, 32);
  if (!bytes) return null;
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

function hasNativeWebCryptoSubtle(): boolean {
  return Boolean(
    typeof globalThis !== 'undefined' &&
      globalThis.crypto?.subtle &&
      typeof globalThis.crypto.subtle.generateKey === 'function' &&
      typeof globalThis.crypto.subtle.exportKey === 'function' &&
      typeof globalThis.crypto.subtle.importKey === 'function' &&
      typeof globalThis.crypto.subtle.sign === 'function'
  );
}

/**
 * Verifies locally that a PKCS8 Base64 Ed25519 private key matches a 64-char hex public key.
 * Tests signing via Web Crypto API and verifies with BOTH offline Ed25519 math and Web Crypto verify.
 */
export async function verifyKeyPairCompatibility(
  privateKeyBase64: string,
  publicKeyHex: string
): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/i.test((publicKeyHex || '').trim())) {
    return false;
  }
  const pubBytes = decodeKeyOrSigBytes(publicKeyHex, 32);
  if (!pubBytes) return false;

  const probeMsg = new TextEncoder().encode('ALSADIQ-ED25519-KEYPAIR-SELFTEST-V1');
  const tamperedMsg = new TextEncoder().encode('ALSADIQ-ED25519-KEYPAIR-TAMPERED-V1');

  if (hasNativeWebCryptoSubtle()) {
    try {
      const pkcs8Buf = base64ToArrayBuffer(privateKeyBase64);
      const privKey = await globalThis.crypto.subtle.importKey(
        'pkcs8',
        pkcs8Buf,
        { name: 'Ed25519' },
        false,
        ['sign']
      );
      const sigBuf = await globalThis.crypto.subtle.sign(
        { name: 'Ed25519' },
        privKey,
        probeMsg
      );
      const sigBytes = new Uint8Array(sigBuf);

      const offlineValid = verifyEd25519Signature(probeMsg, sigBytes, pubBytes);
      const offlineRejectsTamper = !verifyEd25519Signature(tamperedMsg, sigBytes, pubBytes);
      if (!offlineValid || !offlineRejectsTamper) {
        return false;
      }

      const rawPubBuf = hexToArrayBuffer(publicKeyHex);
      if (!rawPubBuf) return false;
      const pubKey = await globalThis.crypto.subtle.importKey(
        'raw',
        rawPubBuf,
        { name: 'Ed25519' },
        false,
        ['verify']
      );
      const webCryptoValid = await globalThis.crypto.subtle.verify(
        { name: 'Ed25519' },
        pubKey,
        sigBuf,
        probeMsg
      );
      return Boolean(webCryptoValid);
    } catch {
      return false;
    }
  }

  // Fallback check if browser lacks native Web Crypto Ed25519 support:
  // Re-derive raw public key from PKCS8 seed and compare byte-for-byte
  try {
    const pkcs8Bytes = new Uint8Array(base64ToArrayBuffer(privateKeyBase64));
    if (pkcs8Bytes.length !== 48) return false;
    for (let i = 0; i < PKCS8_ED25519_PREFIX.length; i++) {
      if (pkcs8Bytes[i] !== PKCS8_ED25519_PREFIX[i]) return false;
    }
    const seed = pkcs8Bytes.slice(16, 48);
    const digest = sha512(seed);
    const scalarBytes = digest.slice(0, 32);
    scalarBytes[0] &= 248;
    scalarBytes[31] &= 127;
    scalarBytes[31] |= 64;
    const derivedPub = encodePoint(scalarMult(BASE_POINT, littleEndianBytesToBigInt(scalarBytes)));
    return bytesToHex(derivedPub) === publicKeyHex.trim().toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Generates a synchronous RFC 8032 Ed25519 keypair + admin token locally using crypto.getRandomValues.
 * Kept for synchronous compatibility & fallback on older WebViews lacking SubtleCrypto Ed25519.
 */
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

/**
 * Primary admin-only browser generator using native Web Crypto API (crypto.subtle.generateKey Ed25519).
 * Falls back to RFC 8032 + crypto.getRandomValues only if the browser does not implement native Ed25519.
 * Runs a real local signing + verification self-test before returning.
 */
export async function generateLocalEd25519CredentialsWebCrypto(): Promise<GeneratedWebCryptoEd25519Credentials> {
  if (hasNativeWebCryptoSubtle()) {
    try {
      const generated = await globalThis.crypto.subtle.generateKey(
        { name: 'Ed25519' },
        true,
        ['sign', 'verify']
      );
      if (generated && 'privateKey' in generated && 'publicKey' in generated) {
        const [pkcs8Buf, rawPubBuf] = await Promise.all([
          globalThis.crypto.subtle.exportKey('pkcs8', generated.privateKey),
          globalThis.crypto.subtle.exportKey('raw', generated.publicKey),
        ]);
        const privateKeyBase64 = bytesToBase64(new Uint8Array(pkcs8Buf));
        const publicKeyHex = bytesToHex(new Uint8Array(rawPubBuf));
        const tokenBytes = randomBytes(24);
        const adminToken = `alsadiq_adm_${bytesToHex(tokenBytes)}`;
        const selfVerified = await verifyKeyPairCompatibility(privateKeyBase64, publicKeyHex);

        return {
          publicKeyHex,
          privateKeyBase64,
          adminToken,
          engine: 'webcrypto',
          selfVerified,
        };
      }
    } catch {
      // Older Android WebView or browser without native SubtleCrypto Ed25519 — fall through cleanly
    }
  }

  const fallback = generateLocalEd25519Credentials();
  const selfVerified = await verifyKeyPairCompatibility(
    fallback.privateKeyBase64,
    fallback.publicKeyHex
  );
  return {
    ...fallback,
    engine: 'fallback-rfc8032',
    selfVerified,
  };
}
