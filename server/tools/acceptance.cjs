'use strict';
// Started only by the disposable database owner in test-api.cjs.
const {once}=require('node:events');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const {randomBytes}=require('node:crypto');
const config=require('../src/config/env');
const {connectDB,disconnectDB}=require('../src/config/db');
const createApp=require('../src/app');
const ApiClient=require('../../worker/src/apiClient');
const Runner=require('../../worker/src/runner');
const simulator=require('../../worker/src/adapters/simulator');
const {authenticate}=require('../../worker/src/index');
const {processJob}=require('../../worker/src/jobs');
const mode=process.argv[2];

async function run(){
  if(!config.isTest || config.deployMode!=='simulator'|| !['--smoke','--uat','--review'].includes(mode))throw Error('Fixture only.');
  const smoke=mode==='--smoke';
  let app,vite,runner,sweep;
  try {
    await connectDB();
    await Promise.all([require('../src/models/Deployment').init(),require('../src/models/DeploymentLog').init()]);
    app=createApp().listen(mode==='--uat'?5050:0,'127.0.0.1');
    await once(app,'listening');
    const origin='http://127.0.0.1:'+app.address().port;
    const {acceptanceServer}=await import('../../client/tools/acceptance.mjs');
    vite=await acceptanceServer(mode==='--uat'?5173:0,origin);
    const ui='http://127.0.0.1:'+vite.httpServer.address().port;
    const client=new ApiClient({serverUrl:origin,workerSecret:config.workerSecret,workerId:'acceptance-simulator'});
    await authenticate(client,simulator);
    sweep=setInterval(()=>require('../src/services/deploymentService').requeueExpiredJobsOnce().catch(()=>{}),15000);
    if(smoke){
      await smokeTest(ui,client);
      console.log('PASS dashboard, proxy, readiness, registration, session, project, job lease, logs, failed attempt, recovery, stop, restart and logout');
    } else {
      runner=new Runner({client,executor:simulator,pollIntervalMs:1000});
      runner.start();
      console.log('VISABEL acceptance session at '+ui+' with a temporary database. Use fictional data only. Ctrl+C ends the session.');
      if(mode==='--review')await delay(180000);
      else await new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);});
    }
  } finally {
    clearInterval(sweep);
    runner?.stop();
    await vite?.close();
    if(app?.listening){app.closeAllConnections();await new Promise(resolve=>app.close(resolve));}
    await disconnectDB();
  }
}
async function smokeTest(ui,client){
  const jar=new Map();
  const api=async(path,body,expected=200)=>{
    const res=await fetch(ui+'/api/'+path,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(9000),
      headers:{'Content-Type':'application/json',Origin:ui,'X-CSRF-Token':jar.get('visabel_csrf') || '',
        Cookie:Array.from(jar.entries(),pair=>pair.join('=')).join('; ')},body:body?JSON.stringify(body):undefined});
    assert.equal(res.status,expected,path+' returned '+res.status);
    for(const cookie of res.headers.getSetCookie()){
      const [name,val]=cookie.split(';')[0].split('=');
      jar.set(name,val);
    }
    return res.status===204?null:res.json();
  };
  assert.match(await (await fetch(ui+'/dashboard')).text(),/src\/main.jsx/);
  assert.equal((await fetch(ui+'/src/main.jsx')).status,200);
  assert.equal((await api('health')).ok,true);
  await api('auth/csrf');
  const email='smoke@example.test',password=randomBytes(18).toString('hex')+'Aa1';
  await api('auth/register',{name:'Fixture User',email,password},201);
  assert.equal((await api('auth/me')).user.email,email);
  const {project}=await api('projects',{type:'mern',name:'Smoke app',repoUrl:'https://github.com/example/fixture',
    frontend:{rootDir:'client'},backend:{rootDir:'server'}},201);
  const {deployment:first}=await api('deployments',{projectId:project.id},201);
  const execute=async(executor=simulator)=>{
    const claim=await client.claimJob();
    assert.ok(claim.job?.leaseId);
    assert.equal(claim.payload.source?.githubToken || null,null);
    return processJob({client,executor,...claim});
  };
  const fail=await execute({...simulator,deploy:async({onLog})=>{
    onLog('stderr','[SIMULATED] API proxy verification failed at src/main.js:37:2');
    throw Object.assign(Error('API proxy verification failed'),{phase:'healthcheck'});
  }});
  assert.equal(fail.ok,false);
  const parent='deployments/'+first.id;
  const {deployment:failed}=await api(parent);
  assert.equal(failed.status,'failed');assert.equal(failed.rootCauseAnalysis.line,37);
  const {deployment:retry}=await api(parent+'/recover',{action:'retry-current-config',confirm:true},201);
  const child='deployments/'+retry.id;
  const success=await execute();
  assert.ok(success.ok && !success.logsIncomplete);
  const ready=(await api(child)).deployment;
  assert.ok(ready.simulated && ready.status==='ready' && ready.url===null && !ready.healthCheck);
  assert.equal((await api(parent)).deployment.error.message,failed.error.message);
  assert.equal((await api(parent)).recovery.id,retry.id);
  assert.ok((await api(child+'/logs')).lines.length>5);
  for(const [action,status] of [['stop','stopped'],['restart','ready']]){
    await api(child+'/'+action,{});
    assert.ok((await execute()).ok);
    assert.equal((await api(child)).deployment.status,status);
  }
  await api('auth/logout',{});
  await api('auth/me',undefined,401);
  await delay(5);
}
run().catch(err=>{
  console.error('Acceptance check failed',err.code || err.name,err.name==='AssertionError'?String(err.message).slice(0,160):'',
    err.stack?.split('\n').find(x=>x.includes('acceptance.cjs:'))?.trim());
  process.exitCode=1;
});
