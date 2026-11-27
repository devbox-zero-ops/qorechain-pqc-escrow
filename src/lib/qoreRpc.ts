export const DIANA_EVM_RPC_URL = "https://evm-testnet.qore.host";
export const DIANA_EVM_CHAIN_ID = 9800;

export const PQC_VERIFY_PRECOMPILE = "0x0000000000000000000000000000000000000A01";
export const PQC_KEY_STATUS_PRECOMPILE = "0x0000000000000000000000000000000000000A02";

// Deployed QoreEscrowPQC contract on Diana Testnet (Chain ID 9800)
export const DEFAULT_ESCROW_CONTRACT = "0x720a8ea1c9220e740d847a8ad59870d31bd14962";

const SELECTOR_PQC_VERIFY = "f52bde0a"; // keccak256("pqcVerify(bytes,bytes,bytes)")[0..4]
const SELECTOR_PQC_KEY_STATUS = "850dfe51"; // keccak256("pqcKeyStatus(address)")[0..4]
const SELECTOR_ESCROW_COUNT = "675ac67a"; // keccak256("escrowCount()")[0..4]

export interface PqcKeyStatusResult {
  account: string;
  registered: boolean;
  algorithmId: number;
  pubkeyHex: string;
  pubkeyBytes: number;
  rawResult: string;
}

export interface PqcOnChainVerifyResult {
  valid: boolean;
  rawResult: string;
  precompile: string;
  calldataBytes: number;
}

export interface EscrowContractSummary {
  contractAddress: string;
  deployed: boolean;
  codeBytes: number;
  escrowCount: bigint | null;
}

interface JsonRpcResponse<T> {
  jsonrpc: string;
  id: number;
  result?: T;
  error?: { code: number; message: string; data?: unknown };
}

function strip0x(hex: string): string {
  return hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
}

function padWordLeft(hexNoPrefix: string): string {
  return hexNoPrefix.toLowerCase().padStart(64, "0");
}

function encodeUint256Word(value: number | bigint): string {
  return BigInt(value).toString(16).padStart(64, "0");
}

function encodeBytesTail(hexBytesNoPrefix: string): string {
  const byteLen = hexBytesNoPrefix.length / 2;
  const paddedLen = Math.ceil(hexBytesNoPrefix.length / 64) * 64;
  return encodeUint256Word(byteLen) + hexBytesNoPrefix.toLowerCase().padEnd(paddedLen, "0");
}

export function encodePqcKeyStatusCall(account: string): `0x${string}` {
  const clean = strip0x(account.trim());
  if (!/^[0-9a-fA-F]{40}$/.test(clean)) {
    throw new Error(`Invalid EVM address: ${account}`);
  }
  return `0x${SELECTOR_PQC_KEY_STATUS}${padWordLeft(clean)}`;
}

export function encodePqcVerifyCall(
  pubkeyHex: string,
  signatureHex: string,
  messageHex: string,
): `0x${string}` {
  const pk = strip0x(pubkeyHex);
  const sig = strip0x(signatureHex);
  const msg = strip0x(messageHex);

  const headSize = 3 * 32; // 3 dynamic bytes offsets
  const tailPk = encodeBytesTail(pk);
  const tailSig = encodeBytesTail(sig);
  const tailMsg = encodeBytesTail(msg);

  const offsetPk = headSize;
  const offsetSig = offsetPk + tailPk.length / 2;
  const offsetMsg = offsetSig + tailSig.length / 2;

  return `0x${SELECTOR_PQC_VERIFY}${encodeUint256Word(offsetPk)}${encodeUint256Word(offsetSig)}${encodeUint256Word(offsetMsg)}${tailPk}${tailSig}${tailMsg}`;
}

export function decodeBoolWord(rawHex: string): boolean {
  const clean = strip0x(rawHex);
  if (clean.length < 64) {
    return false;
  }
  return BigInt("0x" + clean.slice(0, 64)) !== 0n;
}

export function decodePqcKeyStatusResponse(account: string, rawHex: string): PqcKeyStatusResult {
  const clean = strip0x(rawHex);
  if (clean.length < 64 * 3) {
    return {
      account,
      registered: false,
      algorithmId: 0,
      pubkeyHex: "0x",
      pubkeyBytes: 0,
      rawResult: rawHex,
    };
  }
  const registered = BigInt("0x" + clean.slice(0, 64)) !== 0n;
  const algorithmId = Number(BigInt("0x" + clean.slice(64, 128)));
  const pubkeyOffsetBytes = Number(BigInt("0x" + clean.slice(128, 192)));
  const offsetChars = pubkeyOffsetBytes * 2;
  let pubkeyHex = "0x";
  let pubkeyBytes = 0;

  if (clean.length >= offsetChars + 64) {
    pubkeyBytes = Number(BigInt("0x" + clean.slice(offsetChars, offsetChars + 64)));
    const dataStart = offsetChars + 64;
    const dataEnd = dataStart + pubkeyBytes * 2;
    if (clean.length >= dataEnd) {
      pubkeyHex = "0x" + clean.slice(dataStart, dataEnd);
    }
  }

  return {
    account,
    registered,
    algorithmId,
    pubkeyHex,
    pubkeyBytes,
    rawResult: rawHex,
  };
}

