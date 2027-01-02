/**
 * MetaScrub Pro — Offline Ed25519 License Verifier
 * Brand: AnityaLab | https://tools.anitya.fun
 *
 * Security: Embeds ONLY the 32-byte Ed25519 public key.
 * Private signing key lives strictly outside distributable packages.
 * Token format: MSPRO2.<base64url(canonical_json)>.<base64url(64B_sig)>
 */

export const LICENSE_PREFIX = "MSPRO2";
export const PRODUCT_ID = "metascrub-pro";
export const PUBLIC_KEY_B64URL = "RKmJrFYc_dTiJ11oCPZCV-t0vr7yvmjp_NXW-gnpJC0";

const ED25519_SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

export function b64urlToBytes(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]+$/.test(str)) {
    throw new Error("Invalid base64url encoding");
  }
  const padLen = (4 - (str.length % 4)) % 4;
  const base64 = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
  if (typeof atob === "function") {
    const bin = atob(base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(base64, "base64"));
}

function buildSpkiFromRawPublicKey(rawPubBytes) {
  if (rawPubBytes.length !== 32) {
    throw new Error("Ed25519 public key must be 32 bytes");
  }
  const spki = new Uint8Array(ED25519_SPKI_PREFIX.length + 32);
  spki.set(ED25519_SPKI_PREFIX, 0);
  spki.set(rawPubBytes, ED25519_SPKI_PREFIX.length);
  return spki;
}

let cachedCryptoKey = null;

async function getVerifyKey(pubKeyB64Url = PUBLIC_KEY_B64URL) {
  if (pubKeyB64Url === PUBLIC_KEY_B64URL && cachedCryptoKey) {
    return cachedCryptoKey;
  }
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) {
    throw new Error("WebCrypto subtle API unavailable");
  }
  const rawPub = b64urlToBytes(pubKeyB64Url);
  let key;
  try {
    key = await subtle.importKey("raw", rawPub, { name: "Ed25519" }, false, ["verify"]);
  } catch {
    const spki = buildSpkiFromRawPublicKey(rawPub);
    key = await subtle.importKey("spki", spki, { name: "Ed25519" }, false, ["verify"]);
  }
  if (pubKeyB64Url === PUBLIC_KEY_B64URL) {
    cachedCryptoKey = key;
  }
  return key;
}

/**
 * Verify a MetaScrub Pro offline Ed25519 license token.
 * @param {string} rawToken
 * @param {{ nowDate?: string, publicKeyB64Url?: string }} [options]
 * @returns {Promise<{ valid: boolean, reason: string, payload?: object }>}
 */
export async function verifyLicenseToken(rawToken, options = {}) {
  const token = String(rawToken || "").trim();
  if (!token) {
    return { valid: false, reason: "EMPTY_TOKEN" };
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return { valid: false, reason: "MALFORMED_TOKEN" };
  }

  const [prefix, payloadB64, sigB64] = parts;
  if (prefix !== LICENSE_PREFIX) {
    return { valid: false, reason: "WRONG_PREFIX" };
  }

  let payloadBytes;
  let sigBytes;
  try {
    payloadBytes = b64urlToBytes(payloadB64);
    sigBytes = b64urlToBytes(sigB64);
  } catch {
    return { valid: false, reason: "INVALID_ENCODING" };
  }

  if (sigBytes.length !== 64) {
    return { valid: false, reason: "INVALID_SIGNATURE_LENGTH" };
  }

  let payload;
  try {
    const text = new TextDecoder().decode(payloadBytes);
    payload = JSON.parse(text);
  } catch {
    return { valid: false, reason: "INVALID_PAYLOAD_JSON" };
  }

  if (!payload || typeof payload !== "object") {
    return { valid: false, reason: "INVALID_PAYLOAD" };
  }
  if (payload.prod !== PRODUCT_ID) {
    return { valid: false, reason: "WRONG_PRODUCT" };
  }

  const signingInput = new TextEncoder().encode(`${prefix}.${payloadB64}`);
  try {
    const verifyKey = await getVerifyKey(options.publicKeyB64Url || PUBLIC_KEY_B64URL);
    const sigOk = await globalThis.crypto.subtle.verify(
      { name: "Ed25519" },
      verifyKey,
      sigBytes,
      signingInput
    );
    if (!sigOk) {
      return { valid: false, reason: "BAD_SIGNATURE" };
    }
  } catch {
    return { valid: false, reason: "CRYPTO_VERIFY_ERROR" };
  }

  if (payload.exp) {
    const today = options.nowDate || new Date().toISOString().slice(0, 10);
    if (String(payload.exp) < today) {
      return { valid: false, reason: "EXPIRED", payload };
    }
  }

  return { valid: true, reason: "OK", payload };
}
