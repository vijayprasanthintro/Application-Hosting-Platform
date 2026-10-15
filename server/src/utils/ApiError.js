class ApiError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code || ApiError.codeForStatus(status);
    this.details = details;
  }

  static codeForStatus(status) {
    switch (status) {
      case 400: return 'BAD_REQUEST';
      case 401: return 'UNAUTHORIZED';
      case 403: return 'FORBIDDEN';
      case 404: return 'NOT_FOUND';
      case 409: return 'CONFLICT';
      case 429: return 'RATE_LIMITED';
      default: return 'SERVER_ERROR';
    }
  }

  static badRequest(message, details) { return new ApiError(400, message, 'BAD_REQUEST', details); }
  static unauthorized(message = 'Authentication required.', code = 'UNAUTHORIZED') { return new ApiError(401, message, code); }
  static forbidden(message = 'You do not have access to this resource.') { return new ApiError(403, message, 'FORBIDDEN'); }
  static notFound(message = 'Resource not found.') { return new ApiError(404, message, 'NOT_FOUND'); }
  static conflict(message, code = 'CONFLICT') { return new ApiError(409, message, code); }
}

module.exports = ApiError;
