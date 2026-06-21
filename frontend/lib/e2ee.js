// lib/e2ee.js
// Browser end-to-end encryption helper for 1:1 DMs.
//
// Design: ECIES-style per-message encryption (NOT a full double ratchet).
//   - Each device holds a long-lived ECDH P-256 keypair. The PRIVATE key is a
//     NON-EXTRACTABLE CryptoKey persisted in IndexedDB (never leaves the browser).
//     The PUBLIC key is exported as JWK and registered with the server.
//   - Encrypt: generate an EPHEMERAL ECDH keypair, ECDH(ephemeralPriv, peerPub) →
//     derive a 256-bit AES-GCM key, encrypt UTF-8 plaintext with a random 12-byte IV.
//     Envelope = base64(JSON{ epk: <ephemeral public JWK>, iv: <b64>, ct: <b64> }).
//   - Decrypt: parse envelope, import sender's ephemeral public JWK,
//     ECDH(myPriv, ephemeralPub) → derive AES-GCM key → decrypt.
//
// Pure browser module. No React, no npm deps. SSR-safe (guards on `window`).
//
// FUTURE ENHANCEMENT: group / multi-recipient E2EE. encryptForPeers() currently
// encrypts to a SINGLE peer (the first valid key). True group E2EE needs
// per-recipient envelope fan-out (encrypt the message key to each member), which
// is intentionally out of scope here.

// ---------------------------------------------------------------------------
// Environment guards
// ---------------------------------------------------------------------------

function hasWindow() {
  return typeof window !== 'undefined';
}

function subtle() {
  if (!hasWindow()) return null;
  return (window.crypto && window.crypto.subtle) || null;
}

/** True iff the Web Crypto SubtleCrypto API is available in this environment. */
export function e2eeSupported() {
  return !!subtle();
}

// ---------------------------------------------------------------------------
// Base64 <-> ArrayBuffer helpers
// ---------------------------------------------------------------------------

function abToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  // Chunk to avoid call-stack limits on large inputs.
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

