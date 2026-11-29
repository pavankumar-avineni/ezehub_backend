export class AppError extends Error {
  /**
   * @param errors  list of `{ code, field, message }` items shown in `errors`
   * @param options `{ headers }` extra response headers (for example Retry-After),
   *                `{ data }` extra payload returned in `data` (for example the duplicate warning)
   */
  constructor(message, statusCode = 500, errors = null, options = {}) {
    super(message);
    this.statusCode = statusCode;
    this.errors = errors;
    this.headers = options.headers || null;
    this.data = options.data ?? null;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

/** 429 with a Retry-After header telling the client how many seconds to wait. */
export class TooManyRequestsError extends AppError {
  constructor(message, retryAfterSeconds, code = 'RATE_LIMITED') {
    const wait = Math.max(1, Math.ceil(retryAfterSeconds));
    super(message, 429, [{ code, retryAfterSeconds: wait }], { headers: { 'Retry-After': String(wait) } });
    this.retryAfterSeconds = wait;
  }
}

export class NotFoundError extends AppError {
  constructor(resource = 'Resource') {
    super(`${resource} not found`, 404);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super(message, 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden', errors = null) {
    super(message, 403, errors);
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Validation failed', errors = null) {
    super(message, 422, errors);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource already exists') {
    super(message, 409);
  }
}

/** 403 returned when a tenant calls an API for a feature the platform has not enabled for them. */
export class FeatureNotEnabledError extends AppError {
  constructor(featureCode, featureName) {
    super(`The "${featureName || featureCode}" feature is not enabled for your account. Contact support to add it.`, 403, [
      { code: 'FEATURE_NOT_ENABLED', feature: featureCode },
    ]);
  }
}

export class SubscriptionLimitError extends AppError {
  constructor(message = 'Subscription limit reached') {
    super(message, 403);
  }
}
