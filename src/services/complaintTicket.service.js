import prisma from '../config/database.js';
import logger from '../utils/logger.js';
import { AppError, TooManyRequestsError } from '../utils/errors.js';
import { parsePagination } from '../utils/response.js';
import { titleSimilarity } from '../utils/textSimilarity.js';
import {
  STATUS_CODES, OPEN_STATUS_CODES, statusMeta, priorityMeta, PRIORITIES, DEFAULT_PRIORITY,
  categoryById, subCategoryById, legacyCategoryId, ATTACHMENTS, RATE_LIMITS, DUPLICATE_DETECTION,
  REOPEN, FEEDBACK, CANCEL, MESSAGES,
} from '../config/complaints.js';
import attachmentService from './complaintAttachment.service.js';
import configService from './complaintConfig.service.js';

const MANAGE = 'complaints:manage';
const TX = { maxWait: 10000, timeout: 20000 };
const TICKET_PREFIX = 'CMP';
const ASSIGNABLE_STATUSES = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'REOPENED'];

const fill = (text, values = {}) => String(text).replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? ''));
const fail = (code, status = 409, values = {}, data = null) => (
  new AppError(fill(MESSAGES[code] || code, values), status, [{ code }], data ? { data } : {})
);
const fullName = (p) => [p?.firstName, p?.lastName].filter(Boolean).join(' ').trim();
const formatDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const humanWait = (seconds) => {
  const s = Math.ceil(seconds);
  if (s < 90) return `${s} second${s === 1 ? '' : 's'}`;
  if (s < 5400) return `${Math.ceil(s / 60)} minutes`;
  return `${Math.ceil(s / 3600)} hours`;
};
const normaliseAuthor = (userType) => (userType === 'RESIDENT' ? 'RESIDENT' : 'STAFF');

const INCLUDE = {
  building: { select: { id: true, name: true } },
  room: { select: { id: true, name: true, number: true } },
  assignedStaff: { select: { id: true, firstName: true, lastName: true, designation: true, tenantUserId: true } },
  resident: { select: { id: true, firstName: true, lastName: true, phone: true } },
  _count: { select: { comments: true, files: { where: { status: 'ATTACHED' } } } },
};

class ComplaintTicketService {
  // ─── who is calling ───────────────────────────────────────────

  /** Turn `req.user` into the small actor object used everywhere below. */
  actorFromUser(user) {
    if (user.scope === 'RESIDENT') {
      return { type: 'RESIDENT', id: user.userId || user.id, name: fullName(user) || 'Resident', tenantId: user.tenantId, permissions: [] };
    }
    return { type: 'STAFF', id: user.id, name: fullName(user) || 'Staff', tenantId: user.tenantId, permissions: user.permissions || [] };
  }

  canManage(actor) {
    return actor.type === 'STAFF' && actor.permissions.includes(MANAGE);
  }

  getConfig(actor) {
    return configService.build({ type: actor.type });
  }

  // ─── loading and shaping ──────────────────────────────────────

  async _load(actor, id) {
    const where = { id, tenantId: actor.tenantId, deletedAt: null };
    if (actor.type === 'RESIDENT') where.residentId = actor.id;
    const complaint = await prisma.complaint.findFirst({ where, include: INCLUDE });
    if (!complaint) throw fail('NOT_FOUND', 404);
    return complaint;
  }

  /** When the resident may reopen until, and why not if they cannot. */
  reopenState(c, now = new Date()) {
    const marks = [c.resolvedAt, c.closedAt].filter(Boolean).map((d) => d.getTime());
    const base = marks.length ? Math.max(...marks) : c.updatedAt.getTime();
    const deadline = new Date(base + REOPEN.windowDays * 86400000);
    let reasonCode = null;
    if (!REOPEN.allowedFromStatuses.includes(c.status)) reasonCode = 'REOPEN_NOT_ALLOWED';
    else if (c.reopenCount >= REOPEN.maxReopens) reasonCode = 'REOPEN_LIMIT_REACHED';
    else if (now > deadline) reasonCode = 'REOPEN_WINDOW_EXPIRED';
    return { allowed: !reasonCode, reasonCode, deadline: REOPEN.allowedFromStatuses.includes(c.status) ? deadline : null };
  }

