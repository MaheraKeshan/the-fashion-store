import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { ProductServiceError } from '../services/product.service.js';

const ENVELOPE_VERSION = 'v1';
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

function parseHexKey(rawKey: string | undefined): Buffer | null {
  if (!rawKey || !/^[a-f\d]{64}$/i.test(rawKey)) {
    return null;
  }
  const key = Buffer.from(rawKey, 'hex');
  return key.length === 32 ? key : null;
}

function resolveActiveKey(): { version: string; key: Buffer } {
  const key = parseHexKey(env.ADMIN_INVITATION_ENCRYPTION_KEY);
  const version = env.ADMIN_INVITATION_ENCRYPTION_KEY_VERSION || 'v1';
  if (!key || !/^[a-zA-Z0-9_-]{1,16}$/.test(version)) {
    throw new ProductServiceError(
      'Administrator invitation delivery encryption is not configured.',
      503,
    );
  }
  return { version, key };
}

function resolveKeyRing(): Map<string, Buffer> {
  const ring = new Map<string, Buffer>();
  const activeKey = parseHexKey(env.ADMIN_INVITATION_ENCRYPTION_KEY);
  const activeVersion = env.ADMIN_INVITATION_ENCRYPTION_KEY_VERSION || 'v1';
  if (activeKey && /^[a-zA-Z0-9_-]{1,16}$/.test(activeVersion)) {
    ring.set(activeVersion, activeKey);
  }

  const previous = env.ADMIN_INVITATION_PREVIOUS_ENCRYPTION_KEYS;
  if (previous !== undefined) {
    const trimmedPrevious = previous.trim();
    if (!trimmedPrevious) {
      throw new ProductServiceError(
        'Administrator invitation previous encryption keys configuration is invalid.',
        503,
      );
    }

    for (const rawEntry of trimmedPrevious.split(',')) {
      const entry = rawEntry.trim();
      const separatorIndex = entry.indexOf(':');
      if (separatorIndex <= 0) {
        throw new ProductServiceError(
          'Administrator invitation previous encryption keys configuration is invalid.',
          503,
        );
      }

      const version = entry.slice(0, separatorIndex).trim();
      const hex = entry.slice(separatorIndex + 1).trim();
      const parsed = parseHexKey(hex);
      if (!parsed || !/^[a-zA-Z0-9_-]{1,16}$/.test(version) || ring.has(version)) {
        throw new ProductServiceError(
          'Administrator invitation previous encryption keys configuration is invalid.',
          503,
        );
      }

      ring.set(version, parsed);
    }
  }

  if (ring.size === 0) {
    throw new ProductServiceError(
      'Administrator invitation delivery encryption is not configured.',
      503,
    );
  }

  return ring;
}

function buildInvitationAad(invitationId: string, email: string, keyVersion?: string): Buffer {
  return Buffer.from(
    keyVersion
      ? `admin-invitation:${invitationId}:${email}:${keyVersion}`
      : `admin-invitation:${invitationId}:${email}`,
    'utf8',
  );
}

export function assertInvitationEncryptionConfigured() {
  resolveActiveKey();
  resolveKeyRing();
}

export function encryptInvitationToken(
  rawToken: string,
  invitationId: string,
  email: string,
): string {
  const { version, key } = resolveActiveKey();
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(buildInvitationAad(invitationId, email, version));
  const ciphertext = Buffer.concat([cipher.update(rawToken, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENVELOPE_VERSION}:${version}:${iv.toString('hex')}:${authTag.toString('hex')}:${ciphertext.toString('hex')}`;
}

export function decryptInvitationToken(
  encryptedPayload: string,
  invitationId: string,
  email: string,
): string {
  const ring = resolveKeyRing();
  const parts = encryptedPayload.split(':');

  let keyVersion: string;
  let ivHex: string;
  let authTagHex: string;
  let ciphertextHex: string;
  let aad: Buffer;

  if (parts.length === 5 && parts[0] === ENVELOPE_VERSION) {
    [, keyVersion, ivHex, authTagHex, ciphertextHex] = parts;
    aad = buildInvitationAad(invitationId, email, keyVersion);
  } else if (parts.length === 4 && parts[0] === ENVELOPE_VERSION) {
    // Legacy v1 envelope without explicit key version
    keyVersion = 'v1';
    [, ivHex, authTagHex, ciphertextHex] = parts;
    aad = buildInvitationAad(invitationId, email);
  } else {
    throw new ProductServiceError('Stored invitation delivery payload is invalid.', 500);
  }

  const key = ring.get(keyVersion);
  if (!key) {
    throw new ProductServiceError('Required invitation decryption key is unavailable.', 500);
  }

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
  decipher.setAAD(aad);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}
