const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {startTestServer,stopTestServer,resetDatabase,createUserClient,apiFetch,workerFetch} = require('./helpers');
const Job = require('../src/models/Job');
const Deployment = require('../src/models/Deployment');
const jobs = require('../src/services/jobService');
const service = require('../src/services/deploymentService');
let user;
before(async()=>{await startTestServer(); await resetDatabase();user=await createUserClient();});
after(stopTestServer);
async function fixture(name,type='react'){
  const r=await apiFetch('/api/projects',{method:'POST',cookies:user.cookies,
    body:{name,type,repoUrl:'https://github.com/example/app'}});
  assert.equal(r.status,201);
  return r.body.project.id;
}
async function deploy(projectId){return service.createDeployment({projectId,userId:user.user.id});}
const claim = id => workerFetch('/api/worker/v1/jobs/pending',{workerId:id});
test('disabled components and secret frontend values are excluded from job payloads',async()=>{
  const id=await fixture('Disabled backend');
  for(const [name,scope,isSecret] of [['PRIVATE','backend',true],['NONPUBLIC','both',true],['VITE_TITLE','frontend',false]]){
    const res=await apiFetch('/api/projects/'+id+'/env',{method:'POST',cookies:user.cookies,body:{name,scope,isSecret,value:'fixture'}});
    assert.equal(res.status,201);
  }
  const d=await deploy(id);
  assert.ok(d.jobId);
  assert.equal((await claim('first')).body.payload.env.map(e=>e.name).join(','),'VITE_TITLE');
});
test('lease id, owner and expiry are required for worker mutations',async()=>{
  const d=await deploy(await fixture('Lease owner'));
  const claim1=(await claim('one')).body;
  assert.equal(String(d.jobId),claim1.payload.jobId);
  const path='/api/worker/v1/jobs/'+d.jobId+'/lease';
  for(const opts of [{workerId:'one',leaseId:'wrong'},{workerId:'two',leaseId:claim1.job.leaseId}]){
    assert.equal((await workerFetch(path,{...opts,method:'POST'})).status,403);
  }
  assert.equal((await workerFetch(path,{workerId:'one',method:'POST'})).status,200);
  await Job.updateOne({_id:d.jobId},{$set:{leaseExpiresAt:new Date(0)}});
  assert.equal((await workerFetch(path,{workerId:'one',method:'POST'})).status,403);
  await service.requeueExpiredJobsOnce();
  assert.equal((await Job.findById(d.jobId)).status,'pending');
  await Job.updateOne({_id:d.jobId},{$set:{nextRunAt:new Date(0)}});
  const claim2=(await claim('one')).body;
  assert.notEqual(claim1.job.leaseId,claim2.job.leaseId);
  assert.equal((await workerFetch(path,{workerId:'one',leaseId:claim1.job.leaseId,method:'POST'})).status,403);
});
test('only one parallel claim, active expired builds fail safely',async()=>{
  const d=await deploy(await fixture('Unique claim'));
  const results=await Promise.all([claim('left'),claim('right')]);
  const owners=results.filter(r=>r.body.job);
  assert.equal(owners.length,1);
  const workerId=owners[0].workerId;
  const status=await workerFetch('/api/worker/v1/jobs/'+d.jobId+'/status',{method:'POST',workerId,body:{status:'building'}});
  assert.equal(status.status,200);
  await Job.updateOne({_id:d.jobId},{$set:{leaseExpiresAt:new Date(0)}});
  await service.requeueExpiredJobsOnce();
  assert.equal((await Deployment.findById(d._id)).status,'failed');
  assert.equal(await jobs.claimNextJob('other','docker'),null);
});
test('password change revokes the earlier session',async()=>{
  const client=await createUserClient();
  const changed=await apiFetch('/api/auth/password',{method:'POST',cookies:client.cookies,
    body:{currentPassword:client.password,newPassword:require('node:crypto').randomUUID()+'Aa1'}});
  assert.equal(changed.status,200);
  assert.equal((await apiFetch('/api/auth/me',{cookies:client.cookies})).status,401);
  assert.equal((await apiFetch('/api/auth/me',{cookies:changed.cookies})).status,200);
});
