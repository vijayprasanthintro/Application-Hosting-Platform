'use strict';
// Own a unique MongoDB subprocess. No URI, secret, dbPath or service name comes from application configuration.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const crypto = require('node:crypto');
const windows = process.platform === 'win32';
const cwd = path.resolve(__dirname, '..');
const clean = Object.fromEntries(['PATH','SystemRoot','WINDIR','TEMP','TMP','HOME','USERPROFILE','ComSpec','PATHEXT']
  .filter(key => process.env[key]).map(key => [key, process.env[key]]));
const binary = process.env.VISABEL_TEST_MONGOD || (windows && fs.existsSync('C:/Program Files/MongoDB/Server/8.2/bin/mongod.exe')
  ? 'C:/Program Files/MongoDB/Server/8.2/bin/mongod.exe' : 'mongod');

async function main() {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(r => probe.close(r));
  if (port === 27017) throw Error('Reserved port');
  const root = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(root,'visabel-fixture-'));
  const db = spawn(binary, ['--dbpath',dir,'--bind_ip','127.0.0.1','--port',String(port),...(windows ? [] : ['--nounixsocket']),
    '--wiredTigerCacheSizeGB','0.25'], { windowsHide:true, env:clean, stdio:['ignore','pipe','pipe'] });
  const closed = new Promise(resolve => db.once('close', resolve));
  let runner;
  const finish = () => { runner?.kill(); if (db.pid && db.exitCode === null) db.kill(); };
  process.once('SIGINT',finish);
  process.once('SIGTERM',finish);
  try {
    await new Promise((resolve,reject) => {
      const timer = setTimeout(() => reject(Error('Disposable MongoDB timed out')),30000);
      const fail = e => { clearTimeout(timer); reject(e); };
      db.once('error', () => fail(Error('Disposable mongod unavailable')));
      db.once('close', code => fail(Error('Fixture exited ' + code)));
      let logs = '';
      db.stderr.on('data',b=>console.error('Fixture error: '+String(b).slice(0,140)));
      db.stdout.on('data', b => {
        logs = (logs + b).slice(-16000);
        if (/Waiting for connections/i.test(logs)) {clearTimeout(timer);resolve();}
      });
    });
    const env = { ...clean, NODE_ENV:'test', VISABEL_DEPLOY_MODE:'docker', WORKER_SHARED_SECRET:crypto.randomBytes(32).toString('hex'), VISABEL_TEST_DB:'visabel_test_' + crypto.randomBytes(12).toString('hex'),
      VISABEL_TEST_PID:String(db.pid), VISABEL_TEST_PORT:String(port) };
    const mode=process.argv[2];
    const fixture=['--smoke','--uat','--review'].includes(mode);
    if(fixture)Object.assign(env,{VISABEL_DEPLOY_MODE:'simulator',WORKER_EXECUTOR:'simulator',SIMULATOR_STEP_MS:mode==='--smoke'?'5':'150'});
    runner = spawn(process.execPath,fixture?['tools/acceptance.cjs',mode]:['--test','--test-reporter=tap','--test-concurrency=1','test/**/*.test.js'],
      {cwd,env,stdio:'inherit',windowsHide:true});
    process.exitCode = (await once(runner,'exit'))[0] ?? 1;
  } finally {
    finish();
    await closed;
    if (path.dirname(dir) === root && path.basename(dir).startsWith('visabel-fixture-') && fs.realpathSync(dir) === dir) {
      fs.rmSync(dir, {recursive:true,maxRetries:5,retryDelay:150});
    }
  }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
