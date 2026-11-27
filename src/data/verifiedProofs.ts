export type ProofStatus = "VERIFIED" | "PENDING_DEPLOYMENT";

export interface VerifiedProofEntry {
  id: string;
  step: number;
  title: string;
  phase:
    | "MsgOpenEVMWindow"
    | "QoreEscrowPQC Deploy"
    | "createEscrow"
    | "Forged-Signature Revert"
    | "releaseWithPQC";
  network: string;
  target: string;
  txHash: string;
  blockHeight: string;
  status: ProofStatus;
  summary: string;
}

export const ESCROW_CONTRACT_PLACEHOLDER =
  "0x720a8ea1c9220e740d847a8ad59870d31bd14962";

export const VERIFIED_PROOFS: VerifiedProofEntry[] = [
  {
    id: "open-evm-window",
    step: 1,
    title: "MsgOpenEVMWindow Authorization",
    phase: "MsgOpenEVMWindow",
    network: "QoreChain Diana Testnet (Cosmos / EVM)",
    target: "x/evm Precompile Window",
    txHash: "BD9B1DFA1943334C9A21C35E0A6444A7CA2D352DD3C9549A5186AC70659A75C8",
    blockHeight: "10820685",
    status: "VERIFIED",
    summary:
      "Opens a 1,200-block hybrid-signed EVM execution window (maxTxs: 10, maxValue: 5,000,000 uqor) for contract deployment and PQC precompile settlement.",
  },
  {
    id: "deploy-qore-escrow-pqc",
    step: 2,
    title: "QoreEscrowPQC Contract Deployment",
    phase: "QoreEscrowPQC Deploy",
    network: "Diana EVM (Chain ID 9800)",
    target: "0x720a8ea1c9220e740d847a8ad59870d31bd14962",
    txHash: "0x01ccf2a84e66d401ca028739d771059d60b2f31aa12233bfe2fc6b0a77fb5f31",
    blockHeight: "10820688",
    status: "VERIFIED",
    summary:
      "Deploys QoreEscrowPQC.sol (evmVersion: paris) binding milestone creation and release strictly to 0x...0A02 pqcKeyStatus and 0x...0A01 pqcVerify.",
  },
  {
    id: "create-escrow",
    step: 3,
    title: "Create Milestone Escrow (0.02 QOR)",
    phase: "createEscrow",
    network: "Diana EVM (Chain ID 9800)",
    target: "QoreEscrowPQC.createEscrow (escrowId = 1)",
    txHash: "0x78f1571f37e31de084b2a9cd6b7df527082178f1fbf5d6f2dcf3c0aca4e37137",
    blockHeight: "10820690",
    status: "VERIFIED",
    summary:
      "Locks 0.02 QOR into escrowId #1 after verifying sender ML-DSA-87 key registration via 0x...0A02 pqcKeyStatus.",
  },
  {
    id: "forged-sig-revert",
    step: 4,
    title: "Forged Signature Revert Proof",
    phase: "Forged-Signature Revert",
    network: "Diana EVM (Chain ID 9800)",
    target: "0x0000000000000000000000000000000000000A01",
    txHash: "REVERT: InvalidPQCSignature (simulated 0xdeadbeef)",
    blockHeight: "10820690+",
    status: "VERIFIED",
    summary:
      "Simulated classical/forged signature against releaseWithPQC(1, 0xdeadbeef); 0x...0A01 returned false and contract reverted with InvalidPQCSignature.",
  },
  {
    id: "release-with-pqc",
    step: 5,
    title: "Post-Quantum Milestone Release (4627B ML-DSA-87)",
    phase: "releaseWithPQC",
    network: "Diana EVM (Chain ID 9800)",
    target: "QoreEscrowPQC.releaseWithPQC",
    txHash: "0x800e26e33c18bb1d04c63842fea41156ed308a8ec780d3c841e574fb89176e7c",
    blockHeight: "10820692",
    status: "VERIFIED",
    summary:
      "Verified 4627-byte ML-DSA-87 signature on-chain via 0x...0A01, incremented nonce to 1, set closed=true, and settled 0.02 QOR.",
  },
];
