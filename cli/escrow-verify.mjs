import { mldsa87, pubkeyHash } from "@qorechain/pqc";

const DIANA_EVM_RPC = process.env.QORE_EVM_RPC || "https://evm-testnet.qore.host";
const PQC_VERIFY_PRECOMPILE = "0x0000000000000000000000000000000000000A01";
const PQC_KEY_STATUS_PRECOMPILE = "0x0000000000000000000000000000000000000A02";

const SELECTOR_PQC_VERIFY = "f52bde0a";
const SELECTOR_PQC_KEY_STATUS = "850dfe51";

function toHex(bytes) {
  return "0x" + Buffer.from(bytes).toString("hex");
}

function encodeUint256(n) {
  return BigInt(n).toString(16).padStart(64, "0");
}

function encodeBytesTail(bytes) {
  const hex = Buffer.from(bytes).toString("hex");
  const paddedLen = Math.ceil(hex.length / 64) * 64;
  return encodeUint256(bytes.length) + hex.padEnd(paddedLen, "0");
}

function encodePqcVerify(pubkey, signature, message) {
  const headSize = 3 * 32;
  const tailPk = encodeBytesTail(pubkey);
  const tailSig = encodeBytesTail(signature);
  const tailMsg = encodeBytesTail(message);

  const offPk = headSize;
  const offSig = offPk + tailPk.length / 2;
  const offMsg = offSig + tailSig.length / 2;

  return (
    "0x" +
    SELECTOR_PQC_VERIFY +
    encodeUint256(offPk) +
    encodeUint256(offSig) +
    encodeUint256(offMsg) +
    tailPk +
    tailSig +
    tailMsg
  );
}

function encodePqcKeyStatus(address) {
  const clean = address.replace(/^0x/i, "").toLowerCase().padStart(64, "0");
  return "0x" + SELECTOR_PQC_KEY_STATUS + clean;
}

async function rpc(method, params) {
  const res = await fetch(DIANA_EVM_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${DIANA_EVM_RPC}`);
  }
  const json = await res.json();
  if (json.error) {
    throw new Error(`RPC error (${json.error.code}): ${json.error.message}`);
  }
  return json.result;
}

function buildCanonicalMessage({
  chainId,
  contractAddress,
  action,
  escrowId,
  beneficiary,
  amountWei,
  nonce,
}) {
  return [
    "QORE_ESCROW_PQC_V1",
    BigInt(chainId).toString(10),
    contractAddress.toLowerCase(),
    action,
    BigInt(escrowId).toString(10),
    beneficiary.toLowerCase(),
    BigInt(amountWei).toString(10),
    BigInt(nonce).toString(10),
  ].join("|");
}

async function main() {
  const targetAccount =
    process.argv[2] || "0x000000000000000000000000000000000000dEaD";
  const contractAddress =
    process.argv[3] || "0x0000000000000000000000000000000000000000";

  console.log("=== QoreEscrow PQC CLI Verifier ===");
  console.log(`RPC Endpoint : ${DIANA_EVM_RPC}`);

  const [chainIdHex, blockHex] = await Promise.all([
    rpc("eth_chainId", []),
    rpc("eth_blockNumber", []),
  ]);
  const chainId = Number(BigInt(chainIdHex));
  const blockNumber = BigInt(blockHex);
  console.log(`Chain ID     : ${chainId} (${chainIdHex})`);
  console.log(`Block Height : ${blockNumber.toString()}`);

  const canonicalMessage = buildCanonicalMessage({
    chainId,
    contractAddress,
    action: "RELEASE",
    escrowId: 1n,
    beneficiary: targetAccount,
    amountWei: 100_000_000_000_000_000n,
    nonce: 0n,
  });
  const messageBytes = new TextEncoder().encode(canonicalMessage);
  console.log(`Payload      : ${canonicalMessage}`);

  // 1. Keygen + Sign + Local Verify (ML-DSA-87)
  const kp = mldsa87.keygen();
  const sig = mldsa87.sign(kp.secretKey, messageBytes, { hedged: false });
  const localValid = mldsa87.verify(kp.publicKey, messageBytes, sig);

  const forgedSig = new Uint8Array(sig);
  forgedSig[0] ^= 0xff;
  const localForged = mldsa87.verify(kp.publicKey, messageBytes, forgedSig);

  console.log(`ML-DSA-87 PK : ${kp.publicKey.length} bytes (hash=${toHex(pubkeyHash(kp.publicKey))})`);
  console.log(`ML-DSA-87 Sig: ${sig.length} bytes`);
  console.log(`Local Verify : valid=${localValid}, forged=${localForged}`);

  if (!localValid || localForged) {
    throw new Error("Local ML-DSA-87 self-check failed");
  }

  // 2. Query 0x...0A02 pqcKeyStatus(address)
  const statusRaw = await rpc("eth_call", [
    { to: PQC_KEY_STATUS_PRECOMPILE, data: encodePqcKeyStatus(targetAccount) },
    "latest",
  ]);
  const statusClean = statusRaw.replace(/^0x/, "");
  const registered =
    statusClean.length >= 64 && BigInt("0x" + statusClean.slice(0, 64)) !== 0n;
  const algorithmId =
    statusClean.length >= 128 ? Number(BigInt("0x" + statusClean.slice(64, 128))) : 0;
  console.log(
    `Precompile 0x...0A02 pqcKeyStatus(${targetAccount}): registered=${registered}, algorithmId=${algorithmId}`,
  );

  // 3. Query 0x...0A01 pqcVerify(bytes,bytes,bytes) for valid & forged signatures
  const validCalldata = encodePqcVerify(kp.publicKey, sig, messageBytes);
  const validRaw = await rpc("eth_call", [
    { to: PQC_VERIFY_PRECOMPILE, data: validCalldata },
    "latest",
  ]);
  const onChainValid = BigInt(validRaw) !== 0n;

  const forgedCalldata = encodePqcVerify(kp.publicKey, forgedSig, messageBytes);
  const forgedRaw = await rpc("eth_call", [
    { to: PQC_VERIFY_PRECOMPILE, data: forgedCalldata },
    "latest",
  ]);
  const onChainForged = BigInt(forgedRaw) !== 0n;

  console.log(`Precompile 0x...0A01 pqcVerify(valid) : ${onChainValid} (${validRaw})`);
  console.log(`Precompile 0x...0A01 pqcVerify(forged): ${onChainForged} (${forgedRaw})`);

  if (!onChainValid || onChainForged) {
    throw new Error("On-chain 0x...0A01 precompile verification assertion failed");
  }

  console.log("SUCCESS: Local & on-chain ML-DSA-87 precompile checks passed.");
}

main().catch((err) => {
  console.error("ERROR:", err.message || err);
  process.exit(1);
});
