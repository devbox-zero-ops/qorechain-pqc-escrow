import React, { useCallback, useEffect, useMemo, useState } from "react";
import { VERIFIED_PROOFS } from "./data/verifiedProofs.js";
import {
  buildCanonicalEscrowMessage,
  bytesToHex,
  computePqcPubkeyHashHex,
  generateMldsaKeyPair,
  signEscrowAction,
  validateEscrowTransition,
  verifyEscrowActionLocally,
  type EscrowAction,
  type EscrowRecord,
} from "./lib/escrowPayload.js";
import {
  DEFAULT_ESCROW_CONTRACT,
  DIANA_EVM_CHAIN_ID,
  DIANA_EVM_RPC_URL,
  PQC_KEY_STATUS_PRECOMPILE,
  PQC_VERIFY_PRECOMPILE,
  formatQorFromWei,
  getBalanceWei,
  getBlockNumber,
  getChainId,
  queryPqcKeyStatus,
  readEscrowContractSummary,
  verifyPqcOnChain,
  type EscrowContractSummary,
  type PqcKeyStatusResult,
  type PqcOnChainVerifyResult,
} from "./lib/qoreRpc.js";

const DEFAULT_BENEFICIARY = "0x000000000000000000000000000000000000dEaD";

interface SignedBundle {
  publicKey: Uint8Array;
  publicKeyHex: `0x${string}`;
  pubkeyHashHex: `0x${string}`;
  signature: Uint8Array;
  signatureHex: `0x${string}`;
  message: string;
  messageHex: `0x${string}`;
  localValid: boolean;
}

