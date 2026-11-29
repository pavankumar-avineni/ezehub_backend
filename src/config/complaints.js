/**
 * Complaints desk configuration.
 *
 * ONE source of truth: `GET /complaints/config` returns exactly these values, and the API enforces
 * exactly these values. Change a number or a label here and both the app and the server follow.
 */

// ─── statuses ───────────────────────────────────────────────────
export const STATUSES = [
  { code: 'OPEN', label: 'Open', colorHex: '#F59E0B', description: 'Received, waiting to be assigned', isOpen: true, isFinal: false },
  { code: 'ASSIGNED', label: 'Assigned', colorHex: '#3B82F6', description: 'A staff member has been assigned', isOpen: true, isFinal: false },
  { code: 'IN_PROGRESS', label: 'In progress', colorHex: '#6366F1', description: 'Work has started', isOpen: true, isFinal: false },
  { code: 'REOPENED', label: 'Reopened', colorHex: '#F97316', description: 'Reopened by the resident after it was resolved', isOpen: true, isFinal: false },
  { code: 'RESOLVED', label: 'Resolved', colorHex: '#10B981', description: 'Fixed. You can rate it or reopen it', isOpen: false, isFinal: false },
  { code: 'CLOSED', label: 'Closed', colorHex: '#6B7280', description: 'Completed and closed', isOpen: false, isFinal: false },
  { code: 'REJECTED', label: 'Rejected', colorHex: '#EF4444', description: 'Not accepted by the property team', isOpen: false, isFinal: true },
  { code: 'CANCELLED', label: 'Cancelled', colorHex: '#9CA3AF', description: 'Withdrawn by the resident', isOpen: false, isFinal: true },
];
export const STATUS_CODES = STATUSES.map((s) => s.code);
export const OPEN_STATUS_CODES = STATUSES.filter((s) => s.isOpen).map((s) => s.code);
export const statusMeta = (code) => STATUSES.find((s) => s.code === code) || { code, label: code, colorHex: '#6B7280' };

// ─── priorities ─────────────────────────────────────────────────
export const PRIORITIES = [
  { code: 'LOW', label: 'Low', colorHex: '#6B7280', selectableByResident: true },
  { code: 'MEDIUM', label: 'Medium', colorHex: '#3B82F6', selectableByResident: true },
  { code: 'HIGH', label: 'High', colorHex: '#F59E0B', selectableByResident: true },
  { code: 'URGENT', label: 'Urgent', colorHex: '#EF4444', selectableByResident: true },
];
export const PRIORITY_CODES = PRIORITIES.map((p) => p.code);
export const DEFAULT_PRIORITY = 'MEDIUM';
export const priorityMeta = (code) => PRIORITIES.find((p) => p.code === code) || { code, label: code, colorHex: '#6B7280' };

// ─── categories ─────────────────────────────────────────────────
const sub = (id, label, defaultPriority) => ({ id, label, ...(defaultPriority && { defaultPriority }) });

