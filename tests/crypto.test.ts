import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalBytes,
  canonicalize,
  sha256Hex,
  sha3_256Hex,
} from "../src/lib/canonical.js";
import {
  HYBRID_SIGNATURE_ALG,
  base64Decode,
  base64Encode,
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  generateApiKey,
  generateHybridKeyPair,
  generateMasterKey,
  generateSigningKeyMaterial,
  hashApiKey,
  parseMasterKey,
  randomBytes,
  randomHex,
  randomId,
  signHybrid,
  verifyApiKey,
  verifyHybrid,
  type HybridSignature,
} from "../src/lib/crypto.js";

test("canonicalize sorts keys deterministically and preserves array order", () => {
  const input = {
    z: 1,
    a: { d: true, c: [3, { f: "x", e: null }] },
    m: "hello",
  };
  assert.equal(
    canonicalize(input),
    '{"a":{"c":[3,{"e":null,"f":"x"}],"d":true},"m":"hello","z":1}',
  );
  assert.equal(
    canonicalize(input),
    canonicalize({
      m: "hello",
      a: { c: [3, { e: null, f: "x" }], d: true },
      z: 1,
    }),
  );
});

test("canonicalize omits undefined object properties and rejects non-finite numbers", () => {
  assert.equal(canonicalize({ b: undefined, a: 1 }), '{"a":1}');
  assert.equal(canonicalize([undefined, 1]), "[null,1]");
  assert.throws(() => canonicalize({ a: Number.NaN }), /non-finite/);
  assert.throws(() => canonicalize({ a: Number.POSITIVE_INFINITY }), /non-finite/);
  assert.throws(() => canonicalize(Number.NEGATIVE_INFINITY), /non-finite/);
  assert.throws(() => canonicalize(undefined), /undefined/);
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.throws(() => canonicalize(circular), /circular/);
});

