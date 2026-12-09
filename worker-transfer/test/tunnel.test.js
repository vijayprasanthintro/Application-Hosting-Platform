const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseTrycloudflareUrl } = require('../src/services/tunnel');

test('parses the assigned trycloudflare URL from cloudflared output', () => {
  const line = '2026-01-01T00:00:00Z INF |  https://random-words-123.trycloudflare.com                        |';
  assert.equal(parseTrycloudflareUrl(line), 'https://random-words-123.trycloudflare.com');
});

test('returns null when no tunnel URL is present', () => {
  assert.equal(parseTrycloudflareUrl('cloudflared failed to start'), null);
  assert.equal(parseTrycloudflareUrl(''), null);
  assert.equal(parseTrycloudflareUrl(null), null);
});
