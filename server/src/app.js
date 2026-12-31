const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const config = require('./config/env');
const { ensureCsrfCookie, requireCsrf } = require('./middleware/csrf');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { createLimiter } = require('./middleware/rateLimit');
const authRoutes = require('./routes/auth');
const projectRoutes = require('./routes/projects');
const deploymentRoutes = require('./routes/deployments');
const githubRoutes = require('./routes/github');
const dashboardRoutes = require('./routes/dashboard');
const workerRoutes = require('./routes/worker');
const deploymentService = require('./services/deploymentService');

function securityHeaders(req, res, next) {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'same-origin');
  next();
}

function createApp() {
  const app = express();
  app.set('trust proxy',config.isProduction ? 'loopback' : false);
  app.use(securityHeaders);
  app.use(cors({ origin: config.clientOrigin, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(ensureCsrfCookie);

  app.get('/api/live', (_req, res) => res.json({ ok: true }));
  app.get('/api/health', async (_req, res) => {
    const ok = await require('./config/db').databaseReady();
    let status = { mode: 'unavailable', workers: [] };
    if (ok) {
      try { status = await deploymentService.getWorkerStatus(); } catch {}
    }
    res.status(ok ? 200 : 503).json({ ok, name: 'visabel', db: ok ? 'ok' : 'unavailable',
      deploymentMode: status.mode, workers: status.workers.length });
  });

  // Worker endpoints authenticate with the shared secret, not browser CSRF tokens.
  app.use('/api/worker/v1', workerRoutes);

  const apiLimiter = createLimiter({ name: 'api', windowMs: config.rateLimit.apiWindowMs, max: config.rateLimit.apiMax });
  app.use('/api', apiLimiter, requireCsrf);

  app.use('/api/auth', authRoutes);
  app.use('/api/projects', projectRoutes);
  app.use('/api/deployments', deploymentRoutes);
  app.use('/api/github', githubRoutes);
  app.use('/api/dashboard', dashboardRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = createApp;
