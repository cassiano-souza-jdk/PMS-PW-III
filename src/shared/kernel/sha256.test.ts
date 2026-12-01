import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeSha256Hex, computeSha256PureHex } from './sha256';

describe('SHA-256 shared kernel helper (computeSha256Hex / computeSha256PureHex)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('matches official NIST SHA-256 test vectors across empty, short, boundary, multi-block, and UTF-8 payloads', async () => {
    const vectors: ReadonlyArray<readonly [string, string]> = [
      ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
      ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
      [
        'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
        '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
      ],
      [
        'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu',
        'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1',
      ],
      ['a'.repeat(1000), '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3'],
    ];

    for (const [input, expected] of vectors) {
      expect(computeSha256PureHex(input)).toBe(expected);
      await expect(computeSha256Hex(input)).resolves.toBe(expected);
    }
  });

  it('produces identical digests between WebCrypto SubtleCrypto and pure TypeScript fallback for UTF-8 multibyte strings', async () => {
    const utf8Payloads = [
      'Organização Demo — Lixeira & Backups (ação #1)',
      'PMS 🚀 Integración / Café / € / 日本語',
      JSON.stringify({ schemaVersion: 2, organizationId: 'org-1', counts: { tasks: 42 } }),
    ];

    for (const payload of utf8Payloads) {
      const webCryptoDigest = await computeSha256Hex(payload);
      const pureDigest = computeSha256PureHex(payload);
      expect(webCryptoDigest).toBe(pureDigest);
      expect(webCryptoDigest).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('falls back deterministically to computeSha256PureHex when crypto.subtle is unavailable', async () => {
    vi.stubGlobal('crypto', undefined);

    const payload = 'fallback-without-subtle-crypto-ção';
    const digest = await computeSha256Hex(payload);
    expect(digest).toBe(computeSha256PureHex(payload));
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
  });
});
