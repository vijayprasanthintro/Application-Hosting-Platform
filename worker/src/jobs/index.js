const { createLogPump } = require('./logPump');
const { sanitizeSecrets }=require('../services/process');
const {setTimeout:delay}=require('node:timers/promises');
class JobCancelledError extends Error {
  constructor(){super('Deployment cancelled by user.');this.cancelled=true;}
}

async function retry(send){
  for(let n=0;;n++){
    try{return await send();}
    catch(e){
      if(n>=2 || (e.status>=400 && e.status<500 && e.status!==429))throw e;
      await delay(200*2**n);
    }
  }
}
async function processJob({client,executor,job,payload,shutdown,renewMs=15000}){
  const {jobId,type}=payload;
  if(!['deploy','stop','restart'].includes(type) || job.type!==type)throw Error('Unknown or inconsistent job type.');
  const ctrl=new AbortController();
  const signal=shutdown?AbortSignal.any([ctrl.signal,shutdown]):ctrl.signal;
  let busy=false,expired=false;
  const simulated=executor.name==='simulator';
  const pump=createLogPump(client,jobId);
  const secrets=[payload.source?.githubToken,...(payload.env || []).filter(v=>v.isSecret).map(v=>v.value)];
  const scrub=line=>sanitizeSecrets(line,secrets).slice(0,4000);
  const onLog=(stream,line)=>pump.push(stream,scrub(line));
  const send=body=>client.reportStatus(jobId,{...body,simulated,executor:executor.name,workerId:client.workerId});
  const checkCancelled=async()=>{
    signal.throwIfAborted();
    const state=await client.jobState(jobId);
    if(typeof state?.cancelRequested!=='boolean')throw Error('Invalid job state.');
    return state.cancelRequested;
  };
  const monitor=setInterval(async()=>{
    if(busy || signal.aborted)return;
    busy=true;
    try {
      if (!(await client.renewLease(jobId))?.ok)throw Error('Renewal rejected.');
      if(await checkCancelled())ctrl.abort(new JobCancelledError());
    }catch{expired=true;ctrl.abort(Error('Lease renewal failed.'));}
    finally{busy=false;}
  },renewMs);
  monitor.unref?.();
  let result,failure,logsIncomplete=false;
  try {
    try {
      if(payload.source?.credentialWarning)onLog('system',payload.source.credentialWarning);
      if(type==='deploy')await send({status:'building'});
      if(await checkCancelled())throw new JobCancelledError();
      result=await executor[type]({payload,onLog,onStatus:async status=>{signal.throwIfAborted();await send({status});},checkCancelled,signal});
      signal.throwIfAborted();
    } catch(e) {
      failure=signal.aborted?signal.reason:e;
      onLog('stderr', 'ERROR '+scrub(failure.message));
    }
    try{await pump.close();}catch{logsIncomplete=true;}
    if(expired)throw Error('Job lease lost. Manual reconciliation may be required.');
    if(!failure && signal.aborted)failure=signal.reason;
  } finally {clearInterval(monitor);}
  const cancelled=failure?.cancelled && type==='deploy';
  const outcome=failure?(cancelled?'cancelled':'failed'):'done';
  const status=failure?(cancelled?'cancelled':'failed'):type==='stop'?'stopped':'ready';
  const message=failure?scrub(failure.message).slice(0,2000):undefined;
  const body=failure?{status,error:{message,phase:failure.phase || 'build',component:failure.component || null,
    kind:failure.storageKind || failure.cloneKind || null}}:
    {...result,status,url:simulated?null:result?.url || null};
  // Never convert a lost acknowledgement into a second, conflicting terminal status.
  await retry(()=>send({...body,logsIncomplete}));
  await retry(()=>client.completeJob(jobId,outcome,message));
  return {ok:!failure,cancelled:!!cancelled,error:message,url:body.url,logsIncomplete};
}
module.exports={processJob,JobCancelledError};
