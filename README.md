# QoreEscrow PQC — Post-Quantum Milestone Escrow

A post-quantum milestone escrow dApp, CLI precompile verifier, and test suite built for QoreChain Diana EVM (`chainId: 9800`).

Escrow release and cancellation actions are authorized using **FIPS-204 ML-DSA-87** signatures verified both locally and on-chain via QoreChain's native EVM precompiles:
- `0x0000000000000000000000000000000000000A01` — `IQorePQC.pqcVerify(bytes pubkey, bytes signature, bytes message)`
- `0x0000000000000000000000000000000000000A02` — `IQorePQC.pqcKeyStatus(address account)`

## Project Structure

- `src/lib/escrowPayload.ts`: Canonical `QORE_ESCROW_PQC_V1|...` payload builder (matching Solidity `abi.encodePacked`), ML-DSA-87 signing & verification (`@qorechain/pqc`), and `OPEN -> RELEASED / CANCELED` state transition + nonce replay guard.
- `src/lib/qoreRpc.ts`: CORS-safe browser & Node JSON-RPC client targeting `https://evm-testnet.qore.host` for `eth_blockNumber`, `eth_getBalance`, `0x...0A02` `pqcKeyStatus`, `0x...0A01` `pqcVerify`, and contract inspection.
- `src/data/verifiedProofs.ts`: Typed on-chain proof ledger ready to be populated from `proof-output.json`.
- `src/App.tsx` & `src/styles.css`: Web dApp with live Diana EVM telemetry, interactive ML-DSA-87 precompile verifier, forged-signature rejection tester, and proof ledger.
- `cli/escrow-verify.mjs`: Standalone Node CLI demonstrating canonical payload encoding, ML-DSA-87 signing, local verification, and live `0x...0A02` / `0x...0A01` precompile calls.
- `test/escrow.test.mjs`: `node:test` unit test suite covering canonical encoding, ML-DSA-87 verification, forged-signature rejection, and nonce replay prevention.
- `docs/threat-model.md`: Security architecture and threat model.

## Verified Diana Testnet Deployment & Precompile Proofs (`qorechain-diana` / EVM `9800`)

- **Deployed Contract**: `0x720a8ea1c9220e740d847a8ad59870d31bd14962` (`QoreEscrowPQC.sol`)
- **Deployer**: `qor1j9gj92ffkmud24p4uzszexhqnuy0dq9sf5ymwp` (`0x915122A929b6f8d55435E0a02C9aE09F08F680b0`)
- **MsgOpenEVMWindow**: `BD9B1DFA1943334C9A21C35E0A6444A7CA2D352DD3C9549A5186AC70659A75C8` (Block `10820685`)
- **Deploy TX**: `0x01ccf2a84e66d401ca028739d771059d60b2f31aa12233bfe2fc6b0a77fb5f31` (Block `10820688`)
- **createEscrow (`0.02 QOR`, `escrowId = 1`)**: `0x78f1571f37e31de084b2a9cd6b7df527082178f1fbf5d6f2dcf3c0aca4e37137` (Block `10820690`)
- **Forged Signature Simulation (`0xdeadbeef`)**: Reverted with `InvalidPQCSignature`
- **releaseWithPQC (`4627B ML-DSA-87` via `0x...0A01`)**: `0x800e26e33c18bb1d04c63842fea41156ed308a8ec780d3c841e574fb89176e7c` (Block `10820692`, `closed: true`, `nonce: 1`)
- **Live Demo**: `https://devbox-zero-ops.github.io/qorechain-pqc-escrow/`

## Quick Start

```bash
npm install
npm run build
npm test
node cli/escrow-verify.mjs
npm run dev
```

## Credits & Stack

- [@qorechain/sdk](https://www.npmjs.com/package/@qorechain/sdk)
- [@qorechain/evm](https://www.npmjs.com/package/@qorechain/evm)
- [@qorechain/pqc](https://www.npmjs.com/package/@qorechain/pqc)
- React 18 & Vite 5

## License

MIT — Copyright (c) 2026 devbox-zero-ops
