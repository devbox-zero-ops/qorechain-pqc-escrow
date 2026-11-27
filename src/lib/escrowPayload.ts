import { mldsa, mldsa87, pubkeyHash, type KeyPair } from "@qorechain/pqc";

export const ESCROW_DOMAIN_PREFIX = "QORE_ESCROW_PQC_V1";

export type EscrowStatus = "OPEN" | "RELEASED" | "CANCELED";
export type EscrowAction = "RELEASE" | "CANCEL";

export interface EscrowActionParams {
  chainId: number | bigint | string;
  contractAddress: string;
  action: EscrowAction;
  escrowId: number | bigint | string;
  beneficiary: string;
  amountWei: number | bigint | string;
  nonce: number | bigint | string;
}

export interface EscrowRecord {
  id: bigint;
  depositor: string;
  beneficiary: string;
  amountWei: bigint;
  nonce: bigint;
  status: EscrowStatus;
  milestoneDescription: string;
}

export interface TransitionValidationResult {
  ok: boolean;
  reason?: string;
  nextStatus?: EscrowStatus;
  nextNonce?: bigint;
}

export interface SignedEscrowAction {
  message: string;
  messageBytes: Uint8Array;
  messageHex: `0x${string}`;
  signature: Uint8Array;
  signatureHex: `0x${string}`;
}

const textEncoder = new TextEncoder();

export function normalizeHexAddress(address: string): string {
  const trimmed = address.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(trimmed)) {
    throw new Error(`Invalid EVM address: ${address}`);
  }
  return trimmed;
}

export function normalizeUintString(value: number | bigint | string, label: string): string {
  const parsed = typeof value === "bigint" ? value : BigInt(value);
  if (parsed < 0n) {
    throw new Error(`${label} must be non-negative`);
  }
  return parsed.toString(10);
}

export function bytesToHex(bytes: Uint8Array): `0x${string}` {
  let out = "0x";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out as `0x${string}`;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error("Invalid hex string");
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Builds the canonical action message matching Solidity `abi.encodePacked`:
 * `QORE_ESCROW_PQC_V1|<chainId>|<contractAddress>|<action>|<escrowId>|<beneficiary>|<amountWei>|<nonce>`
 */
export function buildCanonicalEscrowMessage(params: EscrowActionParams): string {
  const chainId = normalizeUintString(params.chainId, "chainId");
  const contractAddress = normalizeHexAddress(params.contractAddress);
  const action = params.action;
  if (action !== "RELEASE" && action !== "CANCEL") {
    throw new Error(`Unsupported escrow action: ${String(action)}`);
  }
  const escrowId = normalizeUintString(params.escrowId, "escrowId");
  const beneficiary = normalizeHexAddress(params.beneficiary);
  const amountWei = normalizeUintString(params.amountWei, "amountWei");
  const nonce = normalizeUintString(params.nonce, "nonce");

  return [
    ESCROW_DOMAIN_PREFIX,
    chainId,
    contractAddress,
    action,
    escrowId,
    beneficiary,
    amountWei,
    nonce,
  ].join("|");
}

export function encodeCanonicalEscrowBytes(params: EscrowActionParams): Uint8Array {
  return textEncoder.encode(buildCanonicalEscrowMessage(params));
}

export function generateMldsaKeyPair(seed?: Uint8Array): KeyPair {
  // mldsa in @qorechain/pqc is ML-DSA-87 (FIPS-204 Level 5)
  return seed ? mldsa87.keygen(seed) : mldsa.keygen();
}

export function computePqcPubkeyHashHex(publicKey: Uint8Array): `0x${string}` {
  return bytesToHex(pubkeyHash(publicKey));
}

export function signEscrowAction(
  params: EscrowActionParams,
  secretKey: Uint8Array,
  hedged = false,
): SignedEscrowAction {
  const message = buildCanonicalEscrowMessage(params);
  const messageBytes = textEncoder.encode(message);
  const signature = mldsa87.sign(secretKey, messageBytes, { hedged });
  return {
    message,
    messageBytes,
    messageHex: bytesToHex(messageBytes),
    signature,
    signatureHex: bytesToHex(signature),
  };
}

export function verifyEscrowActionLocally(
  messageOrParams: EscrowActionParams | Uint8Array | string,
  signature: Uint8Array,
  publicKey: Uint8Array,
): boolean {
  const messageBytes =
    messageOrParams instanceof Uint8Array
      ? messageOrParams
      : typeof messageOrParams === "string"
        ? textEncoder.encode(messageOrParams)
        : encodeCanonicalEscrowBytes(messageOrParams);
  return mldsa87.verify(publicKey, messageBytes, signature);
}

export function validateEscrowTransition(
  escrow: EscrowRecord,
  action: EscrowAction,
  providedNonce: number | bigint | string,
): TransitionValidationResult {
  const nonce = BigInt(providedNonce);
  if (escrow.status !== "OPEN") {
    return {
      ok: false,
      reason: `Escrow #${escrow.id.toString()} is ${escrow.status}; only OPEN escrows can transition`,
    };
  }
  if (nonce !== escrow.nonce) {
    return {
      ok: false,
      reason: `Nonce mismatch (replay protection): expected ${escrow.nonce.toString()}, got ${nonce.toString()}`,
    };
  }
  const nextStatus: EscrowStatus = action === "RELEASE" ? "RELEASED" : "CANCELED";
  return {
    ok: true,
    nextStatus,
    nextNonce: escrow.nonce + 1n,
  };
}
