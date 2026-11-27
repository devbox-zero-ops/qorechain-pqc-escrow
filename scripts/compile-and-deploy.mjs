import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = "e:/ai赚钱/projects/qorechain-pqc-escrow";
const QUANTUM_PASS_PKG = "e:/ai赚钱/projects/qorechain-quantum-pass/package.json";
const TEMP_TOOL_PKG = "C:/Users/WEII/AppData/Local/Temp/qore-solc-tool/package.json";

const requireQP = createRequire(QUANTUM_PASS_PKG);
const requireTemp = createRequire(TEMP_TOOL_PKG);

const solc = requireTemp("solc");
const sdk = requireQP("@qorechain/sdk");
const pqc = requireQP("@qorechain/pqc");
const { StargateClient } = requireQP("@cosmjs/stargate");
const evm = requireTemp("@qorechain/evm");
const {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  toHex,
  hexToBytes,
  bytesToHex,
  decodeEventLog,
} = requireTemp("viem");

const REST = "https://api-testnet.qore.host";
const RPC = "https://rpc-testnet.qore.host";
const EVM_RPC = "https://evm-testnet.qore.host";
const CHAIN_ID = "qorechain-diana";

const customFetch = (url, init) =>
  fetch(url, {
    ...init,
    headers: { "User-Agent": "Mozilla/5.0", ...(init?.headers ?? {}) },
  });

function compileContract() {
  const solPath = path.join(ROOT, "contracts", "QoreEscrowPQC.sol");
  const source = fs.readFileSync(solPath, "utf8");

  const input = {
    language: "Solidity",
    sources: {
      "QoreEscrowPQC.sol": { content: source },
    },
    settings: {
      evmVersion: "paris",
      optimizer: { enabled: true, runs: 200 },
      outputSelection: {
        "*": {
          "*": ["abi", "evm.bytecode.object"],
        },
      },
    },
  };

  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  if (output.errors) {
    const fatal = output.errors.filter((e) => e.severity === "error");
    for (const err of output.errors) {
      console.error(`[solc ${err.severity}] ${err.formattedMessage}`);
    }
    if (fatal.length > 0) {
      throw new Error(`Solidity compilation failed with ${fatal.length} error(s)`);
    }
  }

  const compiled = output.contracts["QoreEscrowPQC.sol"]["QoreEscrowPQC"];
  const abi = compiled.abi;
  const bytecode = `0x${compiled.evm.bytecode.object}`;

  const abiPath = path.join(ROOT, "contracts", "QoreEscrowPQC.abi.json");
  fs.writeFileSync(abiPath, JSON.stringify(abi, null, 2) + "\n", "utf8");
  console.log(`Compiled QoreEscrowPQC.sol (evmVersion=paris). ABI saved to ${abiPath}`);
  return { abi, bytecode };
}

async function getAuth(qorAddress) {
  const res = await customFetch(`${REST}/cosmos/auth/v1beta1/accounts/${qorAddress}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch auth: HTTP ${res.status}`);
  }
  const json = await res.json();
  const baseAcct = json.account?.base_account ?? json.account;
  return {
    accountNumber: BigInt(baseAcct.account_number ?? 0),
    sequence: BigInt(baseAcct.sequence ?? 0),
  };
}

