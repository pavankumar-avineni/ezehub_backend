import crypto from 'crypto';
import prisma from '../config/database.js';
import cloudinary from '../config/cloudinary.js';
import config from '../config/index.js';
import logger from '../utils/logger.js';
import { AppError, ValidationError } from '../utils/errors.js';
import { ATTACHMENTS, MESSAGES, VALIDATION } from '../config/complaints.js';

const MB = 1024 * 1024;
// Cloudinary stores images and PDFs as "image" resources. Files are private ("authenticated").
const RESOURCE_TYPE = 'image';
const DELIVERY_TYPE = 'authenticated';
// A presign that was never used is ignored after this long.
const PENDING_MAX_AGE_MS = 2 * 60 * 60 * 1000;

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? ''));
const humanSize = (bytes) => (bytes >= MB ? `${Math.round((bytes / MB) * 10) / 10} MB` : `${Math.round(bytes / 1024)} KB`);
const extensionOf = (name) => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');
const kindOf = (mime) => (mime.startsWith('image/') ? 'IMAGE' : 'DOCUMENT');

const failure = (code, status = 422, values = {}) => new AppError(fill(MESSAGES[code], values), status, [{ code, ...values }]);

/** Files for complaints: direct, signed uploads to private cloud storage. */
class ComplaintAttachmentService {
  isConfigured() {
    return Boolean(config.cloudinary.cloudName && config.cloudinary.apiKey && config.cloudinary.apiSecret);
  }

  get allowedExtensions() {
    return [...new Set(Object.values(ATTACHMENTS.allowedTypes).flat())];
  }

  /** Check the file the app says it wants to upload against the rules in the config. */
  validateMetadata({ fileName, mimeType, size }) {
    const problems = [];
    const allowedMimes = Object.keys(ATTACHMENTS.allowedTypes);
    const allowedLabel = this.allowedExtensions.map((e) => e.toUpperCase()).join(', ');

    if (!allowedMimes.includes(mimeType)) {
      throw failure('ATTACHMENT_TYPE_NOT_ALLOWED', 422, { allowedTypes: allowedLabel });
    }
    const ext = extensionOf(fileName);
    if (!ATTACHMENTS.allowedTypes[mimeType].includes(ext)) {
      problems.push({ field: 'fileName', message: `File extension must match the file type (${ATTACHMENTS.allowedTypes[mimeType].join(', ')})` });
    }
    if (fileName.length > VALIDATION.fileName.maxLength) {
      problems.push({ field: 'fileName', message: `File name can be at most ${VALIDATION.fileName.maxLength} characters` });
    }
    if (/[\\/\0]/.test(fileName)) {
      problems.push({ field: 'fileName', message: 'File name cannot contain slashes' });
    }
    if (size > ATTACHMENTS.maxFileSizeBytes) {
      throw failure('ATTACHMENT_TOO_LARGE', 422, { maxSize: humanSize(ATTACHMENTS.maxFileSizeBytes) });
    }
    if (problems.length) throw new ValidationError('Invalid file', problems);
  }

  /** Files already on the ticket plus presigned ones that may still be uploaded. */
  async countForTicket(complaintId, db = prisma) {
    return db.complaintAttachment.count({
      where: {
        complaintId,
        OR: [
          { status: 'ATTACHED' },
          { status: 'PENDING', presignExpiresAt: { gt: new Date(Date.now() - PENDING_MAX_AGE_MS) } },
        ],
      },
    });
  }

  /**
   * Create a signed upload. The app posts the file straight to `uploadUrl` with `fields`.
   * The signature also fixes the storage key, the privacy type and the allowed formats.
   */
  async presign(actor, complaint, meta) {
    if (!this.isConfigured()) throw failure('ATTACHMENTS_UNAVAILABLE', 503);
    this.validateMetadata(meta);

    const used = await this.countForTicket(complaint.id);
    if (used >= ATTACHMENTS.maxFilesPerTicket) {
      throw failure('ATTACHMENT_LIMIT_REACHED', 409, { max: ATTACHMENTS.maxFilesPerTicket });
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + ATTACHMENTS.uploadUrlTtlSeconds * 1000);
    const fileKey = `ezehub/${complaint.tenantId}/complaints/${complaint.id}/${crypto.randomBytes(16).toString('hex')}`;

    const signed = {
      allowed_formats: this.allowedExtensions.join(','),
      public_id: fileKey,
      timestamp: Math.floor(now.getTime() / 1000),
      type: DELIVERY_TYPE,
    };
    const signature = cloudinary.utils.api_sign_request(signed, config.cloudinary.apiSecret);

    const row = await prisma.complaintAttachment.create({
      data: {
        tenantId: complaint.tenantId,
        complaintId: complaint.id,
        fileKey,
        resourceType: RESOURCE_TYPE,
        fileName: meta.fileName,
        mimeType: meta.mimeType,
        size: meta.size,
        uploadedByType: actor.type,
        uploadedById: actor.id,
        presignExpiresAt: expiresAt,
      },
    });

    return {
      attachmentId: row.id,
      uploadUrl: `https://api.cloudinary.com/v1_1/${config.cloudinary.cloudName}/${RESOURCE_TYPE}/upload`,
      method: 'POST',
      contentType: 'multipart/form-data',
      fileFieldName: 'file',
      // Send every one of these as a form field together with the file. Do not change them.
      fields: { ...signed, api_key: config.cloudinary.apiKey, signature },
      fileKey,
      expiresAt: expiresAt.toISOString(),
      maxFileSizeBytes: ATTACHMENTS.maxFileSizeBytes,
    };
  }

