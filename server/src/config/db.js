const mongoose = require('mongoose');
const config = require('./env');
const { verifyTestDatabase } = require('./isolation');

async function connectDB() {
  mongoose.set('strictQuery', true);
  mongoose.set('bufferCommands', false);
  if (config.dnsServers.length) require('node:dns').setServers(config.dnsServers);
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 8000, autoIndex: !config.isProduction });
  if (mongoose.connection.db.databaseName !== config.dbName) throw new Error('Database identity mismatch');
  if (config.isTest) await verifyTestDatabase(mongoose.connection, process.env);
  return mongoose.connection;
}

async function databaseReady(connection = mongoose.connection) {
  if (connection.readyState !== 1 || connection.db?.databaseName !== config.dbName) return false;
  let timer;
  try {
    return await Promise.race([
      connection.db.command({ ping: 1 }, { timeoutMS: 1200 }).then(r => r.ok === 1),
      new Promise(resolve => { timer = setTimeout(() => resolve(false), 1500); }),
    ]);
  } catch { return false; } finally { clearTimeout(timer); }
}
async function disconnectDB() { await mongoose.disconnect(); }
module.exports = { connectDB, databaseReady, disconnectDB };
