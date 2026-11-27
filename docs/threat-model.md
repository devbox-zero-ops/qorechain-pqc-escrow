# QoreEscrow PQC — Threat Model & Security Architecture

## 1. Cryptographic Scope

QoreEscrow PQC protects milestone-based native QOR escrows against quantum and classical key-forgery attacks by requiring **FIPS-204 ML-DSA-87** (2,592-byte public key, 4,627-byte signature) authorization for state-changing escrow actions (`RELEASE` and `CANCEL`).

Verification is performed identically off-chain (`@qorechain/pqc`) and on-chain via QoreChain's native EVM precompile at `0x0000000000000000000000000000000000000A01` (`IQorePQC.pqcVerify`).

## 2. Canonical Domain Separation (`QORE_ESCROW_PQC_V1`)

All signed payloads use a strict pipe-delimited canonical string matching Solidity `abi.encodePacked`:

```
QORE_ESCROW_PQC_V1|<chainId>|<contractAddress>|<action>|<escrowId>|<beneficiary>|<amountWei>|<nonce>
```

This prevents:
- **Cross-chain replay**: `chainId` (e.g. `9800` for Diana EVM) is bound into the signed message.
- **Cross-contract replay**: lowercase `contractAddress` binds the signature to a single `QoreEscrowPQC` deployment.
- **Action confusion**: `action` is strictly `"RELEASE"` or `"CANCEL"`.
- **Beneficiary / amount substitution**: `beneficiary` and `amountWei` are explicitly signed.

## 3. State Machine & Replay Protection

- **Valid transitions**: `OPEN -> RELEASED` and `OPEN -> CANCELED`.
- **Terminal states**: `RELEASED` and `CANCELED` are terminal; any subsequent transition attempt is rejected.
- **Monotonic nonce**: Every escrow tracks a per-escrow `nonce` starting at `0`. A valid transition increments `nonce`, invalidating any replayed signature.

## 4. Browser RPC & CORS Isolation

- Browser clients strictly query `https://evm-testnet.qore.host` (CORS-enabled JSON-RPC).
- Rest endpoints without CORS headers (`api-testnet.qore.host`) are never called directly from browser code.
- Secret keys generated in the interactive browser verifier remain ephemeral in memory and are never persisted or transmitted.
