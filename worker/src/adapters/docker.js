const fs=require('node:fs');
const path=require('node:path');
const config=require('../config');
const storage=require('../services/storage');
const {cloneRepository}=require('../services/gitSource');
const FRONTEND_API_ENV_VARS = ['VITE_API_URL', 'REACT_APP_API_URL', 'NEXT_PUBLIC_API_URL', 'API_URL'];

function withFrontendApiEnv(envMap) {
  const env = { ...(envMap || {}) };
  for (const name of FRONTEND_API_ENV_VARS) {
    if (env[name] === undefined || env[name] === '') env[name] = '/api';
  }
  return env;
}

// The platform owns the container port: PORT tells the app which port the
// health check and (in full-stack mode) the nginx upstream will use, and HOST
// keeps it reachable inside the container network. User-provided values win,
// but a conflicting PORT is logged so the mismatch is diagnosable.
function withBackendRuntimeEnv(envMap, port, onLog) {
  const env = { ...(envMap || {}) };
  if (env.PORT === undefined || env.PORT === '') env.PORT = String(port);
  else if (Number(env.PORT) !== Number(port)) {
    onLog && onLog('system', `[backend] WARNING: PORT=${env.PORT} differs from the configured backend port ${port}. The health check and API proxy use port ${port} — set the backend port to match or remove the PORT override.`);
  }
  if (env.HOST === undefined || env.HOST === '') env.HOST = '0.0.0.0';
  return env;
}

function withBuildDevDeps(command) {
  return String(command || '').split('||').map((part) => {
    const segment = part.trim();
    if (!/^npm\s+(ci|install|i)\b/.test(segment)) return segment;
    if (/--include=dev|--production\b|--omit=dev|--only=prod/.test(segment)) return segment;
    return `${segment} --include=dev`;
  }).join(' || ');
}

const { openEngine } = require('../services/executionBoundary');
const { componentPlan, prepareContext, workspace } = require('../services/context');
const { randomBytes } = require('node:crypto');
const { verifyRoutes, writeNginxConf, expose, stopTunnel } = require('../services/routes');

const sha=/^(?:sha256:)?[0-9a-f]{64}$/;
function identity(payload, generation) {
  const {deploymentId,projectId} = payload;
  if (![deploymentId,projectId].every(id=>/^[a-f0-9]{24}$/.test(id)) ||
    !/^[a-f0-9]{16}$/.test(generation)) throw Error('Invalid resource identity');
  const labels={'visabel.worker':config.workerId,'visabel.project':projectId,
    'visabel.deployment':deploymentId,'visabel.generation':generation};
  return {labels,base:'visabel-'+deploymentId+'-'+generation,
    args:Object.entries(labels).flatMap(([k,v])=>['--label',k+'='+v])};
}

async function assertOwned(engine,type,id,owner,component) {
  if(!['network','container','image'].includes(type) || !sha.test(id)) throw Error('Invalid resource ID.');
  const {stdout}=await engine.run([type,'inspect','--format',type==='network'?'{{json .Labels}}':'{{json .Config.Labels}}',id]);
  const labels=JSON.parse(stdout);
  if(!labels || !Object.entries(owner.labels).every(([k,v])=>labels[k]===v) ||
      (component && labels['visabel.component']!==component)) throw Error('Resource ownership mismatch.');
}

function limits(user='1000:1000') {
  return ['--user',user,'--cap-drop','ALL','--security-opt','no-new-privileges:true',
    '--cpus','1','--memory','512m','--memory-swap','512m','--pids-limit','192',
    '--init','--log-driver','local','--log-opt','max-size=5m','--log-opt','max-file=2',
    '--tmpfs','/tmp:rw,nosuid,nodev,noexec,size=64m,mode=1777'];
}

