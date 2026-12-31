const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
function createLogPump(client,jobId,{interval=900,backoff=200}={}){
  const queue=[];
  let closing=false,flight=null,failure=null,overflow=0;
  async function drain(){
    while(queue.length) {
      // Even a JSON-escaped batch stays below the 1 MiB API body limit.
      const batch=queue.splice(0,32), id=randomUUID();
      for(let n=0;n<4;n++) {
        try {
          const ack=await client.appendLogs(jobId,batch,id);
          if(ack?.stored!==batch.length)throw Error('Incomplete log acknowledgement.');
          break;
        } catch(err) {
          if(n===3 || [401,403,409].includes(err.status))throw Error('Log delivery failed.');
          await delay(backoff*(2**n));
        }
      }
    }
  }
  function flush(){
    if(!flight && !failure)flight=drain().catch(e=>{failure=e;}).finally(()=>{flight=null;});
    return flight;
  }
  const timer=setInterval(flush,interval);
  timer.unref?.();
  return {
    push(stream,line){
      if(closing)return;
      if(failure || queue.length>=2048){overflow++;return;}
      queue.push({stream:['stderr','system'].includes(stream)?stream:'stdout',line:String(line).slice(0,4000)});
      if(queue.length>=32)flush();
    },
    async close(){
      closing=true;clearInterval(timer);
      if(overflow)queue.push({stream:'system',line:'Log limit reached. Omitted '+overflow+' lines.'});
      do {await flush();} while(!failure && queue.length);
      if(failure)throw failure;
      if(overflow)throw Error('Log delivery incomplete: size limit reached.');
    },
  };
}
module.exports={createLogPump};
