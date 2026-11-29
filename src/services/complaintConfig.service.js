import crypto from 'crypto';
import {
  STATUSES, PRIORITIES, CATEGORIES, ACTIONS, VALIDATION, ATTACHMENTS, RATE_LIMITS, IDEMPOTENCY,
  DUPLICATE_DETECTION, REOPEN, FEEDBACK, CANCEL, LABELS, MESSAGES, CONFIG_CACHE_SECONDS,
} from '../config/complaints.js';
import attachmentService from './complaintAttachment.service.js';

const MB = 1024 * 1024;
const sizeLabel = (bytes) => (bytes >= MB ? `${Math.round((bytes / MB) * 10) / 10} MB` : `${Math.round(bytes / 1024)} KB`);

/**
 * Everything the complaint screens need to draw and validate themselves, in one response:
 * categories, priorities, statuses, validation rules, rate-limit rules and all UI text.
 *
 * It is built from `src/config/complaints.js`, the same values the API enforces, so the app and
 * the server can never disagree.
 */
class ComplaintConfigService {
  build(viewer = { type: 'RESIDENT' }) {
    const body = {
      locale: 'en',
      viewer: { type: viewer.type },

      categories: CATEGORIES.map((c) => ({
        id: c.id,
        label: c.label,
        icon: c.icon,
        description: c.description,
        defaultPriority: c.defaultPriority,
        subCategories: c.subCategories.map((s) => ({ id: s.id, label: s.label, defaultPriority: s.defaultPriority ?? c.defaultPriority })),
      })),
      priorities: PRIORITIES.map((p) => ({ code: p.code, label: p.label, colorHex: p.colorHex, selectable: p.selectableByResident })),
      statuses: STATUSES.map((s) => ({
        code: s.code, label: s.label, colorHex: s.colorHex, description: s.description, isOpen: s.isOpen, isFinal: s.isFinal,
      })),
      actions: ACTIONS.filter((a) => (viewer.type === 'RESIDENT'
        ? ['CANCEL', 'COMMENT', 'ADD_ATTACHMENT', 'FEEDBACK', 'REOPEN'].includes(a.code)
        : true)),

      validation: {
        title: VALIDATION.title,
        description: VALIDATION.description,
        comment: VALIDATION.comment,
        cancelReason: VALIDATION.cancelReason,
        reopenReason: VALIDATION.reopenReason,
        rating: VALIDATION.rating,
        review: VALIDATION.review,
        search: VALIDATION.search,
        pageSize: VALIDATION.pageSize,
      },
      attachments: {
        uploadsEnabled: attachmentService.isConfigured(),
        maxFilesPerTicket: ATTACHMENTS.maxFilesPerTicket,
        maxFilesPerComment: ATTACHMENTS.maxFilesPerComment,
        maxFileSizeBytes: ATTACHMENTS.maxFileSizeBytes,
        maxFileSizeLabel: sizeLabel(ATTACHMENTS.maxFileSizeBytes),
        allowedMimeTypes: Object.keys(ATTACHMENTS.allowedTypes),
        allowedExtensions: attachmentService.allowedExtensions,
        maxFileNameLength: VALIDATION.fileName.maxLength,
        uploadUrlTtlSeconds: ATTACHMENTS.uploadUrlTtlSeconds,
        signedUrlTtlSeconds: ATTACHMENTS.signedUrlTtlSeconds,
      },
      rateLimits: Object.fromEntries(Object.entries(RATE_LIMITS).map(([name, rules]) => [name, rules.map((r) => ({ ...r }))])),
      idempotency: {
        header: IDEMPOTENCY.header,
        keyPattern: IDEMPOTENCY.keyPattern,
        ttlSeconds: IDEMPOTENCY.ttlSeconds,
        requiredFor: IDEMPOTENCY.requiredFor,
        optionalFor: IDEMPOTENCY.optionalFor,
      },
      duplicateDetection: {
        enabled: DUPLICATE_DETECTION.enabled,
        forceCreateSupported: DUPLICATE_DETECTION.forceCreateSupported,
      },
      cancel: { allowedStatuses: CANCEL.allowedStatuses, requiresUnassigned: CANCEL.requiresUnassigned },
      feedback: { allowedStatuses: FEEDBACK.allowedStatuses },
      reopen: { windowDays: REOPEN.windowDays, maxReopens: REOPEN.maxReopens, allowedFromStatuses: REOPEN.allowedFromStatuses },

      labels: { ...LABELS },
      messages: { ...MESSAGES },
    };

    // Changes whenever anything above changes, so the app knows when to refresh its copy.
    const version = crypto.createHash('sha1').update(JSON.stringify(body)).digest('hex').slice(0, 12);
    return { version, cacheSeconds: CONFIG_CACHE_SECONDS, ...body };
  }
}

export default new ComplaintConfigService();
