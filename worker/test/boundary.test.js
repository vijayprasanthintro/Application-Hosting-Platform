const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'), path=require('node:path'),os=require('node:os');
const {authenticate,validate}=require('../src/index');
const {verifyEngine}=require('../src/services/executionBoundary');
const docker=require('../src/adapters/docker');
const {cleanEnvironment}=require('../src/services/process');
const {workspace,safePath,prepareContext}=require('../src/services/context');
const owner=docker.identity({deploymentId:'a'.repeat(24),projectId:'b'.repeat(24)},'c'.repeat(16));

test('worker rejects invalid configuration and authenticates before engine access',async()=>{
  assert.throws(()=>validate({...require('../src/config'),serverUrl:'http://external.example',workerSecret:'a'.repeat(40)}));
  let touched=false;
  await assert.rejects(authenticate({heartbeat:async()=>{throw Error('Unauthorized');}},docker,()=>{touched=true;}));
  assert.equal(touched,false);
});
test('a dedicated identity, active review and sandbox features are required',()=>{
  const image='example@sha256:'+'d'.repeat(64);
  const policy={independentReview:'fixture',expires:'2030-01-01',nodeImage:image,nginxImage:image,daemonId:'isolated',
    purpose:'visabel-disposable',uid:1020,socket:'unix:///run/user/1020/visabel-test.sock',root:'/var/lib/visabel/workspaces/unit'};
  const info={OperatingSystem:'Linux',ID:'isolated',SecurityOptions:['rootless','seccomp'],CgroupVersion:'2'};
  assert.equal(verifyEngine(policy,info,0),policy);
  for(const variant of [{OperatingSystem:'Docker Desktop'},{ID:'other'},{SecurityOptions:['seccomp']},{CgroupVersion:'1'}])
    assert.throws(()=>verifyEngine(policy,{...info,...variant},0));
  for(const variant of [{expires:'invalid'},{nodeImage:'node:latest'},{socket:'unix:///var/run/docker.sock'},{independentReview:null}])
    assert.throws(()=>verifyEngine({...policy,...variant},info,0));
});
test('foreign runtime and partial IDs are refused before lifecycle operations',async()=>{
  const engine={run:async()=>({stdout:JSON.stringify({...owner.labels,'visabel.component':'backend'})})};
  await docker.assertOwned(engine,'container','e'.repeat(64),owner,'backend');
  await assert.rejects(docker.assertOwned(engine,'container','e'.repeat(64),owner,'frontend'));
  await assert.rejects(docker.assertOwned(engine,'container','name',owner));
  await assert.rejects(docker.assertOwned(engine,'container','e'.repeat(64),{labels:{'visabel.project':'other'}}));
});
test('controller, build and runtime environments have different allowlists',()=>{
  process.env.WORKER_SHARED_SECRET='must-never-leak';
  assert.equal(cleanEnvironment().WORKER_SHARED_SECRET,undefined);
  assert.throws(()=>cleanEnvironment({NODE_OPTIONS:'example'}));
  const entries=[{scope:'both',name:'VITE_URL',value:'fixture'},{scope:'backend',isSecret:true,name:'DB',value:'fixture-value'}];
  assert.equal(docker.buildEnv(entries,'backend').DB,undefined);
  const environment=docker.buildEnv(entries,'backend',{runtime:true});
  assert.equal(environment.DB,'fixture-value');
  assert.equal(docker.buildEnv(entries,'frontend').DB,undefined);
  assert.throws(()=>docker.buildEnv([{scope:'both',name:'DOCKER_HOST'}],'backend'));
  const runtime=docker.runtimeArgs({owner,kind:'backend',environment,component:{root:'.'},port:5001,image:'app',network:'private'});
  assert.ok(runtime.includes('--read-only') && !runtime.join(' ').includes('fixture-value'));
  const build=docker.builderArgs(owner,'backend',{root:'.',work:'.'},{buildCommand:'npm run build'}, {},'app','none');
  for(const args of [build,runtime]){
    for(const flag of ['--user','--memory','--pids-limit','--cpus','--cap-drop','--security-opt']) assert.ok(args.includes(flag));
    assert.doesNotMatch(args.join(' '),/docker\.sock|--privileged|--volume|--mount|--network host/);
  }
  assert.ok(build.indexOf('npm run build')>build.indexOf('app'));
});
test('workspace cleanup needs matching ownership and filters the source context',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'visabel-boundary-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const owned=await workspace(root,'a'.repeat(24));
  for(const name of ['.env','.npmrc','app.key','index.html'])await fs.writeFile(path.join(owned.dir,name),'test');
  const out=path.join(root,'context');
  await prepareContext(owned.dir,out);
  assert.deepEqual((await fs.readdir(out)).filter(f=>f!=='.visabel-owner'),['index.html']);
  const marker=path.join(owned.dir,'.visabel-owner'),nonce=await fs.readFile(marker);
  await fs.writeFile(marker,'changed');
  await assert.rejects(owned.close());
  await fs.writeFile(marker,nonce);
  await owned.close();
  await fs.stat(out);
  for(const rel of ['../app','/abs','a\\b','.git','x/../y','a;cmd'])assert.throws(()=>safePath(rel));
});