  allowedActions(c, actor) {
    const actions = [];
    const cancelled = c.status === 'CANCELLED';
    const attached = c._count?.files ?? 0;
    if (actor.type === 'RESIDENT') {
      if (CANCEL.allowedStatuses.includes(c.status) && !c.assignedStaffId) actions.push('CANCEL');
      if (!cancelled) {
        actions.push('COMMENT');
        if (attached < ATTACHMENTS.maxFilesPerTicket) actions.push('ADD_ATTACHMENT');
      }
      if (FEEDBACK.allowedStatuses.includes(c.status) && c.rating == null) actions.push('FEEDBACK');
      if (this.reopenState(c).allowed) actions.push('REOPEN');
    } else if (!cancelled) {
      actions.push('COMMENT');
      if (attached < ATTACHMENTS.maxFilesPerTicket) actions.push('ADD_ATTACHMENT');
      if (this.canManage(actor)) {
        if (ASSIGNABLE_STATUSES.includes(c.status)) actions.push('ASSIGN');
        actions.push('UPDATE_STATUS');
      }
    }
    return actions;
  }

  _item(c, actor) {
    const status = statusMeta(c.status);
    const priority = priorityMeta(c.priority);
    const item = {
      id: c.id,
      ticketNumber: c.ticketNumber,
      title: c.title,
      description: c.description,
      category: c.category,
      categoryId: c.categoryId,
      subCategoryId: c.subCategoryId,
      subCategory: c.categoryId && c.subCategoryId ? (subCategoryById(c.categoryId, c.subCategoryId)?.label ?? null) : null,
      priority: c.priority,
      priorityLabel: priority.label,
      priorityColorHex: priority.colorHex,
      status: c.status,
      statusLabel: status.label,
      statusColorHex: status.colorHex,
      buildingId: c.buildingId,
      building: c.building ? { id: c.building.id, name: c.building.name } : null,
      roomId: c.roomId,
      room: c.room ? { id: c.room.id, name: c.room.name, number: c.room.number } : null,
      assignedStaff: c.assignedStaff
        ? {
          id: c.assignedStaff.id,
          name: fullName(c.assignedStaff),
          firstName: c.assignedStaff.firstName,
          lastName: c.assignedStaff.lastName,
          designation: c.assignedStaff.designation,
        }
        : null,
      commentCount: c._count?.comments ?? 0,
      attachmentCount: c._count?.files ?? 0,
      rating: c.rating,
      reopenCount: c.reopenCount,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      resolvedAt: c.resolvedAt,
      closedAt: c.closedAt,
      cancelledAt: c.cancelledAt,
      allowedActions: this.allowedActions(c, actor),
    };
    if (actor.type === 'STAFF' && c.resident) {
      item.resident = { id: c.resident.id, name: fullName(c.resident), phone: c.resident.phone };
    }
    return item;
  }