function buildEnv(entries,component,{runtime=false}={}) {
  const result=Object.create(null);
  for (const {name,scope,value,isSecret} of entries||[]) {
    if (scope!==component && scope!=='both') continue;
    if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(name) || /^(?:PATH|HOME|NODE_OPTIONS|LD_.*|DOCKER_.*|GIT_.*|VISABEL_.*|WORKER_.*)$/i.test(name))
      throw Error('Reserved or invalid project variable.');
    if(!runtime && isSecret) continue;
    if(component==='frontend' && (isSecret || !/^(?:VITE_|REACT_APP_|NEXT_PUBLIC_|VUE_APP_|API_URL$)/.test(name)))continue;
    result[name]=String(value);
  }
  return result;
}
function envArgs(env) {
  return Object.entries(env).flatMap(([key,value])=>['--env',key+'='+value]);
}
function builderArgs(owner,kind,plan,component,env,baseImage,network) {
  const install=withBuildDevDeps(component.installCommand || '');
  const build=component.buildCommand || '';
  // Only this container starts a command interpreter. All repository paths are positional arguments.
  const script='set -eu; cd "/app/$1"; if [ -n "$2" ]; then sh -ec "$2"; fi; cd "/app/$3"; if [ -n "$4" ]; then sh -ec "$4"; fi';
  return ['create','--pull=never',...owner.args,'--label','visabel.component='+kind,
    ...limits(),'--network',network,'--env','HOME=/tmp','--env','npm_config_cache=/tmp/npm',
    ...envArgs(env),'--entrypoint','/bin/sh',baseImage,'-ec',script,'build',plan.work,install,plan.root,build];
}
function runtimeArgs({owner,kind,image,network,port,component,environment}) {
  const fe=kind==='frontend';
  const args=['create','--pull=never','--name',owner.base+'-'+kind,...owner.args,'--label','visabel.component='+kind,
    ...limits(fe?'101:101':'1000:1000'),'--read-only','--restart','no','--network',network,
    '--network-alias',kind,'--publish','127.0.0.1::'+port];
  if(fe) {
    const mount=':rw,nosuid,nodev,noexec,size=32m,uid=101,gid=101,mode=0700';
    args.push('--tmpfs','/var/cache/nginx'+mount,'--tmpfs','/run'+mount,
      '--entrypoint','nginx',image,'-g','daemon off;');
  } else {
    if(Object.keys(environment).length) args.push('--env-file','/dev/stdin');
    args.push('--workdir','/app/'+component.root,'--entrypoint','/bin/sh',image,'-ec',component.startCommand || 'npm start');
  }
  return args;
}

async function buildImage({engine,owner,kind,component,plan,sourceImage,env,dir,backendPort,signal,log,track}) {
  const network=engine.policy.buildNetwork || 'none';
  if(network!=='none') {
    if(!/^visabel-build-[a-z0-9-]+$/.test(network))throw Error('Unapproved build network.');
    const {stdout}=await engine.run(['network','inspect','--format','{{.Internal}}',network]);
    if(stdout.trim()!=='true')throw Error('Build network must restrict internet access.');
  }
  const run=engine.run;
  const result=await run(builderArgs(owner,kind,plan,component,env,sourceImage,network),{signal});
  const id=result.stdout.trim();
  track('container',id,kind);
  await assertOwned(engine,'container',id,owner,kind);
  const opts={signal,onStdout:l=>log('stdout','['+kind+'] '+l),onStderr:l=>log('stderr','['+kind+'] '+l),timeoutMs:1200000};
  await run(['start','-a',id],opts);
  const exit=await run(['container','inspect','--format','{{.State.ExitCode}}',id],{signal});
  if(exit.stdout.trim()!=='0')throw Error(kind+' build failed.');
  const image=owner.base+'-'+kind+':build';
  const built=(await run(['commit',id,image],{signal})).stdout.trim();
  track('image',built,kind);
  if (kind==='backend') return built;
  const context=path.join(dir,'frontend');
  await fs.promises.mkdir(context);
  writeNginxConf(context,{spaFallback:component.spaFallback!==false,backendPort});
  if(plan.root==='.' && plan.output==='.' && backendPort) throw Error('Do not serve the full repository as static assets.');
  const output=path.posix.join('/app',plan.root,plan.output);
  const recipe=['FROM '+image+' AS assets','FROM '+engine.policy.nginxImage,
    'USER root','RUN rm -rf /usr/share/nginx/html/* /etc/nginx/conf.d/default.conf',
    'COPY nginx.conf /etc/nginx/conf.d/default.conf',
    'COPY --from=assets '+JSON.stringify([output+'/','/usr/share/nginx/html/']),
    'USER 101:101','EXPOSE 8080'];
  await fs.promises.writeFile(path.join(context,'Dockerfile'),recipe.join('\n')+'\n');
  return buildTrusted(engine,context,owner,'frontend',opts,track);
}

