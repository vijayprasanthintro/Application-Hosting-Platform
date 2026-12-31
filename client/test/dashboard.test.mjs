import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {StaticRouter} from 'react-router-dom/server.js';
import {mergeLines,verifiedUrl,frontendDefaults} from '../src/utils/deployment.js';

let vite;
before(async()=>{
  vite=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}});
});
after(async()=>{await vite?.close();});
const render=async(name,props)=>{
  const component=(await vite.ssrLoadModule('/src/components/'+name+'.jsx'))[name];
  return renderToStaticMarkup(React.createElement(StaticRouter,{location:'/'},React.createElement(component,props)));
};
test('only a ready verified HTTPS origin can be offered',()=>{
  const d={status:'ready',url:'https://example.test',publicVerified:true};
  assert.equal(verifiedUrl(d),d.url);
  for(const patch of [{simulated:true},{publicVerified:undefined},{status:'failed'},{url:'http://example.test'},{url:'https://app:pass@example.test'}])
    assert.equal(verifiedUrl({...d,...patch}),null);
});
test('logs keep the latest 3000 without duplicating overlapping responses',()=>{
  const list=Array.from({length:3010},(_,seq)=>({seq}));
  const result=mergeLines(list.slice(0,20),list.slice(12));
  assert.equal(result.length,3000);assert.equal(result[0].seq,10);assert.equal(result.at(-1).seq,3009);
});
test('simulation is clearly labeled in status and timeline',async()=>{
  const deployment={status:'ready',simulated:true};
  assert.doesNotMatch(await render('DeploymentTimeline',{deployment:{...deployment,status:'building'}}),/Simulation complete/);
  const badge=await render('StatusBadge',deployment);
  assert.match(badge,/Simulation complete/);assert.doesNotMatch(badge,/Ready/);
  assert.doesNotMatch(await render('DeploymentTimeline',{deployment}),/Health checks passed/);
});
test('recovery links preserve failure history and suppress repeat actions',async()=>{
  const deployment={status:'failed',projectId:'p1',recoveryDepth:0};
  assert.match(await render('RecoveryPanel',{deployment}),/Review retry/);
  const done=await render('RecoveryPanel',{deployment,recovery:{id:'attempt',status:'ready',simulated:true}});
  assert.match(done,/deployments\/attempt/);assert.doesNotMatch(done,/Review retry/);
  assert.match(await render('RecoveryPanel',{deployment:{...deployment,recoveryDepth:2}}),/limit reached/);
});
test('diagnostic panel labels inference and displays only evidence-backed file positions',async()=>{
  const analysis={analysisStatus:'completed',file:'src/app.js',line:12,confidence:88,rootCause:'Test failure'};
  const html=await render('RootCausePanel',{analysis});
  assert.match(html,/Probable cause/);assert.match(html,/src\/app.js:12/);
});

test('static templates do not run React build commands and custom commands survive type changes',()=>{
  const react={installCommand:'npm install',buildCommand:'npm run build',outputDir:'dist'};
  const html=frontendDefaults(react,'react','static');
  assert.equal(html.buildCommand,'');assert.equal(html.outputDir,'.');
  assert.deepEqual(frontendDefaults(html,'static','react'),react);
  assert.equal(frontendDefaults({...react,buildCommand:'pnpm build'},'react','static').buildCommand,'pnpm build');
});
