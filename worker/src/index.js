const os = require('os');
const config = require('./config');
const ApiClient = require('./apiClient');
const Runner = require('./runner');
const simulator = require('./adapters/simulator');
const docker = require('./adapters/docker');

function selectExecutor() {
  if (config.executor === 'docker') return docker;
  return simulator;
}

function validate(c) {
  const url=new URL(c.serverUrl);
  if(!['simulator','docker'].includes(c.executor) || !['none','cloudflare'].includes(c.tunnel) ||
    !/^[a-zA-Z0-9_.-]{1,80}$/.test(c.workerId) || c.workerSecret.length<32 ||
    ![c.pollIntervalMs,c.heartbeatIntervalMs].every(n=>Number.isInteger(n)&&n>=500&&n<=30000) ||
    url.origin!==c.serverUrl || (url.protocol!=='https:' && !(url.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))))
    throw Error('Invalid worker configuration. Require HTTPS or loopback, worker identity and a shared secret.');
}
async function authenticate(client,executor,open) {
  await client.heartbeat({executor:executor.name,version:config.version,host:os.hostname(),capabilities:['deploy','stop','restart'],activeJobs:0});
  if(executor.name==='docker') await open();
}

async function main() {
  validate(config);
  const executor = selectExecutor();
  const client = new ApiClient({
    serverUrl: config.serverUrl,
    workerSecret: config.workerSecret,
    workerId: config.workerId,
  });

  console.log(`[worker] VISABEL worker ${config.workerId} (v${config.version}) starting on ${os.hostname()}`);
  console.log(`[worker] API server: ${config.serverUrl}`);
  console.log(`[worker] Executor: ${executor.name}${executor.name === 'simulator' ? ' — deployments are SIMULATED and labelled as such' : ''}`);
  await authenticate(client,executor,require('./services/executionBoundary').openEngine);
  const runner = new Runner({
    client,
    executor,
    heartbeatIntervalMs:config.heartbeatIntervalMs,
    pollIntervalMs: config.pollIntervalMs,
    version: config.version,
    getStorage: typeof executor.getStorageInfo === 'function' ? () => executor.getStorageInfo() : null,
  });
  runner.version = config.version;
  runner.start();

  const shutdown = () => { console.log('[worker] shutting down.'); runner.stop(); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports={authenticate,validate};
if (require.main===module) main().catch((err) => {
  console.error('[worker] Startup failed. Verify settings, API authentication and the execution policy.',err.status || err.code || '');
  process.exit(1);
});