async function buildTrusted(engine,context,owner,role,options,track) {
  const tag=owner.base+'-'+role+':runtime';
  await engine.run(['build','--network=none','--pull=false',...owner.args,
    '--label','visabel.component='+role,'--tag',tag,context],options);
  const id=(await engine.run(['image','inspect','--format','{{.Id}}',tag])).stdout.trim();
  await assertOwned(engine,'image',id,owner,role);
  track('image',id,role);
  return id;
}

async function portOf(engine,id,port) {
  const mapping=(await engine.run(['port',id,port+'/tcp'])).stdout.trim();
  const match=/^127\.0\.0\.1:(\d{1,5})$/.exec(mapping);
  if(!match) throw Error('Expected a loopback-only port binding.');
  return Number(match[1]);
}
async function verifyAndPublish(engine,owner,components,settings,signal,onLog) {
  const fe=components.frontend,be=components.backend;
  for(const [kind,item] of Object.entries(components)) {
    await assertOwned(engine,'container',item.containerRef,owner,kind);
    item.hostPort=await portOf(engine,item.containerRef,item.port);
    item.localUrl='http://127.0.0.1:'+item.hostPort;
  }
  const health=await verifyRoutes({frontend:fe?.localUrl,backend:be?.localUrl,settings,signal});
  for(const [kind,item] of Object.entries(components)) {
    item.healthCheck=health[kind];
    item.status='ready';
  }
  const primary=fe || be;
  if(config.tunnel!=='none' && engine.policy.allowPublicTunnel!==true)throw Error('Publication has not been independently approved.');
  const publication=await expose(primary,settings,signal,onLog,!!fe,!!be);
  for(const item of Object.values(components)) Object.assign(item,publication);
  return {components,simulated:false,containerRef:primary.containerRef,url:publication.publicUrl,
    healthCheck:primary.healthCheck};
}
async function deploy({payload,onLog,onStatus,checkCancelled,signal}) {
  const engine=await openEngine();
  const generation=randomBytes(8).toString('hex');
  const owner=identity(payload,generation);
  const settings=payload.config;
  const kinds=['backend','frontend'].filter(k=>settings[k]?.enabled);
  if(!kinds.length)throw Error('No components enabled.');
  const root=engine.policy.root;
  await storage.ensureSpace({dir:root,requiredBytes:storage.estimateBuildSize(settings),minFreeBytes:1073741824,onLog});
  const ws=await workspace(root,payload.deploymentId);
  const resources=[];
  const track=(type,id,role)=>resources.push({type,id,role});
  const check=async()=>{
    signal?.throwIfAborted();
    if(await checkCancelled())throw Object.assign(Error('Deployment cancelled.'),{cancelled:true});
  };
  const components={};
  let success=false;
  try {
    await check();
    const repo=path.join(ws.dir,'repo');
    const {commit}=await cloneRepository({...payload.source,token:payload.source.githubToken,destDir:repo,onLog,signal});
    const context=path.join(ws.dir,'source');
    await fs.promises.mkdir(context);
    const source=path.join(context,'code');
    await prepareContext(repo,source);
    const recipe=['FROM '+engine.policy.nodeImage,'USER root','WORKDIR /app',
      'RUN chown 1000:1000 /app','COPY --chown=1000:1000 code/ /app/','USER 1000:1000'];
    await fs.promises.writeFile(path.join(context,'Dockerfile'),recipe.join('\n')+'\n');
    const sourceImage=await buildTrusted(engine,context,owner,'source',{signal},track);
    const backendPort=kinds.includes('backend')?Number(settings.backend.port):null;
    if(backendPort!==null && (!Number.isInteger(backendPort)||backendPort<1||backendPort>65535))throw Error('Invalid application port.');
    const runtime=buildEnv(payload.env,'backend',{runtime:true});
    if(backendPort && runtime.PORT && Number(runtime.PORT)!==backendPort) throw Error('Conflicting backend PORT.');
    const runtimeEnv=withBackendRuntimeEnv(runtime,backendPort);
    runtimeEnv.HOST='0.0.0.0';
    runtimeEnv.NODE_ENV='production';
    for(const kind of kinds) {
      await check();
      const component=settings[kind], plan=componentPlan(source,component,settings.workspaceRoot,kind);
      const vars=buildEnv(payload.env,kind);
      const env=kind==='frontend' && backendPort?withFrontendApiEnv(vars):vars;
      const image=await buildImage({engine,owner,kind,component,plan,sourceImage,env,dir:ws.dir,backendPort,signal,log:onLog,track});
      components[kind]={generation,root:plan.root,image,port:kind==='frontend'?8080:backendPort,status:'deploying'};
    }
    await onStatus('deploying');
    const network=(await engine.run(['network','create','--internal',...owner.args,owner.base+'-net'],{signal})).stdout.trim();
    track('network',network);
    await assertOwned(engine,'network',network,owner);
    for(const kind of kinds) {
      await check();
      const item=components[kind];
      const opts={owner,kind,network,image:item.image,port:item.port,
        component:{...settings[kind],root:item.root},environment:runtimeEnv};
      const id=(await engine.run(runtimeArgs(opts),{signal,projectEnvironment:kind==='backend'?runtimeEnv:{}})).stdout.trim();
      track('container',id,kind);
      await assertOwned(engine,'container',id,owner,kind);
      Object.assign(item,{containerRef:id,network});
      await engine.run(['start',id],{signal});
    }
    const result=await verifyAndPublish(engine,owner,components,settings,signal,onLog);
    await check();
    success=true;
    return {...result,commit};
  } catch(err) {
    for(const c of Object.values(components)) {
      if(!c.containerRef)continue;
      try {
        await assertOwned(engine,'container',c.containerRef,owner,c.port===8080 && c===components.frontend?'frontend':'backend');
        const logs=await engine.run(['logs','--tail','60',c.containerRef],{timeoutMs:10000});
        onLog('stderr',(logs.stderr+logs.stdout).slice(-3200));
      } catch { /* preserve original failure */ }
    }
    if(!err.cancelled)onLog('stderr',err.message);
    throw err;
  } finally {
    if(!success)stopTunnel(generation);
    for(const {type,id,role} of resources.reverse()) {
      if(success && (type==='network' || Object.values(components).some(c=>c.containerRef===id || c.image===id)))continue;
      try {
        await assertOwned(engine,type,id,owner,role);
        await engine.run([type,'rm',...(type==='container'?['--force']:[]),id],{timeoutMs:30000});
      } catch { onLog('system','Owned '+type+' requires reconciliation.'); }
    }
    await ws.close().catch(()=>onLog('system','Workspace retained for ownership review.'));
  }
}

