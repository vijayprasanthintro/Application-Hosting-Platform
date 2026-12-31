const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runProcess } = require('../src/services/process');

test('process errors omit command arguments and redact credentials in output', async () => {
  const basicCredential = Buffer.from('x-access-token:super-secret-token').toString('base64');
  const githubToken = `ghp_${'a'.repeat(30)}`;
  const script = `
    console.error('AUTHORIZATION: basic ${basicCredential}');
    console.error('${githubToken}');
    process.exit(3);
  `;

  await assert.rejects(
    runProcess(process.execPath, ['-e', script, 'AUTHORIZATION: basic argument-secret'], { timeoutMs: 10000 }),
    (err) => {
      const message = err.message;
      assert.match(message, / exited with code 3/);
      assert.ok(!message.includes(basicCredential), 'Basic authorization credential must be redacted');
      assert.ok(!message.includes(githubToken), 'GitHub token must be redacted');
      assert.ok(!message.includes('argument-secret'), 'Command arguments must not be included in errors');
      assert.ok(!message.includes('-e'), 'Command arguments must not be included in errors');
      assert.match(message, /AUTHORIZATION: basic \[REDACTED\]/i);
      assert.match(message, /REDACTED_GITHUB_TOKEN/i);
      return true;
    }
  );
});

test('streamed output cannot contain token-like credentials', async () => {
  const basicCredential = Buffer.from('x-access-token:super-secret-token').toString('base64');
  const lines = [];
  await runProcess(process.execPath, ['-e', `console.log('AUTHORIZATION: basic ${basicCredential}')`], {
    timeoutMs: 10000,
    onStdout: (line) => lines.push(line),
  });
  assert.ok(!lines.join('\n').includes(basicCredential));
  assert.ok(!lines.join('\n').includes('super-secret-token'));
});
