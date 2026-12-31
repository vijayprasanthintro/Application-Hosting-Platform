'use strict';
const fs = require('node:fs');
const path = require('node:path');
const tunnel = require('./tunnel');
const {setTimeout:delay}=require('node:timers/promises');
const handles=new Map();

function nginxConfig({spaFallback,backendPort}) {
  if (backendPort!=null && (!Number.isInteger(backendPort)||backendPort<1||backendPort>65535)) throw Error('Invalid upstream port.');
  const api=backendPort ? [
    'location ~ ^/api(?:/|$) {',
    '  proxy_pass http://backend:'+backendPort+';',
    '  proxy_http_version 1.1;',
    '  proxy_set_header Host $host;',
    '  proxy_set_header X-Real-IP $remote_addr;',
    '  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
    '  proxy_set_header X-Forwarded-Proto $scheme;',
    '  proxy_read_timeout 60s;',
    '}'
  ] : [];
  return ['server {','listen 8080;','root /usr/share/nginx/html;','index index.html;',...api,
    'location / { try_files $uri $uri/ '+(spaFallback?'/index.html':'=404')+'; }','}',''].join('\n');
}
function writeNginxConf(dir,opts){fs.writeFileSync(path.join(dir,'nginx.conf'),nginxConfig(opts));}

function routePath(input) {
  if (!/^\/(?!\/)[^\s\\?#]*$/.test(input) || new URL(input,'http://localhost').pathname!==input)
    throw Error('Invalid health path.');
  return input;
}
async function probe(url,{signal,request=fetch,attempts=6,allowDenied=false}={}) {
  let last;
  for(let i=0;i<attempts;i++) {
    signal?.throwIfAborted();
    try {
      const timeout=AbortSignal.timeout(4500);
      const response=await request(url,{redirect:'manual',signal:signal?AbortSignal.any([signal,timeout]):timeout});
      const code=response.status;
      if(!response.ok && !(allowDenied && [401,403].includes(code)))throw Error('HTTP '+code);
      const reader=response.body?.getReader();
      let text='';
      if(reader) {
        const decoder=new TextDecoder();
        try {
          while(text.length<131072) {
            const {value,done}=await reader.read();
            if(done)break;
            text+=decoder.decode(value,{stream:true});
          }
        } finally {await reader.cancel();}
      }
      return {code,status:'healthy',text,contentType:response.headers.get('content-type') || ''};
    } catch(e) { last=e; }
    if(i+1<attempts)await delay(1200,undefined,{signal});
  }
  throw Object.assign(Error('Health check failed: '+last?.message),{phase:'healthcheck'});
}
async function verifyRoutes({frontend,backend,settings,signal,request,attempts,publicOnly=false}) {
  const opts={signal,request,attempts},result={};
  const path=routePath(settings.backend?.healthCheckPath || '/');
  const api=path==='/api'||path.startsWith('/api/')?path:path==='/'?'/api/health':null;
  if(backend && !publicOnly) {
    const be=await probe(backend+(frontend && api?api:path),opts);
    if(be.contentType.includes('text/html') && frontend)throw Error('Backend health must be an API response.');
    result.backend={status:be.status,code:be.code};
  }
  if(frontend) {
    const fe=await probe(frontend+'/',opts);
    if(!fe.contentType.includes('text/html') || !/<(?:html|body|!doctype|div|main|head)\b/i.test(fe.text))
      throw Error('Frontend index missing.');
    const assets=[...fe.text.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css)(?:\?[^"']*)?)["']/gi)];
    for (const [,src] of assets.slice(0,8)) {
      const url=new URL(src,frontend);
      if(url.origin!==new URL(frontend).origin)continue;
      const asset=await probe(url.href,opts);
      if(asset.contentType.includes('text/html') || !asset.text)throw Error('Static asset unavailable.');
    }
    if(settings.frontend.spaFallback!==false) {
      const deep=await probe(frontend+'/visabel-route-probe',opts);
      if(deep.text!==fe.text)throw Error('SPA deep link did not serve application shell.');
    }
    result.frontend={status:fe.status,code:fe.code};
    if(backend) {
      if(!api)throw Error('Full-stack API health path must begin with /api/.');
      let upstream;
      try {
        upstream=await probe(frontend+api+'?visabel_probe=1',opts);
        if(upstream.contentType.includes('text/html') || !upstream.text) throw Error('API returned the frontend shell.');
        if(upstream.contentType.includes('json') && JSON.parse(upstream.text)?.ok===false)throw Error('API not ready.');
        if(settings.backend.authCheckPath) {
          const auth=routePath(settings.backend.authCheckPath);
          if(!auth.startsWith('/api/'))throw Error('Authentication probe must be under /api/.');
          const check=await probe(frontend+auth,{...opts,allowDenied:true});
          if(![401,403].includes(check.code))throw Error('Protected API path did not require authentication.');
        }
      } catch(e) {throw Object.assign(Error('API proxy verification failed: '+e.message),{phase:'healthcheck',component:'frontend'});}
      result.frontend.proxyVerified=true;
    }
  }
  return result;
}
function stopTunnel(key) {
  const handle=handles.get(key);
  if(handle){handle.stop();handles.delete(key);}
}
async function expose(primary,settings,signal,onLog,fe,be) {
  const local={url:null,publicUrl:null,publicVerified:false,publicUrlError:null};
  if(!tunnel.tunnelEnabled())return local;
  try {
    const service=await tunnel.startTunnel(primary.hostPort,{onLog});
    if(!service?.url) throw Error('No tunnel was established.');
    handles.set(primary.generation,service);
    if(!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(service.url))throw Error('Unexpected tunnel origin.');
    await verifyRoutes({frontend:fe?service.url:null,backend:be?service.url:null,settings,publicOnly:fe,signal});
    return {url:service.url,publicUrl:service.url,publicVerified:true,publicUrlError:null};
  } catch (e) {
    stopTunnel(primary.generation);
    throw Object.assign(Error('Public URL verification failed: '+e.message),{phase:'healthcheck'});
  }
}
module.exports={nginxConfig,writeNginxConf,verifyRoutes,stopTunnel,expose,probe};
