const { test } = require('node:test');
const assert = require('node:assert/strict');
const { dockerBuild, componentLogger } = require('../src/adapters/docker');

// Regression: dockerBuild used to call onLog('stdout', line) while callers
// passed a componentLogger OBJECT ({system, stdout, stderr}) — the first Docker
// output chunk crashed the worker with "TypeError: onLog is not a function".

function fakeDockerRun(calls) {
  return async (cmd, args, opts) => {
    calls.push({ cmd, args });
    opts.onStdout('Step 1/3 : FROM nginx');
    opts.onStderr('warning: something');
    return { stdout: '', stderr: '', code: 0 };
  };
}

test('dockerBuild accepts a componentLogger object without crashing (exact regression)', async () => {
  const lines = [];
  const onLog = (stream, line) => lines.push({ stream, line });
  const calls = [];
  await dockerBuild('img:test', '/tmp/ctx', componentLogger(onLog, 'frontend'), fakeDockerRun(calls));
  assert.deepEqual(
    lines.filter((l) => l.line.includes('Step 1/3')),
    [{ stream: 'stdout', line: '[frontend] Step 1/3 : FROM nginx' }],
  );
  assert.deepEqual(
    lines.filter((l) => l.line.includes('warning')),
    [{ stream: 'stderr', line: '[frontend] warning: something' }],
  );
});

test('dockerBuild still accepts a raw (stream, line) function', async () => {
  const lines = [];
  const calls = [];
  await dockerBuild('img:test', '/tmp/ctx', (stream, line) => lines.push({ stream, line }), fakeDockerRun(calls));
  assert.ok(lines.some((l) => l.stream === 'stdout' && l.line === 'Step 1/3 : FROM nginx'));
  assert.ok(lines.some((l) => l.stream === 'stderr' && l.line === 'warning: something'));
});

test('dockerBuild tolerates a missing logger entirely', async () => {
  const calls = [];
  await dockerBuild('img:test', '/tmp/ctx', undefined, fakeDockerRun(calls));
  assert.equal(calls.length, 1);
});

test('a throwing log callback cannot break the docker build', async () => {
  const calls = [];
  const badLogger = componentLogger(() => { throw new Error('log sink exploded'); }, 'backend');
  await dockerBuild('img:test', '/tmp/ctx', badLogger, fakeDockerRun(calls));
  assert.equal(calls.length, 1);
});
