const { test } = require('node:test');
const assert = require('node:assert/strict');
const { redactLine } = require('../src/services/redaction');

test('AUTHORIZATION Basic/Bearer credentials are redacted without leaking scheme tokens', () => {
  const basicCredential = Buffer.from('x-access-token:super-secret').toString('base64');
  const inputs = [
    `AUTHORIZATION: basic ${basicCredential}`,
    `AUTHORIZATION=basic ${basicCredential}`,
    `Authorization: Bearer ${basicCredential}`,
    `AUTHORIZATION: Bearer eyJhbGciOiJIUzI1NiJ9.payload.signature`,
  ];
  for (const input of inputs) {
    const output = redactLine(input);
    assert.ok(!output.includes(basicCredential), output);
    assert.ok(!output.includes('eyJhbGciOiJIUzI1NiJ9.payload.signature'), output);
    assert.ok(!output.includes('x-access-token:super-secret'), output);
    assert.match(output, /REDACTED/i);
  }
});
