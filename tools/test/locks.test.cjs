const {test}=require('node:test');
const assert=require('node:assert/strict');
for (const component of ['server','worker','client']) {
  test(component+' lock matches manifest and pins registry artifacts',()=>{
    const {name,version,dependencies={},devDependencies={},engines}=require('../../'+component+'/package.json');
    const lock=require('../../'+component+'/package-lock.json');
    const root=lock.packages[''];
    assert.equal(lock.lockfileVersion,3);
    for(const item of [lock,root]){
      assert.equal(item.name,name);assert.equal(item.version,version);
    }
    assert.deepEqual(root.dependencies || {},dependencies);
    assert.deepEqual(root.devDependencies || {},devDependencies);
    assert.deepEqual(root.engines,engines);
    for(const [key,item] of Object.entries(lock.packages)) {
      if(!key)continue;
      assert.match(item.resolved,/^https:\/\/registry\.npmjs\.org\//);
      assert.match(item.integrity,/^sha512-[A-Za-z0-9+/=]+$/);
      if(!item.optional)assert.equal(require('../../'+component+'/'+key+'/package.json').version,item.version);
    }
  });
}
