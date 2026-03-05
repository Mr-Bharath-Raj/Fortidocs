/**
 * contract.js  —  Fortidocs
 * ethers.js v6 wrapper for DocumentRegistry.sol
 */

import { ethers } from "ethers";

let contractAddress = null;
let contractABI     = null;

async function loadConfig() {
  if (contractAddress && contractABI) return;
  try {
    const addr = await import("./contractAddress.json");
    const abi  = await import("./DocumentRegistry.json");
    contractAddress = addr.default.address;
    contractABI     = abi.default.abi;
  } catch {
    contractAddress = import.meta.env.VITE_CONTRACT_ADDRESS;
    contractABI     = (await import("./DocumentRegistry.json")).default.abi;
  }
}

async function getReadonly() {
  await loadConfig();
  const provider = new ethers.BrowserProvider(window.ethereum);
  return new ethers.Contract(contractAddress, contractABI, provider);
}

async function getSigned() {
  await loadConfig();
  const provider = new ethers.BrowserProvider(window.ethereum);
  const signer   = await provider.getSigner();
  return new ethers.Contract(contractAddress, contractABI, signer);
}

// ─── Access Level Constants (mirrors Solidity enum) ──────────────────────────

export const ACCESS_LEVEL = {
  NONE: 0,
  VIEW: 1,
  EDIT: 2,
};

export const ACCESS_LEVEL_LABEL = {
  0: "NONE",
  1: "VIEW",
  2: "EDIT",
};

// ─── Write Actions ────────────────────────────────────────────────────────────

export async function createDocumentOnChain(title, ipfsCID) {
  const contract = await getSigned();
  const tx       = await contract.createDocument(title, ipfsCID);
  const receipt  = await tx.wait();

  const event = receipt.logs
    .map(log => { try { return contract.interface.parseLog(log); } catch { return null; } })
    .find(e => e?.name === "DocumentCreated");

  return { docId: event?.args?.docId?.toString(), txHash: receipt.hash };
}

export async function editDocumentOnChain(docId, newCID, title = "") {
  const contract = await getSigned();
  const tx       = await contract.editDocument(docId, newCID, title);
  const receipt  = await tx.wait();
  return { txHash: receipt.hash };
}

/**
 * Share a document at a specific access level.
 * @param {string} docId
 * @param {string} recipientAddress
 * @param {string} encryptedAESKey  Base64 ECDH-wrapped AES key
 * @param {number} level            ACCESS_LEVEL.VIEW or ACCESS_LEVEL.EDIT
 */
export async function shareDocumentOnChain(docId, recipientAddress, encryptedAESKey, level) {
  const contract = await getSigned();
  const tx       = await contract.shareDocument(docId, recipientAddress, encryptedAESKey, level);
  const receipt  = await tx.wait();
  return { txHash: receipt.hash };
}

/**
 * Update an existing recipient's access level (no key re-transfer needed).
 * @param {string} docId
 * @param {string} recipientAddress
 * @param {number} newLevel  ACCESS_LEVEL.VIEW or ACCESS_LEVEL.EDIT
 */
export async function updateAccessOnChain(docId, recipientAddress, newLevel) {
  const contract = await getSigned();
  const tx       = await contract.updateAccess(docId, recipientAddress, newLevel);
  const receipt  = await tx.wait();
  return { txHash: receipt.hash };
}

/**
 * Revoke all access for a recipient.
 */
export async function revokeAccessOnChain(docId, recipientAddress) {
  const contract = await getSigned();
  const tx       = await contract.revokeAccess(docId, recipientAddress);
  const receipt  = await tx.wait();
  return { txHash: receipt.hash };
}

export async function recordAccessOnChain(docId) {
  const contract = await getSigned();
  const tx       = await contract.recordAccess(docId);
  const receipt  = await tx.wait();
  return { txHash: receipt.hash };
}

// ─── Read / Query ─────────────────────────────────────────────────────────────

export async function getDocument(docId) {
  const contract = await getReadonly();
  return formatDocument(await contract.getDocument(docId));
}

export async function getDocumentTransactions(docId) {
  const contract = await getSigned();
  const txs      = await contract.getDocumentTransactions(docId);
  return txs.map(formatTransaction);
}

export async function getMyDocuments() {
  const contract = await getSigned();
  return (await contract.getMyDocuments()).map(formatDocument);
}

export async function getSharedWithMe() {
  const contract = await getSigned();
  return (await contract.getSharedWithMe()).map(formatDocument);
}

/**
 * Returns the calling wallet's access level on a document.
 * 0 = NONE, 1 = VIEW, 2 = EDIT  (owner always returns EDIT)
 */
export async function getMyAccessLevel(docId) {
  const contract = await getSigned();
  const level    = await contract.getMyAccessLevel(docId);
  return Number(level);
}

/**
 * Returns the full share history for a document (owner only).
 * Each entry: { recipient, level, sharedAt, active }
 */
export async function getShareHistory(docId) {
  const contract = await getSigned();
  const history  = await contract.getShareHistory(docId);
  return history.map(h => ({
    recipient: h.recipient,
    level:     Number(h.level),
    levelLabel: ACCESS_LEVEL_LABEL[Number(h.level)],
    sharedAt:  new Date(Number(h.sharedAt) * 1000),
    active:    h.active,
  }));
}

// ─── Formatters ──────────────────────────────────────────────────────────────

const ACTION_LABELS = {
  0: "CREATED",
  1: "EDITED",
  2: "SHARED",
  3: "ACCESSED",
  4: "ACCESS_REVOKED",
  5: "ACCESS_UPDATED",
};

function formatDocument(doc) {
  return {
    id:        doc.id.toString(),
    owner:     doc.owner,
    title:     doc.title,
    latestCID: doc.latestCID,
    createdAt: new Date(Number(doc.createdAt) * 1000),
    updatedAt: new Date(Number(doc.updatedAt) * 1000),
  };
}

function formatTransaction(tx) {
  return {
    id:              tx.id.toString(),
    action:          ACTION_LABELS[Number(tx.action)] || "UNKNOWN",
    actor:           tx.actor,
    recipient:       tx.recipient === "0x0000000000000000000000000000000000000000" ? null : tx.recipient,
    ipfsCID:         tx.ipfsCID,
    encryptedAESKey: tx.encryptedAESKey,
    grantedLevel:    Number(tx.grantedLevel),
    grantedLevelLabel: ACCESS_LEVEL_LABEL[Number(tx.grantedLevel)] || "NONE",
    timestamp:       new Date(Number(tx.timestamp) * 1000),
    note:            tx.txNote,
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export async function getWalletAddress() {
  const provider = new ethers.BrowserProvider(window.ethereum);
  return (await provider.getSigner()).getAddress();
}

export function getExplorerURL(txHash) {
  const net = import.meta.env.VITE_NETWORK_ID || "80001";
  return net === "137"
    ? `https://polygonscan.com/tx/${txHash}`
    : `https://mumbai.polygonscan.com/tx/${txHash}`;
}
