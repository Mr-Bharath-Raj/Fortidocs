/**
 * encryption.js  —  Fortidocs
 *
 * Two complementary approaches:
 *
 * 1. DETERMINISTIC KEY DERIVATION (own documents)
 *    The AES-256 key for a document you own is derived from a
 *    wallet-signed message:  sign("fortidocs-v1:{docId}") → SHA-256 → AES key.
 *    No key is ever stored. Re-connect your wallet on any device
 *    and the same key is always re-derived.
 *
 * 2. ECDH KEY EXCHANGE (shared documents)
 *    When sharing, the owner wraps the document's AES key using a shared
 *    secret derived from both wallets' ECDH P-256 key pairs. The wrapped
 *    key is stored on-chain. The recipient unwraps it with their private key.
 */

import { ethers } from "ethers";

// ─── In-memory key store (session only) ──────────────────────────────────────

const _keyStore = new Map();

export function storeDocumentKey(docId, aesKey)          { _keyStore.set(`doc-${docId}`, aesKey); }
export function getDocumentKey(docId)                    { return _keyStore.get(`doc-${docId}`); }
export function storeECDHKeyPair(address, keyPair)       { _keyStore.set(`ecdh-${address.toLowerCase()}`, keyPair); }
export function getECDHKeyPair(address)                  { return _keyStore.get(`ecdh-${address.toLowerCase()}`); }
export function clearKeys()                              { _keyStore.clear(); }

// ─── 1. Deterministic AES Key Derivation ─────────────────────────────────────

/**
 * Derive the AES-256 key for a document by having MetaMask sign a
 * deterministic message, then hashing the signature with SHA-256.
 *
 * Same wallet + same docId = always the same AES key, on any device.
 *
 * @param {string} walletAddress  The connected wallet address.
 * @param {string|number} docId   The document ID (use "new" for pre-creation).
 * @returns {CryptoKey} AES-256-GCM key.
 */
export async function deriveDocumentKey(walletAddress, docId) {
  const provider = new ethers.BrowserProvider(window.ethereum);
  const signer   = await provider.getSigner();

  // This message must remain stable — changing it invalidates all existing docs.
  const message = `fortidocs-key-v1:${walletAddress.toLowerCase()}:doc-${docId}`;

  // MetaMask signs the message — user sees this prompt once per document open
  const signature = await signer.signMessage(message);

  // Hash the signature bytes to produce a uniformly random 256-bit key
  const sigBytes  = ethers.getBytes(signature);
  const hashBuf   = await window.crypto.subtle.digest("SHA-256", sigBytes);

  // Import as AES-256-GCM key
  const aesKey = await window.crypto.subtle.importKey(
    "raw", hashBuf,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );

  return aesKey;
}

/**
 * Derive the key and cache it in the session store.
 * Returns the cached key if already derived this session.
 */
export async function getOrDeriveDocumentKey(walletAddress, docId) {
  const cached = getDocumentKey(docId);
  if (cached) return cached;

  const key = await deriveDocumentKey(walletAddress, docId);
  storeDocumentKey(docId, key);
  return key;
}

// ─── AES-256-GCM Encrypt / Decrypt ───────────────────────────────────────────

/**
 * Encrypt a UTF-8 string with AES-256-GCM.
 * Returns { ciphertext: Uint8Array, iv: Uint8Array }
 */
export async function encryptDocument(plaintext, aesKey) {
  const iv   = window.crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(plaintext);
  const ct   = await window.crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, data);
  return { ciphertext: new Uint8Array(ct), iv };
}

/**
 * Decrypt AES-256-GCM ciphertext. Returns plain UTF-8 string.
 */
export async function decryptDocument(ciphertext, iv, aesKey) {
  const plain = await window.crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, ciphertext);
  return new TextDecoder().decode(plain);
}

/**
 * Encode [IV (12B) + ciphertext] as a single Base64 string for IPFS storage.
 */
