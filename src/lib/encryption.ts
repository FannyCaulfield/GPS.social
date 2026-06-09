import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';
import CryptoJS from 'crypto-js';

/**
 * Authenticated encryption for OAuth tokens & secrets at rest (H2 / M4).
 *
 * New ciphertext uses AES-256-GCM (authenticated, integrity-protected) with a
 * 32-byte key derived from ENCRYPTION_KEY via scrypt. Output format:
 *   "v2:" + base64(iv[12] | authTag[16] | ciphertext)
 *
 * Legacy values produced by the old CryptoJS AES-CBC scheme (no MAC) are still
 * readable so existing rows keep working; they are transparently upgraded to the
 * GCM format on the next write. Decryption FAILS CLOSED (throws) — it never
 * returns ciphertext-as-plaintext.
 *
 * IMPORTANT: the app and the background worker share ENCRYPTION_KEY and MUST use
 * the exact same key derivation (scrypt salt below) so tokens written by one can
 * be read by the other.
 */

const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || '';

if (!ENCRYPTION_KEY) {
  throw new Error('ENCRYPTION_KEY environment variable is not set');
}

const GCM_PREFIX = 'v2:';
const KEY_SALT = 'openportability:token-encryption:v2';
const DERIVED_KEY = scryptSync(ENCRYPTION_KEY, KEY_SALT, 32);

export function encrypt(text: string): string {
  if (!text) return text;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', DERIVED_KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return GCM_PREFIX + Buffer.concat([iv, authTag, ciphertext]).toString('base64');
}

export function decrypt(encryptedText: string): string {
  if (!encryptedText) return encryptedText;

  if (encryptedText.startsWith(GCM_PREFIX)) {
    const raw = Buffer.from(encryptedText.slice(GCM_PREFIX.length), 'base64');
    const iv = raw.subarray(0, 12);
    const authTag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', DERIVED_KEY, iv);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plaintext.toString('utf8');
  }

  // Legacy CryptoJS AES (pre-migration ciphertext). Upgraded to GCM on next write.
  const bytes = CryptoJS.AES.decrypt(encryptedText, ENCRYPTION_KEY);
  const decoded = bytes.toString(CryptoJS.enc.Utf8);
  if (!decoded) {
    throw new Error('Failed to decrypt legacy ciphertext');
  }
  return decoded;
}