export const CATEGORIES = [
  {
    id: 'PLUMBING', label: 'Plumbing', icon: 'water-drop', description: 'Water, taps, drains and toilets', defaultPriority: 'MEDIUM',
    subCategories: [sub('LEAKAGE', 'Leakage', 'HIGH'), sub('NO_WATER', 'No water supply', 'HIGH'), sub('BLOCKED_DRAIN', 'Blocked drain'), sub('TAP_REPAIR', 'Tap / flush repair'), sub('LOW_PRESSURE', 'Low water pressure'), sub('OTHER', 'Other')],
  },
  {
    id: 'ELECTRICAL', label: 'Electrical', icon: 'bolt', description: 'Power, lights, fans and sockets', defaultPriority: 'MEDIUM',
    subCategories: [sub('POWER_OUTAGE', 'Power outage', 'HIGH'), sub('SPARKING', 'Sparking / short circuit', 'URGENT'), sub('LIGHT_FAN', 'Light or fan not working'), sub('SOCKET_SWITCH', 'Socket / switch'), sub('GEYSER', 'Geyser / heater'), sub('OTHER', 'Other')],
  },
  {
    id: 'CLEANING', label: 'Cleaning', icon: 'cleaning', description: 'Rooms, bathrooms and common areas', defaultPriority: 'LOW',
    subCategories: [sub('ROOM', 'Room cleaning'), sub('BATHROOM', 'Bathroom cleaning'), sub('COMMON_AREA', 'Common area'), sub('GARBAGE', 'Garbage not collected'), sub('LAUNDRY', 'Laundry'), sub('OTHER', 'Other')],
  },
  {
    id: 'PEST_CONTROL', label: 'Pest control', icon: 'bug', description: 'Insects and rodents', defaultPriority: 'MEDIUM',
    subCategories: [sub('COCKROACH', 'Cockroaches'), sub('BEDBUGS', 'Bed bugs', 'HIGH'), sub('MOSQUITO', 'Mosquitoes'), sub('RODENTS', 'Rats / mice'), sub('OTHER', 'Other')],
  },
  {
    id: 'FOOD_QUALITY', label: 'Food quality', icon: 'restaurant', description: 'Meals served by the property', defaultPriority: 'MEDIUM',
    subCategories: [sub('TASTE', 'Taste / quality'), sub('HYGIENE', 'Hygiene', 'HIGH'), sub('QUANTITY', 'Quantity'), sub('TIMING', 'Meal timing'), sub('MENU', 'Menu issue'), sub('OTHER', 'Other')],
  },
  {
    id: 'NOISE', label: 'Noise', icon: 'volume-up', description: 'Disturbance and noise', defaultPriority: 'LOW',
    subCategories: [sub('LOUD_MUSIC', 'Loud music'), sub('NEIGHBOUR', 'Neighbour disturbance'), sub('CONSTRUCTION', 'Construction noise'), sub('OTHER', 'Other')],
  },
  {
    id: 'SECURITY', label: 'Security', icon: 'shield', description: 'Safety and access', defaultPriority: 'HIGH',
    subCategories: [sub('UNKNOWN_PERSON', 'Unknown person', 'URGENT'), sub('THEFT', 'Theft', 'URGENT'), sub('GATE_ACCESS', 'Gate / access issue'), sub('CCTV', 'CCTV not working'), sub('OTHER', 'Other')],
  },
  {
    id: 'WIFI', label: 'WiFi', icon: 'wifi', description: 'Internet connection', defaultPriority: 'MEDIUM',
    subCategories: [sub('NO_CONNECTION', 'No connection'), sub('SLOW', 'Slow speed'), sub('ROUTER', 'Router problem'), sub('PASSWORD', 'Password / login'), sub('OTHER', 'Other')],
  },
  {
    id: 'FURNITURE', label: 'Furniture & fixtures', icon: 'chair', description: 'Beds, cupboards and fittings', defaultPriority: 'LOW',
    subCategories: [sub('BED_MATTRESS', 'Bed / mattress'), sub('CUPBOARD', 'Cupboard / locker'), sub('DOOR_WINDOW', 'Door / window / lock'), sub('OTHER', 'Other')],
  },
  {
    id: 'OTHER', label: 'Other', icon: 'help', description: 'Anything else', defaultPriority: 'MEDIUM',
    subCategories: [sub('OTHER', 'Other')],
  },
];
export const categoryById = (id) => CATEGORIES.find((c) => c.id === id) || null;
export const subCategoryById = (categoryId, subId) => categoryById(categoryId)?.subCategories.find((s) => s.id === subId) || null;

/** Map an older free-text category ("Pest Control", "WIFI", ...) to a category code. */
export const legacyCategoryId = (value) => {
  if (!value) return 'OTHER';
  const key = String(value).trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  const found = CATEGORIES.find((c) => c.id.toLowerCase().replace(/_/g, '') === key || c.label.toLowerCase().replace(/[^a-z0-9]+/g, '') === key);
  return found ? found.id : 'OTHER';
};

// ─── rules ──────────────────────────────────────────────────────
const MB = 1024 * 1024;

export const VALIDATION = {
  title: { minLength: 5, maxLength: 120 },
  description: { minLength: 10, maxLength: 2000 },
  comment: { minLength: 1, maxLength: 1000 },
  cancelReason: { minLength: 0, maxLength: 300 },
  reopenReason: { minLength: 5, maxLength: 500 },
  rating: { min: 1, max: 5 },
  review: { maxLength: 1000 },
  search: { maxLength: 100 },
  fileName: { maxLength: 150 },
  pageSize: { default: 20, max: 100 },
};