  /**
   * Check that each file key was presigned for this ticket by this person and was really uploaded,
   * then return the rows. Throws a 422 for anything that does not check out.
   */
  async resolveForAttach(actor, complaint, fileKeys, tx = prisma) {
    const unique = [...new Set(fileKeys)];
    if (!unique.length) return [];
    if (unique.length > ATTACHMENTS.maxFilesPerComment) {
      throw failure('ATTACHMENT_LIMIT_REACHED', 409, { max: ATTACHMENTS.maxFilesPerComment });
    }

    const rows = await tx.complaintAttachment.findMany({
      where: {
        fileKey: { in: unique },
        complaintId: complaint.id,
        tenantId: complaint.tenantId,
        uploadedByType: actor.type,
        uploadedById: actor.id,
        status: 'PENDING',
        createdAt: { gt: new Date(Date.now() - PENDING_MAX_AGE_MS) },
      },
    });
    if (rows.length !== unique.length) throw failure('ATTACHMENT_NOT_FOUND');
    return rows;
  }

  /** Ask the storage provider whether the file exists, and check its real size and format. */
  async verifyUploaded(row) {
    if (!this.isConfigured()) throw failure('ATTACHMENTS_UNAVAILABLE', 503);

    let info;
    try {
      info = await cloudinary.api.resource(row.fileKey, { resource_type: row.resourceType, type: DELIVERY_TYPE });
    } catch (error) {
      const status = error?.http_code ?? error?.error?.http_code;
      if (status === 404) throw failure('ATTACHMENT_NOT_UPLOADED');
      logger.error({ err: error?.message || error?.error?.message, fileKey: row.fileKey }, 'Could not verify attachment');
      throw failure('ATTACHMENTS_UNAVAILABLE', 503);
    }

    const format = String(info.format || '').toLowerCase();
    const allowedFormats = ATTACHMENTS.allowedTypes[row.mimeType] || [];
    const bad = info.bytes > ATTACHMENTS.maxFileSizeBytes
      ? failure('ATTACHMENT_TOO_LARGE', 422, { maxSize: humanSize(ATTACHMENTS.maxFileSizeBytes) })
      : (!allowedFormats.includes(format) ? failure('ATTACHMENT_TYPE_NOT_ALLOWED', 422, { allowedTypes: this.allowedExtensions.join(', ') }) : null);
    if (bad) {
      await this.deleteFile(row).catch(() => {});
      throw bad;
    }
    return { size: info.bytes, format };
  }

  async deleteFile(row) {
    await cloudinary.uploader.destroy(row.fileKey, { resource_type: row.resourceType, type: DELIVERY_TYPE, invalidate: true });
  }

  /** Time-limited link to view or download one private file. */
  signedUrl(row) {
    if (!this.isConfigured() || row.status !== 'ATTACHED') return null;
    const expiresAtSeconds = Math.floor(Date.now() / 1000) + ATTACHMENTS.signedUrlTtlSeconds;
    const url = cloudinary.utils.private_download_url(row.fileKey, row.format || extensionOf(row.fileName), {
      resource_type: row.resourceType,
      type: DELIVERY_TYPE,
      expires_at: expiresAtSeconds,
      attachment: false,
    });
    return { url, urlExpiresAt: new Date(expiresAtSeconds * 1000).toISOString() };
  }

  /** What the API returns for an attached file. `names` maps "TYPE:id" to a display name. */
  view(row, names = new Map()) {
    const link = this.signedUrl(row);
    return {
      id: row.id,
      commentId: row.commentId,
      fileName: row.fileName,
      mimeType: row.mimeType,
      size: row.size,
      kind: kindOf(row.mimeType),
      url: link?.url ?? null,
      urlExpiresAt: link?.urlExpiresAt ?? null,
      uploadedBy: { type: row.uploadedByType, name: names.get(`${row.uploadedByType}:${row.uploadedById}`) ?? null },
      createdAt: row.attachedAt || row.createdAt,
    };
  }
}

export default new ComplaintAttachmentService();