async function lifecycle({payload,onLog,signal},action) {
  const engine=await openEngine();
  const components=structuredClone(payload.target.components);
  const primary=components?.frontend || components?.backend;
  if(!primary)throw Error('Missing resource inventory.');
  const owner=identity(payload,primary.generation);
  await assertOwned(engine,'network',primary.network,owner);
  const kinds=(action==='stop'?['frontend','backend']:['backend','frontend']).filter(k=>components[k]);
  for(const kind of kinds) {
    const item=components[kind];
    await assertOwned(engine,'container',item.containerRef,owner,kind);
    if(item.network!==primary.network || item.generation!==primary.generation)throw Error('Resource generation mismatch.');
  }
  if(action==='stop')stopTunnel(primary.generation);
  for(const kind of kinds) {
    const c=components[kind];
    await engine.run([action,c.containerRef],{signal,timeoutMs:60000});
    Object.assign(c,{status:action==='stop'?'stopped':'deploying',url:null,publicVerified:false,publicUrl:null});
  }
  if(action==='stop') return {containerRef:primary.containerRef,components};
  return verifyAndPublish(engine,owner,components,payload.target.config,signal,onLog);
}
module.exports={name:'docker',deploy,stop:opts=>lifecycle(opts,'stop'),restart:opts=>lifecycle(opts,'start'),
  limits,withBuildDevDeps,withFrontendApiEnv,withBackendRuntimeEnv,buildEnv,identity,assertOwned,builderArgs,runtimeArgs,
  FRONTEND_API_ENV_VARS,getStorageInfo:async()=>storage.summary((await openEngine()).policy.root)};