export async function evmRpcCall<T = string>(
  method: string,
  params: unknown[],
  rpcUrl = DIANA_EVM_RPC_URL,
): Promise<T> {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method,
      params,
    }),
  });

  if (!response.ok) {
    throw new Error(`RPC HTTP ${response.status} from ${rpcUrl}`);
  }

  const payload = (await response.json()) as JsonRpcResponse<T>;
  if (payload.error) {
    throw new Error(`RPC error (${payload.error.code}): ${payload.error.message}`);
  }
  if (payload.result === undefined) {
    throw new Error(`Empty RPC result for ${method}`);
  }
  return payload.result;
}

export async function getBlockNumber(rpcUrl = DIANA_EVM_RPC_URL): Promise<bigint> {
  const hex = await evmRpcCall<string>("eth_blockNumber", [], rpcUrl);
  return BigInt(hex);
}

export async function getChainId(rpcUrl = DIANA_EVM_RPC_URL): Promise<number> {
  const hex = await evmRpcCall<string>("eth_chainId", [], rpcUrl);
  return Number(BigInt(hex));
}

export async function getBalanceWei(address: string, rpcUrl = DIANA_EVM_RPC_URL): Promise<bigint> {
  const hex = await evmRpcCall<string>("eth_getBalance", [address, "latest"], rpcUrl);
  return BigInt(hex);
}

export function formatQorFromWei(wei: bigint, decimals = 4): string {
  const base = 10n ** 18n;
  const whole = wei / base;
  const frac = wei % base;
  const fracStr = frac.toString().padStart(18, "0").slice(0, decimals);
  return `${whole.toString()}.${fracStr}`;
}

export async function queryPqcKeyStatus(
  account: string,
  rpcUrl = DIANA_EVM_RPC_URL,
): Promise<PqcKeyStatusResult> {
  const data = encodePqcKeyStatusCall(account);
  const rawResult = await evmRpcCall<string>(
    "eth_call",
    [{ to: PQC_KEY_STATUS_PRECOMPILE, data }, "latest"],
    rpcUrl,
  );
  return decodePqcKeyStatusResponse(account, rawResult);
}

export async function verifyPqcOnChain(
  args: { pubkeyHex: string; signatureHex: string; messageHex: string },
  rpcUrl = DIANA_EVM_RPC_URL,
): Promise<PqcOnChainVerifyResult> {
  const data = encodePqcVerifyCall(args.pubkeyHex, args.signatureHex, args.messageHex);
  const rawResult = await evmRpcCall<string>(
    "eth_call",
    [{ to: PQC_VERIFY_PRECOMPILE, data }, "latest"],
    rpcUrl,
  );
  return {
    valid: decodeBoolWord(rawResult),
    rawResult,
    precompile: PQC_VERIFY_PRECOMPILE,
    calldataBytes: (data.length - 2) / 2,
  };
}

export async function readEscrowContractSummary(
  contractAddress: string,
  rpcUrl = DIANA_EVM_RPC_URL,
): Promise<EscrowContractSummary> {
  const clean = contractAddress.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(clean) || BigInt(clean) === 0n) {
    return {
      contractAddress: clean || DEFAULT_ESCROW_CONTRACT,
      deployed: false,
      codeBytes: 0,
      escrowCount: null,
    };
  }

  const code = await evmRpcCall<string>("eth_getCode", [clean, "latest"], rpcUrl);
  const codeBytes = code && code !== "0x" ? (code.length - 2) / 2 : 0;
  if (codeBytes === 0) {
    return {
      contractAddress: clean,
      deployed: false,
      codeBytes: 0,
      escrowCount: null,
    };
  }

  let escrowCount: bigint | null = null;
  try {
    const rawCount = await evmRpcCall<string>(
      "eth_call",
      [{ to: clean, data: `0x${SELECTOR_ESCROW_COUNT}` }, "latest"],
      rpcUrl,
    );
    if (rawCount && rawCount !== "0x") {
      escrowCount = BigInt(rawCount);
    }
  } catch {
    escrowCount = null;
  }

  return {
    contractAddress: clean,
    deployed: true,
    codeBytes,
    escrowCount,
  };
}