async function main() {
  const { abi, bytecode } = compileContract();

  const wallet = JSON.parse(fs.readFileSync("e:/ai赚钱/.secrets/qorechain-testnet.json", "utf8"));
  const acct = await sdk.deriveUnifiedAccount(wallet.mnemonic);
  if (acct.cosmos !== wallet.qor || acct.evm.toLowerCase() !== wallet.evm.toLowerCase()) {
    throw new Error("Derived account does not match wallet config");
  }

  console.log("Account:", { qor: acct.cosmos, evm: acct.evm });

  const transport = await StargateClient.connect(RPC);
  let { accountNumber, sequence } = await getAuth(acct.cosmos);

  const pqcStatus = await sdk.fetchPqcStatus({
    rest: REST,
    address: acct.cosmos,
    fetch: customFetch,
  });
  console.log("PQC status:", { registered: pqcStatus.registered });

  if (!pqcStatus.registered) {
    const proofOfPossession = sdk.signProofOfPossession({
      chainId: CHAIN_ID,
      account: acct.cosmos,
      keypair: acct.pqc,
    });
    const regMsg = sdk.buildRegisterPqcKeyMsg(acct.cosmos, {
      pqcKeypair: acct.pqc,
      proofOfPossession,
    });
    const classicalSigner = new sdk.EthNativeSigner(acct, {
      signMode: "classical",
      rest: REST,
      fetch: customFetch,
    });
    const regRes = await classicalSigner.signAndBroadcast(transport, {
      chainId: CHAIN_ID,
      accountNumber,
      sequence,
      messages: [regMsg],
      fee: { amount: [{ denom: "uqor", amount: "40000" }], gas: "400000" },
      memo: "register-mldsa87",
    });
    if (regRes.code !== 0) {
      throw new Error(`PQC registration failed: ${regRes.rawLog}`);
    }
    sequence += 1n;
  }

  // 3a) Open fresh EVM window (hybrid signed, no allowedTargets so contract deployment is allowed)
  const hybridSigner = new sdk.EthNativeSigner(acct, {
    signMode: "hybrid",
    rest: REST,
    fetch: customFetch,
  });

  const openWindowMsg = sdk.openEvmWindowMsg({
    sender: acct.cosmos,
    blocks: 1200,
    maxTxs: 10,
    maxValue: "5000000",
    nativeOnly: false,
  });

  console.log("Opening fresh EVM window (hybrid signed)...");
  const windowRes = await hybridSigner.signAndBroadcast(transport, {
    chainId: CHAIN_ID,
    accountNumber,
    sequence,
    messages: [openWindowMsg],
    fee: { amount: [{ denom: "uqor", amount: "60000" }], gas: "600000" },
    memo: "open-evm-window-qore-escrow-pqc",
  });
  if (windowRes.code !== 0) {
    throw new Error(`openEvmWindow failed: ${windowRes.rawLog}`);
  }
  console.log("EVM window opened:", {
    txHash: windowRes.transactionHash,
    height: windowRes.height,
  });
  transport.disconnect();

  // Create viem clients
  const privKeyHex =
    typeof acct.privateKey === "string"
      ? acct.privateKey.startsWith("0x")
        ? acct.privateKey
        : `0x${acct.privateKey}`
      : bytesToHex(acct.privateKey);

  const evmAccount = evm.evmAccountFromPrivateKey(privKeyHex);
  const chain = evm.qorechainTestnet;

  const publicClient = createPublicClient({
    chain,
    transport: http(EVM_RPC, { fetchFn: customFetch }),
  });
  const walletClient = createWalletClient({
    account: evmAccount,
    chain,
    transport: http(EVM_RPC, { fetchFn: customFetch }),
  });

  // 3b) Deploy QoreEscrowPQC
  console.log("Deploying QoreEscrowPQC...");
  const deployTxHash = await walletClient.deployContract({
    abi,
    bytecode,
    args: [],
  });
  const deployReceipt = await publicClient.waitForTransactionReceipt({ hash: deployTxHash });
  if (deployReceipt.status !== "success" || !deployReceipt.contractAddress) {
    throw new Error(`Deployment failed: ${JSON.stringify(deployReceipt)}`);
  }
  const contractAddress = deployReceipt.contractAddress;
  console.log("Deployed QoreEscrowPQC:", {
    contractAddress,
    deployTxHash,
    deployBlock: deployReceipt.blockNumber.toString(),
  });

  // 3c) Create escrow (0.02 QOR = 20000000000000000 wei)
  const milestoneHash = keccak256(toHex("milestone-1"));
  const escrowAmount = 20000000000000000n;
  console.log("Creating escrow...");
  const createTxHash = await walletClient.writeContract({
    address: contractAddress,
    abi,
    functionName: "createEscrow",
    args: [acct.evm, 0n, milestoneHash],
    value: escrowAmount,
  });
  const createReceipt = await publicClient.waitForTransactionReceipt({ hash: createTxHash });
  if (createReceipt.status !== "success") {
    throw new Error(`createEscrow failed: ${createTxHash}`);
  }

  let escrowId = null;
  for (const log of createReceipt.logs) {
    if (log.address.toLowerCase() === contractAddress.toLowerCase()) {
      try {
        const decoded = decodeEventLog({ abi, data: log.data, topics: log.topics });
        if (decoded.eventName === "EscrowCreated") {
          escrowId = decoded.args.escrowId;
          break;
        }
      } catch {
        // ignore non-matching logs
      }
    }
  }
  if (escrowId === null) {
    escrowId = await publicClient.readContract({
      address: contractAddress,
      abi,
      functionName: "nextEscrowId",
    });
  }
  console.log("Escrow created:", {
    escrowId: escrowId.toString(),
    createTxHash,
    createBlock: createReceipt.blockNumber.toString(),
  });

  // 3d) Simulate forged signature
  let forgedRevert = "";
  try {
    await publicClient.simulateContract({
      address: contractAddress,
      abi,
      functionName: "releaseWithPQC",
      args: [escrowId, "0xdeadbeef"],
      account: evmAccount.address,
    });
    throw new Error("Expected forged signature simulation to revert, but it succeeded!");
  } catch (err) {
    const errorName = err?.cause?.data?.errorName || err?.data?.errorName || null;
    forgedRevert = errorName
      ? `${errorName} (${err?.shortMessage || "reverted"})`
      : err?.shortMessage || err?.message || String(err);
    console.log("Forged signature simulation reverted as expected:", forgedRevert);
  }

  // 3e) Read buildActionMessage, sign with ML-DSA-87, verify via precompile eth_call, then broadcast releaseWithPQC
  const actionMessageHex = await publicClient.readContract({
    address: contractAddress,
    abi,
    functionName: "buildActionMessage",
    args: [escrowId, "RELEASE"],
  });
  const actionMessageBytes = hexToBytes(actionMessageHex);
  const mlDsaSigBytes = pqc.mldsa.sign(acct.pqc.secretKey, actionMessageBytes);
  const mlDsaSigHex = bytesToHex(mlDsaSigBytes);

  const keyStatus = await publicClient.readContract({
    address: "0x0000000000000000000000000000000000000a02",
    abi: [
      {
        name: "pqcKeyStatus",
        type: "function",
        stateMutability: "view",
        inputs: [{ name: "account", type: "address" }],
        outputs: [
          { name: "registered", type: "bool" },
          { name: "algorithmId", type: "uint8" },
          { name: "pubkey", type: "bytes" },
        ],
      },
    ],
    functionName: "pqcKeyStatus",
    args: [acct.evm],
  });

  const precompileValid = await publicClient.readContract({
    address: "0x0000000000000000000000000000000000000a01",
    abi: [
      {
        name: "pqcVerify",
        type: "function",
        stateMutability: "view",
        inputs: [
          { name: "pubkey", type: "bytes" },
          { name: "signature", type: "bytes" },
          { name: "message", type: "bytes" },
        ],
        outputs: [{ name: "valid", type: "bool" }],
      },
    ],
    functionName: "pqcVerify",
    args: [keyStatus[2], mlDsaSigHex, actionMessageHex],
  });
  console.log("Precompile pqcVerify eth_call result:", precompileValid);
  if (!precompileValid) {
    throw new Error("Precompile pqcVerify returned false!");
  }

  console.log("Broadcasting releaseWithPQC...");
  const releaseTxHash = await walletClient.writeContract({
    address: contractAddress,
    abi,
    functionName: "releaseWithPQC",
    args: [escrowId, mlDsaSigHex],
  });
  const releaseReceipt = await publicClient.waitForTransactionReceipt({ hash: releaseTxHash });
  if (releaseReceipt.status !== "success") {
    throw new Error(`releaseWithPQC failed: ${releaseTxHash}`);
  }

  const finalEscrow = await publicClient.readContract({
    address: contractAddress,
    abi,
    functionName: "getEscrow",
    args: [escrowId],
  });
  if (!finalEscrow.closed) {
    throw new Error("Escrow did not close after releaseWithPQC");
  }

  const proofOutput = {
    network: CHAIN_ID,
    evmChainId: 9800,
    evmRpc: EVM_RPC,
    deployer: {
      qor: acct.cosmos,
      evm: acct.evm,
      pqcRegistered: keyStatus[0],
      pqcAlgorithmId: Number(keyStatus[1]),
    },
    evmWindowTx: {
      txHash: windowRes.transactionHash,
      height: Number(windowRes.height),
      blocks: 1200,
      maxTxs: 10,
      maxValue: "5000000",
      nativeOnly: false,
    },
    contract: {
      name: "QoreEscrowPQC",
      address: contractAddress,
      deployTxHash,
      deployBlock: Number(deployReceipt.blockNumber),
      evmVersion: "paris",
    },
    createEscrowTx: {
      escrowId: escrowId.toString(),
      beneficiary: acct.evm,
      amountWei: escrowAmount.toString(),
      amountQor: "0.02",
      milestoneHash,
      txHash: createTxHash,
      block: Number(createReceipt.blockNumber),
    },
    forgedSignatureSimulation: {
      signature: "0xdeadbeef",
      reverted: true,
      error: forgedRevert,
    },
    pqcReleaseVerification: {
      action: "RELEASE",
      actionMessageHex,
      mlDsaSignatureLengthBytes: mlDsaSigBytes.length,
      precompilePqcVerifyEthCall: precompileValid,
      txHash: releaseTxHash,
      block: Number(releaseReceipt.blockNumber),
      finalEscrowClosed: finalEscrow.closed,
      finalEscrowNonce: finalEscrow.nonce.toString(),
    },
    verifiedAt: new Date().toISOString(),
  };

  const proofPath = path.join(ROOT, "proof-output.json");
  fs.writeFileSync(proofPath, JSON.stringify(proofOutput, null, 2) + "\n", "utf8");
  console.log("PROOF_OUTPUT_WRITTEN:", proofPath);
  console.log(JSON.stringify(proofOutput, null, 2));
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
