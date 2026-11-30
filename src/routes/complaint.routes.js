import { bindIdParams } from '../utils/ids.js';
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { requireFeature } from '../middleware/feature.js';
import { idempotent } from '../middleware/idempotency.js';
import { ForbiddenError } from '../utils/errors.js';
import { successResponse } from '../utils/response.js';
import { CONFIG_CACHE_SECONDS, MESSAGES } from '../config/complaints.js';
import { PERMISSIONS } from '../constants/index.js';
import complaintTickets from '../services/complaintTicket.service.js';
import {
  listComplaintsSchema, checkComplaintDuplicateSchema, createComplaintTicketSchema, cancelComplaintSchema,
  presignComplaintAttachmentSchema, listComplaintCommentsSchema, addComplaintCommentSchema,
  complaintFeedbackSchema, reopenComplaintSchema, idParamSchema, assignComplaintSchema, updateComplaintStatusSchema,
} from '../validators/index.js';

/**
 * The complaints desk, shared by the resident app and staff.
 *
 * Mounted twice (see routes/index.js and routes/resident.routes.js):
 *   /api/v1/resident/complaints  residents only (the app calls this)
 *   /api/v1/complaints           residents and staff (staff need the complaints:* permissions)
 *
 * What a caller sees and may do is decided by the actor built from `req.user`:
 * a resident only ever reaches their own complaints, staff reach every complaint of their tenant.
 */
const core = bindIdParams(Router());

const wrap = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (error) { next(error); }
};
const actorOf = (req) => complaintTickets.actorFromUser(req.user);

const residentOnly = (req, _res, next) => (
  req.user?.scope === 'RESIDENT'
    ? next()
    : next(new ForbiddenError(MESSAGES.NOT_ALLOWED, [{ code: 'RESIDENT_ONLY' }]))
);
const staffOnly = (req, _res, next) => (
  req.user?.scope === 'TENANT'
    ? next()
    : next(new ForbiddenError(MESSAGES.NOT_ALLOWED, [{ code: 'STAFF_ONLY' }]))
);
/** Residents always pass (they only see their own data). Staff need one of the permissions. */
const needs = (...permissions) => (req, _res, next) => {
  if (req.user?.scope === 'RESIDENT') return next();
  const granted = req.user?.permissions || [];
  return permissions.some((p) => granted.includes(p))
    ? next()
    : next(new ForbiddenError('Insufficient permissions'));
};

const READ = [PERMISSIONS.COMPLAINTS_READ, PERMISSIONS.COMPLAINTS_MANAGE];
const MANAGE = [PERMISSIONS.COMPLAINTS_MANAGE];

// Fixed paths come before "/:id" so "config" is never read as a complaint id.
core.get('/config', wrap(async (req, res) => {
  res.set('Cache-Control', `private, max-age=${CONFIG_CACHE_SECONDS}`);
  successResponse(res, complaintTickets.getConfig(actorOf(req)));
}));

const checkDuplicate = [residentOnly, validate(checkComplaintDuplicateSchema), wrap(async (req, res) => {
  successResponse(res, await complaintTickets.checkDuplicate(actorOf(req), req.body));
})];
core.post('/checkduplicate', ...checkDuplicate);
core.post('/check-duplicate', ...checkDuplicate);

core.get('/', needs(...READ), validate(listComplaintsSchema), wrap(async (req, res) => {
  const { items, pagination, counts } = await complaintTickets.list(actorOf(req), req.query);
  res.status(200).json({
    success: true,
    message: 'Success',
    data: items,
    meta: {
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total: pagination.total,
        totalPages: Math.ceil(pagination.total / pagination.limit),
        hasNext: pagination.page * pagination.limit < pagination.total,
        hasPrev: pagination.page > 1,
      },
      counts,
    },
  });
}));

