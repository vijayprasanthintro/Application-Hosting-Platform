const { test } = require('node:test');
const assert = require('node:assert/strict');
const {settings} = require('../src/config/env');
const {testIdentity,verifyTestDatabase} = require('../src/config/isolation');
const {databaseReady} = require('../src/config/db');
test('development defaults, explicit modes and restricted DNS', () => {
  const c = settings({});
  assert.equal(c.port,5050);
  assert.equal(c.host,'127.0.0.1');
  assert.throws(()=>settings({NODE_ENV:'prod'}));
  assert.throws(()=>settings({PORT:'0'}));
  assert.throws(()=>settings({NODE_ENV:'production'}));
  assert.throws(()=>settings({VISABEL_DNS_SERVERS:'bad'}));
  assert.deepEqual(settings({VISABEL_DNS_SERVERS:'192.0.2.1'}).dnsServers,['192.0.2.1']);
});
test('test isolation rejects overrides, unrelated database and wrong mongod identity',async()=>{
  const env={...process.env};
  for(const name of ['MONGODB_URI','TEST_MONGODB_URI','TEST_MONGODB_DB_NAME'])
    assert.throws(()=>testIdentity({...env,[name]:'unexpected'}));
  assert.throws(()=>testIdentity({...env,VISABEL_TEST_DB:'visabel'}));
  const id=testIdentity(env);
  await assert.rejects(verifyTestDatabase({host:'127.0.0.1',port:id.port,
    db:{databaseName:id.name,admin:()=>({serverStatus:async()=>({pid:id.pid+1})})}},env));
});
test('readiness checks identity and a real ping result',async()=>{
  assert.equal(await databaseReady({readyState:0}),false);
  const conn={readyState:1,db:{databaseName:process.env.VISABEL_TEST_DB,command:async()=>({ok:0})}};
  assert.equal(await databaseReady(conn),false);
  conn.db.command=async()=>({ok:1});
  assert.equal(await databaseReady(conn),true);
  conn.db.databaseName='foreign';
  assert.equal(await databaseReady(conn),false);
});

test('API distinguishes process liveness from unavailable database',async t=>{
  const app=require('../src/app')();
  const server=app.listen(0, '127.0.0.1');
  await require('node:events').once(server,'listening');
  t.after(()=>new Promise(r=>server.close(r)));
  const base='http://127.0.0.1:'+server.address().port;
  assert.equal((await fetch(base+'/api/live')).status,200);
  const res=await fetch(base+'/api/health');
  assert.equal(res.status,503);
  assert.equal((await res.json()).ok,false);
});
