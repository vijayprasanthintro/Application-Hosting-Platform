const { spawn } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');
const { isAbsolute } = require('node:path');

function cleanEnvironment(extra = {}) {
  const values = process.platform === 'win32'
    ? { SystemRoot:process.env.SystemRoot, PATH:process.env.PATH, TEMP:process.env.TEMP, TMP:process.env.TMP }
    : { PATH:'/usr/local/bin:/usr/bin:/bin', LANG:'C.UTF-8' };
  const allowed = /^(GIT_(?:CONFIG_(?:GLOBAL|NOSYSTEM|COUNT|KEY_\d+|VALUE_\d+)|TERMINAL_PROMPT|ASKPASS)|SSH_ASKPASS|GCM_INTERACTIVE|DOCKER_HOST|DOCKER_CONFIG)$/;
  for (const [k,v] of Object.entries(extra)) {
    if (!allowed.test(k)) throw new Error('Unsupported control process setting.');
    values[k] = String(v);
  }
  return values;
}

function sanitizeSecrets(text, secrets=[]) {
  let s=String(text || '');
  for(const value of secrets.filter(Boolean)) s=s.split(value).join('[REDACTED]');
  return s.replace(/(authorization\s*[:=]\s*(?:basic|bearer)\s+|bearer\s+)\S+/ig,'$1[REDACTED]')
    .replace(/x-access-token:[^@\s]+/gi,'x-access-token:[REDACTED]')
    .replace(/\b(?:gh[pousr]_|github_pat_)[\w-]+/g,'[REDACTED_GITHUB_TOKEN]')
    .replace(/(mongodb(?:\+srv)?:\/\/)[^\s/]+@/gi,'$1[REDACTED]@');
}
function runProcess(command, args, {cwd,onStdout,onStderr,timeoutMs=900000,env,signal,secrets=[],projectEnvironment}={}) {
  return new Promise((resolve,reject)=>{
    if (!isAbsolute(command) && !['git','docker','cloudflared'].includes(command)) throw Error('Unsupported control process');
    let input=null;
    if (projectEnvironment && Object.keys(projectEnvironment).length) {
      if(command!=='/usr/bin/docker' || args[0]!=='create' || !args.includes('/dev/stdin')) throw Error('Invalid runtime environment destination.');
      input=Object.entries(projectEnvironment).map(([k,v])=>{
        if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(k) || /[\r\n\0]/.test(v)) throw Error('Invalid runtime variable.');
        return k+'='+v+'\n';
      }).join('');
      secrets=secrets.concat(Object.values(projectEnvironment));
    }
    const child=spawn(command,args,{cwd,env:cleanEnvironment(env),windowsHide:true,shell:false,stdio:[input?'pipe':'ignore','pipe','pipe'],signal});
    if(input){child.stdin.on('error',()=>{});child.stdin.end(input);}
    const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error(command+' timed out'));},timeoutMs);
    const output={stdout:'',stderr:''};
    for(const [name,emit] of [['stdout',onStdout],['stderr',onStderr]]) {
      const decoder=new StringDecoder('utf8');
      let pending='';
      const line=raw=>{
        const safe=sanitizeSecrets(raw,secrets);
        output[name]=(output[name]+safe+'\n').slice(-65536);
        if(safe && emit){try{emit(safe);}catch{ /* An observer cannot control the process. */ }}
      };
      child[name].on('data',buf=>{
        const parts=(pending+decoder.write(buf)).split(/\r?\n/);
        pending=parts.pop();
        if (pending.length>65536) pending='[oversize output omitted]';
        parts.forEach(line);
      });
      child[name].on('end',()=>{pending+=decoder.end();if(pending) line(pending);});
    }
    child.on('error',err=>{clearTimeout(timer);reject(Error(command+' failed: '+(err.code || 'process error')));});
    child.on('close',code=>{
      clearTimeout(timer);
      if(code===0) resolve({...output,code});
      else reject(Error(command+' exited with code '+code+'\n'+output.stderr.slice(-2000)));
    });
  });
}
module.exports={runProcess,cleanEnvironment,sanitizeSecrets};