core.post('/', residentOnly, validate(createComplaintTicketSchema), idempotent({ required: true }), wrap(async (req, res) => {
  const { complaint, message } = await complaintTickets.create(actorOf(req), req.body);
  successResponse(res, complaint, message, 201);
}));

core.get('/:id', needs(...READ), validate(idParamSchema), wrap(async (req, res) => {
  successResponse(res, await complaintTickets.get(actorOf(req), req.params.id));
}));

core.post('/:id/cancel', residentOnly, validate(cancelComplaintSchema), wrap(async (req, res) => {
  const { complaint, message } = await complaintTickets.cancel(actorOf(req), req.params.id, req.body);
  successResponse(res, complaint, message);
}));

core.post('/:id/attachments/presign', needs(...READ), validate(presignComplaintAttachmentSchema), wrap(async (req, res) => {
  successResponse(res, await complaintTickets.presign(actorOf(req), req.params.id, req.body), 'Upload URL created');
}));

core.get('/:id/comments', needs(...READ), validate(listComplaintCommentsSchema), wrap(async (req, res) => {
  const { items, pagination } = await complaintTickets.listComments(actorOf(req), req.params.id, req.query);
  res.status(200).json({
    success: true,
    message: 'Success',
    data: items,
    meta: {
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total: pagination.total,
        totalPages: Math.ceil(pagination.total / pagination.limit),
        hasNext: pagination.page * pagination.limit < pagination.total,
        hasPrev: pagination.page > 1,
      },
    },
  });
}));

core.post('/:id/comments', needs(...READ), validate(addComplaintCommentSchema), idempotent(), wrap(async (req, res) => {
  const { comment, message } = await complaintTickets.addComment(actorOf(req), req.params.id, req.body);
  successResponse(res, comment, message, 201);
}));

core.post('/:id/feedback', residentOnly, validate(complaintFeedbackSchema), wrap(async (req, res) => {
  const { complaint, message } = await complaintTickets.feedback(actorOf(req), req.params.id, req.body);
  successResponse(res, complaint, message);
}));

core.post('/:id/reopen', residentOnly, validate(reopenComplaintSchema), wrap(async (req, res) => {
  const { complaint, message } = await complaintTickets.reopen(actorOf(req), req.params.id, req.body);
  successResponse(res, complaint, message);
}));

// Staff actions (the `allowedActions` ASSIGN and UPDATE_STATUS).
core.post('/:id/assign', staffOnly, needs(...MANAGE), validate(assignComplaintSchema), wrap(async (req, res) => {
  successResponse(res, await complaintTickets.staffAssign(actorOf(req), req.params.id, req.body.assignedStaffId), 'Complaint assigned');
}));

core.post('/:id/status', staffOnly, needs(...MANAGE), validate(updateComplaintStatusSchema), wrap(async (req, res) => {
  successResponse(res, await complaintTickets.staffSetStatus(actorOf(req), req.params.id, req.body), 'Complaint status updated');
}));

/** Used inside the resident router, which already authenticates and gates features. */
export const complaintCoreRouter = core;

// Blocks writes while the tenant's subscription is on hold (same rule as /tenant).
const onHoldGuard = (req, res, next) => {
  if (req.user?.isOnHold && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return res.status(403).json({ success: false, message: 'Your subscription is on hold. Please renew to continue.' });
  }
  return next();
};

const requireResidentApp = requireFeature('RESIDENT_APP');
const requireComplaints = requireFeature('COMPLAINTS');

/** Mounted at /complaints: authenticates, rejects platform users, checks features, then runs the core router. */
const shared = bindIdParams(Router());
shared.use(authenticate);
shared.use((req, _res, next) => (
  ['RESIDENT', 'TENANT'].includes(req.user?.scope) ? next() : next(new ForbiddenError('Tenant or resident access only'))
));
shared.use((req, res, next) => (req.user.scope === 'RESIDENT' ? requireResidentApp(req, res, next) : next()));
shared.use(requireComplaints);
shared.use(onHoldGuard);
shared.use(core);

export default shared;