test("canonicalBytes and hashes produce known vectors", () => {
  const bytes = canonicalBytes({ b: 2, a: 1 });
  assert.equal(Buffer.from(bytes).toString("utf8"), '{"a":1,"b":2}');
  assert.equal(
    sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  assert.equal(
    sha3_256Hex("abc"),
    "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532",
  );
  assert.equal(sha256Hex({ b: 2, a: 1 }), sha256Hex({ a: 1, b: 2 }));
  assert.notEqual(sha256Hex({ a: 1 }), sha3_256Hex({ a: 1 }));
});

test("random and encoding helpers behave correctly", () => {
  assert.equal(randomBytes(16).length, 16);
  assert.equal(randomHex(8).length, 16);
  assert.match(randomHex(8), /^[0-9a-f]{16}$/);
  assert.match(randomId(), /^[0-9a-f-]{36}$/);
  assert.ok(randomId("agt_").startsWith("agt_"));
  const encoded = base64Encode("agentguard");
  assert.equal(base64Encode(base64Decode(encoded)), encoded);
  assert.throws(() => base64Decode("not valid base64!!"), /base64/);
  assert.equal(constantTimeEqual("same", "same"), true);
  assert.equal(constantTimeEqual("same", "diff"), false);
});

test("hybrid ML-DSA-65 + Ed25519 signing and verification", () => {
  const pair = generateHybridKeyPair();
  assert.equal(pair.publicKeys.ed25519, pair.publicKey.ed25519);
  assert.equal(pair.privateKeys.mlDsa65, pair.privateKey.mlDsa65);
  const generated = generateSigningKeyMaterial();
  assert.equal(Object.keys(generated.publicKeys).sort().join(","), "ed25519,mlDsa65");
  assert.equal(verifyHybrid({ a: 1 }, signHybrid({ a: 1 }, generated), generated), true);

  const message = {
    action: "issue_refund",
    amount: 500,
    request_id: "req_12345678",
    meta: { z: 1, a: 2 },
  };
  const signature = signHybrid(message, pair.privateKeys);
  assert.equal(signature.alg, HYBRID_SIGNATURE_ALG);
  assert.equal(verifyHybrid(message, signature, pair.publicKeys), true);
  assert.equal(
    verifyHybrid(
      { meta: { a: 2, z: 1 }, request_id: "req_12345678", amount: 500, action: "issue_refund" },
      signature,
      pair.publicKeys,
    ),
    true,
  );

  // Tampered message fails.
  assert.equal(verifyHybrid({ ...message, amount: 501 }, signature, pair.publicKeys), false);

  // Wrong key fails.
  const other = generateHybridKeyPair();
  assert.equal(verifyHybrid(message, signature, other.publicKeys), false);

  // Corrupt only the Ed25519 part: both are required, so this must fail.
  const edBytes = base64Decode(signature.ed25519);
  edBytes[0] ^= 0xff;
  const badEd: HybridSignature = {
    ...signature,
    ed25519: base64Encode(edBytes),
  };
  assert.equal(verifyHybrid(message, badEd, pair.publicKeys), false);

  // Corrupt only the ML-DSA-65 part: must also fail.
  const mlBytes = base64Decode(signature.mlDsa65);
  mlBytes[0] ^= 0xff;
  const badMl: HybridSignature = {
    ...signature,
    mlDsa65: base64Encode(mlBytes),
  };
  assert.equal(verifyHybrid(message, badMl, pair.publicKeys), false);

  // Malformed signature or wrong alg fails without throwing.
  assert.equal(
    verifyHybrid(message, { ...signature, alg: "ed25519" } as unknown as HybridSignature, pair.publicKeys),
    false,
  );
  assert.equal(
    verifyHybrid(message, { ...signature, mlDsa65: "%%%not-base64%%%" }, pair.publicKeys),
    false,
  );
  assert.equal(
    verifyHybrid(message, { ...signature, ed25519: "" }, pair.publicKeys),
    false,
  );

  // Signature from a different keypair fails verification.
  const signatureOther = signHybrid(message, other.privateKeys);
  assert.equal(verifyHybrid(message, signatureOther, pair.publicKeys), false);
  assert.equal(verifyHybrid(message, signatureOther, other.publicKeys), true);
});

test("API keys are hashed, prefixed and verified in constant time", () => {
  const material = generateApiKey();
  assert.ok(material.key.startsWith("ag_live_"));
  assert.equal(material.hash, hashApiKey(material.key));
  assert.equal(material.hash.length, 64);
  assert.equal(material.prefix, material.key.slice(0, 12));
  assert.equal(material.last4, material.key.slice(-4));
  assert.equal(verifyApiKey(material.key, material.hash), true);
  assert.equal(verifyApiKey(`${material.key}x`, material.hash), false);
  assert.equal(verifyApiKey(material.key, "not-a-hash"), false);

  const custom = generateApiKey("ag_test_");
  assert.ok(custom.key.startsWith("ag_test_"));
});

test("AES-256-GCM envelope encryption round trips and detects tampering", () => {
  const masterKey = generateMasterKey();
  assert.equal(parseMasterKey(masterKey).length, 32);

  const plaintext = "owner-session-secret-₹-✓-001";
  const envelope = encryptSecret(plaintext, masterKey);
  assert.equal(envelope.v, 1);
  assert.equal(envelope.alg, "aes-256-gcm");
  assert.equal(decryptSecret(envelope, masterKey), plaintext);
  assert.equal(
    decryptSecret(envelope, parseMasterKey(masterKey)),
    plaintext,
  );

  const otherKey = generateMasterKey();
  assert.throws(() => decryptSecret(envelope, otherKey));

  const tamperedCiphertext = {
    ...envelope,
    ciphertext: base64Encode(
      (() => {
        const b = base64Decode(envelope.ciphertext);
        b[0] ^= 0xff;
        return b;
      })(),
    ),
  };
  assert.throws(() => decryptSecret(tamperedCiphertext, masterKey));

  const tamperedTag = {
    ...envelope,
    tag: base64Encode(
      (() => {
        const b = base64Decode(envelope.tag);
        b[0] ^= 0xff;
        return b;
      })(),
    ),
  };
  assert.throws(() => decryptSecret(tamperedTag, masterKey));

  // Every encryption uses a fresh IV.
  assert.notEqual(
    encryptSecret(plaintext, masterKey).iv,
    encryptSecret(plaintext, masterKey).iv,
  );
});

test("master key parsing enforces exactly 32 bytes", () => {
  assert.throws(() => parseMasterKey(base64Encode(new Uint8Array(31))), /32 bytes/);
  assert.throws(() => parseMasterKey(base64Encode(new Uint8Array(33))), /32 bytes/);
  assert.throws(() => parseMasterKey("%%%invalid%%%"), /base64/);
  assert.throws(() => encryptSecret("x", base64Encode(new Uint8Array(16))), /32 bytes/);
});
