import { describe, it, expect, beforeAll } from "vitest";
import { encryptSecret, decryptSecret } from "./crypto";

beforeAll(() => {
  // 32 bytes, base64
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

describe("crypto", () => {
  it("round-trips a secret", () => {
    const plain = "sk-test-1234567890";
    const enc = encryptSecret(plain);
    expect(enc).not.toContain(plain);
    expect(decryptSecret(enc)).toBe(plain);
  });

  it("produces different ciphertext each call (random IV)", () => {
    expect(encryptSecret("same")).not.toBe(encryptSecret("same"));
  });

  // Flip one bit in the decoded bytes. Editing the base64 text instead can
  // decode to the same bytes, which made this test pass only most of the time.
  function flipBit(enc: string, part: number): string {
    const parts = enc.split(":");
    const bytes = Buffer.from(parts[part], "base64");
    bytes[bytes.length - 1] ^= 1;
    parts[part] = bytes.toString("base64");
    return parts.join(":");
  }

  it.each([
    ["IV", 0],
    ["auth tag", 1],
    ["ciphertext", 2],
  ])("throws when the %s is tampered with", (_name, part) => {
    for (let i = 0; i < 64; i++) {
      const enc = encryptSecret("hello");
      const tampered = flipBit(enc, part);
      expect(tampered).not.toBe(enc);
      expect(() => decryptSecret(tampered)).toThrow();
    }
  });

  it("throws on a truncated value", () => {
    const [iv, tag] = encryptSecret("hello").split(":");
    expect(() => decryptSecret(`${iv}:${tag}`)).toThrow("Malformed ciphertext.");
  });
});
