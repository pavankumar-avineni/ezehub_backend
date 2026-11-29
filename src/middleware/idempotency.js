import crypto from 'crypto';
import prisma from '../config/database.js';
import logger from '../utils/logger.js';
import { AppError } from '../utils/errors.js';
import { IDEMPOTENCY, MESSAGES } from '../config/complaints.js';

const KEY_PATTERN = new RegExp(IDEMPOTENCY.keyPattern);
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
// Dates and Decimals inside a response become plain JSON, exactly what the first caller received.
const toPlainJson = (body) => (body === undefined ? null : JSON.parse(JSON.stringify(body)));

/**
 * Atomically claim `(scope, key)`.
 *   claimed   - nobody has used this key; the caller runs the request
 *   replay    - the same request already finished; return the stored response
 *   in_flight - the same request is still running right now
 *   mismatch  - the key was used for a different request body
 *
 * The unique index on (scope, key) makes the claim atomic across servers.
 */
export async function claimKey({ scope, key, requestHash }, now = new Date()) {
  const expiresAt = new Date(now.getTime() + IDEMPOTENCY.ttlSeconds * 1000);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const row = await prisma.idempotencyKey.create({ data: { scope, key, requestHash, expiresAt } });
      // Old keys are removed now and then so the table does not grow forever.
      if (Math.random() < 0.02) prisma.idempotencyKey.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => {});
      return { state: 'claimed', id: row.id };
    } catch (error) {
      if (error.code !== 'P2002') throw error;
    }

    const existing = await prisma.idempotencyKey.findUnique({ where: { scope_key: { scope, key } } });
    if (!existing) continue; // removed between our two queries, try again

    if (existing.expiresAt <= now) {
      await prisma.idempotencyKey.deleteMany({ where: { id: existing.id, expiresAt: { lte: now } } });
      continue;
    }
    if (existing.requestHash !== requestHash) return { state: 'mismatch' };
    if (existing.status === 'COMPLETED') {
      return { state: 'replay', status: existing.responseStatus, body: existing.responseBody };
    }

    // Still running. If the first request died long ago (server crash) a retry may take it over.
    const staleBefore = new Date(now.getTime() - IDEMPOTENCY.inFlightStaleSeconds * 1000);
    if (existing.updatedAt < staleBefore) {
      const taken = await prisma.idempotencyKey.updateMany({
        where: { id: existing.id, status: 'IN_PROGRESS', updatedAt: { lt: staleBefore } },
        data: { updatedAt: now },
      });
      if (taken.count === 1) return { state: 'claimed', id: existing.id };
    }
    return { state: 'in_flight' };
  }
  return { state: 'in_flight' };
}

/**
 * Express middleware for the `Idempotency-Key` header.
 *
 * - same key + same body, first request still running  -> 409 IDEMPOTENCY_IN_FLIGHT
 * - same key + same body, first request finished        -> the stored response again (header Idempotent-Replayed: true)
 * - same key + different body                           -> 422 IDEMPOTENCY_KEY_REUSED
 * - first request failed (4xx / 5xx)                    -> the key is released so the client can retry
 *
 * The stored response is saved BEFORE it is sent, so an instant retry can never slip through.
 * Place it after `authenticate` and `validate`.
 */
export const idempotent = ({ required = false } = {}) => async (req, res, next) => {
  try {
    const raw = req.get(IDEMPOTENCY.header);

    if (raw === undefined || raw.trim() === '') {
      if (required) {
        throw new AppError(MESSAGES.IDEMPOTENCY_KEY_REQUIRED, 400, [{ code: 'IDEMPOTENCY_KEY_REQUIRED', field: IDEMPOTENCY.header }]);
      }
      return next();
    }

    const key = raw.trim();
    if (!KEY_PATTERN.test(key)) {
      throw new AppError(MESSAGES.IDEMPOTENCY_KEY_INVALID, 400, [{ code: 'IDEMPOTENCY_KEY_INVALID', field: IDEMPOTENCY.header }]);
    }

    const owner = `${req.user.scope}:${req.user.userId || req.user.id}`;
    const scope = `${owner}:${req.method}:${req.baseUrl}${req.path}`;
    const requestHash = sha256(JSON.stringify(req.body ?? {}));

    const claim = await claimKey({ scope, key, requestHash });

    if (claim.state === 'replay') {
      res.set('Idempotent-Replayed', 'true');
      return res.status(claim.status).json(claim.body);
    }
    if (claim.state === 'in_flight') {
      throw new AppError(MESSAGES.IDEMPOTENCY_IN_FLIGHT, 409, [{ code: 'IDEMPOTENCY_IN_FLIGHT' }], { headers: { 'Retry-After': '2' } });
    }
    if (claim.state === 'mismatch') {
      throw new AppError(MESSAGES.IDEMPOTENCY_KEY_REUSED, 422, [{ code: 'IDEMPOTENCY_KEY_REUSED' }]);
    }

    // We own the key: keep the outcome so a retry gets the same answer.
    const keyId = claim.id;
    const sendJson = res.json.bind(res);
    let settled = false;
    res.set('Idempotency-Key', key);
    res.json = (body) => {
      if (settled) return sendJson(body);
      settled = true;
      const status = res.statusCode;
      const save = status >= 200 && status < 300
        ? prisma.idempotencyKey.update({ where: { id: keyId }, data: { status: 'COMPLETED', responseStatus: status, responseBody: toPlainJson(body) } })
        : prisma.idempotencyKey.deleteMany({ where: { id: keyId } });
      save.catch((error) => logger.warn({ err: error.message }, 'Could not store idempotent response')).finally(() => sendJson(body));
      return res;
    };
    return next();
  } catch (error) {
    return next(error);
  }
};
