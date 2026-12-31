const {test}=require('node:test'),assert=require('node:assert/strict');
const {verifyRoutes,nginxConfig}=require('../src/services/routes');
const {runtimeArgs,withFrontendApiEnv}=require('../src/adapters/docker');
const frontend='http://127.0.0.1:8101',backend='http://127.0.0.1:8102';
const settings={frontend:{buildCommand:'npm run build',spaFallback:true},backend:{healthCheckPath:'/api/health',authCheckPath:'/api/profile'}};
const html='<html><script src="/app.js"></script><link href="/app.css"></html>';
const respond=(body,type='text/html',status=200)=>new Response(body,{status,headers:{'content-type':type}});
function fixture(replace={},requested=[]){
  return async(url,opts)=>{
    assert.equal(opts.redirect,'manual');requested.push(url);
    if(replace[url])return replace[url]();
    const {pathname}=new URL(url);
    if(pathname==='/api/health')return Response.json({ok:true});
    if(pathname==='/api/profile')return Response.json({error:'Unauthorized'},{status:401});
    if(pathname==='/app.js')return respond('const app=1','application/javascript');
    if(pathname==='/app.css')return respond('body{}','text/css');
    return respond(html);
  };
}
test('non-root nginx has writable cache and run directories and a path-preserving upstream',()=>{
  const conf=nginxConfig({spaFallback:true,backendPort:5050});
  assert.match(conf,/listen 8080;/);assert.match(conf,/proxy_pass http:\/\/backend:5050;/);
  assert.ok(conf.includes('^/api(?:/|$)') && conf.includes('try_files $uri $uri/ /index.html;'));
  assert.doesNotMatch(conf,/rewrite|proxy_pass .*5050\//);
  assert.throws(()=>nginxConfig({backendPort:'80;'}));
  assert.equal(withFrontendApiEnv({}).VITE_API_URL,'/api');
  const args=runtimeArgs({kind:'frontend',owner:{args:[],base:'unit'},port:8080,image:'test',network:'net'});
  for(const dir of ['/var/cache/nginx:','/run:'])assert.ok(args.find(s=>s.startsWith(dir)&&s.includes('uid=101,gid=101')));
  assert.ok(args.includes('101:101') && args.includes('--read-only') && args.includes('127.0.0.1::8080'));
});
test('full-stack checks direct upstream, SPA shell, assets, query and anonymous access',async()=>{
  const urls=[];
  const result=await verifyRoutes({frontend,backend,settings,request:fixture({},urls),attempts:1});
  assert.equal(result.frontend.authVerified,true);assert.equal(result.frontend.proxyVerified,true);
  assert.ok(urls.includes(backend+'/api/health') && urls.includes(frontend+'/api/health?visabel_probe=1'));
  assert.ok(urls.includes(frontend+'/api/profile') && urls.includes(frontend+'/visabel-route-probe'));
});
for(const [reason,url,response] of [
  ['HTML masquerading as API',frontend+'/api/health?visabel_probe=1',()=>respond(html)],
  ['unready database',backend+'/api/health',()=>Response.json({ok:false})],
  ['missing static asset',frontend+'/app.js',()=>respond(html)],
  ['broken deep link',frontend+'/visabel-route-probe',()=>respond('wrong')],
  ['upstream failure',frontend+'/api/health?visabel_probe=1',()=>respond('bad gateway','text/plain',502)],
  ['exposed protected route',frontend+'/api/profile',()=>Response.json({ok:true})],
  ['redirected login',frontend+'/api/profile',()=>respond('','text/html',302)]
])test('rejects '+reason,async()=>{
  await assert.rejects(verifyRoutes({frontend,backend,settings,request:fixture({[url]:response}),attempts:1}));
});
test('standalone components and public rechecks do not probe unrelated origins',async()=>{
  const urls=[],request=fixture({},urls);
  assert.ok((await verifyRoutes({frontend,settings,request})).frontend);
  assert.ok(!urls.some(u=>u.startsWith(backend)));
  assert.ok((await verifyRoutes({backend,settings,request})).backend);
  urls.length=0;
  await verifyRoutes({frontend,backend,settings,request,publicOnly:true});
  assert.ok(urls.every(u=>u.startsWith(frontend)));
});
