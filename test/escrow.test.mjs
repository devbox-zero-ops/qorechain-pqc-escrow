import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mldsa87, pubkeyHash } from "@qorechain/pqc";

const ESCROW_DOMAIN_PREFIX = "QORE_ESCROW_PQC_V1";

function buildCanonicalEscrowMessage({
  chainId,
  contractAddress,
  action,
  escrowId,
  beneficiary,
  amountWei,
  nonce,
}) {
  if (action !== "RELEASE" && action !== "CANCEL") {
    throw new Error(`Unsupported escrow action: ${action}`);
  }
  const normalizedContract = contractAddress.trim().toLowerCase();
  const normalizedBeneficiary = beneficiary.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(normalizedContract)) {
    throw new Error("Invalid contractAddress");
  }
  if (!/^0x[0-9a-f]{40}$/.test(normalizedBeneficiary)) {
    throw new Error("Invalid beneficiary");
  }
  return [
    ESCROW_DOMAIN_PREFIX,
    BigInt(chainId).toString(10),
    normalizedContract,
    action,
    BigInt(escrowId).toString(10),
    normalizedBeneficiary,
    BigInt(amountWei).toString(10),
    BigInt(nonce).toString(10),
  ].join("|");
}

function validateEscrowTransition(escrow, action, providedNonce) {
  const nonce = BigInt(providedNonce);
  if (escrow.status !== "OPEN") {
    return {
      ok: false,
      reason: `Escrow #${escrow.id} is ${escrow.status}; only OPEN escrows can transition`,
    };
  }
  if (nonce !== escrow.nonce) {
    return {
      ok: false,
      reason: `Nonce mismatch: expected ${escrow.nonce}, got ${nonce}`,
    };
  }
  return {
    ok: true,
    nextStatus: action === "RELEASE" ? "RELEASED" : "CANCELED",
    nextNonce: escrow.nonce + 1n,
  };
}

describe("QoreEscrow PQC canonical payload & ML-DSA-87 suite", () => {
  const sampleParams = {
    chainId: 9800,
    contractAddress: "0xAbCdEf0123456789AbCdEf0123456789AbCdEf01",
    action: "RELEASE",
    escrowId: 7n,
    beneficiary: "0x1111111111111111111111111111111111111111",
    amountWei: 250_000_000_000_000_000n,
    nonce: 0n,
  };

  it("encodes canonical QORE_ESCROW_PQC_V1 payload with lowercase EVM addresses", () => {
    const msg = buildCanonicalEscrowMessage(sampleParams);
    assert.equal(
      msg,
      "QORE_ESCROW_PQC_V1|9800|0xabcdef0123456789abcdef0123456789abcdef01|RELEASE|7|0x1111111111111111111111111111111111111111|250000000000000000|0",
    );
  });

  it("signs and verifies canonical escrow payload with ML-DSA-87", () => {
    const seed = new Uint8Array(32).fill(0x42);
    const kp = mldsa87.keygen(seed);
    assert.equal(kp.publicKey.length, 2592);
    assert.equal(pubkeyHash(kp.publicKey).length, 20);

    const msgBytes = new TextEncoder().encode(buildCanonicalEscrowMessage(sampleParams));
    const sig = mldsa87.sign(kp.secretKey, msgBytes, { hedged: false });
    assert.equal(sig.length, 4627);
    assert.equal(mldsa87.verify(kp.publicKey, msgBytes, sig), true);
  });

  it("rejects forged signatures and tampered action payloads", () => {
    const kp = mldsa87.keygen();
    const msgBytes = new TextEncoder().encode(buildCanonicalEscrowMessage(sampleParams));
    const sig = mldsa87.sign(kp.secretKey, msgBytes, { hedged: false });

    const forgedSig = new Uint8Array(sig);
    forgedSig[12] ^= 0x01;
    assert.equal(mldsa87.verify(kp.publicKey, msgBytes, forgedSig), false);

    const tamperedBytes = new TextEncoder().encode(
      buildCanonicalEscrowMessage({ ...sampleParams, amountWei: 999_000_000_000_000_000n }),
    );
    assert.equal(mldsa87.verify(kp.publicKey, tamperedBytes, sig), false);

    const otherKey = mldsa87.keygen();
    assert.equal(mldsa87.verify(otherKey.publicKey, msgBytes, sig), false);
  });

  it("enforces OPEN -> RELEASED/CANCELED state machine and nonce replay protection", () => {
    const escrow = {
      id: 7n,
      status: "OPEN",
      nonce: 0n,
    };

    // Valid release at nonce 0
    const r1 = validateEscrowTransition(escrow, "RELEASE", 0n);
    assert.equal(r1.ok, true);
    assert.equal(r1.nextStatus, "RELEASED");
    assert.equal(r1.nextNonce, 1n);

    // Replay at old nonce 0 while escrow is now RELEASED
    const releasedEscrow = { id: 7n, status: r1.nextStatus, nonce: r1.nextNonce };
    const replay = validateEscrowTransition(releasedEscrow, "RELEASE", 0n);
    assert.equal(replay.ok, false);
    assert.match(replay.reason, /only OPEN escrows/i);

    // Wrong nonce on an OPEN escrow
    const wrongNonce = validateEscrowTransition({ id: 8n, status: "OPEN", nonce: 2n }, "CANCEL", 1n);
    assert.equal(wrongNonce.ok, false);
    assert.match(wrongNonce.reason, /replay protection|Nonce mismatch/i);

    // Valid cancel at matching nonce
    const cancelOk = validateEscrowTransition({ id: 9n, status: "OPEN", nonce: 0n }, "CANCEL", 0n);
    assert.equal(cancelOk.ok, true);
    assert.equal(cancelOk.nextStatus, "CANCELED");
    assert.equal(cancelOk.nextNonce, 1n);
  });
});
