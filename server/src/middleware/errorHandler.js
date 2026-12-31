const config = require('../config/env');
const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');

function notFoundHandler(req, res, next) {
  next(ApiError.notFound(`No matching API route.`));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let status = err.status || err.statusCode || 500;
  let message = err.message || 'Something went wrong.';
  let code = err.code || 'SERVER_ERROR';
  let details = err.details;

  if (err.name === 'ValidationError' && err.errors) {
    status = 400;
    code = 'BAD_REQUEST';
    details = Object.values(err.errors).map((e) => ({ field: e.path, message: "Invalid value" }));
    message = 'Validation failed.';
  } else if (err.name === 'CastError') {
    status = 400;
    code = 'BAD_REQUEST';
    message = 'Invalid identifier provided.';
  } else if (err.code === 11000) {
    status = 409;
    code = 'CONFLICT';
    message = 'A record with that value already exists.';
  }

  if (status >= 500) {
    logger.error(req.method + ' request failed (' + status + ')');
    message = err instanceof ApiError && status === 503 ? err.message : 'An unexpected server error occurred.';
    code = err instanceof ApiError ? err.code : 'SERVER_ERROR';
    details = undefined;
  }
  if (err.type === 'entity.parse.failed') message = 'Malformed JSON request.';
  res.status(status).json({ error: { message, code, ...(details ? { details } : {}) } });
}

module.exports = { errorHandler, notFoundHandler };
