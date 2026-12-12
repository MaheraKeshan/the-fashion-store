import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { ProductServiceError } from '../services/product.service.js';

const ENVELOPE_VERSION = 'v1';
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

function resolveInvitationEncryptionKey(): Buffer {
  const rawKey = env.ADMIN_INVITATION_ENCRYPTION_KEY;
  if (!rawKey || !/^[a-f\d]{64}$/i.test(rawKey)) {
    throw new ProductServiceError(
      'Administrator invitation delivery encryption is not configured.',
      503,
    );
  }
  const key = Buffer.from(rawKey, 'hex');
  if (key.length !== 32) {
    throw new ProductServiceError(
      'Administrator invitation delivery encryption is not configured.',
      503,
    );
  }
  return key;
}

function buildInvitationAad(invitationId: string, email: string): Buffer {
  return Buffer.from(`admin-invitation:${invitationId}:${email}`, 'utf8');
}

export function assertInvitationEncryptionConfigured() {
  resolveInvitationEncryptionKey();
}

export function encryptInvitationToken(
  rawToken: string,
  invitationId: string,
  email: string,
): string {
  const key = resolveInvitationEncryptionKey();
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(buildInvitationAad(invitationId, email));
  const ciphertext = Buffer.concat([cipher.update(rawToken, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENVELOPE_VERSION}:${iv.toString('hex')}:${authTag.toString('hex')}:${ciphertext.toString('hex')}`;
}

export function decryptInvitationToken(
  encryptedPayload: string,
  invitationId: string,
  email: string,
): string {
  const key = resolveInvitationEncryptionKey();
  const parts = encryptedPayload.split(':');
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new ProductServiceError('Stored invitation delivery payload is invalid.', 500);
  }

  const [, ivHex, authTagHex, ciphertextHex] = parts;
  if (
    !/^[a-f\d]+$/i.test(ivHex) ||
    !/^[a-f\d]+$/i.test(authTagHex) ||
    !/^[a-f\d]+$/i.test(ciphertextHex)
  ) {
    throw new ProductServiceError('Stored invitation delivery payload is invalid.', 500);
  }

  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const ciphertext = Buffer.from(ciphertextHex, 'hex');
  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new ProductServiceError('Stored invitation delivery payload is invalid.', 500);
  }

  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(buildInvitationAad(invitationId, email));
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}
