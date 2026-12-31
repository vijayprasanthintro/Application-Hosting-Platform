'use strict';
// Only the controller may speak to an operator-attested, independent rootless engine.
// A worker environment variable alone cannot enable execution.
const fs = require('node:fs');
const path = require('node:path');
const {runProcess} = require('./process');

function verifyEngine(policy, info, now=Date.now()) {
  const pinned = v => /^[a-z0-9./_-]+(?::[a-z0-9._-]+)?@sha256:[a-f0-9]{64}$/.test(v || '');
  if (policy?.purpose !== 'visabel-disposable' || typeof policy.independentReview!=='string' || !policy.independentReview.trim() ||
      !Number.isFinite(Date.parse(policy.expires)) || Date.parse(policy.expires) <= now ||
      !policy.daemonId || policy.daemonId !== info?.ID || /desktop/i.test(info.OperatingSystem+' '+info.Name) ||
      !info.SecurityOptions?.some(v=>v.includes('rootless')) || !info.SecurityOptions?.some(v=>v.includes('seccomp')) ||
      info.CgroupVersion !== '2' || !pinned(policy.nodeImage) || !pinned(policy.nginxImage) ||
      !/^unix:\/\/\/run\/user\/[1-9]\d*\/visabel-[a-z0-9-]+\.sock$/.test(policy.socket || '') ||
      !Number.isSafeInteger(policy.uid) || policy.uid<=0 ||
      !/^\/var\/lib\/visabel\/workspaces\/[a-z0-9-]+$/.test(policy.root || '')) {
    throw Error('Execution disabled: independent disposable engine and image policy required.');
  }
  return policy;
}
async function openEngine() {
  if (process.platform!=='linux' || !process.getuid?.()) throw Error('Execution disabled: dedicated non-root Linux worker required.');
  const file='/etc/visabel/disposable-engine.json';
  for(const name of [path.dirname(file),file]) {
    const stat=fs.lstatSync(name);
    if (stat.uid!==0 || stat.isSymbolicLink() || (stat.mode & 0o022) || fs.realpathSync(name)!==name)
      throw Error('Unsafe execution policy ownership.');
  }
  const policy=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!/^unix:\/\/\/run\/user\/[1-9]\d*\/visabel-[a-z0-9-]+\.sock$/.test(policy.socket) ||
      policy.uid!==process.getuid()) throw Error('Unapproved engine.');
  if(!policy.socket.startsWith('unix:///run/user/'+policy.uid+'/'))throw Error('Unexpected engine user.');
  const socket=policy.socket.slice(7);
  const stat=fs.lstatSync(socket);
  if(!stat.isSocket() || fs.realpathSync(socket)!==socket || stat.uid!==policy.uid) throw Error('Unsafe engine socket.');
  const env={DOCKER_HOST:policy.socket,DOCKER_CONFIG:'/etc/visabel/docker-client'};
  const call=(args,options={})=>runProcess('/usr/bin/docker',args,{...options,env});
  const verify=async()=>{
    const again=fs.lstatSync(socket);
    if(again.ino!==stat.ino || again.dev!==stat.dev) throw Error('Engine identity changed.');
    const response=await call(['info','--format','{{json .}}'],{timeoutMs:10000});
    verifyEngine(policy,JSON.parse(response.stdout));
  };
  await verify();
  const root=fs.lstatSync(policy.root);
  if(!root.isDirectory() || root.uid!==policy.uid || (root.mode & 0o077) || fs.realpathSync(policy.root)!==policy.root)
    throw Error('Workspace must be a private, pre-provisioned directory.');
  return {policy,run:async(args,opts)=>{await verify();return call(args,opts);}};
}
module.exports={openEngine,verifyEngine};
