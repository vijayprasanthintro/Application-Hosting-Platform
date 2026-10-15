const crypto = require('crypto');
const config = require('../config/env');

const ALGO = 'aes-256-gcm';
const VERSION = 'v1';

function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, config.encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VERSION}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decrypt(payload) {
  if (typeof payload !== 'string') throw new Error('Cipher payload must be a string.');
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('Unsupported cipher payload.');
  const [, ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(ALGO, config.encryptionKey, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

function tryDecrypt(payload) {
  try { return decrypt(payload); } catch { return null; }
}

function maskSecret(value) {
  const text = String(value || '');
  if (!text) return '••••••••';
  if (text.length <= 6) return '••••••••';
  return `${text.slice(0, 2)}••••••${text.slice(-2)}`;
}

module.exports = { encrypt, decrypt, tryDecrypt, maskSecret };
