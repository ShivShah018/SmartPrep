import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../config.js';

const scrypt = promisify(crypto.scrypt);

const SCRYPT_KEYLEN = 64;
const TOKEN_VERSION = 1;

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function fromBase64url(input) {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scrypt(password, salt, SCRYPT_KEYLEN);
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string') return false;
  const [scheme, salt, hash] = storedHash.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;

  const derived = await scrypt(password, salt, SCRYPT_KEYLEN);
  const expected = Buffer.from(hash, 'hex');
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(expected, derived);
}

function getSigningSecret() {
  if (config.authSecret) return config.authSecret;
  // Development fallback: tokens survive a process restart only through this
  // module-level secret. Production refuses to start without AUTH_SECRET.
  if (!globalThis.__smartprepEphemeralAuthSecret) {
    globalThis.__smartprepEphemeralAuthSecret = crypto.randomBytes(48).toString('hex');
    console.warn('[SmartPrep Auth] AUTH_SECRET is not set. Using an ephemeral development secret; existing sessions will be invalid after restart.');
  }
  return globalThis.__smartprepEphemeralAuthSecret;
}

function signPayload(payloadSegment) {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(payloadSegment)
    .digest('base64url');
}

export function createAuthToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    v: TOKEN_VERSION,
    sub: user.id,
    email: user.email,
    iat: now,
    exp: now + config.authTokenTtlSeconds,
  };
  const payloadSegment = base64url(JSON.stringify(payload));
  return `${payloadSegment}.${signPayload(payloadSegment)}`;
}

export function verifyAuthToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [payloadSegment, signature] = token.split('.');
  if (!payloadSegment || !signature) return null;

  const expectedSignature = signPayload(payloadSegment);
  const provided = Buffer.from(signature);
  const expected = Buffer.from(expectedSignature);
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    return null;
  }

  try {
    const payload = JSON.parse(fromBase64url(payloadSegment));
    if (!payload || payload.v !== TOKEN_VERSION) return null;
    if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') return null;
    if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return { id: payload.sub, email: payload.email };
  } catch {
    return null;
  }
}
