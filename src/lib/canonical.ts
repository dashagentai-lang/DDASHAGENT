import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { sha3_256 } from "@noble/hashes/sha3.js";


function encodeNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new TypeError(`Cannot canonicalize non-finite number: ${String(value)}`);
  }
  return JSON.stringify(Object.is(value, -0) ? 0 : value);
}

function encodeValue(value: unknown, stack: Set<object>): string {
  if (value === null) return "null";

  const type = typeof value;
  if (type === "string") return JSON.stringify(value);
  if (type === "number") return encodeNumber(value as number);
  if (type === "boolean") return (value as boolean) ? "true" : "false";

  if (type === "undefined") {
    throw new TypeError("Cannot canonicalize undefined value");
  }
  if (type === "bigint") {
    throw new TypeError("Cannot canonicalize bigint value");
  }
  if (type === "function" || type === "symbol") {
    throw new TypeError(`Cannot canonicalize ${type} value`);
  }

  if (Array.isArray(value)) {
    if (stack.has(value)) {
      throw new TypeError("Cannot canonicalize circular structure");
    }
    stack.add(value);
    try {
      const items = value.map((item) =>
        item === undefined ? "null" : encodeValue(item, stack),
      );
      return `[${items.join(",")}]`;
    } finally {
      stack.delete(value);
    }
  }

  // Only plain objects (or null-prototype records) are valid JSON containers.
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError("Cannot canonicalize non-plain object");
  }

  if (stack.has(value as object)) {
    throw new TypeError("Cannot canonicalize circular structure");
  }
  stack.add(value as object);
  try {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    const parts: string[] = [];
    for (const key of keys) {
      parts.push(
        `${JSON.stringify(key)}:${encodeValue(record[key], stack)}`,
      );
    }
    return `{${parts.join(",")}}`;
  } finally {
    stack.delete(value as object);
  }
}

export function canonicalize(value: unknown): string {
  return encodeValue(value, new Set<object>());
}

export function canonicalBytes(value: unknown): Uint8Array {
  return utf8ToBytes(canonicalize(value));
}

function hashInputBytes(valueOrString: unknown): Uint8Array {
  if (typeof valueOrString === "string") {
    return utf8ToBytes(valueOrString);
  }
  return canonicalBytes(valueOrString);
}

export function sha256Hex(valueOrString: unknown): string {
  return bytesToHex(sha256(hashInputBytes(valueOrString)));
}

export function sha3_256Hex(valueOrString: unknown): string {
  return bytesToHex(sha3_256(hashInputBytes(valueOrString)));
}

