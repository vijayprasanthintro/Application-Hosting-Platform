'use strict';
function testIdentity(env) {
  const name = env.VISABEL_TEST_DB;
  const port = Number(env.VISABEL_TEST_PORT);
  const pid = Number(env.VISABEL_TEST_PID);
  if (env.NODE_ENV !== 'test' || env.MONGODB_URI || env.TEST_MONGODB_URI || env.TEST_MONGODB_DB_NAME ||
      !/^visabel_test_[0-9a-f]{24}$/.test(name || '') || !Number.isSafeInteger(pid) || pid < 1 ||
      !Number.isInteger(port) || port < 1024 || port > 65535 || port === 27017) {
    throw new Error('Disposable test database required. Use npm test.');
  }
  return { name, pid, port, uri: 'mongodb://127.0.0.1:' + port + '/' + name + '?directConnection=true' };
}

async function verifyTestDatabase(connection, env) {
  const { name, pid, port } = testIdentity(env);
  if (connection.host !== '127.0.0.1' || connection.port !== port || connection.db?.databaseName !== name ||
      Number((await connection.db.admin().serverStatus()).pid) !== pid) {
    throw new Error('Refusing non-fixture MongoDB connection');
  }
}
module.exports = { testIdentity, verifyTestDatabase };