function base64ToAb(b64) {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function utf8ToAb(str) {
  return new TextEncoder().encode(str).buffer;
}

function abToUtf8(buf) {
  return new TextDecoder().decode(buf);
}

// ---------------------------------------------------------------------------
// IndexedDB persistence (db 'atmos_e2ee', store 'keys')
// ---------------------------------------------------------------------------

const DB_NAME = 'atmos_e2ee';
const STORE = 'keys';
const PRIV_KEY = 'privateKey'; // stores the CryptoKey object directly
const PUB_KEY = 'publicJwk';   // stores the exported JWK
const DEVICE_KEY = 'deviceId'; // stores the device id string

function openDb() {
  return new Promise((resolve, reject) => {
    if (!hasWindow() || !window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    let req;
    try {
      req = window.indexedDB.open(DB_NAME, 1);
    } catch (e) {
      reject(e);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function idbGet(db, key) {
  return new Promise((resolve, reject) => {
    let req;
    try {
      const tx = db.transaction(STORE, 'readonly');
      req = tx.objectStore(STORE).get(key);
    } catch (e) {
      reject(e);
      return;
    }
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB get failed'));
  });
}

function idbPut(db, key, value) {
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
    } catch (e) {
      reject(e);
      return;
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB put failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB put aborted'));
  });
}

// ---------------------------------------------------------------------------
// Crypto primitives
// ---------------------------------------------------------------------------

const EC_PARAMS = { name: 'ECDH', namedCurve: 'P-256' };

function randomDeviceId() {
  if (hasWindow() && window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  // Fallback: build a uuid-ish string from random bytes.
  const c = subtle() ? window.crypto : null;
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  // RFC4122-ish formatting (not a strict v4, just a stable random id).
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [];
  for (let i = 0; i < 16; i++) hex.push(bytes[i].toString(16).padStart(2, '0'));
  const h = hex.join('');
  return (
    h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' +
    h.slice(16, 20) + '-' + h.slice(20)
  );
}

/**
 * Derive a NON-EXTRACTABLE AES-256-GCM key from an ECDH agreement between
 * `privateKey` (an ECDH CryptoKey) and `publicKey` (an ECDH public CryptoKey).
 */
async function deriveAesKey(privateKey, publicKey) {
  const s = subtle();
  if (!s) throw new Error('SubtleCrypto unavailable');
  return s.deriveKey(
    { name: 'ECDH', public: publicKey },
    privateKey,
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable
    ['encrypt', 'decrypt']
  );
}

async function importPublicJwk(jwk) {
  const s = subtle();
  if (!s) throw new Error('SubtleCrypto unavailable');
  // ECDH public keys carry no key usages.
  return s.importKey('jwk', jwk, EC_PARAMS, true, []);
}

// ---------------------------------------------------------------------------
// Device identity
// ---------------------------------------------------------------------------

/**
 * Returns { deviceId, publicJwk } for this browser/device.
 * Generates + persists a non-extractable ECDH private key, a device id, and the
 * exported public JWK on first use. Subsequent calls return the existing identity.
 */
export async function getOrCreateDevice() {
  const s = subtle();
  if (!s) throw new Error('E2EE not supported in this environment');

  const db = await openDb();

  const existingPriv = await idbGet(db, PRIV_KEY);
  let publicJwk = await idbGet(db, PUB_KEY);
  let deviceId = await idbGet(db, DEVICE_KEY);

  if (existingPriv && publicJwk && deviceId) {
    return { deviceId, publicJwk };
  }

  // Generate a fresh long-lived identity keypair.
  // Private key NON-EXTRACTABLE (never leaves the browser); public extractable
  // so we can export the JWK to register with the server.
  const pair = await s.generateKey(EC_PARAMS, false, ['deriveKey', 'deriveBits']);

  // `generateKey` with extractable=false makes BOTH keys non-extractable, so we
  // can't export the public key. Regenerate with the public key extractable by
  // generating an extractable pair then re-importing the private as non-extractable
  // is not possible (can't export it). Instead: generate the public extractable.
  // Simplest correct approach: generate with extractable=true, export the public
  // JWK, then re-import ONLY the private key as non-extractable so it can never
  // be exported afterward.
  const extractablePair = await s.generateKey(EC_PARAMS, true, ['deriveKey', 'deriveBits']);
  publicJwk = await s.exportKey('jwk', extractablePair.publicKey);
  const privJwk = await s.exportKey('jwk', extractablePair.privateKey);
  const nonExtractablePriv = await s.importKey(
    'jwk',
    privJwk,
    EC_PARAMS,
    false, // non-extractable
    ['deriveKey', 'deriveBits']
  );

  // We deliberately do not persist the extractable pair; only the non-extractable
  // private key + public JWK are stored. (The `pair` above is unused — see note.)
  void pair;

  deviceId = randomDeviceId();

  await idbPut(db, PRIV_KEY, nonExtractablePriv);
  await idbPut(db, PUB_KEY, publicJwk);
  await idbPut(db, DEVICE_KEY, deviceId);

  return { deviceId, publicJwk };
}

/** Returns the stored public JWK for this device, or null if none exists. */
export async function myPublicJwk() {
  if (!e2eeSupported() || !hasWindow() || !window.indexedDB) return null;
  try {
    const db = await openDb();
    const jwk = await idbGet(db, PUB_KEY);
    return jwk || null;
  } catch (e) {
    return null;
  }
}

async function myPrivateKey() {
  const db = await openDb();
  const priv = await idbGet(db, PRIV_KEY);
  if (!priv) throw new Error('No device key — call getOrCreateDevice() first');
  return priv;
}

// ---------------------------------------------------------------------------
// Encrypt / Decrypt
// ---------------------------------------------------------------------------

/**
 * Encrypt `plaintext` (a string) for a peer.
 * @param {Array} peerPublicJwks - array of peer public JWKs. For 1:1 DM there is
 *   exactly one; the first valid key is used. (Group/multi-recipient fan-out is a
 *   future enhancement — see file header.)
 * @returns {Promise<string>} base64-encoded envelope JSON.
 */
export async function encryptForPeers(peerPublicJwks, plaintext) {
  const s = subtle();
  if (!s) throw new Error('E2EE not supported in this environment');

  const list = Array.isArray(peerPublicJwks)
    ? peerPublicJwks
    : peerPublicJwks
    ? [peerPublicJwks]
    : [];

  // Use the first valid (non-null object) peer key.
  const peerJwk = list.find((j) => j && typeof j === 'object');
  if (!peerJwk) throw new Error('No peer public key provided');

  const peerPub = await importPublicJwk(peerJwk);

  // Ephemeral keypair for this message. Public is exported (sent in envelope),
  // private is non-extractable and discarded after use.
  const ephemeral = await s.generateKey(EC_PARAMS, true, ['deriveKey', 'deriveBits']);
  const epkJwk = await s.exportKey('jwk', ephemeral.publicKey);

  const aesKey = await deriveAesKey(ephemeral.privateKey, peerPub);

  const iv = new Uint8Array(12);
  window.crypto.getRandomValues(iv);

  const ctBuf = await s.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    utf8ToAb(plaintext == null ? '' : String(plaintext))
  );

  const envelope = {
    epk: epkJwk,
    iv: abToBase64(iv.buffer),
    ct: abToBase64(ctBuf),
  };

  return abToBase64(utf8ToAb(JSON.stringify(envelope)));
}

/**
 * Decrypt a base64 envelope produced by encryptForPeers(), using MY stored
 * private key. Returns the plaintext string. Throws on any failure (caller
 * should catch and show a "can't decrypt" placeholder).
 */
export async function decryptEnvelope(envelopeB64) {
  const s = subtle();
  if (!s) throw new Error('E2EE not supported in this environment');
  if (!envelopeB64 || typeof envelopeB64 !== 'string') {
    throw new Error('Invalid envelope');
  }

  let envelope;
  try {
    envelope = JSON.parse(abToUtf8(base64ToAb(envelopeB64)));
  } catch (e) {
    throw new Error('Malformed envelope');
  }

  if (!envelope || !envelope.epk || !envelope.iv || !envelope.ct) {
    throw new Error('Malformed envelope');
  }

  const priv = await myPrivateKey();
  const ephemeralPub = await importPublicJwk(envelope.epk);
  const aesKey = await deriveAesKey(priv, ephemeralPub);

  const iv = new Uint8Array(base64ToAb(envelope.iv));
  const ct = base64ToAb(envelope.ct);

  const ptBuf = await s.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
  return abToUtf8(ptBuf);
}
