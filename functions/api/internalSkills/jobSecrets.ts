/**
 * Encryption boundary for sensitive device-job arguments (currently browser
 * form-fill text). The ciphertext lives in the existing job args column; no
 * separate secret table or migration is required.
 */
import { decryptGithubToken, encryptGithubToken } from "../githubOAuth.ts";

export interface JobSecretProtector {
  encrypt(plaintext: string): Promise<string>;
  decrypt(stored: string): Promise<string | null>;
}

/** Reuse the reviewed Worker token key and AES-GCM envelope. */
export function createJobSecretProtector(tokenEncryptionKey?: string): JobSecretProtector | null {
  const key = tokenEncryptionKey?.trim();
  if (!key) return null;
  return {
    encrypt: (plaintext) => encryptGithubToken(key, plaintext),
    decrypt: (stored) => decryptGithubToken(key, stored),
  };
}