export const ATTACHMENTS = {
  maxFilesPerTicket: 10,
  maxFilesPerComment: 5,
  maxFileSizeBytes: 10 * MB,
  // mime type -> file extensions accepted for it
  allowedTypes: {
    'image/jpeg': ['jpg', 'jpeg'],
    'image/png': ['png'],
    'image/webp': ['webp'],
    'application/pdf': ['pdf'],
  },
  uploadUrlTtlSeconds: 600,    // how long a presigned upload stays valid
  signedUrlTtlSeconds: 900,    // how long a signed view/download link stays valid
};

// Every rule is checked. When several are hit the longest wait is reported in Retry-After.
// (The object is mutable on purpose so tests can lower the limits.)
export const RATE_LIMITS = {
  createComplaint: [
    { name: 'burst', max: 2, windowSeconds: 60 },
    { name: 'hourly', max: 5, windowSeconds: 3600 },
    { name: 'daily', max: 10, windowSeconds: 86400 },
  ],
  addComment: [
    { name: 'burst', max: 5, windowSeconds: 60 },
    { name: 'hourly', max: 40, windowSeconds: 3600 },
  ],
  presignAttachment: [
    { name: 'burst', max: 8, windowSeconds: 60 },
    { name: 'hourly', max: 40, windowSeconds: 3600 },
  ],
};

export const IDEMPOTENCY = {
  header: 'Idempotency-Key',
  keyPattern: '^[A-Za-z0-9._:-]{8,128}$',
  ttlSeconds: 24 * 60 * 60,     // a stored response can be replayed for this long
  inFlightStaleSeconds: 120,    // an unfinished request older than this is treated as abandoned
  requiredFor: ['POST /complaints'],
  optionalFor: ['POST /complaints/:id/comments'],
};

export const DUPLICATE_DETECTION = {
  enabled: true,
  candidateLimit: 200,           // newest open complaints of the building that are compared
  sameCategoryTitleThreshold: 0.6, // title similarity needed inside the same category
  anyCategoryTitleThreshold: 0.85, // title similarity needed across categories
  forceCreateSupported: true,
};

export const REOPEN = { windowDays: 7, maxReopens: 2, allowedFromStatuses: ['RESOLVED', 'CLOSED'] };
export const FEEDBACK = { allowedStatuses: ['RESOLVED', 'CLOSED'] };
export const CANCEL = { allowedStatuses: ['OPEN', 'REOPENED'], requiresUnassigned: true };

// ─── actions the app can offer ──────────────────────────────────
export const ACTIONS = [
  { code: 'CANCEL', label: 'Cancel complaint', confirmMessage: 'Cancel this complaint? This cannot be undone.' },
  { code: 'COMMENT', label: 'Add a reply' },
  { code: 'ADD_ATTACHMENT', label: 'Attach a file' },
  { code: 'FEEDBACK', label: 'Rate the resolution' },
  { code: 'REOPEN', label: 'Reopen complaint', confirmMessage: 'Reopen this complaint? The property team will be notified.' },
  { code: 'ASSIGN', label: 'Assign staff' },
  { code: 'UPDATE_STATUS', label: 'Update status' },
];

// ─── words shown in the app ─────────────────────────────────────
export const LABELS = {
  // list
  listTitle: 'My complaints',
  listEmptyMessage: 'You have not raised any complaints yet.',
  listEmptyFilteredMessage: 'No complaints match your filters.',
  listSearchPlaceholder: 'Search by ticket number or keyword',
  listFilterStatusLabel: 'Status',
  listFilterCategoryLabel: 'Category',
  // raise a complaint
  formTitle: 'Raise a complaint',
  formCategoryLabel: 'Category',
  formSubCategoryLabel: 'What is the problem?',
  formPriorityLabel: 'How urgent is it?',
  formTitleLabel: 'Short title',
  formTitlePlaceholder: 'For example: Water leaking from bathroom tap',
  formDescriptionLabel: 'Describe the problem',
  formDescriptionPlaceholder: 'Tell us what happened, where, and since when.',
  formSubmitButton: 'Submit complaint',
  formSubmitAnywayButton: 'Submit anyway',
  formViewExistingButton: 'View existing complaint',
  formAttachmentsLabel: 'Photos or documents (optional)',
  // complaint details
  detailHeaderTitle: 'Complaint details',
  timelineHeaderLabel: 'Status timeline',
  attachmentsHeaderLabel: 'Attachments',
  assignedToLabel: 'Assigned to',
  notAssignedLabel: 'Not assigned yet',
  resolutionLabel: 'Resolution',
  // comments (replies)
  commentsHeaderLabel: 'Comments',
  commentInputPlaceholder: 'Write a reply...',
  commentSendButton: 'Send',
  commentsEmptyMessage: 'No replies yet',
  // cancel
  cancelTitle: 'Cancel complaint',
  cancelReasonPlaceholder: 'Why are you cancelling? (optional)',
  cancelConfirmButton: 'Yes, cancel it',
  // feedback
  feedbackTitle: 'How was the resolution?',
  feedbackReviewPlaceholder: 'Tell us more (optional)',
  feedbackSubmitButton: 'Submit feedback',
  // reopen
  reopenTitle: 'Reopen complaint',
  reopenReasonPlaceholder: 'What is still not fixed?',
  reopenConfirmButton: 'Reopen',
  // files and common
  attachmentAddButton: 'Add file',
  attachmentRemoveButton: 'Remove',
  backButton: 'Back',
  retryButton: 'Try again',
};

