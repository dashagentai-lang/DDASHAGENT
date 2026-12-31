import {
  createCipheriv,
  createDecipheriv,
  randomBytes as nodeRandomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { canonicalBytes, sha256Hex } from "./canonical.js";

export const HYBRID_SIGNATURE_ALG = "hybrid-ed25519-ml-dsa-65" as const;

export type HybridPublicKey = {
  ed25519: string;
  mlDsa65: string;
};

export type HybridPrivateKey = {
  ed25519: string;
  mlDsa65: string;
};

export type HybridKeyPair = {
  publicKeys: HybridPublicKey;
  privateKeys: HybridPrivateKey;
  publicKey: HybridPublicKey;
  privateKey: HybridPrivateKey;
};

export type HybridSignature = {
  alg: typeof HYBRID_SIGNATURE_ALG;
  ed25519: string;
  mlDsa65: string;
};

export type ApiKeyMaterial = {
  key: string;
  hash: string;
  prefix: string;
  last4: string;
};

export type SecretEnvelope = {
  v: 1;
  alg: "aes-256-gcm";
  iv: string;
  ciphertext: string;
  tag: string;
};

const BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function randomBytes(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0) {
    throw new RangeError("randomBytes length must be a non-negative integer");
  }
  return new Uint8Array(nodeRandomBytes(n));
}

export function randomHex(n: number): string {
  return Buffer.from(randomBytes(n)).toString("hex");
}

export function randomId(prefix?: string): string {
  const id = randomUUID();
  if (!prefix) return id;
  const separator =
    prefix.endsWith("_") || prefix.endsWith("-") || prefix.endsWith(":")
      ? ""
      : "_";
  return `${prefix}${separator}${id}`;
}

export function base64Encode(data: Uint8Array | string): string {
  if (typeof data === "string") {
    return Buffer.from(data, "utf8").toString("base64");
  }
  return Buffer.from(data).toString("base64");
}

export function base64Decode(data: string): Uint8Array {
  if (typeof data !== "string" || !BASE64_PATTERN.test(data)) {
    throw new TypeError("Invalid base64 string");
  }
  const buf = Buffer.from(data, "base64");
  if (buf.toString("base64") !== data) {
    throw new TypeError("Invalid base64 encoding");
  }
  return new Uint8Array(buf);
}

export function constantTimeEqual(
  a: Uint8Array | string,
  b: Uint8Array | string,
): boolean {
  const left =
    typeof a === "string" ? Buffer.from(a, "utf8") : Buffer.from(a);
  const right =
    typeof b === "string" ? Buffer.from(b, "utf8") : Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function resolvePrivateKeys(
  input: HybridPrivateKey | HybridKeyPair,
): HybridPrivateKey {
  if ("privateKeys" in input && input.privateKeys) {
    return input.privateKeys;
  }
  return input as HybridPrivateKey;
}

function resolvePublicKeys(
  input: HybridPublicKey | HybridKeyPair,
): HybridPublicKey {
  if ("publicKeys" in input && input.publicKeys) {
    return input.publicKeys;
  }
  return input as HybridPublicKey;
}

export function generateHybridKeyPair(): HybridKeyPair {
  const ed = ed25519.keygen();
  const pq = ml_dsa65.keygen();
  const publicKeys: HybridPublicKey = {
    ed25519: base64Encode(ed.publicKey),
    mlDsa65: base64Encode(pq.publicKey),
  };
  const privateKeys: HybridPrivateKey = {
    ed25519: base64Encode(ed.secretKey),
    mlDsa65: base64Encode(pq.secretKey),
  };
  return {
    publicKeys,
    privateKeys,
    publicKey: publicKeys,
    privateKey: privateKeys,
  };
}

export function generateSigningKeyMaterial(): HybridKeyPair {
  return generateHybridKeyPair();
}

export function signHybrid(
  message: unknown,
  privateKeys: HybridPrivateKey | HybridKeyPair,
): HybridSignature {
  const keys = resolvePrivateKeys(privateKeys);
  const messageBytes = canonicalBytes(message);
  const edSecret = base64Decode(keys.ed25519);
  const mlSecret = base64Decode(keys.mlDsa65);

  const edSignature = ed25519.sign(messageBytes, edSecret);
  const mlSignature = ml_dsa65.sign(messageBytes, mlSecret);

  return {
    alg: HYBRID_SIGNATURE_ALG,
    ed25519: base64Encode(edSignature),
    mlDsa65: base64Encode(mlSignature),
  };
}

export function verifyHybrid(
  message: unknown,
  signature: HybridSignature,
  publicKeys: HybridPublicKey | HybridKeyPair,
): boolean {
  try {
    if (!signature || typeof signature !== "object") return false;
    if (signature.alg !== HYBRID_SIGNATURE_ALG) return false;
    if (
      typeof signature.ed25519 !== "string" ||
      typeof signature.mlDsa65 !== "string"
    ) {
      return false;
    }

    const keys = resolvePublicKeys(publicKeys);
    if (
      typeof keys.ed25519 !== "string" ||
      typeof keys.mlDsa65 !== "string"
    ) {
      return false;
    }

    let messageBytes: Uint8Array;
    try {
      messageBytes = canonicalBytes(message);
    } catch {
      return false;
    }

    let edValid = false;
    try {
      edValid = ed25519.verify(
        base64Decode(signature.ed25519),
        messageBytes,
        base64Decode(keys.ed25519),
      );
    } catch {
      edValid = false;
    }

    let mlValid = false;
    try {
      mlValid = ml_dsa65.verify(
        base64Decode(signature.mlDsa65),
        messageBytes,
        base64Decode(keys.mlDsa65),
      );
    } catch {
      mlValid = false;
    }

    return edValid && mlValid;
  } catch {
    return false;
  }
}

export function generateApiKey(prefix = "ag_live_"): ApiKeyMaterial {
  if (typeof prefix !== "string") {
    throw new TypeError("API key prefix must be a string");
  }
  const key = `${prefix}${randomHex(24)}`;
  return {
    key,
    hash: hashApiKey(key),
    prefix: key.slice(0, 12),
    last4: key.slice(-4),
  };
}

export function hashApiKey(raw: string): string {
  if (typeof raw !== "string") {
    throw new TypeError("API key must be a string");
  }
  return sha256Hex(raw);
}

export function verifyApiKey(raw: string, storedHash: string): boolean {
  if (typeof raw !== "string" || typeof storedHash !== "string") return false;
  const normalized = storedHash.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalized)) return false;
  const computed = hashApiKey(raw);
  return constantTimeEqual(computed, normalized);
}