export function App() {
  // Section 1: Telemetry & 0x...0A02 Lookup
  const [blockNumber, setBlockNumber] = useState<bigint | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);
  const [telemetryLoading, setTelemetryLoading] = useState<boolean>(false);

  const [lookupAddress, setLookupAddress] = useState<string>(DEFAULT_BENEFICIARY);
  const [accountBalanceQor, setAccountBalanceQor] = useState<string | null>(null);
  const [keyStatus, setKeyStatus] = useState<PqcKeyStatusResult | null>(null);
  const [lookupLoading, setLookupLoading] = useState<boolean>(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [contractAddress, setContractAddress] = useState<string>(DEFAULT_ESCROW_CONTRACT);
  const [contractSummary, setContractSummary] = useState<EscrowContractSummary | null>(null);

  // Section 2: Interactive ML-DSA-87 Precompile Verifier (0x...0A01)
  const [escrowId, setEscrowId] = useState<string>("1");
  const [action, setAction] = useState<EscrowAction>("RELEASE");
  const [beneficiary, setBeneficiary] = useState<string>(DEFAULT_BENEFICIARY);
  const [amountWei, setAmountWei] = useState<string>("100000000000000000");
  const [nonce, setNonce] = useState<string>("0");

  const [signedBundle, setSignedBundle] = useState<SignedBundle | null>(null);
  const [onChainResult, setOnChainResult] = useState<PqcOnChainVerifyResult | null>(null);
  const [forgedTestResult, setForgedTestResult] = useState<{
    localValid: boolean;
    onChain: PqcOnChainVerifyResult;
  } | null>(null);
  const [verifierBusy, setVerifierBusy] = useState<boolean>(false);
  const [verifierError, setVerifierError] = useState<string | null>(null);

  const [simulatedEscrow, setSimulatedEscrow] = useState<EscrowRecord>({
    id: 1n,
    depositor: "0x1111111111111111111111111111111111111111",
    beneficiary: DEFAULT_BENEFICIARY,
    amountWei: 100_000_000_000_000_000n,
    nonce: 0n,
    status: "OPEN",
    milestoneDescription: "Milestone #1: Core PQC Precompile Integration",
  });
  const [transitionNotice, setTransitionNotice] = useState<string | null>(null);

  const canonicalMessageResult = useMemo(() => {
    try {
      const msg = buildCanonicalEscrowMessage({
        chainId: chainId ?? DIANA_EVM_CHAIN_ID,
        contractAddress: contractAddress || DEFAULT_ESCROW_CONTRACT,
        action,
        escrowId: escrowId || "0",
        beneficiary: beneficiary || DEFAULT_BENEFICIARY,
        amountWei: amountWei || "0",
        nonce: nonce || "0",
      });
      return { ok: true as const, message: msg };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [chainId, contractAddress, action, escrowId, beneficiary, amountWei, nonce]);

  const refreshTelemetry = useCallback(async () => {
    setTelemetryLoading(true);
    setTelemetryError(null);
    try {
      const [blk, cid, summary] = await Promise.all([
        getBlockNumber(),
        getChainId(),
        readEscrowContractSummary(contractAddress),
      ]);
      setBlockNumber(blk);
      setChainId(cid);
      setContractSummary(summary);
    } catch (err) {
      setTelemetryError(err instanceof Error ? err.message : String(err));
    } finally {
      setTelemetryLoading(false);
    }
  }, [contractAddress]);

  const handleLookupAccount = useCallback(async () => {
    setLookupLoading(true);
    setLookupError(null);
    try {
      const [status, balWei] = await Promise.all([
        queryPqcKeyStatus(lookupAddress),
        getBalanceWei(lookupAddress),
      ]);
      setKeyStatus(status);
      setAccountBalanceQor(formatQorFromWei(balWei));
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : String(err));
    } finally {
      setLookupLoading(false);
    }
  }, [lookupAddress]);

  useEffect(() => {
    void refreshTelemetry();
    void handleLookupAccount();
  }, [refreshTelemetry, handleLookupAccount]);

  const handleGenerateAndSign = () => {
    setVerifierError(null);
    setOnChainResult(null);
    setForgedTestResult(null);
    try {
      const params = {
        chainId: chainId ?? DIANA_EVM_CHAIN_ID,
        contractAddress: contractAddress || DEFAULT_ESCROW_CONTRACT,
        action,
        escrowId,
        beneficiary,
        amountWei,
        nonce,
      };
      const kp = generateMldsaKeyPair();
      const signed = signEscrowAction(params, kp.secretKey, false);
      const localValid = verifyEscrowActionLocally(
        signed.messageBytes,
        signed.signature,
        kp.publicKey,
      );
      setSignedBundle({
        publicKey: kp.publicKey,
        publicKeyHex: bytesToHex(kp.publicKey),
        pubkeyHashHex: computePqcPubkeyHashHex(kp.publicKey),
        signature: signed.signature,
        signatureHex: signed.signatureHex,
        message: signed.message,
        messageHex: signed.messageHex,
        localValid,
      });
    } catch (err) {
      setVerifierError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleVerifyOnChain = async () => {
    if (!signedBundle) return;
    setVerifierBusy(true);
    setVerifierError(null);
    try {
      const res = await verifyPqcOnChain({
        pubkeyHex: signedBundle.publicKeyHex,
        signatureHex: signedBundle.signatureHex,
        messageHex: signedBundle.messageHex,
      });
      setOnChainResult(res);
    } catch (err) {
      setVerifierError(err instanceof Error ? err.message : String(err));
    } finally {
      setVerifierBusy(false);
    }
  };

  const handleTestForgedSignature = async () => {
    if (!signedBundle) return;
    setVerifierBusy(true);
    setVerifierError(null);
    try {
      const tamperedSig = new Uint8Array(signedBundle.signature);
      tamperedSig[0] ^= 0xff;
      const localValid = verifyEscrowActionLocally(
        signedBundle.message,
        tamperedSig,
        signedBundle.publicKey,
      );
      const onChain = await verifyPqcOnChain({
        pubkeyHex: signedBundle.publicKeyHex,
        signatureHex: bytesToHex(tamperedSig),
        messageHex: signedBundle.messageHex,
      });
      setForgedTestResult({ localValid, onChain });
    } catch (err) {
      setVerifierError(err instanceof Error ? err.message : String(err));
    } finally {
      setVerifierBusy(false);
    }
  };

  const handleSimulateTransition = () => {
    const res = validateEscrowTransition(simulatedEscrow, action, nonce);
    if (!res.ok) {
      setTransitionNotice(`REJECTED: ${res.reason}`);
      return;
    }
    setSimulatedEscrow((prev) => ({
      ...prev,
      status: res.nextStatus!,
      nonce: res.nextNonce!,
    }));
    setTransitionNotice(
      `TRANSITIONED: OPEN -> ${res.nextStatus} (nonce incremented to ${res.nextNonce?.toString()})`,
    );
  };

  const handleResetSimulation = () => {
    setSimulatedEscrow((prev) => ({
      ...prev,
      status: "OPEN",
      nonce: 0n,
    }));
    setTransitionNotice(null);
  };

  return (
    <div className="app-shell">
      <header className="hero-header">
        <div>
          <div className="brand-eyebrow">
            <span className="brand-dot" />
            QoreChain Diana EVM · Post-Quantum Settlement
          </div>
          <h1 className="hero-title">QoreEscrow PQC — Post-Quantum Milestone Escrow</h1>
          <p className="hero-subtitle">
            Milestone-gated escrow architecture verified natively against QoreChain&apos;s FIPS-204
            ML-DSA-87 precompiles (<span className="mono">0x...0A01</span> &amp;{" "}
            <span className="mono">0x...0A02</span>) on Diana EVM.
          </p>
        </div>
        <div className="header-badges">
          <span className="pill pill-emerald">ML-DSA-87 (FIPS-204)</span>
          <span className="pill pill-amber">Chain ID {chainId ?? DIANA_EVM_CHAIN_ID}</span>
          <span className="pill">CORS-Safe EVM RPC</span>
        </div>
      </header>

      {/* Section 1: Live Diana EVM & Precompile Telemetry Bar */}
      <section className="panel" aria-label="Live Diana EVM Telemetry">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">1. Live Diana EVM &amp; Precompile Telemetry</h2>
            <p className="panel-desc">
              Direct JSON-RPC telemetry from <span className="mono">{DIANA_EVM_RPC_URL}</span>
            </p>
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => void refreshTelemetry()}
            disabled={telemetryLoading}
          >
            {telemetryLoading ? "Refreshing..." : "Refresh Telemetry"}
          </button>
        </div>

        <div className="telemetry-grid">
          <div className="metric-card">
            <div className="metric-label">eth_blockNumber</div>
            <div className="metric-value">
              {blockNumber !== null ? `#${blockNumber.toString()}` : "—"}
            </div>
            <div className="metric-sub">Chain ID: {chainId ?? "—"}</div>
          </div>

          <div className="metric-card">
            <div className="metric-label">PQC Verify Precompile</div>
            <div className="metric-value">{PQC_VERIFY_PRECOMPILE}</div>
            <div className="metric-sub">IQorePQC.pqcVerify(bytes,bytes,bytes)</div>
          </div>

          <div className="metric-card">
            <div className="metric-label">PQC Key Status Precompile</div>
            <div className="metric-value">{PQC_KEY_STATUS_PRECOMPILE}</div>
            <div className="metric-sub">IQorePQC.pqcKeyStatus(address)</div>
          </div>

          <div className="metric-card">
            <div className="metric-label">QoreEscrowPQC Contract</div>
            <div className="metric-value">
              {contractSummary?.deployed ? (
                <span className="pill pill-emerald">DEPLOYED ({contractSummary.codeBytes} B)</span>
              ) : (
                <span className="pill pill-amber">AWAITING DEPLOY</span>
              )}
            </div>
            <div className="metric-sub">
              {contractSummary?.escrowCount !== null && contractSummary?.escrowCount !== undefined
                ? `Escrow Count: ${contractSummary.escrowCount.toString()}`
                : contractAddress}
            </div>
          </div>
        </div>

        {telemetryError && <div className="error-banner">{telemetryError}</div>}

        <div className="lookup-grid">
          <div className="subcard">
            <div className="metric-label">Live 0x...0A02 pqcKeyStatus(address) &amp; Balance</div>
            <div className="field-row">
              <input
                className="input"
                value={lookupAddress}
                onChange={(e) => setLookupAddress(e.target.value)}
                placeholder="0x..."
                aria-label="Account address for pqcKeyStatus lookup"
              />
              <button
                type="button"
                className="btn btn-amber"
                onClick={() => void handleLookupAccount()}
                disabled={lookupLoading}
              >
                {lookupLoading ? "Querying..." : "Lookup"}
              </button>
            </div>
            {lookupError && <div className="error-banner">{lookupError}</div>}
            {keyStatus && (
              <div className="code-box">
                registered={String(keyStatus.registered)} | algorithmId={keyStatus.algorithmId} |
                pubkeyBytes={keyStatus.pubkeyBytes} | balance={accountBalanceQor ?? "—"} QOR
              </div>
            )}
          </div>

          <div className="subcard">
            <div className="metric-label">QoreEscrowPQC Contract Address Inspector</div>
            <div className="field-row">
              <input
                className="input"
                value={contractAddress}
                onChange={(e) => setContractAddress(e.target.value)}
                placeholder="0x..."
                aria-label="QoreEscrowPQC contract address"
              />
              <button
                type="button"
                className="btn"
                onClick={() => void refreshTelemetry()}
                disabled={telemetryLoading}
              >
                Inspect
              </button>
            </div>
            <div className="code-box">
              address={contractAddress} | bytecode=
              {contractSummary?.deployed ? `${contractSummary.codeBytes} bytes` : "0 bytes (placeholder)"}
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Interactive ML-DSA-87 Precompile Verifier (0x...0A01) */}
      <section className="panel" aria-label="Interactive ML-DSA-87 Precompile Verifier">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">2. Interactive ML-DSA-87 Precompile Verifier (0x...0A01)</h2>
            <p className="panel-desc">
              Construct canonical <span className="mono">QORE_ESCROW_PQC_V1</span> action payloads,
              sign with <span className="mono">@qorechain/pqc</span> ML-DSA-87 in-browser, and
              verify via live <span className="mono">eth_call</span> against{" "}
              <span className="mono">{PQC_VERIFY_PRECOMPILE}</span>.
            </p>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="escrowId">Escrow ID</label>
            <input
              id="escrowId"
              className="input"
              value={escrowId}
              onChange={(e) => setEscrowId(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="escrowAction">Action</label>
            <select
              id="escrowAction"
              className="select"
              value={action}
              onChange={(e) => setAction(e.target.value as EscrowAction)}
            >
              <option value="RELEASE">RELEASE</option>
              <option value="CANCEL">CANCEL</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="beneficiary">Beneficiary Address</label>
            <input
              id="beneficiary"
              className="input"
              value={beneficiary}
              onChange={(e) => setBeneficiary(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="amountWei">Amount (wei)</label>
            <input
              id="amountWei"
              className="input"
              value={amountWei}
              onChange={(e) => setAmountWei(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="nonce">Replay Nonce</label>
            <input
              id="nonce"
              className="input"
              value={nonce}
              onChange={(e) => setNonce(e.target.value)}
            />
          </div>
        </div>

        <div style={{ marginTop: 14 }}>
          <div className="metric-label">Canonical Payload (abi.encodePacked)</div>
          <div className="code-box">
            {canonicalMessageResult.ok
              ? canonicalMessageResult.message
              : `Invalid payload parameters: ${canonicalMessageResult.error}`}
          </div>
        </div>

        <div className="actions-bar">
          <button
            type="button"
            className="btn btn-amber"
            onClick={handleGenerateAndSign}
            disabled={!canonicalMessageResult.ok || verifierBusy}
          >
            Generate ML-DSA-87 Keypair &amp; Sign
          </button>
          <button
            type="button"
            className="btn btn-emerald"
            onClick={() => void handleVerifyOnChain()}
            disabled={!signedBundle || verifierBusy}
          >
            Verify via Live 0x...0A01 Precompile
          </button>
          <button
            type="button"
            className="btn btn-rose"
            onClick={() => void handleTestForgedSignature()}
            disabled={!signedBundle || verifierBusy}
          >
            Test Forged Signature (1-Byte Flip)
          </button>
        </div>

        {verifierError && <div className="error-banner">{verifierError}</div>}

        {signedBundle && (
          <div className="verify-grid">
            <div className={`result-card ${signedBundle.localValid ? "pass" : "fail"}`}>
              <div className="metric-label">Local @qorechain/pqc ML-DSA-87</div>
              <div className="metric-value">
                {signedBundle.localValid ? "VALID (true)" : "INVALID (false)"}
              </div>
              <div className="metric-sub">
                PK: {signedBundle.publicKey.length} B | Sig: {signedBundle.signature.length} B
              </div>
              <div className="metric-sub">PK Hash: {signedBundle.pubkeyHashHex}</div>
            </div>

            <div
              className={`result-card ${
                onChainResult ? (onChainResult.valid ? "pass" : "fail") : ""
              }`}
            >
              <div className="metric-label">Live Diana EVM 0x...0A01 eth_call</div>
              <div className="metric-value">
                {onChainResult
                  ? onChainResult.valid
                    ? "ON-CHAIN VERIFIED (true)"
                    : "REJECTED (false)"
                  : "Ready to verify on-chain"}
              </div>
              {onChainResult && (
                <>
                  <div className="metric-sub">Raw: {onChainResult.rawResult}</div>
                  <div className="metric-sub">Calldata: {onChainResult.calldataBytes} bytes</div>
                </>
              )}
            </div>

            {forgedTestResult && (
              <div
                className={`result-card ${
                  !forgedTestResult.localValid && !forgedTestResult.onChain.valid ? "pass" : "fail"
                }`}
              >
                <div className="metric-label">Forged Signature Rejection Check</div>
                <div className="metric-value">
                  Local={String(forgedTestResult.localValid)} · On-Chain=
                  {String(forgedTestResult.onChain.valid)}
                </div>
                <div className="metric-sub">
                  Raw 0x...0A01: {forgedTestResult.onChain.rawResult}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="subcard" style={{ marginTop: 16 }}>
          <div className="panel-header" style={{ marginBottom: 4 }}>
            <div>
              <div className="metric-label">Escrow State Machine &amp; Nonce Replay Guard</div>
              <div className="mono">
                Escrow #{simulatedEscrow.id.toString()} · Status:{" "}
                <strong style={{ color: simulatedEscrow.status === "OPEN" ? "#fcd34d" : "#6ee7b7" }}>
                  {simulatedEscrow.status}
                </strong>{" "}
                · Current Nonce: {simulatedEscrow.nonce.toString()}
              </div>
            </div>
            <div className="field-row">
              <button type="button" className="btn" onClick={handleSimulateTransition}>
                Simulate {action} (nonce={nonce})
              </button>
              <button type="button" className="btn" onClick={handleResetSimulation}>
                Reset
              </button>
            </div>
          </div>
          {transitionNotice && <div className="code-box">{transitionNotice}</div>}
        </div>
      </section>

      {/* Section 3: Verified On-Chain Contract & TX Proof Ledger */}
      <section className="panel" aria-label="Verified On-Chain Proof Ledger">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">3. Verified On-Chain Contract &amp; TX Proof Ledger</h2>
            <p className="panel-desc">
              Auditable settlement sequence populated from <span className="mono">proof-output.json</span>.
            </p>
          </div>
        </div>

        <div className="ledger-table-wrap">
          <table className="ledger-table">
            <thead>
              <tr>
                <th>Step</th>
                <th>Phase</th>
                <th>Target / Contract</th>
                <th>TX Hash</th>
                <th>Height</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {VERIFIED_PROOFS.map((entry) => (
                <tr key={entry.id}>
                  <td className="mono">#{entry.step}</td>
                  <td>
                    <strong>{entry.title}</strong>
                    <div className="panel-desc">{entry.summary}</div>
                  </td>
                  <td className="mono">{entry.target}</td>
                  <td className="mono">{entry.txHash}</td>
                  <td className="mono">{entry.blockHeight}</td>
                  <td>
                    <span
                      className={`pill ${
                        entry.status === "VERIFIED" ? "pill-emerald" : "pill-amber"
                      }`}
                    >
                      {entry.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <footer className="footer">
        <span>QoreEscrow PQC · MIT License (2026 devbox-zero-ops)</span>
        <span>
          Powered by @qorechain/sdk, @qorechain/evm, @qorechain/pqc, React &amp; Vite
        </span>
      </footer>
    </div>
  );
}
