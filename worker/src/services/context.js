'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const storage = require('./storage');

function safePath(rel='.') {
  if(!rel || rel==='.')return '.';
  if(!/^[a-zA-Z0-9_. -][a-zA-Z0-9_. /-]*$/.test(rel) ||
      rel.split('/').some(part=>['','..','.git'].includes(part))) throw Error('Invalid component directory.');
  return path.posix.normalize(rel);
}
function componentPlan(repo, component, workspace, kind) {
  const root=safePath(component.rootDir);
  const work=safePath(workspace || root);
  const at=dir=>path.join(repo,dir,'package.json');
  if(!fs.statSync(path.join(repo,root)).isDirectory()) throw Error('Component directory missing.');
  if(component.installCommand && !fs.existsSync(at(work))) throw Error('Missing package.json in '+work);
  if((component.buildCommand || component.startCommand) && !fs.existsSync(at(root))) throw Error('Missing package.json in '+root);
  const output=safePath(component.outputDir || '.');
  if(kind==='frontend' && output==='.' && (component.buildCommand || component.installCommand))
    throw Error('A built frontend requires an explicit artifact directory.');
  return {root,work,output};
}

async function prepareContext(repo,destination) {
  await fs.promises.mkdir(destination,{mode:0o700});
  let count=0, bytes=0;
  async function visit(source,target,depth) {
    if(depth>40) throw Error('Source tree too deep.');
    for(const entry of await fs.promises.readdir(source,{withFileTypes:true})) {
      const n=entry.name;
      if (/^(?:\.git|\.env(?:\..*)?|\.npmrc|\.netrc|\.ssh|\.dockerignore|Dockerfile.*|node_modules|\.aws|\.docker|\.gitmodules|.*\.(?:pem|pfx|key|crt|cert|p12))$/i.test(n)) continue;
      if (++count>50000 || entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) throw Error('Unsafe source tree.');
      const from=path.join(source,n),to=path.join(target,n);
      if(entry.isDirectory()) {
        await fs.promises.mkdir(to);
        await visit(from,to,depth+1);
      } else {
        bytes+=(await fs.promises.lstat(from)).size;
        if(bytes>512*1024*1024) throw Error('Build context size limit exceeded.');
        await fs.promises.copyFile(from,to,fs.constants.COPYFILE_EXCL);
      }
    }
  }
  await visit(repo,destination,0);
}

async function workspace(root,deploymentId) {
  if(!/^[a-f0-9]{24}$/.test(deploymentId))throw Error('Invalid deployment identity.');
  const parent=await fs.promises.realpath(root);
  const dir=await fs.promises.mkdtemp(path.join(parent,'job-'+deploymentId+'-'));
  const ident=await fs.promises.lstat(dir);
  const nonce=randomUUID();
  const file=path.join(dir,'.visabel-owner');
  await fs.promises.writeFile(file,nonce,{flag:'wx',mode:0o600});
  storage.markActive(dir);
  return {dir,async close(){
    const current=await fs.promises.lstat(dir);
    if(current.ino!==ident.ino || current.dev!==ident.dev || !current.isDirectory() ||
       path.dirname(dir)!==parent || await fs.promises.realpath(dir)!==dir ||
       await fs.promises.readFile(file,'utf8')!==nonce) throw Error('Workspace ownership changed.');
    await fs.promises.rm(dir,{recursive:true});
    storage.markInactive(dir);
  }};
}
module.exports={safePath,componentPlan,prepareContext,workspace};