export const MESSAGES = {
  // success
  complaintCreated: 'Your complaint {ticketNumber} has been submitted.',
  complaintCancelled: 'Complaint {ticketNumber} has been cancelled.',
  complaintReopened: 'Complaint {ticketNumber} has been reopened.',
  feedbackSubmitted: 'Thanks for your feedback.',
  commentAdded: 'Reply sent.',
  // warnings and errors, keyed by the `code` the API returns
  DUPLICATE_COMPLAINT: 'A similar open complaint ({ticketNumber}) was already reported for your building on {date}. Is this the same issue?',
  DUPLICATE_OWN_COMPLAINT: 'You already have a similar open complaint ({ticketNumber}) from {date}. Is this the same issue?',
  RATE_LIMITED: 'You are doing that too often. Please try again in {retryAfter}.',
  IDEMPOTENCY_KEY_REQUIRED: 'This request needs an Idempotency-Key header.',
  IDEMPOTENCY_KEY_INVALID: 'The Idempotency-Key must be 8 to 128 characters (letters, numbers, . _ : -).',
  IDEMPOTENCY_IN_FLIGHT: 'Your previous request is still being processed. Please wait a moment.',
  IDEMPOTENCY_KEY_REUSED: 'This Idempotency-Key was already used for a different request.',
  COMPLAINT_ALREADY_ASSIGNED: 'This complaint has already been assigned to a staff member, so it can no longer be cancelled. Please add a reply instead.',
  COMPLAINT_NOT_CANCELLABLE: 'This complaint can no longer be cancelled.',
  COMPLAINT_ALREADY_CANCELLED: 'This complaint is already cancelled.',
  COMPLAINT_CANCELLED: 'This complaint was cancelled, so it cannot be changed.',
  FEEDBACK_NOT_ALLOWED: 'You can rate a complaint only after it is resolved, and only once.',
  REOPEN_NOT_ALLOWED: 'This complaint cannot be reopened.',
  REOPEN_WINDOW_EXPIRED: 'The {windowDays}-day window to reopen this complaint has passed. Please raise a new complaint.',
  REOPEN_LIMIT_REACHED: 'This complaint was already reopened {maxReopens} times. Please raise a new complaint.',
  NO_BED_ASSIGNED: 'You need to be assigned to a bed before you can raise a complaint.',
  ATTACHMENT_TYPE_NOT_ALLOWED: 'This file type is not allowed. Allowed: {allowedTypes}.',
  ATTACHMENT_TOO_LARGE: 'This file is too large. The limit is {maxSize}.',
  ATTACHMENT_LIMIT_REACHED: 'You can attach at most {max} files.',
  ATTACHMENT_NOT_UPLOADED: 'One of the files was not uploaded. Please upload it again.',
  ATTACHMENT_NOT_FOUND: 'One of the attachments is not valid for this complaint.',
  ATTACHMENTS_UNAVAILABLE: 'File uploads are not available right now.',
  CATEGORY_INVALID: 'Please choose a valid category.',
  SUBCATEGORY_INVALID: 'Please choose a valid option for this category.',
  PRIORITY_NOT_ALLOWED: 'This priority cannot be selected.',
  NOT_ALLOWED: 'You are not allowed to do that.',
  NOT_FOUND: 'Complaint not found.',
  SERVER_ERROR: 'Something went wrong. Please try again.',
};

// Used by the app to decide how long a response can be cached.
export const CONFIG_CACHE_SECONDS = 300;
