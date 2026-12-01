import { computeSha256Hex } from '@/shared/kernel';
import type {
  PasswordHashResult,
  PasswordVerifierPort,
} from '../../application/ports/password-verifier.port';
import { PASSWORD_VERIFIER_ALGORITHM, type LocalCredential } from '../../domain/local-credential';

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

function generateSaltHex(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.getRandomValues === 'function'
  ) {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return bytesToHex(bytes);
  }

  // Deterministic-length fallback when WebCrypto random source is unavailable
  const fallback = `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  return fallback.padEnd(32, '0').slice(0, 32);
}

async function computeSaltedSha256Hex(salt: string, plainPassword: string): Promise<string> {
  return computeSha256Hex(`${salt}:${plainPassword}`);
}

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) {
    return false;
  }

  let diff = 0;
  for (let i = 0; i < left.length; i++) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Simulated client-side password verifier using shared SHA-256 (`computeSha256Hex`) with
 * per-user random salt and pure deterministic fallback (ADR-0008 §2.3, ADR-0016, SECURITY.md).
 *
 * Does NOT replace server-side Argon2id/bcrypt hashing in production backends.
 */
export class WebCryptoSimulatedPasswordVerifier implements PasswordVerifierPort {
  async hashPassword(plainPassword: string, existingSalt?: string): Promise<PasswordHashResult> {
    const salt = existingSalt ?? generateSaltHex();
    const passwordVerifier = await computeSaltedSha256Hex(salt, plainPassword);

    return Object.freeze({
      passwordVerifier,
      salt,
      algorithm: PASSWORD_VERIFIER_ALGORITHM,
    });
  }

  async verifyPassword(
    plainPassword: string,
    credential: Pick<LocalCredential, 'passwordVerifier' | 'salt' | 'algorithm'>,
  ): Promise<boolean> {
    if (credential.algorithm !== PASSWORD_VERIFIER_ALGORITHM) {
      return false;
    }

    const candidateVerifier = await computeSaltedSha256Hex(credential.salt, plainPassword);
    return constantTimeEqual(candidateVerifier, credential.passwordVerifier);
  }
}
