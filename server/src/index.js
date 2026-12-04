const config = require('./config/env');
const { connectDB } = require('./config/db');
const createApp = require('./app');
const logger = require('./utils/logger');

async function main() {
  await connectDB();
  const app = createApp();
  const server = app.listen(config.port,"0.0.0.0", () => {
    logger.info(`VISABEL API listening on http://localhost:${config.port}`);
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
  logger.error('Failed to start VISABEL API', err);
  process.exit(1);
});
