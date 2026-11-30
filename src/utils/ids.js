import { ValidationError } from './errors.js';

/** Route parameters that hold a database id. */
export const ID_PARAMS = ['id', 'tenantId', 'buildingId', 'chargeId', 'invoiceId', 'leaveId', 'logId', 'paymentId', 'attachmentId', 'complaintId', 'residentId', 'roomId', 'floorId', 'bedId', 'staffId'];

/** "12" -> 12. Returns null for anything that is not a positive whole number. */
export const parseId = (value) => {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : null;
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
};

/** Turns id route parameters into numbers before any handler runs, and answers 400 for a bad id. */
export const bindIdParams = (router) => {
  ID_PARAMS.forEach((name) => {
    router.param(name, (req, _res, next, value) => {
      const id = parseId(value);
      if (id === null) return next(new ValidationError('Validation failed', [{ field: name, message: 'Invalid id' }]));
      req.params[name] = id;
      return next();
    });
  });
  return router;
};