  /** Display names for "TYPE:id" keys (residents and staff logins). */
  async _names(pairs) {
    const residentIds = new Set();
    const userIds = new Set();
    pairs.forEach(([type, id]) => { if (id) (type === 'RESIDENT' ? residentIds : userIds).add(id); });
    const [residents, users] = await Promise.all([
      residentIds.size ? prisma.resident.findMany({ where: { id: { in: [...residentIds] } }, select: { id: true, firstName: true, lastName: true } }) : [],
      userIds.size ? prisma.tenantUser.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, firstName: true, lastName: true } }) : [],
    ]);
    const map = new Map();
    residents.forEach((r) => map.set(`RESIDENT:${r.id}`, fullName(r)));
    users.forEach((u) => map.set(`STAFF:${u.id}`, fullName(u)));
    return map;
  }

  _eventTitle(e) {
    const meta = e.metadata || {};
    switch (e.type) {
      case 'CREATED': return 'Complaint raised';
      case 'ASSIGNED': return meta.staffName ? `Assigned to ${meta.staffName}` : 'Assigned to staff';
      case 'STATUS_CHANGED': return `Status changed to ${statusMeta(e.toStatus).label}`;
      case 'CANCELLED': return 'Cancelled by resident';
      case 'FEEDBACK': return meta.rating ? `Rated ${meta.rating} out of 5` : 'Feedback submitted';
      case 'REOPENED': return 'Reopened by resident';
      default: return e.type;
    }
  }

  async _detail(c, actor) {
    const [events, files] = await Promise.all([
      prisma.complaintEvent.findMany({ where: { complaintId: c.id }, orderBy: { createdAt: 'asc' } }),
      prisma.complaintAttachment.findMany({ where: { complaintId: c.id, status: 'ATTACHED' }, orderBy: { attachedAt: 'asc' } }),
    ]);
    const names = await this._names(files.map((f) => [f.uploadedByType, f.uploadedById]));
    const reopen = this.reopenState(c);

    return {
      ...this._item(c, actor),
      resolution: c.resolution,
      cancelReason: c.cancelReason,
      feedback: c.rating != null ? { rating: c.rating, review: c.review, submittedAt: c.feedbackAt } : null,
      reopenInfo: {
        reopenCount: c.reopenCount,
        maxReopens: REOPEN.maxReopens,
        windowDays: REOPEN.windowDays,
        canReopen: reopen.allowed,
        reasonCode: reopen.reasonCode,
        reopenUntil: reopen.deadline,
        lastReopenedAt: c.lastReopenedAt,
      },
      timeline: events.map((e) => ({
        id: e.id,
        type: e.type,
        title: this._eventTitle(e),
        message: e.message,
        fromStatus: e.fromStatus,
        status: e.toStatus,
        statusLabel: e.toStatus ? statusMeta(e.toStatus).label : null,
        statusColorHex: e.toStatus ? statusMeta(e.toStatus).colorHex : null,
        actor: { type: e.actorType, name: e.actorName },
        createdAt: e.createdAt,
      })),
      attachments: files.map((f) => attachmentService.view(f, names)),
    };
  }

  // ─── building blocks ──────────────────────────────────────────

  async _event(tx, complaintId, { type, fromStatus = null, toStatus = null, actor, message = null, metadata = null }) {
    return tx.complaintEvent.create({
      data: {
        complaintId,
        type,
        fromStatus,
        toStatus,
        actorType: actor.type,
        actorId: actor.id,
        actorName: actor.name,
        message,
        ...(metadata && { metadata }),
      },
    });
  }

  /** Next CMP-000123 for this tenant. The upsert is one atomic statement, so two requests never get the same number. */
  async _nextTicketNumber(tx, tenantId) {
    const row = await tx.complaintSequence.upsert({
      where: { tenantId },
      create: { tenantId, lastValue: 1 },
      update: { lastValue: { increment: 1 } },
    });
    return `${TICKET_PREFIX}-${String(row.lastValue).padStart(6, '0')}`;
  }

  async _lock(tx, key) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }

  /**
   * Run `work` inside a transaction after checking every rate-limit rule.
   * A per-user lock makes check + insert one step, so parallel requests cannot slip past the limit.
   * `fetchTimes(tx, since)` returns the creation times (oldest first) of what is being limited.
   */
  async _limited(ruleName, actor, fetchTimes, work) {
    const rules = RATE_LIMITS[ruleName] || [];
    return prisma.$transaction(async (tx) => {
      if (rules.length) {
        await this._lock(tx, `${ruleName}:${actor.id}`);
        const now = Date.now();
        let wait = 0;
        for (const rule of rules) {
          const times = await fetchTimes(tx, new Date(now - rule.windowSeconds * 1000));
          if (times.length >= rule.max) {
            const pivot = times[times.length - rule.max];
            wait = Math.max(wait, (pivot.getTime() + rule.windowSeconds * 1000 - now) / 1000);
          }
        }
        if (wait > 0) throw new TooManyRequestsError(fill(MESSAGES.RATE_LIMITED, { retryAfter: humanWait(wait) }), wait);
      }
      return work(tx);
    }, TX);
  }

  /** Tell people about a change. A failure here never fails the request. */
  async _notify(tenantId, recipients, { title, message, complaint }) {
    try {
      const rows = recipients.filter((r) => r.userId).map((r) => ({
        tenantId,
        userId: r.userId,
        userType: r.userType,
        title,
        message,
        channel: 'IN_APP',
        status: 'PENDING',
        data: { type: 'COMPLAINT', complaintId: complaint.id, ticketNumber: complaint.ticketNumber },
      }));
      if (rows.length) await prisma.notification.createMany({ data: rows });
    } catch (error) {
      logger.warn({ err: error.message }, 'Could not create complaint notification');
    }
  }

  _notifyResident(complaint, content) {
    return this._notify(complaint.tenantId, [{ userId: complaint.residentId, userType: 'RESIDENT' }], { ...content, complaint });
  }

  /** Staff who manage complaints plus whoever the ticket is assigned to. */
  async _notifyStaff(complaint, content, exceptUserId = null) {
    try {
      const managers = await prisma.tenantUser.findMany({
        where: {
          tenantId: complaint.tenantId,
          isActive: true,
          deletedAt: null,
          role: { permissions: { some: { permission: { code: MANAGE } } } },
        },
        select: { id: true },
      });
      const ids = new Set(managers.map((m) => m.id));
      const assignedUser = complaint.assignedStaff?.tenantUserId
        ?? (complaint.assignedStaffId
          ? (await prisma.staff.findUnique({ where: { id: complaint.assignedStaffId }, select: { tenantUserId: true } }))?.tenantUserId
          : null);
      if (assignedUser) ids.add(assignedUser);
      if (exceptUserId) ids.delete(exceptUserId);
      await this._notify(complaint.tenantId, [...ids].map((userId) => ({ userId, userType: 'TENANT' })), { ...content, complaint });
    } catch (error) {
      logger.warn({ err: error.message }, 'Could not notify staff about complaint');
    }
  }

  // ─── list ─────────────────────────────────────────────────────

  async list(actor, query = {}) {
    const { page, limit, skip } = parsePagination(query);
    const base = { tenantId: actor.tenantId, deletedAt: null };
    if (actor.type === 'RESIDENT') base.residentId = actor.id;
    else {
      if (query.buildingId) base.buildingId = query.buildingId;
      if (query.assignedStaffId) base.assignedStaffId = query.assignedStaffId;
      if (query.residentId) base.residentId = query.residentId;
    }
    if (query.categoryId) base.categoryId = query.categoryId;
    if (query.priority) base.priority = query.priority;
    const search = String(query.search || '').trim();
    if (search) {
      base.OR = [
        { ticketNumber: { contains: search, mode: 'insensitive' } },
        { title: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ];
    }

    const statuses = (Array.isArray(query.status) ? query.status : String(query.status || '').split(','))
      .map((s) => s.trim().toUpperCase()).filter((s) => STATUS_CODES.includes(s));
    const where = statuses.length ? { ...base, status: { in: statuses } } : base;

    const sortOrder = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const sortBy = ['createdAt', 'updatedAt', 'priority'].includes(query.sortBy) ? query.sortBy : 'createdAt';
    const orderBy = sortBy === 'createdAt' ? [{ createdAt: sortOrder }] : [{ [sortBy]: sortOrder }, { createdAt: 'desc' }];

    const [rows, total, grouped] = await Promise.all([
      prisma.complaint.findMany({ where, include: INCLUDE, orderBy, skip, take: limit }),
      prisma.complaint.count({ where }),
      prisma.complaint.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
    ]);

    const counts = Object.fromEntries(STATUS_CODES.map((code) => [code, 0]));
    let all = 0;
    grouped.forEach((g) => { counts[g.status] = g._count._all; all += g._count._all; });

    return { items: rows.map((c) => this._item(c, actor)), pagination: { page, limit, total }, counts: { ALL: all, ...counts } };
  }

  async get(actor, id) {
    return this._detail(await this._load(actor, id), actor);
  }

  // ─── duplicates ───────────────────────────────────────────────

  async _residentBed(actor) {
    const resident = await prisma.resident.findFirst({
      where: { id: actor.id, tenantId: actor.tenantId, deletedAt: null },
      select: { id: true, bed: { select: { buildingId: true, roomId: true } } },
    });
    if (!resident) throw fail('NOT_FOUND', 404);
    if (!resident.bed) throw fail('NO_BED_ASSIGNED', 409);
    return resident.bed;
  }

  async _findDuplicate(actor, buildingId, { categoryId, subCategoryId, title }) {
    if (!DUPLICATE_DETECTION.enabled) return null;
    const candidates = await prisma.complaint.findMany({
      where: { tenantId: actor.tenantId, buildingId, deletedAt: null, status: { in: OPEN_STATUS_CODES } },
      orderBy: { createdAt: 'desc' },
      take: DUPLICATE_DETECTION.candidateLimit,
      select: { id: true, ticketNumber: true, title: true, status: true, categoryId: true, subCategoryId: true, residentId: true, createdAt: true },
    });

    let best = null;
    for (const c of candidates) {
      const sameCategory = Boolean(categoryId) && c.categoryId === categoryId;
      const sameSub = sameCategory && subCategoryId && subCategoryId !== 'OTHER' && c.subCategoryId === subCategoryId;
      const similarity = title ? titleSimilarity(title, c.title) : 0;
      const isMatch = sameSub
        || (sameCategory && similarity >= DUPLICATE_DETECTION.sameCategoryTitleThreshold)
        || similarity >= DUPLICATE_DETECTION.anyCategoryTitleThreshold;
      if (!isMatch) continue;
      const score = (sameSub ? 1 : 0) + similarity;
      if (!best || score > best.score) best = { score, ticket: c };
    }
    return best?.ticket ?? null;
  }

  _duplicateResult(actor, ticket) {
    if (!ticket) return { isDuplicate: false, warningMessage: null, existingTicket: null };
    const isOwnTicket = ticket.residentId === actor.id;
    return {
      isDuplicate: true,
      warningMessage: fill(isOwnTicket ? MESSAGES.DUPLICATE_OWN_COMPLAINT : MESSAGES.DUPLICATE_COMPLAINT, {
        ticketNumber: ticket.ticketNumber, date: formatDate(ticket.createdAt),
      }),
      existingTicket: {
        id: ticket.id,
        ticketNumber: ticket.ticketNumber,
        title: ticket.title,
        status: ticket.status,
        statusLabel: statusMeta(ticket.status).label,
        isOwnTicket,
        createdAt: ticket.createdAt,
      },
    };
  }

  async checkDuplicate(actor, input) {
    this._assertCategory(input);
    const bed = await this._residentBed(actor);
    const ticket = await this._findDuplicate(actor, bed.buildingId, input);
    return this._duplicateResult(actor, ticket);
  }

  _assertCategory({ categoryId, subCategoryId }) {
    const category = categoryById(categoryId);
    if (!category) throw fail('CATEGORY_INVALID', 422);
    if (subCategoryId && !subCategoryById(categoryId, subCategoryId)) throw fail('SUBCATEGORY_INVALID', 422);
    return category;
  }

  // ─── create ───────────────────────────────────────────────────

  /** Resident raises a complaint (from the app). */
  async create(actor, input) {
    const category = this._assertCategory(input);
    const sub = input.subCategoryId ? subCategoryById(category.id, input.subCategoryId) : null;

    const priorityCode = input.priority || sub?.defaultPriority || category.defaultPriority || DEFAULT_PRIORITY;
    const priority = PRIORITIES.find((p) => p.code === priorityCode);
    if (!priority || !priority.selectableByResident) throw fail('PRIORITY_NOT_ALLOWED', 422);

    const bed = await this._residentBed(actor);

    if (!input.forceCreate) {
      const ticket = await this._findDuplicate(actor, bed.buildingId, input);
      if (ticket) {
        const result = this._duplicateResult(actor, ticket);
        throw new AppError(result.warningMessage, 409, [{ code: 'DUPLICATE_COMPLAINT' }], { data: result });
      }
    }

    const created = await this._limited(
      'createComplaint',
      actor,
      async (tx, since) => (await tx.complaint.findMany({
        where: { residentId: actor.id, createdAt: { gte: since } }, select: { createdAt: true }, orderBy: { createdAt: 'asc' },
      })).map((r) => r.createdAt),
      async (tx) => {
        const ticketNumber = await this._nextTicketNumber(tx, actor.tenantId);
        const complaint = await tx.complaint.create({
          data: {
            tenantId: actor.tenantId,
            residentId: actor.id,
            buildingId: bed.buildingId,
            roomId: bed.roomId,
            ticketNumber,
            title: input.title.trim(),
            description: input.description.trim(),
            category: category.label,
            categoryId: category.id,
            subCategoryId: sub?.id ?? null,
            priority: priority.code,
          },
        });
        await this._event(tx, complaint.id, { type: 'CREATED', toStatus: 'OPEN', actor, message: null });
        return complaint;
      },
    );

    this._notifyStaff(created, {
      title: 'New complaint',
      message: `${created.ticketNumber}: ${created.title}`,
    });

    const full = await this._load(actor, created.id);
    return { complaint: await this._detail(full, actor), message: fill(MESSAGES.complaintCreated, { ticketNumber: created.ticketNumber }) };
  }

  /** Staff logs a complaint for a resident (older `POST /tenant/complaints`). */
  async staffCreate(actor, data) {
    const resident = await prisma.resident.findFirst({ where: { id: data.residentId, tenantId: actor.tenantId, deletedAt: null }, select: { id: true } });
    if (!resident) throw fail('NOT_FOUND', 404);
    const categoryId = data.categoryId && categoryById(data.categoryId) ? data.categoryId : legacyCategoryId(data.category);
    const category = categoryById(categoryId);

    const complaint = await prisma.$transaction(async (tx) => {
      const ticketNumber = await this._nextTicketNumber(tx, actor.tenantId);
      const row = await tx.complaint.create({
        data: {
          tenantId: actor.tenantId,
          residentId: data.residentId,
          buildingId: data.buildingId,
          roomId: data.roomId ?? null,
          ticketNumber,
          title: data.title,
          description: data.description,
          category: data.category || category.label,
          categoryId,
          subCategoryId: data.subCategoryId && subCategoryById(categoryId, data.subCategoryId) ? data.subCategoryId : null,
          priority: data.priority || DEFAULT_PRIORITY,
        },
      });
      await this._event(tx, row.id, { type: 'CREATED', toStatus: 'OPEN', actor, message: 'Logged by staff' });
      return row;
    }, TX);

    this._notifyResident(complaint, { title: 'Complaint logged', message: `${complaint.ticketNumber}: ${complaint.title}` });
    return this._detail(await this._load(actor, complaint.id), actor);
  }

  // ─── cancel / feedback / reopen (resident) ────────────────────

  async cancel(actor, id, { reason } = {}) {
    const current = await this._load(actor, id);
    const text = reason?.trim() || null;

    const done = await prisma.$transaction(async (tx) => {
      // One conditional UPDATE: it only succeeds while nobody has been assigned.
      const res = await tx.complaint.updateMany({
        where: { id, residentId: actor.id, tenantId: actor.tenantId, status: { in: CANCEL.allowedStatuses }, assignedStaffId: null },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: text },
      });
      if (res.count === 0) return false;
      await this._event(tx, id, { type: 'CANCELLED', fromStatus: current.status, toStatus: 'CANCELLED', actor, message: text });
      return true;
    }, TX);

    if (!done) {
      const now = await prisma.complaint.findUnique({ where: { id }, select: { status: true, assignedStaffId: true } });
      if (now?.status === 'CANCELLED') throw fail('COMPLAINT_ALREADY_CANCELLED');
      if (now?.assignedStaffId) throw fail('COMPLAINT_ALREADY_ASSIGNED');
      throw fail('COMPLAINT_NOT_CANCELLABLE');
    }

    const updated = await this._load(actor, id);
    this._notifyStaff(updated, { title: 'Complaint cancelled', message: `${updated.ticketNumber} was cancelled by the resident.` });
    return { complaint: await this._detail(updated, actor), message: fill(MESSAGES.complaintCancelled, { ticketNumber: updated.ticketNumber }) };
  }

  async feedback(actor, id, { rating, review }) {
    await this._load(actor, id);
    const text = review?.trim() || null;

    const done = await prisma.$transaction(async (tx) => {
      const res = await tx.complaint.updateMany({
        where: { id, residentId: actor.id, tenantId: actor.tenantId, status: { in: FEEDBACK.allowedStatuses }, rating: null },
        data: { rating, review: text, feedbackAt: new Date() },
      });
      if (res.count === 0) return false;
      await this._event(tx, id, { type: 'FEEDBACK', actor, message: text, metadata: { rating } });
      return true;
    }, TX);
    if (!done) throw fail('FEEDBACK_NOT_ALLOWED');

    const updated = await this._load(actor, id);
    this._notifyStaff(updated, { title: 'Feedback received', message: `${updated.ticketNumber} was rated ${rating} out of 5.` });
    return { complaint: await this._detail(updated, actor), message: MESSAGES.feedbackSubmitted };
  }

  async reopen(actor, id, { reason }) {
    const current = await this._load(actor, id);
    const state = this.reopenState(current);
    if (!state.allowed) {
      throw fail(state.reasonCode, 409, { windowDays: REOPEN.windowDays, maxReopens: REOPEN.maxReopens });
    }
    const text = reason.trim();

    const done = await prisma.$transaction(async (tx) => {
      // Only succeeds if the ticket is still in the state we checked (status and reopen count unchanged).
      const res = await tx.complaint.updateMany({
        where: { id, residentId: actor.id, tenantId: actor.tenantId, status: current.status, reopenCount: current.reopenCount },
        data: {
          status: 'REOPENED',
          reopenCount: { increment: 1 },
          lastReopenedAt: new Date(),
          resolvedAt: null,
          closedAt: null,
          resolution: null,
          rating: null,
          review: null,
          feedbackAt: null,
        },
      });
      if (res.count === 0) return false;
      await this._event(tx, id, {
        type: 'REOPENED',
        fromStatus: current.status,
        toStatus: 'REOPENED',
        actor,
        message: text,
        metadata: { previousResolution: current.resolution, previousRating: current.rating },
      });
      await tx.complaintComment.create({ data: { complaintId: id, userId: actor.id, userType: 'RESIDENT', comment: text } });
      return true;
    }, TX);
    if (!done) throw fail('REOPEN_NOT_ALLOWED');

    const updated = await this._load(actor, id);
    this._notifyStaff(updated, { title: 'Complaint reopened', message: `${updated.ticketNumber} was reopened: ${text}` });
    return { complaint: await this._detail(updated, actor), message: fill(MESSAGES.complaintReopened, { ticketNumber: updated.ticketNumber }) };
  }

  // ─── attachments and comments ─────────────────────────────────

  async presign(actor, id, meta) {
    const complaint = await this._load(actor, id);
    if (complaint.status === 'CANCELLED') throw fail('COMPLAINT_CANCELLED');
    attachmentService.validateMetadata(meta); // reject bad files before they use up the user's quota
    return this._limited(
      'presignAttachment',
      actor,
      async (tx, since) => (await tx.complaintAttachment.findMany({
        where: { uploadedByType: actor.type, uploadedById: actor.id, createdAt: { gte: since } }, select: { createdAt: true }, orderBy: { createdAt: 'asc' },
      })).map((r) => r.createdAt),
      () => attachmentService.presign(actor, complaint, meta),
    );
  }

  _commentView(row, files, names, actor) {
    const authorType = normaliseAuthor(row.userType);
    return {
      id: row.id,
      complaintId: row.complaintId,
      comment: row.comment,
      authorType,
      authorName: names.get(`${authorType}:${row.userId}`) ?? null,
      // Ids are only unique inside one table, so the author type must match too.
      isMine: row.userId === actor.id && authorType === actor.type,
      attachments: files.map((f) => attachmentService.view(f, names)),
      createdAt: row.createdAt,
    };
  }

  async listComments(actor, id, query = {}) {
    await this._load(actor, id);
    const { page, limit, skip } = parsePagination({ limit: 50, ...query });
    const where = { complaintId: id };
    const [rows, total] = await Promise.all([
      prisma.complaintComment.findMany({
        where, orderBy: { createdAt: 'asc' }, skip, take: limit,
        include: { files: { where: { status: 'ATTACHED' }, orderBy: { attachedAt: 'asc' } } },
      }),
      prisma.complaintComment.count({ where }),
    ]);
    const pairs = rows.flatMap((r) => [[normaliseAuthor(r.userType), r.userId], ...r.files.map((f) => [f.uploadedByType, f.uploadedById])]);
    const names = await this._names(pairs);
    return { items: rows.map((r) => this._commentView(r, r.files, names, actor)), pagination: { page, limit, total } };
  }

  async addComment(actor, id, { comment, attachments = [] }) {
    const complaint = await this._load(actor, id);
    if (complaint.status === 'CANCELLED') throw fail('COMPLAINT_CANCELLED');

    const fileKeys = attachments.map((a) => (typeof a === 'string' ? a : a.fileKey));
    // Verify files with the storage provider before the database transaction so the transaction stays short.
    const rows = await attachmentService.resolveForAttach(actor, complaint, fileKeys);
    const verified = [];
    for (const row of rows) {
      const info = await attachmentService.verifyUploaded(row);
      verified.push({ row, info });
    }

    const created = await this._limited(
      'addComment',
      actor,
      async (tx, since) => (await tx.complaintComment.findMany({
        where: { userType: actor.type, userId: actor.id, createdAt: { gte: since } }, select: { createdAt: true }, orderBy: { createdAt: 'asc' },
      })).map((r) => r.createdAt),
      async (tx) => {
        if (verified.length) {
          const attachedNow = await tx.complaintAttachment.count({ where: { complaintId: id, status: 'ATTACHED' } });
          if (attachedNow + verified.length > ATTACHMENTS.maxFilesPerTicket) {
            throw fail('ATTACHMENT_LIMIT_REACHED', 409, { max: ATTACHMENTS.maxFilesPerTicket });
          }
        }
        const row = await tx.complaintComment.create({
          data: { complaintId: id, userId: actor.id, userType: actor.type, comment: comment.trim() },
        });
        for (const { row: file, info } of verified) {
          const res = await tx.complaintAttachment.updateMany({
            where: { id: file.id, status: 'PENDING' },
            data: { status: 'ATTACHED', commentId: row.id, attachedAt: new Date(), size: info.size, format: info.format },
          });
          if (res.count !== 1) throw fail('ATTACHMENT_NOT_FOUND', 422);
        }
        return row;
      },
    );

    // Touch the ticket so lists sorted by "last activity" move it up.
    await prisma.complaint.update({ where: { id }, data: { updatedAt: new Date() } }).catch(() => {});

    const snippet = comment.trim().slice(0, 120);
    if (actor.type === 'RESIDENT') {
      this._notifyStaff(complaint, { title: `Reply on ${complaint.ticketNumber}`, message: snippet });
    } else {
      this._notifyResident(complaint, { title: `Reply on ${complaint.ticketNumber}`, message: snippet });
    }

    const files = await prisma.complaintAttachment.findMany({ where: { commentId: created.id, status: 'ATTACHED' } });
    const names = await this._names([[normaliseAuthor(created.userType), created.userId], ...files.map((f) => [f.uploadedByType, f.uploadedById])]);
    return { comment: this._commentView(created, files, names, actor), message: MESSAGES.commentAdded };
  }

  // ─── staff operations ─────────────────────────────────────────

  async staffAssign(actor, id, assignedStaffId) {
    const current = await this._load(actor, id);
    if (current.status === 'CANCELLED') throw fail('COMPLAINT_CANCELLED');

    const staff = await prisma.staff.findFirst({
      where: { id: assignedStaffId, tenantId: actor.tenantId, deletedAt: null },
      select: { id: true, firstName: true, lastName: true, status: true },
    });
    if (!staff) throw fail('NOT_FOUND', 404, {}, null);
    if (staff.status !== 'ACTIVE') throw new AppError('This staff member is not active', 422, [{ code: 'STAFF_NOT_ACTIVE' }]);

    const toStatus = ['OPEN', 'REOPENED'].includes(current.status) ? 'ASSIGNED' : current.status;
    const done = await prisma.$transaction(async (tx) => {
      // Fails if the resident cancelled in the meantime or somebody else changed the status.
      const res = await tx.complaint.updateMany({
        where: { id, tenantId: actor.tenantId, status: current.status },
        data: { assignedStaffId: staff.id, status: toStatus },
      });
      if (res.count === 0) return false;
      await this._event(tx, id, {
        type: 'ASSIGNED', fromStatus: current.status, toStatus, actor, metadata: { staffId: staff.id, staffName: fullName(staff) },
      });
      return true;
    }, TX);
    if (!done) {
      const now = await prisma.complaint.findUnique({ where: { id }, select: { status: true } });
      throw now?.status === 'CANCELLED' ? fail('COMPLAINT_CANCELLED') : new AppError('The complaint changed. Please reload and try again.', 409, [{ code: 'COMPLAINT_CHANGED' }]);
    }

    const updated = await this._load(actor, id);
    this._notifyResident(updated, { title: 'Complaint assigned', message: `${updated.ticketNumber} was assigned to ${fullName(staff)}.` });
    return this._detail(updated, actor);
  }

  async staffSetStatus(actor, id, { status, resolution }) {
    const current = await this._load(actor, id);
    if (current.status === 'CANCELLED') throw fail('COMPLAINT_CANCELLED');
    const note = resolution?.trim() || null;

    if (current.status === status && !note) return this._detail(current, actor);

    const now = new Date();
    const data = { status };
    if (note) data.resolution = note;
    if (status === 'RESOLVED') { data.resolvedAt = now; data.closedAt = null; }
    else if (status === 'CLOSED') { data.closedAt = now; if (!current.resolvedAt) data.resolvedAt = now; }
    else { data.resolvedAt = null; data.closedAt = null; }

    const done = await prisma.$transaction(async (tx) => {
      const res = await tx.complaint.updateMany({ where: { id, tenantId: actor.tenantId, status: current.status }, data });
      if (res.count === 0) return false;
      await this._event(tx, id, { type: 'STATUS_CHANGED', fromStatus: current.status, toStatus: status, actor, message: note });
      return true;
    }, TX);
    if (!done) {
      const latest = await prisma.complaint.findUnique({ where: { id }, select: { status: true } });
      throw latest?.status === 'CANCELLED' ? fail('COMPLAINT_CANCELLED') : new AppError('The complaint changed. Please reload and try again.', 409, [{ code: 'COMPLAINT_CHANGED' }]);
    }

    const updated = await this._load(actor, id);
    if (current.status !== status) {
      this._notifyResident(updated, { title: 'Complaint updated', message: `${updated.ticketNumber} is now ${statusMeta(status).label}.` });
    }
    return this._detail(updated, actor);
  }
}

export default new ComplaintTicketService();