export function encodeEncryptedBundle(ciphertext, iv) {
  const bundle = new Uint8Array(iv.length + ciphertext.length);
  bundle.set(iv, 0);
  bundle.set(ciphertext, iv.length);
  return btoa(String.fromCharCode(...bundle));
}

/**
 * Decode a Base64 bundle back to { ciphertext, iv }.
 */
export function decodeEncryptedBundle(base64) {
  const bin   = atob(base64);
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return { iv: bytes.slice(0, 12), ciphertext: bytes.slice(12) };
}

// ─── 2. ECDH P-256 Key Exchange (for sharing) ────────────────────────────────

/**
 * Generate a fresh ECDH P-256 key pair for this wallet session.
 */
export async function generateECDHKeyPair() {
  return window.crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey", "deriveBits"]
  );
}

/**
 * Export the public key as Base64 to share with a recipient.
 */
export async function exportPublicKey(publicKey) {
  const raw = await window.crypto.subtle.exportKey("raw", publicKey);
  return btoa(String.fromCharCode(...new Uint8Array(raw)));
}

/**
 * Import a Base64-encoded P-256 public key.
 */
export async function importPublicKey(base64) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  return window.crypto.subtle.importKey(
    "raw", bytes,
    { name: "ECDH", namedCurve: "P-256" },
    true, []
  );
}

/**
 * Derive an AES-GCM wrapping key from ECDH: own private key × recipient public key.
 */
export async function deriveSharedSecret(privateKey, recipientPublicKey) {
  return window.crypto.subtle.deriveKey(
    { name: "ECDH", public: recipientPublicKey },
    privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"]
  );
}

/**
 * Wrap (encrypt) the document's AES key with the ECDH shared secret.
 * Returns a Base64 string: [IV (12B)] + [wrapped key bytes].
 */
export async function wrapAESKey(aesKey, wrappingKey) {
  const iv      = window.crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await window.crypto.subtle.wrapKey("raw", aesKey, wrappingKey, { name: "AES-GCM", iv });
  const bundle  = new Uint8Array(iv.length + wrapped.byteLength);
  bundle.set(iv, 0);
  bundle.set(new Uint8Array(wrapped), iv.length);
  return btoa(String.fromCharCode(...bundle));
}

/**
 * Unwrap (decrypt) a Base64 wrapped key using the ECDH shared secret.
 * Returns the original AES-256-GCM CryptoKey.
 */
export async function unwrapAESKey(base64, wrappingKey) {
  const bytes      = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const iv         = bytes.slice(0, 12);
  const wrappedKey = bytes.slice(12);
  return window.crypto.subtle.unwrapKey(
    "raw", wrappedKey, wrappingKey,
    { name: "AES-GCM", iv },
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
}

/**
 * Full recipient-side key recovery flow:
 *  1. Get recipient's ECDH key pair from session store
 *  2. Import sender's public key
 *  3. Derive shared secret
 *  4. Unwrap the AES key stored on-chain
 *  5. Cache and return it
 */
export async function recoverSharedDocumentKey(walletAddress, docId, encryptedAESKey, senderPublicKeyBase64) {
  const keyPair     = getECDHKeyPair(walletAddress);
  if (!keyPair) throw new Error("Session ECDH key pair not found. Please reconnect your wallet.");

  const senderPub   = await importPublicKey(senderPublicKeyBase64);
  const sharedKey   = await deriveSharedSecret(keyPair.privateKey, senderPub);
  const aesKey      = await unwrapAESKey(encryptedAESKey, sharedKey);

  storeDocumentKey(docId, aesKey);
  return aesKey;
}

// ─── Raw key export (for wrapping during share) ───────────────────────────────

export async function exportAESKey(key) {
  const raw = await window.crypto.subtle.exportKey("raw", key);
  return new Uint8Array(raw);
}

export async function importAESKey(rawBytes) {
  return window.crypto.subtle.importKey(
    "raw", rawBytes,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
}
