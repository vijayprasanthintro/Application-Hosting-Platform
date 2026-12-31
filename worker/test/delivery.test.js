const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'), path=require('node:path'),os=require('node:os');
const {cloneRepository}=require('../src/services/gitSource');
const {createLogPump}=require('../src/jobs/logPump');
const {processJob}=require('../src/jobs');
const Runner=require('../src/runner');
test('clone only forwards git credentials to the checkout, never argv, metadata or error text',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'visabel-git-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const token='fixture-internal-only',sent=[];
  const opts={token,repoUrl:'https://github.com/example/demo',branch:'main',destDir:path.join(root,'repo'),
    run:async(cmd,args,o)=>{sent.push({cmd,args,o});return {stdout:'a'.repeat(40)+'\nsubject\nauthor'};}};
  const result=await cloneRepository(opts);
  assert.equal(result.commit.message,'subject');
  assert.ok(sent[0].o.env.GIT_CONFIG_VALUE_3.startsWith('Authorization: Basic '));
  assert.ok(!sent[1].o.env.GIT_CONFIG_VALUE_3);
  assert.ok(sent.every(s=>s.cmd==='git' && !s.args.join('').includes(token) && !s.args.join('').includes('Authorization')));
  await assert.rejects(cloneRepository(opts),/EEXIST/);
  await assert.rejects(cloneRepository({...opts,repoUrl:'https://example.org/app'}),/github/);
  await assert.rejects(cloneRepository({...opts,destDir:path.join(root,'bad'),run:async()=>{throw Error('Authentication failed '+token);}}),
    e=>e.phase==='clone' && !e.message.includes(token));
});
test('close awaits the in-flight batch, retries the same id and drains the remainder',async()=>{
  const ids=[],seen=[];
  const pump=createLogPump({appendLogs:async(_,lines,id)=>{
    ids.push(id);
    if(ids.length===1)throw Error('ack lost');
    seen.push(...lines);
    return {stored:lines.length};
  }},'job',{backoff:1});
  for(let i=0;i<310;i++)pump.push('stdout',i);
  await pump.close();
  assert.equal(ids[0],ids[1]);
  assert.equal(seen.length,310);
  assert.equal(seen[309].line,'309');
});
test('incomplete delivery, failed polls and backoff are observable',async()=>{
  const pump=createLogPump({appendLogs:async()=>({stored:0})},'job',{backoff:1});
  pump.push('system','test');
  await assert.rejects(pump.close(),/delivery/);
  const r=new Runner({client:{claimJob:async()=>{throw Error();}},logger:{warn(){}}});
  await r.tick();
  assert.equal(r.backoff(),5000);
  r.client.claimJob=async()=>null;await r.tick();assert.equal(r.backoff(),2500);
});
test('lease loss aborts lifecycle commands without finalizing a stale job',async()=>{
  const type='restart';
  let sent=false;
  const client={renewLease:async()=>{throw Error('disconnected');},jobState:async()=>({cancelRequested:false}),
    appendLogs:async()=>({stored:1}),reportStatus:async()=>{sent=true;}};
  const executor={restart:({signal})=>require('timers/promises').setTimeout(800,null,{signal})};
  await assert.rejects(processJob({client,executor,job:{type},payload:{type,jobId:'1'},renewMs:10}),/lease lost/);
  assert.equal(sent,false);
});
test('a transient completion failure never generates a failed deployment status',async()=>{
  let calls=0;const sent=[];
  const client={jobState:async()=>({cancelRequested:false}),reportStatus:async(_,b)=>sent.push(b.status),
    completeJob:async()=>{if(++calls===1)throw Error('timeout');}};
  await processJob({client,executor:{stop:async()=>({})},job:{type:'stop'},payload:{type:'stop',jobId:'1'}});
  assert.deepEqual(sent,['stopped']);assert.equal(calls,2);
});

test('tunnel parser rejects lookalikes and never accepts a numeric PID for shutdown',()=>{
  const {parseTrycloudflareUrl,stopTunnel}=require('../src/services/tunnel');
  assert.equal(parseTrycloudflareUrl('| https://demo.trycloudflare.com |'),'https://demo.trycloudflare.com');
  assert.equal(parseTrycloudflareUrl('https://demo.trycloudflare.com.example.test'),null);
  assert.equal(stopTunnel(0),false);
});
test('observer exceptions cannot crash the controller',async()=>{
  const out=await require('../src/services/process').runProcess(process.execPath,['-e','console.log(42)'],{onStdout(){throw Error('observer');}});
  assert.equal(out.stdout.trim(),'42');
});
