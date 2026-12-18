// Pure-TypeScript RFC 8032 Ed25519 signature verification & canonical license payload builder.
// SECURITY: Contains ONLY public-key signature verification (ZERO private keys).

export interface LicenseCertificate {
  product: 'alsadiq';
  version: 1;
  licenseId: string;
  deviceId: string;
  plan: 'permanent' | 'commercial_lifetime';
  issuedAt: string;
  merchantName?: string;
  notes?: string;
  signature: string; // Hex (128 chars) or Base64 (64 bytes)
}

export function getConfiguredPublicKeyHex(overrideHex?: string): string {
  if (overrideHex && overrideHex.trim()) {
    return overrideHex.trim().toLowerCase();
  }
  try {
    const envVal = (import.meta as any)?.env?.VITE_LICENSE_PUBLIC_KEY;
    if (typeof envVal === 'string' && envVal.trim()) {
      return envVal.trim().toLowerCase();
    }
  } catch {
    // Node/SSR environment without import.meta.env
  }
  if (typeof process !== 'undefined' && process.env?.VITE_LICENSE_PUBLIC_KEY) {
    return process.env.VITE_LICENSE_PUBLIC_KEY.trim().toLowerCase();
  }
  return '';
}

export function formatLicensePayload(cert: {
  licenseId: string;
  deviceId: string;
  plan: string;
  issuedAt: string;
  merchantName?: string;
  notes?: string;
}): string {
  const clean = (v?: string) => (v || '').replace(/[\r\n|]+/g, ' ').trim();
  return [
    'ALSADIQ-LIC-V1',
    clean(cert.licenseId),
    clean(cert.deviceId).toUpperCase(),
    clean(cert.plan),
    clean(cert.issuedAt),
    clean(cert.merchantName),
    clean(cert.notes),
  ].join('|');
}

// ============================================================
// Minimal Zero-Dependency SHA-512 (RFC 6234)
// ============================================================
const SHA512_K = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];

const MASK64 = 0xffffffffffffffffn;
const rotr64 = (x: bigint, n: bigint) => ((x >> n) | (x << (64n - n))) & MASK64;

export function sha512(input: Uint8Array): Uint8Array {
  const H = [
    0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
    0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
  ];

  const msgLen = input.length;
  const bitLen = BigInt(msgLen) * 8n;
  const totalLen = Math.ceil((msgLen + 17) / 128) * 128;
  const padded = new Uint8Array(totalLen);
  padded.set(input);
  padded[msgLen] = 0x80;
  for (let i = 0; i < 16; i++) {
    const shift = BigInt((15 - i) * 8);
    padded[totalLen - 16 + i] = Number((bitLen >> shift) & 0xffn);
  }

  const W = new Array<bigint>(80);
  for (let offset = 0; offset < totalLen; offset += 128) {
    for (let i = 0; i < 16; i++) {
      let val = 0n;
      const base = offset + i * 8;
      for (let j = 0; j < 8; j++) {
        val = (val << 8n) | BigInt(padded[base + j]);
      }
      W[i] = val;
    }
    for (let i = 16; i < 80; i++) {
      const s0 = rotr64(W[i - 15], 1n) ^ rotr64(W[i - 15], 8n) ^ (W[i - 15] >> 7n);
      const s1 = rotr64(W[i - 2], 19n) ^ rotr64(W[i - 2], 61n) ^ (W[i - 2] >> 6n);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) & MASK64;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 80; i++) {
      const S1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
      const ch = (e & f) ^ ((~e & MASK64) & g);
      const temp1 = (h + S1 + ch + SHA512_K[i] + W[i]) & MASK64;
      const S0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) & MASK64;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) & MASK64;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) & MASK64;
    }

    H[0] = (H[0] + a) & MASK64;
    H[1] = (H[1] + b) & MASK64;
    H[2] = (H[2] + c) & MASK64;
    H[3] = (H[3] + d) & MASK64;
    H[4] = (H[4] + e) & MASK64;
    H[5] = (H[5] + f) & MASK64;
    H[6] = (H[6] + g) & MASK64;
    H[7] = (H[7] + h) & MASK64;
  }

  const out = new Uint8Array(64);
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      out[i * 8 + j] = Number((H[i] >> BigInt((7 - j) * 8)) & 0xffn);
    }
  }
  return out;
}

// ============================================================
// RFC 8032 Ed25519 Curve Arithmetic & Verification
// ============================================================
export const ED25519_P = (1n << 255n) - 19n;
const P = ED25519_P;
const L = (1n << 252n) + 27742317777372353535851937790883648493n;
const ED25519_D = 0x52036cee2b6ffe738cc740797779e89800700a4d4141d8ab75eb4dca135978a3n;
const SQRT_M1 = 0x2b8324804fc1df0b2b4d00993dfbd7a72f431806ad2fe478c4ee1b274a0ea0b0n; // 2^((p-1)/4) mod p

