async function main() {
  const config = require('./config/env');
  const {connectDB} = require('./config/db');
  const createApp = require('./app');
  const logger = require('./utils/logger');
  await connectDB();
  const app = createApp();
  const server = app.listen(config.port,config.host, () => {
    logger.info(`VISABEL API listening on http://${config.host}:${config.port}`);
    logger.info(`Client origin: ${config.clientOrigin}`);
    logger.info(`GitHub integration: ${require('./services/githubService').isConfigured() ? 'configured' : 'not configured (see docs/github-setup.md)'}`);
  });

  const shutdown = async (signal) => {
    logger.info(`${signal} received, shutting down.`);
    server.close(async () => {
      try { await require('mongoose').disconnect(); } finally { process.exit(0); }
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  const cause = /querySrv|queryTxt/.test(err.message) ? 'DNS discovery failed. Check approved DNS settings.' : /^Missing or invalid setting: [A-Z_ /]+$/.test(err.message) ? err.message : 'Check database connectivity and configuration.';
  console.error('VISABEL API startup failed. ' + cause);
  process.exit(1);
});