export function parseMasterKey(base64: string): Uint8Array {
  if (typeof base64 !== "string" || base64.length === 0) {
    throw new TypeError("Master key must be a non-empty base64 string");
  }
  const bytes = base64Decode(base64);
  if (bytes.length !== 32) {
    throw new RangeError(
      `Master key must decode to exactly 32 bytes (got ${bytes.length})`,
    );
  }
  return bytes;
}

function normalizeMasterKey(
  masterKeyBase64OrBuffer: string | Uint8Array,
): Buffer {
  if (typeof masterKeyBase64OrBuffer === "string") {
    return Buffer.from(parseMasterKey(masterKeyBase64OrBuffer));
  }
  if (masterKeyBase64OrBuffer instanceof Uint8Array) {
    if (masterKeyBase64OrBuffer.length !== 32) {
      throw new RangeError(
        `Master key must be exactly 32 bytes (got ${masterKeyBase64OrBuffer.length})`,
      );
    }
    return Buffer.from(masterKeyBase64OrBuffer);
  }
  throw new TypeError("Master key must be a base64 string or 32-byte buffer");
}

export function generateMasterKey(): string {
  return base64Encode(randomBytes(32));
}

export function encryptSecret(
  plainText: string,
  masterKeyBase64OrBuffer: string | Uint8Array,
): SecretEnvelope {
  if (typeof plainText !== "string") {
    throw new TypeError("Secret plaintext must be a string");
  }
  const key = normalizeMasterKey(masterKeyBase64OrBuffer);
  const iv = Buffer.from(randomBytes(12));
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plainText, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    alg: "aes-256-gcm",
    iv: base64Encode(iv),
    ciphertext: base64Encode(ciphertext),
    tag: base64Encode(tag),
  };
}

export function decryptSecret(
  envelope: SecretEnvelope,
  masterKeyBase64OrBuffer: string | Uint8Array,
): string {
  if (!envelope || typeof envelope !== "object") {
    throw new TypeError("Secret envelope must be an object");
  }
  if (envelope.v !== 1 || envelope.alg !== "aes-256-gcm") {
    throw new Error("Unsupported secret envelope version or algorithm");
  }
  if (
    typeof envelope.iv !== "string" ||
    typeof envelope.ciphertext !== "string" ||
    typeof envelope.tag !== "string"
  ) {
    throw new TypeError("Malformed secret envelope");
  }
  const key = normalizeMasterKey(masterKeyBase64OrBuffer);
  const iv = Buffer.from(base64Decode(envelope.iv));
  const tag = Buffer.from(base64Decode(envelope.tag));
  const ciphertext = Buffer.from(base64Decode(envelope.ciphertext));
  if (iv.length !== 12) {
    throw new Error("Invalid AES-GCM IV length");
  }
  if (tag.length !== 16) {
    throw new Error("Invalid AES-GCM auth tag length");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return plaintext.toString("utf8");
}