export const edMod = (a: bigint, m: bigint = P): bigint => {
  const r = a % m;
  return r >= 0n ? r : r + m;
};
const mod = edMod;

export function edModPow(base: bigint, exp: bigint, m: bigint = P): bigint {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}
const modPow = edModPow;

export interface ExtPoint {
  x: bigint;
  y: bigint;
  z: bigint;
  t: bigint;
}

const IDENTITY_POINT: ExtPoint = { x: 0n, y: 1n, z: 1n, t: 0n };

export const BASE_POINT: ExtPoint = (() => {
  const y = (4n * modPow(5n, P - 2n, P)) % P;
  // Recover x from x^2 = (y^2 - 1) / (d*y^2 + 1)
  const y2 = (y * y) % P;
  const u = mod(y2 - 1n);
  const v = mod(ED25519_D * y2 + 1n);
  const uv3 = mod(u * modPow(v, 3n));
  const uv7 = mod(u * modPow(v, 7n));
  let x = mod(uv3 * modPow(uv7, (P - 5n) / 8n));
  if (mod(v * x * x) !== u) {
    x = mod(x * SQRT_M1);
  }
  if ((x & 1n) !== 0n) {
    x = P - x;
  }
  return { x, y, z: 1n, t: mod(x * y) };
})();

function pointAdd(p1: ExtPoint, p2: ExtPoint): ExtPoint {
  const a = mod((p1.y - p1.x) * (p2.y - p2.x));
  const b = mod((p1.y + p1.x) * (p2.y + p2.x));
  const c = mod(p1.t * 2n * ED25519_D * p2.t);
  const d = mod(p1.z * 2n * p2.z);
  const e = mod(b - a);
  const f = mod(d - c);
  const g = mod(d + c);
  const h = mod(b + a);
  return {
    x: mod(e * f),
    y: mod(g * h),
    z: mod(f * g),
    t: mod(e * h),
  };
}

function pointDouble(p: ExtPoint): ExtPoint {
  const a = mod(p.x * p.x);
  const b = mod(p.y * p.y);
  const c = mod(2n * p.z * p.z);
  const d = mod(-a);
  const e = mod((p.x + p.y) * (p.x + p.y) - a - b);
  const g = mod(d + b);
  const f = mod(g - c);
  const h = mod(d - b);
  return {
    x: mod(e * f),
    y: mod(g * h),
    z: mod(f * g),
    t: mod(e * h),
  };
}

export function scalarMult(point: ExtPoint, scalar: bigint): ExtPoint {
  let acc = IDENTITY_POINT;
  let addend = point;
  let s = scalar;
  while (s > 0n) {
    if (s & 1n) {
      acc = pointAdd(acc, addend);
    }
    addend = pointDouble(addend);
    s >>= 1n;
  }
  return acc;
}

function pointsEqual(p1: ExtPoint, p2: ExtPoint): boolean {
  const x1z2 = mod(p1.x * p2.z);
  const x2z1 = mod(p2.x * p1.z);
  const y1z2 = mod(p1.y * p2.z);
  const y2z1 = mod(p2.y * p1.z);
  return x1z2 === x2z1 && y1z2 === y2z1;
}

function bytesToLittleEndianBigInt(bytes: Uint8Array): bigint {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    n = (n << 8n) | BigInt(bytes[i]);
  }
  return n;
}

function decompressPoint(bytes: Uint8Array): ExtPoint | null {
  if (bytes.length !== 32) return null;
  const copy = new Uint8Array(bytes);
  const xSign = (copy[31] >> 7) & 1;
  copy[31] &= 0x7f;
  const y = bytesToLittleEndianBigInt(copy);
  if (y >= P) return null;

  const y2 = mod(y * y);
  const u = mod(y2 - 1n);
  const v = mod(ED25519_D * y2 + 1n);
  if (v === 0n) return null;

  const v3 = mod(v * v * v);
  const v7 = mod(v3 * v3 * v);
  let x = mod(u * v3 * modPow(mod(u * v7), (P - 5n) / 8n));

  const vx2 = mod(v * x * x);
  if (vx2 !== u) {
    if (vx2 === mod(-u)) {
      x = mod(x * SQRT_M1);
    } else {
      return null;
    }
  }
  if (x === 0n && xSign === 1) return null;
  if ((x & 1n) !== BigInt(xSign)) {
    x = mod(P - x);
  }
  return { x, y, z: 1n, t: mod(x * y) };
}

export function decodeKeyOrSigBytes(encoded: string, expectedLen: number): Uint8Array | null {
  const clean = (encoded || '').trim();
  if (!clean) return null;

  // Hex
  if (/^[0-9a-fA-F]+$/.test(clean) && clean.length === expectedLen * 2) {
    const out = new Uint8Array(expectedLen);
    for (let i = 0; i < expectedLen; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  // Base64 or Base64URL
  try {
    const std = clean.replace(/-/g, '+').replace(/_/g, '/');
    const pad = std.length % 4 === 0 ? std : std + '='.repeat(4 - (std.length % 4));
    let bin: string;
    if (typeof atob === 'function') {
      bin = atob(pad);
    } else if (typeof Buffer !== 'undefined') {
      bin = Buffer.from(pad, 'base64').toString('binary');
    } else {
      return null;
    }
    if (bin.length !== expectedLen) return null;
    const out = new Uint8Array(expectedLen);
    for (let i = 0; i < expectedLen; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function verifyEd25519Signature(
  message: Uint8Array,
  signatureBytes: Uint8Array,
  publicKeyBytes: Uint8Array
): boolean {
  if (signatureBytes.length !== 64 || publicKeyBytes.length !== 32) {
    return false;
  }
  const A = decompressPoint(publicKeyBytes);
  if (!A) return false;

  const rBytes = signatureBytes.slice(0, 32);
  const sBytes = signatureBytes.slice(32, 64);

  const R = decompressPoint(rBytes);
  if (!R) return false;

  const S = bytesToLittleEndianBigInt(sBytes);
  if (S >= L) return false;

  const hInput = new Uint8Array(32 + 32 + message.length);
  hInput.set(rBytes, 0);
  hInput.set(publicKeyBytes, 32);
  hInput.set(message, 64);

  const hDigest = sha512(hInput);
  const k = mod(bytesToLittleEndianBigInt(hDigest), L);

  // RFC 8032 cofactored verification: [8][S]B == [8]R + [8][k]A
  const lhs = scalarMult(BASE_POINT, (8n * S) % L);
  const r8 = scalarMult(R, 8n);
  const ka8 = scalarMult(A, (8n * k) % L);
  const rhs = pointAdd(r8, ka8);

  return pointsEqual(lhs, rhs);
}

export function verifySignedCertificate(
  cert: Partial<LicenseCertificate> | null | undefined,
  expectedDeviceId: string,
  publicKeyOverrideHex?: string
): { valid: boolean; reason?: string; certificate?: LicenseCertificate } {
  if (!cert || typeof cert !== 'object') {
    return { valid: false, reason: 'صيغة شهادة الترخيص غير صالحة.' };
  }
  if (cert.product !== 'alsadiq' || cert.version !== 1) {
    return { valid: false, reason: 'الشهادة غير مخصصة لتطبيق الصادق (الإصدار 1).' };
  }
  if (!cert.licenseId || !cert.deviceId || !cert.plan || !cert.issuedAt || !cert.signature) {
    return { valid: false, reason: 'بيانات شهادة الترخيص ناقصة.' };
  }
  const normalizedCertDevice = cert.deviceId.trim().toUpperCase();
  const normalizedExpectedDevice = (expectedDeviceId || '').trim().toUpperCase();
  if (!normalizedExpectedDevice || normalizedCertDevice !== normalizedExpectedDevice) {
    return {
      valid: false,
      reason: `شهادة الترخيص مرتبطة بجهاز آخر (${normalizedCertDevice}) ولا تطابق معرف هذا الجهاز (${normalizedExpectedDevice}).`,
    };
  }

  const publicKeyHex = getConfiguredPublicKeyHex(publicKeyOverrideHex);
  const publicKeyBytes = decodeKeyOrSigBytes(publicKeyHex, 32);
  if (!publicKeyBytes) {
    return {
      valid: false,
      reason: 'المفتاح العام للتحقق من التراخيص (VITE_LICENSE_PUBLIC_KEY) غير مهيأ في هذه النسخة.',
    };
  }

  const sigBytes = decodeKeyOrSigBytes(cert.signature, 64);
  if (!sigBytes) {
    return { valid: false, reason: 'توقيع الشهادة الرقمي غير صالح أو غير مكتمل.' };
  }

  const payload = formatLicensePayload({
    licenseId: cert.licenseId,
    deviceId: normalizedCertDevice,
    plan: cert.plan,
    issuedAt: cert.issuedAt,
    merchantName: cert.merchantName,
    notes: cert.notes,
  });
  const payloadBytes = new TextEncoder().encode(payload);

  const ok = verifyEd25519Signature(payloadBytes, sigBytes, publicKeyBytes);
  if (!ok) {
    return { valid: false, reason: 'التوقيع الرقمي لشهادة الترخيص غير صحيح أو تم تعديل البيانات.' };
  }

  return {
    valid: true,
    certificate: {
      product: 'alsadiq',
      version: 1,
      licenseId: cert.licenseId.trim(),
      deviceId: normalizedCertDevice,
      plan: cert.plan === 'commercial_lifetime' ? 'commercial_lifetime' : 'permanent',
      issuedAt: cert.issuedAt.trim(),
      merchantName: cert.merchantName?.trim(),
      notes: cert.notes?.trim(),
      signature: cert.signature.trim(),
    },
  };
}
