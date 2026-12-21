import swaggerJsdoc from 'swagger-jsdoc';
import config from './index.js';
import logger from '../utils/logger.js';
import { syncSpecWithRoutes } from './swagger.sync.js';
import { FEATURE_CODES, ADDON_FEATURE_CODES } from '../constants/features.js';

// ─── Inventory paths (built with helpers to keep the spec readable) ───
const INV = 'Tenant - Inventory';
const idParam = (name) => ({ name, in: 'path', required: true, schema: { type: 'integer', format: 'int64' } });
const queryParam = (name, schema = { type: 'string' }, description) => ({ name, in: 'query', schema, ...(description && { description }) });
const jsonBody = (properties, required = []) => ({
  required: true,
  content: { 'application/json': { schema: { type: 'object', required, properties } } },
});
const op = (summary, { parameters, requestBody, ok = 200, description = 'Success' } = {}) => ({
  tags: [INV], summary, ...(parameters && { parameters }), ...(requestBody && { requestBody }),
  responses: { [ok]: { description } },
});

const itemFields = {
  name: { type: 'string' }, category: { type: 'string' },
  uniqueCode: { type: 'string', description: 'Optional. Auto-generated as CAT-BLDG-0001 when omitted' },
  serialNumber: { type: 'string' }, brand: { type: 'string' }, model: { type: 'string' },
  vendor: { type: 'string' }, invoiceNumber: { type: 'string' },
  purchaseDate: { type: 'string', format: 'date' }, purchasePrice: { type: 'number' },
  salvageValue: { type: 'number' }, usefulLifeYears: { type: 'integer', description: 'Enables straight-line depreciation' },
  warrantyUntil: { type: 'string', format: 'date' }, nextServiceDate: { type: 'string', format: 'date' },
  condition: { type: 'string', enum: ['NEW', 'GOOD', 'FAIR', 'POOR', 'DAMAGED'] },
  notes: { type: 'string' },
};
const createFields = {
  buildingId: { type: 'integer', format: 'int64' }, roomId: { type: 'integer', format: 'int64', nullable: true },
  status: { type: 'string', enum: ['IN_USE', 'IN_STORAGE'] }, ...itemFields,
};
const id = [idParam('id')];
const page = [queryParam('page'), queryParam('limit')];

const inventoryPaths = {
  '/tenant/inventory': {
    get: op('List inventory items', {
      description: 'Paginated list with valuation',
      parameters: [
        ...page, queryParam('search'), queryParam('sortBy'), queryParam('sortOrder', { type: 'string', enum: ['asc', 'desc'] }),
        queryParam('buildingId'), queryParam('roomId'), queryParam('category'),
        queryParam('condition', { type: 'string', enum: ['NEW', 'GOOD', 'FAIR', 'POOR', 'DAMAGED', 'DISPOSED'] }),
        queryParam('status', { type: 'string', enum: ['IN_USE', 'IN_STORAGE', 'UNDER_REPAIR', 'LOST', 'DISPOSED'] }),
        queryParam('assignedResidentId'), queryParam('unassigned', { type: 'boolean' }),
        queryParam('warrantyExpiringInDays', { type: 'integer' }), queryParam('warrantyExpired', { type: 'boolean' }),
        queryParam('serviceDue', { type: 'boolean' }), queryParam('purchasedFrom', { type: 'string', format: 'date' }),
        queryParam('purchasedTo', { type: 'string', format: 'date' }),
        queryParam('includeDisposed', { type: 'boolean' }), queryParam('onlyDeleted', { type: 'boolean' }),
      ],
    }),
    post: op('Create inventory item', { requestBody: jsonBody(createFields, ['buildingId', 'name', 'category']), ok: 201, description: 'Item created' }),
  },
  '/tenant/inventory/bulk': {
    post: op('Bulk create inventory items', {
      requestBody: jsonBody({
        items: { type: 'array', maxItems: 200, items: { type: 'object', properties: createFields } },
        template: { type: 'object', properties: createFields },
        quantity: { type: 'integer', description: 'Used with `template` (max 200). Codes are auto-generated' },
      }),
      ok: 201,
    }),
  },
  '/tenant/inventory/bulk-transfer': {
    post: op('Transfer many items to a room or building', {
      requestBody: jsonBody({
        itemIds: { type: 'array', items: { type: 'integer', format: 'int64' } },
        toBuildingId: { type: 'integer', format: 'int64' }, toRoomId: { type: 'integer', format: 'int64', nullable: true },
        reason: { type: 'string' },
      }, ['itemIds']),
    }),
  },
  '/tenant/inventory/summary': { get: op('Dashboard summary: counts, valuation, attention items', { parameters: [queryParam('buildingId')] }) },
  '/tenant/inventory/alerts': { get: op('Warranty expiry, service due, poor condition, lost items, open repairs', { parameters: [queryParam('buildingId'), queryParam('days', { type: 'integer', default: 30 })] }) },
  '/tenant/inventory/categories': { get: op('Known and used categories with counts') },
  '/tenant/inventory/export': { get: op('Export filtered items as CSV (same filters as the list endpoint)', { parameters: [queryParam('buildingId'), queryParam('category'), queryParam('status'), queryParam('condition')] }) },
  '/tenant/inventory/by-code/{code}': { get: op('Find an item by unique code or scanned QR payload', { parameters: [{ name: 'code', in: 'path', required: true, schema: { type: 'string' } }] }) },
  '/tenant/inventory/service-logs': {
    get: op('List repair / service logs', {
      parameters: [...page, queryParam('status', { type: 'string', enum: ['OPEN', 'COMPLETED', 'CANCELLED'] }), queryParam('type', { type: 'string', enum: ['REPAIR', 'SERVICE', 'INSPECTION'] }), queryParam('buildingId'), queryParam('inventoryItemId')],
    }),
  },
  '/tenant/inventory/service-logs/{logId}/complete': {
    post: op('Complete a repair / service log', {
      parameters: [idParam('logId')],
      requestBody: jsonBody({
        resolution: { type: 'string' }, cost: { type: 'number' }, nextServiceDate: { type: 'string', format: 'date' },
        condition: { type: 'string', enum: ['NEW', 'GOOD', 'FAIR', 'POOR', 'DAMAGED'] },
        recordExpense: { type: 'boolean', default: true, description: 'Books the cost as a Maintenance expense' },
      }),
    }),
  },
  '/tenant/inventory/service-logs/{logId}/cancel': { post: op('Cancel an open repair / service log', { parameters: [idParam('logId')] }) },
  '/tenant/inventory/audits': {
    get: op('List stock-take audits', { parameters: [...page, queryParam('status'), queryParam('buildingId')] }),
    post: op('Start an audit (snapshots expected items for a building or room)', {
      requestBody: jsonBody({ buildingId: { type: 'integer', format: 'int64' }, roomId: { type: 'integer', format: 'int64' }, title: { type: 'string' }, notes: { type: 'string' } }, ['buildingId']),
      ok: 201,
    }),
  },
  '/tenant/inventory/audits/{id}': { get: op('Audit detail with progress and item results', { parameters: [...id, queryParam('result', { type: 'string', enum: ['PENDING', 'FOUND', 'MISSING', 'UNEXPECTED'] })] }) },
  '/tenant/inventory/audits/{id}/scan': {
    post: op('Scan an item (code or QR payload) during an audit', {
      parameters: id,
      requestBody: jsonBody({ code: { type: 'string' }, foundRoomId: { type: 'integer', format: 'int64' }, notes: { type: 'string' } }, ['code']),
    }),
  },
  '/tenant/inventory/audits/{id}/complete': {
    post: op('Complete an audit: unscanned items become MISSING', {
      parameters: id,
      requestBody: jsonBody({ markMissingAsLost: { type: 'boolean', default: false }, notes: { type: 'string' } }),
    }),
  },
  '/tenant/inventory/audits/{id}/cancel': { post: op('Cancel an audit', { parameters: id }) },
  '/tenant/inventory/{id}': {
    get: op('Get item with attachments, recent service logs, recent history and valuation', { parameters: id }),
    put: op('Update item details (use transfer / assign / dispose for lifecycle changes)', { parameters: id, requestBody: jsonBody(itemFields) }),
    delete: op('Soft delete an item entered in error (frees its code)', { parameters: id }),
  },
  '/tenant/inventory/{id}/history': { get: op('Paginated audit trail with user, room, building and resident names', { parameters: [...id, ...page] }) },
  '/tenant/inventory/{id}/qr': { get: op('QR code (PNG, or JSON with data URL)', { parameters: [...id, queryParam('format', { type: 'string', enum: ['png', 'json'] }), queryParam('size', { type: 'integer', default: 300 })] }) },
  '/tenant/inventory/{id}/transfer': {
    post: op('Transfer to another room / building / storage', {
      parameters: id,
      requestBody: jsonBody({ toBuildingId: { type: 'integer', format: 'int64' }, toRoomId: { type: 'integer', format: 'int64', nullable: true }, reason: { type: 'string' } }),
    }),
  },
  '/tenant/inventory/{id}/status': {
    post: op('Set status to IN_USE, IN_STORAGE or LOST', {
      parameters: id, requestBody: jsonBody({ status: { type: 'string', enum: ['IN_USE', 'IN_STORAGE', 'LOST'] }, reason: { type: 'string' } }, ['status']),
    }),
  },
  '/tenant/inventory/{id}/assign': { post: op('Assign to a resident', { parameters: id, requestBody: jsonBody({ residentId: { type: 'integer', format: 'int64' }, notes: { type: 'string' } }, ['residentId']) }) },
  '/tenant/inventory/{id}/unassign': {
    post: op('Return from a resident, optionally recording the returned condition', {
      parameters: id, requestBody: jsonBody({ condition: { type: 'string', enum: ['NEW', 'GOOD', 'FAIR', 'POOR', 'DAMAGED'] }, notes: { type: 'string' } }),
    }),
  },
  '/tenant/inventory/{id}/dispose': { post: op('Retire an item (kept in records)', { parameters: id, requestBody: jsonBody({ reason: { type: 'string' }, disposalValue: { type: 'number' } }, ['reason']) }) },
  '/tenant/inventory/{id}/restore': { post: op('Restore a deleted or disposed item', { parameters: id }) },
  '/tenant/inventory/{id}/service-logs': {
    get: op('Service logs for one item', { parameters: [...id, ...page, queryParam('status'), queryParam('type')] }),
    post: op('Open a repair / service / inspection (a repair sets the item UNDER_REPAIR)', {
      parameters: id,
      requestBody: jsonBody({
        type: { type: 'string', enum: ['REPAIR', 'SERVICE', 'INSPECTION'], default: 'REPAIR' }, description: { type: 'string' },
        vendor: { type: 'string' }, cost: { type: 'number' }, nextServiceDate: { type: 'string', format: 'date' },
      }, ['description']),
      ok: 201,
    }),
  },
  '/tenant/inventory/{id}/attachments': {
    post: {
      tags: [INV], summary: 'Upload a photo, invoice or warranty document (max 20 per item)', parameters: id,
      requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' }, kind: { type: 'string', enum: ['IMAGE', 'INVOICE', 'WARRANTY', 'OTHER'] } } } } } },
      responses: { 201: { description: 'Attachment uploaded' } },
    },
  },
  '/tenant/inventory/{id}/attachments/{attachmentId}': { delete: op('Delete an attachment', { parameters: [...id, idParam('attachmentId')] }) },
};

// ─── Endpoints that were missing from the spec ─────────────────────
const RZP = 'Payments - Razorpay';
const rzpVerifyFields = {
  razorpay_order_id: { type: 'string' },
  razorpay_payment_id: { type: 'string' },
  razorpay_signature: { type: 'string', description: 'HMAC-SHA256 of "order_id|payment_id" returned by Razorpay checkout' },
};
const idPathParam = (name) => ({ name, in: 'path', required: true, schema: { type: 'integer', format: 'int64' } });
const orderResponse = (extra = {}) => ({
  200: {
    description: 'Razorpay order',
    content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, message: { type: 'string' }, data: { type: 'object', properties: { orderId: { type: 'string' }, amount: { type: 'integer', description: 'Amount in paise' }, currency: { type: 'string' }, keyId: { type: 'string' }, ...extra } } } } } },
  },
});

const extraPaths = {
  '/auth/login': {
    post: {
      tags: ['Auth'],
      summary: 'Unified login (web portal)',
      description: 'Detects whether the email belongs to a platform admin or a tenant user. Pass `scope` to force one. Rate limited.',
      security: [],
      requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } } },
      responses: {
        200: { description: 'Login successful', content: { 'application/json': { schema: { $ref: '#/components/schemas/TokenResponse' } } } },
        401: { description: 'Invalid credentials' },
        429: { description: 'Too many attempts' },
      },
    },
  },
  '/tenant/menu/{id}': {
    delete: {
      tags: ['Tenant - Food Menu'],
      summary: 'Delete a menu entry',
      parameters: [idPathParam('id')],
      responses: { 200: { description: 'Menu deleted' }, 404: { description: 'Menu not found' } },
    },
  },
  '/payment/subscription/create-order': {
    post: {
      tags: [RZP],
      summary: 'Create a Razorpay order for a subscription invoice (tenant pays platform)',
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['invoiceId'], properties: { invoiceId: { type: 'integer', format: 'int64' } } } } } },
      responses: { ...orderResponse({ invoiceNumber: { type: 'string' } }), 403: { description: 'Platform Razorpay not configured' }, 404: { description: 'Pending invoice not found' } },
    },
  },
  '/payment/subscription/verify': {
    post: {
      tags: [RZP],
      summary: 'Verify a subscription payment signature and mark the invoice paid',
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['razorpay_order_id', 'razorpay_payment_id', 'razorpay_signature', 'invoiceId'], properties: { ...rzpVerifyFields, invoiceId: { type: 'integer', format: 'int64' } } } } } },
      responses: { 200: { description: 'Payment verified, subscription extended' }, 403: { description: 'Signature verification failed' } },
    },
  },
  '/payment/rent/create-order': {
    post: {
      tags: [RZP],
      summary: 'Create a Razorpay order for a rent charge (resident only)',
      description: 'Uses the tenant\'s own Razorpay keys configured under payment settings.',
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['chargeId'], properties: { chargeId: { type: 'integer', format: 'int64' } } } } } },
      responses: { ...orderResponse({ chargeId: { type: 'string' } }), 403: { description: 'Not a resident, or tenant Razorpay not configured' }, 404: { description: 'Rent charge not found' } },
    },
  },
  '/payment/rent/verify': {
    post: {
      tags: [RZP],
      summary: 'Verify a rent payment signature and record the payment (resident only)',
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['razorpay_order_id', 'razorpay_payment_id', 'razorpay_signature', 'chargeId'], properties: { ...rzpVerifyFields, chargeId: { type: 'integer', format: 'int64' } } } } } },
      responses: { 200: { description: 'Rent payment recorded' }, 403: { description: 'Signature verification failed, or not a resident' } },
    },
  },
  '/payment/rent/key': {
    get: {
      tags: [RZP],
      summary: 'Get the tenant\'s public Razorpay key id for checkout (resident only)',
      responses: { 200: { description: 'Key id', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, data: { type: 'object', properties: { keyId: { type: 'string' } } } } } } } }, 403: { description: 'Not a resident' } },
    },
  },
};

// ─── Per-bed billing endpoints ─────────────────────────────────────
const BILL = 'Platform - Billing';
const envelope = (data, description = 'Success') => ({
  description,
  content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, message: { type: 'string' }, data } } } },
});
const chargeSchema = {
  type: 'object',
  description: 'amount = beds × ratePerBed, tax = amount × taxPercent, total = amount + tax',
  properties: {
    beds: { type: 'integer' }, ratePerBed: { type: 'number' }, taxPercent: { type: 'number' },
    amount: { type: 'number' }, tax: { type: 'number' }, total: { type: 'number' },
  },
};
const settingsSchema = {
  type: 'object',
  properties: {
    defaultRatePerBed: { type: 'number', example: 20, description: 'Rupees per bed per month for new tenants' },
    trialDays: { type: 'integer', example: 15, description: 'Free-trial length for new tenants' },
    taxPercent: { type: 'number', example: 0, description: 'Tax added to every new invoice' },
    defaultFeatures: { type: 'array', items: { type: 'string', enum: ADDON_FEATURE_CODES }, description: 'Add-on features given to new tenants when none are chosen (self sign-up, or create without `features`)' },
    currency: { type: 'string', example: 'INR' },
    billingPeriodDays: { type: 'integer', example: 30 },
    updatedBy: { type: 'string', nullable: true }, updatedAt: { type: 'string', format: 'date-time' },
  },
};
const subscriptionSchema = {
  type: 'object',
  properties: {
    id: { type: 'integer', format: 'int64' },
    status: { type: 'string', enum: ['TRIAL', 'ACTIVE', 'EXPIRED', 'CANCELLED'] },
    ratePerBed: { type: 'number' },
    isCustomRate: { type: 'boolean', description: 'true when the platform admin set this tenant\'s rate by hand' },
    defaultRatePerBed: { type: 'number', description: 'Current platform default, for comparison' },
    billingCycle: { type: 'string' }, startDate: { type: 'string', format: 'date-time' }, endDate: { type: 'string', format: 'date-time', nullable: true },
    daysLeft: { type: 'integer' }, isExpired: { type: 'boolean' },
    isTrial: { type: 'boolean' }, trialEndsAt: { type: 'string', format: 'date-time', nullable: true },
    trialDaysLeft: { type: 'integer' }, trialEnded: { type: 'boolean' },
  },
};
const tenantPricingSchema = {
  type: 'object',
  properties: {
    tenant: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, status: { type: 'string' } } },
    subscription: subscriptionSchema,
    billableBeds: { type: 'integer', description: 'Every bed in the tenant\'s live buildings (empty or occupied)' },
    bedsByBuilding: { type: 'array', items: { type: 'object', properties: { buildingId: { type: 'string' }, buildingName: { type: 'string' }, beds: { type: 'integer' } } } },
    estimatedNextInvoice: chargeSchema,
    platformDefaults: { type: 'object', properties: { defaultRatePerBed: { type: 'number' }, trialDays: { type: 'integer' }, taxPercent: { type: 'number' } } },
    rateHistory: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, oldRate: { type: 'number', nullable: true }, newRate: { type: 'number' }, isCustomRate: { type: 'boolean' }, reason: { type: 'string', nullable: true }, changedBy: { type: 'string', nullable: true }, createdAt: { type: 'string', format: 'date-time' } } } },
  },
};
const tenantIdPath = [{ name: 'tenantId', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }];
const superAdminNote = 'Needs the `platform:pricing:manage` permission (Super Admin and Finance by default).';

const FEAT_CODES = FEATURE_CODES;
const ADDON_CODES = ADDON_FEATURE_CODES;
const featureSchema = {
  type: 'object',
  properties: {
    code: { type: 'string', enum: FEAT_CODES, example: 'INVENTORY' },
    name: { type: 'string' }, description: { type: 'string' }, group: { type: 'string' },
    isCore: { type: 'boolean', description: 'Core features are included in the per-bed rate and cannot be turned off or priced' },
    price: { type: 'number', description: 'Catalog (default) price of an add-on' },
    priceType: { type: 'string', enum: ['PER_BED', 'FLAT'], description: 'PER_BED = price × billable beds per month. FLAT = price once per month' },
    isActive: { type: 'boolean', description: 'false = cannot be newly assigned (existing tenants keep it)' },
    requires: { type: 'array', items: { type: 'string' }, description: 'Features that must also be enabled' },
    tenantsUsing: { type: 'integer' },
  },
};

const billingPaths = {
  '/auth/signup': {
    post: {
      tags: ['Auth'],
      summary: 'Tenant self sign-up (public)',
      description: 'Creates the tenant and its admin user and logs them in. The tenant starts on the platform\'s free trial at the default rate per bed. Rate limited.',
      security: [],
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['businessName', 'firstName', 'lastName', 'email', 'phone', 'password'], properties: { businessName: { type: 'string' }, firstName: { type: 'string' }, lastName: { type: 'string' }, email: { type: 'string', format: 'email' }, phone: { type: 'string', description: '10 digits' }, password: { type: 'string', minLength: 8 } } } } } },
      responses: { 201: { description: 'Account registered, tokens returned', content: { 'application/json': { schema: { $ref: '#/components/schemas/TokenResponse' } } } }, 409: { description: 'Email already registered' } },
    },
  },
  '/subscription/pricing': {
    get: {
      tags: ['Subscription'],
      summary: 'Public pricing: rate per bed and free-trial length',
      description: 'Use on the pricing page and sign-up screen. Values come from the platform billing settings.',
      security: [],
      responses: { 200: envelope({ type: 'object', properties: { model: { type: 'string', example: 'PER_BED' }, ratePerBed: { type: 'number', example: 20 }, currency: { type: 'string' }, billingPeriodDays: { type: 'integer' }, trialDays: { type: 'integer', example: 15 }, taxPercent: { type: 'number' }, priceFormatted: { type: 'string', example: '₹20 per bed per month' }, examples: { type: 'array', items: { type: 'object', properties: { beds: { type: 'integer' }, monthlyAmount: { type: 'number' } } } }, features: { type: 'array', description: 'Feature catalog: core features are included, add-ons have a price', items: featureSchema } } }, 'Pricing') },
    },
  },
  '/subscription/admin/settings': {
    get: {
      tags: [BILL],
      summary: 'Get platform billing settings (default rate per bed, trial days, tax %)',
      responses: { 200: envelope(settingsSchema, 'Billing settings') },
    },
    put: {
      tags: [BILL],
      summary: 'Change platform billing settings',
      description: `${superAdminNote} Changes apply to NEW tenants and NEW invoices only. Existing invoices never change. Set \`applyToExistingTenants: true\` together with \`defaultRatePerBed\` to also re-price tenants that are on the default rate. Tenants with a custom rate are never touched.`,
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { defaultRatePerBed: { type: 'number', example: 20 }, trialDays: { type: 'integer', example: 15 }, taxPercent: { type: 'number', example: 0 }, defaultFeatures: { type: 'array', items: { type: 'string', enum: ADDON_FEATURE_CODES } }, applyToExistingTenants: { type: 'boolean', default: false } } } } } },
      responses: { 200: envelope({ ...settingsSchema, properties: { ...settingsSchema.properties, tenantsRepriced: { type: 'integer' } } }, 'Settings updated'), 403: { description: 'Not a super admin' }, 422: { description: 'Validation failed' } },
    },
  },
  '/subscription/admin/{tenantId}/pricing': {
    get: {
      tags: [BILL],
      summary: 'One tenant\'s pricing: rate, beds, estimated invoice, trial and rate history',
      parameters: tenantIdPath,
      responses: { 200: envelope(tenantPricingSchema, 'Tenant pricing'), 404: { description: 'Tenant not found' } },
    },
  },
  '/subscription/admin/{tenantId}/rate': {
    put: {
      tags: [BILL],
      summary: 'Set a custom rate per bed for one tenant',
      description: `${superAdminNote} Send \`ratePerBed\` to set a custom rate, or \`useDefault: true\` to follow the platform default again. Affects future invoices only. Every change is saved in the rate history.`,
      parameters: tenantIdPath,
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { ratePerBed: { type: 'number', example: 15 }, useDefault: { type: 'boolean' }, reason: { type: 'string', example: 'Volume discount' } } } } } },
      responses: { 200: envelope(tenantPricingSchema, 'Updated tenant pricing'), 403: { description: 'Not a super admin' }, 404: { description: 'Tenant not found' }, 409: { description: 'The tenant already has this rate' } },
    },
  },
  '/subscription/admin/{tenantId}/trial': {
    put: {
      tags: [BILL],
      summary: 'Change when a tenant\'s free trial ends',
      description: `${superAdminNote} Send \`extendDays\` (adds days to the current end, or to today if the trial already ended) or \`trialEndsAt\` (exact date). Only for tenants that have not paid yet.`,
      parameters: tenantIdPath,
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { extendDays: { type: 'integer', example: 7 }, trialEndsAt: { type: 'string', format: 'date-time' } } } } } },
      responses: { 200: envelope(tenantPricingSchema, 'Updated tenant pricing'), 403: { description: 'Not a super admin' }, 409: { description: 'Tenant is not on a free trial' } },
    },
  },
};

// ─── Feature catalog & per-tenant features ─────────────────────────
const tenantFeatureSchema = {
  type: 'object',
  properties: {
    ...featureSchema.properties,
    enabled: { type: 'boolean' },
    isIncluded: { type: 'boolean', description: 'true for core features' },
    catalogPrice: { type: 'number' },
    customPrice: { type: 'number', nullable: true, description: 'This tenant\'s special price, if one was set' },
    isCustomPrice: { type: 'boolean' },
    effectivePrice: { type: 'number', description: 'customPrice if set, otherwise the catalog price' },
    monthlyCost: { type: 'number', nullable: true, description: 'What this feature costs this tenant per month at today\'s bed count' },
    enabledAt: { type: 'string', format: 'date-time', nullable: true },
    disabledAt: { type: 'string', format: 'date-time', nullable: true },
    canBeEnabled: { type: 'boolean' },
  },
};
const tenantFeaturesView = {
  type: 'object',
  properties: {
    billableBeds: { type: 'integer' },
    features: { type: 'array', items: tenantFeatureSchema },
    enabledCodes: { type: 'array', items: { type: 'string' }, description: 'Core + enabled add-ons. Use this to show or hide menus' },
    summary: { type: 'object', properties: { core: { type: 'integer' }, addOnsEnabled: { type: 'integer' }, addOnsAvailable: { type: 'integer' } } },
    history: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, featureCode: { type: 'string' }, action: { type: 'string', enum: ['ENABLED', 'DISABLED', 'PRICE_SET', 'PRICE_RESET'] }, oldValue: { type: 'object', nullable: true }, newValue: { type: 'object', nullable: true }, reason: { type: 'string', nullable: true }, changedBy: { type: 'string', nullable: true }, createdAt: { type: 'string', format: 'date-time' } } } },
  },
};
const codeParam = (enumCodes) => ({ name: 'code', in: 'path', required: true, schema: { type: 'string', enum: enumCodes } });
const notEnabledNote = 'Fails with 422 if a feature\'s requirement is missing (for example ONLINE_PAYMENTS needs RESIDENT_APP).';

const featurePaths = {
  '/subscription/features': {
    get: {
      tags: ['Subscription'],
      summary: 'Public feature catalog with default prices',
      description: 'Core features are included in the per-bed rate. Add-ons are priced per bed or as a flat monthly amount. A tenant can have a special price set by the platform.',
      security: [],
      responses: { 200: envelope({ type: 'array', items: featureSchema }, 'Feature catalog') },
    },
  },
  '/subscription/admin/features': {
    get: {
      tags: [BILL],
      summary: 'Feature catalog for the platform: every feature, price, price type and how many tenants use it',
      responses: { 200: envelope({ type: 'array', items: featureSchema }, 'Feature catalog') },
    },
  },
  '/subscription/admin/features/history': {
    get: {
      tags: [BILL],
      summary: 'Audit trail of feature changes (catalog edits, enable/disable, price changes)',
      parameters: [
        { name: 'page', in: 'query', schema: { type: 'integer' } }, { name: 'limit', in: 'query', schema: { type: 'integer' } },
        { name: 'tenantId', in: 'query', schema: { type: 'integer', format: 'int64' } },
        { name: 'featureCode', in: 'query', schema: { type: 'string', enum: FEAT_CODES } },
        { name: 'scope', in: 'query', schema: { type: 'string', enum: ['catalog'] }, description: 'catalog = only platform-level catalog changes' },
      ],
      responses: { 200: { description: 'Paginated change log' } },
    },
  },
  '/subscription/admin/features/{code}': {
    put: {
      tags: [BILL],
      summary: 'Edit a feature in the catalog (price, price type, name, availability)',
      description: `${superAdminNote} Changes apply to NEW invoices only. Tenants with a special price keep it, except when the price type changes (their special prices are cleared because they were set for the old type). Core features can only change name and description.`,
      parameters: [codeParam(FEAT_CODES)],
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { price: { type: 'number', example: 3 }, priceType: { type: 'string', enum: ['PER_BED', 'FLAT'] }, name: { type: 'string' }, description: { type: 'string' }, isActive: { type: 'boolean' }, reason: { type: 'string' } } } } } },
      responses: { 200: envelope({ ...featureSchema, properties: { ...featureSchema.properties, customPricesCleared: { type: 'integer' } } }, 'Feature updated'), 403: { description: 'Not a super admin' }, 409: { description: 'Nothing to change, or editing a core feature price' } },
    },
  },
  '/subscription/admin/{tenantId}/features': {
    get: {
      tags: [BILL],
      summary: 'One tenant\'s features: core + every add-on with state, price and monthly cost, plus recent history',
      parameters: tenantIdPath,
      responses: { 200: envelope(tenantFeaturesView, 'Tenant features'), 404: { description: 'Tenant not found' } },
    },
    put: {
      tags: [BILL],
      summary: 'Set the complete list of add-on features for a tenant',
      description: `${superAdminNote} Send every add-on the tenant should have. Others are switched off: access is blocked but data is kept. New features are billed from the next invoice. ${notEnabledNote}`,
      parameters: tenantIdPath,
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['features'], properties: { features: { type: 'array', items: { type: 'string', enum: ADDON_CODES } }, reason: { type: 'string' } } } } } },
      responses: { 200: envelope({ ...tenantFeaturesView, properties: { ...tenantFeaturesView.properties, enabled: { type: 'array', items: { type: 'string' } }, disabled: { type: 'array', items: { type: 'string' } } } }, 'Tenant features updated'), 403: { description: 'Not a super admin' }, 422: { description: 'Unknown code, unavailable feature or missing requirement' } },
    },
  },
  '/subscription/admin/{tenantId}/features/{code}/enable': {
    post: {
      tags: [BILL],
      summary: 'Enable one add-on feature for a tenant',
      description: `${superAdminNote} ${notEnabledNote}`,
      parameters: [...tenantIdPath, codeParam(ADDON_CODES)],
      requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', properties: { reason: { type: 'string' } } } } } },
      responses: { 200: envelope(tenantFeaturesView, 'Feature enabled'), 409: { description: 'Already enabled' }, 422: { description: 'Missing requirement or feature not available' } },
    },
  },
  '/subscription/admin/{tenantId}/features/{code}/disable': {
    post: {
      tags: [BILL],
      summary: 'Disable one add-on feature for a tenant (data is kept)',
      description: `${superAdminNote} The tenant's APIs for this feature start answering 403 FEATURE_NOT_ENABLED. Charges stop from the next invoice.`,
      parameters: [...tenantIdPath, codeParam(ADDON_CODES)],
      requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', properties: { reason: { type: 'string' } } } } } },
      responses: { 200: envelope(tenantFeaturesView, 'Feature disabled'), 409: { description: 'Not enabled' }, 422: { description: 'Another enabled feature needs this one' } },
    },
  },
  '/subscription/admin/{tenantId}/features/{code}/price': {
    put: {
      tags: [BILL],
      summary: 'Give one tenant a special price for one feature',
      description: `${superAdminNote} The price uses the feature's price type (per bed or flat). Send useCatalogPrice: true to go back to the catalog price. The feature must already be enabled for the tenant. Affects future invoices only.`,
      parameters: [...tenantIdPath, codeParam(ADDON_CODES)],
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { price: { type: 'number', example: 1.5 }, useCatalogPrice: { type: 'boolean' }, reason: { type: 'string' } } } } } },
      responses: { 200: envelope(tenantFeaturesView, 'Price updated'), 409: { description: 'Feature not enabled for the tenant, or same price' } },
    },
  },
  '/subscription/my/features': {
    get: {
      tags: ['Subscription'],
      summary: 'My features: which are on, which are locked, and what each costs me',
      description: 'Locked features have `enabled: false` and show their price. Use `enabledCodes` to show or hide menus.',
      responses: { 200: envelope({ ...tenantFeaturesView, properties: Object.fromEntries(Object.entries(tenantFeaturesView.properties).filter(([k]) => k !== 'history')) }, 'My features') },
    },
  },
};

// ─── Platform team: employees, roles, ownership, activity ──────────
const EMP = 'Platform - Employees';
const ROLES = 'Platform - Roles & Access';
const AUDIT = 'Platform - Activity & Reports';
const TEN = 'Platform - Tenants';
const idPathParams = [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }];
const pageParams = [{ name: 'page', in: 'query', schema: { type: 'integer' } }, { name: 'limit', in: 'query', schema: { type: 'integer' } }];
const paged = (items, description = 'Paginated list') => ({
  description,
  content: { 'application/json': { schema: { type: 'object', properties: {
    success: { type: 'boolean' }, message: { type: 'string' }, data: { type: 'array', items },
    meta: { type: 'object', properties: { pagination: { type: 'object', properties: { page: { type: 'integer' }, limit: { type: 'integer' }, total: { type: 'integer' }, totalPages: { type: 'integer' }, hasNext: { type: 'boolean' }, hasPrev: { type: 'boolean' } } } } },
  } } } },
});
const perm = (code, note = '') => `Needs the \`${code}\` permission.${note ? ` ${note}` : ''}`;

const personSchema = {
  type: 'object',
  properties: { id: { type: 'integer', format: 'int64' }, name: { type: 'string' }, employeeCode: { type: 'string', example: 'EMP-0007' }, designation: { type: 'string', nullable: true } },
};
const employeeSchema = {
  type: 'object',
  properties: {
    id: { type: 'integer', format: 'int64' }, employeeCode: { type: 'string', example: 'EMP-0007' },
    name: { type: 'string' }, firstName: { type: 'string' }, lastName: { type: 'string' },
    email: { type: 'string', description: 'Work email, used to sign in' }, phone: { type: 'string', nullable: true },
    personalEmail: { type: 'string', nullable: true }, personalPhone: { type: 'string', nullable: true },
    department: { type: 'string', nullable: true }, designation: { type: 'string', nullable: true },
    reportsTo: { ...personSchema, nullable: true }, joiningDate: { type: 'string', format: 'date', nullable: true },
    employmentType: { type: 'string', enum: ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'] },
    address: { type: 'string', nullable: true }, city: { type: 'string', nullable: true }, state: { type: 'string', nullable: true }, pincode: { type: 'string', nullable: true },
    emergencyContact: { type: 'object', properties: { name: { type: 'string' }, relation: { type: 'string' }, phone: { type: 'string' } } },
    idProofType: { type: 'string', nullable: true }, idProofNumber: { type: 'string', nullable: true, description: 'Masked (last 4 digits) unless you have `platform:employees:manage`' },
    employeeStatus: { type: 'string', enum: ['ACTIVE', 'ON_LEAVE', 'EXITED'] }, isActive: { type: 'boolean' },
    exitDate: { type: 'string', format: 'date', nullable: true }, exitReason: { type: 'string', nullable: true },
    mustChangePassword: { type: 'boolean' }, lastLoginAt: { type: 'string', format: 'date-time', nullable: true },
    role: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, code: { type: 'string' }, isSystem: { type: 'boolean' } } },
    tenantsManaged: { type: 'integer' },
  },
};
const employeeDetailSchema = {
  type: 'object',
  properties: {
    ...employeeSchema.properties,
    permissions: { type: 'array', items: { type: 'string' } },
    directReports: { type: 'array', items: personSchema },
    createdBy: { ...personSchema, nullable: true },
    stats: { type: 'object', properties: { tenantsManaged: { type: 'integer' }, activeTenantsManaged: { type: 'integer' }, tenantsCreated: { type: 'integer' } } },
  },
};
const activityItemSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' },
    event: { type: 'string', example: 'billing.rate_changed' }, entity: { type: 'string', example: 'tenant' }, entityId: { type: 'string', nullable: true },
    summary: { type: 'string', example: 'Ravi Kumar set the rate to ₹15 per bed for "Sunrise PG"' },
    details: { type: 'object', nullable: true },
    actor: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' }, employeeCode: { type: 'string', nullable: true }, designation: { type: 'string', nullable: true }, role: { type: 'string', nullable: true } } },
    tenant: { type: 'object', nullable: true, properties: { id: { type: 'string' }, name: { type: 'string', nullable: true } } },
    ipAddress: { type: 'string', nullable: true }, userAgent: { type: 'string', nullable: true },
  },
};
const loginItemSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' }, email: { type: 'string' }, success: { type: 'boolean' },
    failureReason: { type: 'string', nullable: true, enum: ['UNKNOWN_EMAIL', 'ACCOUNT_DISABLED', 'WRONG_PASSWORD', null] },
    ipAddress: { type: 'string', nullable: true }, userAgent: { type: 'string', nullable: true },
    employee: { ...personSchema, nullable: true },
  },
};
const platformRoleSchema = {
  type: 'object',
  properties: {
    id: { type: 'integer', format: 'int64' }, name: { type: 'string' }, code: { type: 'string' }, description: { type: 'string', nullable: true },
    isSystem: { type: 'boolean', description: 'Ready-made roles cannot be deleted' },
    isLocked: { type: 'boolean', description: 'true only for Super Admin: it always has every permission' },
    employeeCount: { type: 'integer' },
    permissions: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, code: { type: 'string' }, name: { type: 'string' } } } },
  },
};
const tempPasswordResponse = (description) => envelope({ type: 'object', properties: { temporaryPassword: { type: 'string', description: 'Shown only once. Share it securely' }, mustChangePassword: { type: 'boolean' } } }, description);

const teamPaths = {
  // ── employees ──
  '/platform/employees': {
    get: { tags: [EMP], summary: 'Employee directory', description: perm('platform:employees:read'), responses: { 200: paged(employeeSchema, 'Employees') } },
    post: {
      tags: [EMP], summary: 'Create an employee',
      description: `${perm('platform:employees:manage')} Creates the login with a temporary password (generated if you do not send one). The employee must change it on first sign-in; until then every platform API except change-password, profile and logout answers 403 PASSWORD_CHANGE_REQUIRED. You can only assign a role whose permissions you hold yourself, and only a Super Admin can create a Super Admin.`,
      responses: {
        201: envelope({ type: 'object', properties: { employee: employeeSchema, temporaryPassword: { type: 'string', description: 'Shown only once' }, mustChangePassword: { type: 'boolean' } } }, 'Employee created'),
        403: { description: 'Role has permissions you do not hold' }, 409: { description: 'Email already used' },
      },
    },
  },
  '/platform/employees/org-chart': {
    get: { tags: [EMP], summary: 'Org chart: employees as a reporting tree', description: perm('platform:employees:read', 'Exited employees are left out.'), responses: { 200: envelope({ type: 'array', items: { type: 'object', properties: { ...personSchema.properties, department: { type: 'string', nullable: true }, role: { type: 'string' }, directReports: { type: 'array', items: { type: 'object' } } } } }, 'Tree of employees') } },
  },
  '/platform/employees/{id}': {
    get: { tags: [EMP], summary: 'Employee profile with permissions, reporting line and tenant counts', description: perm('platform:employees:read'), parameters: idPathParams, responses: { 200: envelope(employeeDetailSchema, 'Employee'), 404: { description: 'Not found' } } },
    put: { tags: [EMP], summary: 'Edit employee details', description: `${perm('platform:employees:manage')} Role, status and password have their own endpoints.`, parameters: idPathParams, responses: { 200: envelope(employeeDetailSchema, 'Employee updated'), 409: { description: 'Nothing to change' }, 422: { description: 'Validation failed, or a reporting loop' } } },
    delete: { tags: [EMP], summary: 'Delete an employee (kept in history)', description: `${perm('platform:employees:manage')} Refused for yourself, the last Super Admin, and employees who still maintain tenants (hand those over first).`, parameters: idPathParams, responses: { 200: { description: 'Employee deleted' }, 409: { description: 'Still maintains tenants / last Super Admin / yourself' } } },
  },
  '/platform/employees/{id}/role': {
    put: { tags: [EMP], summary: 'Change an employee\'s role', description: `${perm('platform:employees:manage')} You cannot change your own role, nobody can receive more access than they hold, and the last Super Admin cannot be demoted. The employee is signed out and must log in again.`, parameters: idPathParams, responses: { 200: envelope(employeeDetailSchema, 'Role updated'), 403: { description: 'Role has permissions you do not hold' }, 409: { description: 'Own role / same role / last Super Admin' } } },
  },
  '/platform/employees/{id}/status': {
    put: {
      tags: [EMP], summary: 'Set status: ACTIVE, ON_LEAVE or EXITED',
      description: `${perm('platform:employees:manage')} EXITED disables the login, ends every session and moves their direct reports up to their manager. If they maintain tenants you must send \`reassignTenantsTo\`, otherwise 409. ON_LEAVE keeps the login active (it is a record only). Setting ACTIVE reactivates an exited employee.`,
      parameters: idPathParams,
      responses: { 200: envelope({ ...employeeDetailSchema, properties: { ...employeeDetailSchema.properties, tenantsReassigned: { type: 'integer' } } }, 'Status updated'), 409: { description: 'Tenants need a new owner / last Super Admin / own status' } },
    },
  },
  '/platform/employees/{id}/reset-password': {
    post: { tags: [EMP], summary: 'Reset an employee\'s password', description: `${perm('platform:employees:manage')} Generates a new temporary password (or uses \`password\`), ends all their sessions and forces a change at next sign-in. Not allowed on yourself.`, parameters: idPathParams, responses: { 200: tempPasswordResponse('Password reset'), 409: { description: 'Your own account' } } },
  },
  '/platform/employees/{id}/revoke-sessions': {
    post: { tags: [EMP], summary: 'Sign an employee out of every device', description: perm('platform:employees:manage'), parameters: idPathParams, responses: { 200: { description: 'All sessions ended' } } },
  },
  '/platform/employees/{id}/tenants': {
    get: { tags: [EMP], summary: 'Tenants this employee maintains or created', description: `${perm('platform:employees:read')} \`relation\` = managed (default), created or all.`, parameters: idPathParams, responses: { 200: paged({ type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, status: { type: 'string' }, isManager: { type: 'boolean' }, isCreator: { type: 'boolean' }, accountManagerAssignedAt: { type: 'string', format: 'date-time', nullable: true }, subscription: { type: 'object', nullable: true } } }, 'Tenants') } },
  },
  '/platform/employees/{id}/activity': {
    get: { tags: [EMP], summary: 'Everything this employee did', description: perm('platform:audit:read'), parameters: idPathParams, responses: { 200: paged(activityItemSchema, 'Activity') } },
  },
  '/platform/employees/{id}/logins': {
    get: { tags: [EMP], summary: 'Sign-in history of one employee', description: perm('platform:audit:read'), parameters: idPathParams, responses: { 200: paged(loginItemSchema, 'Logins') } },
  },

  // ── roles & permissions ──
  '/platform/permissions': {
    get: { tags: [ROLES], summary: 'All platform permissions, grouped, for building a role', description: perm('platform:roles:manage'), responses: { 200: envelope({ type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, code: { type: 'string' }, name: { type: 'string' }, group: { type: 'string' }, description: { type: 'string', nullable: true } } } }, 'Permissions') } },
  },
  '/platform/roles': {
    get: { tags: [ROLES], summary: 'List employee roles with permissions and headcount', description: perm('platform:roles:manage', 'Also allowed with `platform:employees:read` so a role can be picked.'), responses: { 200: envelope({ type: 'array', items: platformRoleSchema }, 'Roles') } },
    post: { tags: [ROLES], summary: 'Create a custom role', description: `${perm('platform:roles:manage')} You can only include permissions you hold yourself.`, responses: { 201: envelope(platformRoleSchema, 'Role created'), 403: { description: 'Includes permissions you do not hold' } } },
  },
  '/platform/roles/{id}': {
    get: { tags: [ROLES], summary: 'One role', description: perm('platform:roles:manage'), parameters: idPathParams, responses: { 200: envelope(platformRoleSchema, 'Role') } },
    put: { tags: [ROLES], summary: 'Rename a role / edit description', description: `${perm('platform:roles:manage')} Super Admin is locked.`, parameters: idPathParams, responses: { 200: envelope(platformRoleSchema, 'Role updated'), 409: { description: 'Super Admin cannot be changed' } } },
    delete: { tags: [ROLES], summary: 'Delete a custom role', description: `${perm('platform:roles:manage')} Ready-made roles, and roles that still have employees, cannot be deleted.`, parameters: idPathParams, responses: { 200: { description: 'Role deleted' }, 409: { description: 'Ready-made role, or still assigned to employees' } } },
  },
  '/platform/roles/{id}/permissions': {
    put: { tags: [ROLES], summary: 'Replace the permissions of a role', description: `${perm('platform:roles:manage')} Send the complete list. You can only grant permissions you hold. Employees in the role get the change immediately. Super Admin is locked (always every permission).`, parameters: idPathParams, responses: { 200: envelope({ ...platformRoleSchema, properties: { ...platformRoleSchema.properties, added: { type: 'array', items: { type: 'string' } }, removed: { type: 'array', items: { type: 'string' } } } }, 'Permissions updated'), 403: { description: 'Includes permissions you do not hold' }, 409: { description: 'Super Admin is locked' } } },
  },

  // ── activity, logins, reports ──
  '/platform/audit-logs': {
    get: { tags: [AUDIT], summary: 'Activity log: who did what, when, on which tenant', description: `${perm('platform:audit:read')} Employees without "View all tenants" only see their own actions and activity on their own tenants. Filter by actorId, tenantId, entity, entityId, event, date range or text.`, responses: { 200: paged(activityItemSchema, 'Activity log') } },
  },
  '/platform/audit-logs/events': {
    get: { tags: [AUDIT], summary: 'List of event names you can filter the activity log by', description: perm('platform:audit:read'), responses: { 200: envelope({ type: 'array', items: { type: 'string' } }, 'Event names') } },
  },
  '/platform/login-history': {
    get: { tags: [AUDIT], summary: 'Sign-in history of all employees (successful and failed)', description: perm('platform:audit:read'), responses: { 200: paged(loginItemSchema, 'Logins') } },
  },
  '/platform/reports/team': {
    get: {
      tags: [AUDIT], summary: 'Team performance: tenants created, tenants maintained, expected and collected revenue per employee',
      description: `${perm('platform:reports:read')} Default period is the last 30 days. Employees without "View all tenants" only get their own row. estimatedMonthlyRecurring is before tax.`,
      responses: { 200: envelope({ type: 'object', properties: {
        period: { type: 'object', properties: { from: { type: 'string', format: 'date-time' }, to: { type: 'string', format: 'date-time' } } },
        rows: { type: 'array', items: { type: 'object', properties: {
          employee: personSchema, tenantsCreatedInPeriod: { type: 'integer' }, tenantsCreatedTotal: { type: 'integer' }, tenantsManaged: { type: 'integer' },
          activeTenantsManaged: { type: 'integer' }, trialTenantsManaged: { type: 'integer' }, billableBedsManaged: { type: 'integer' },
          estimatedMonthlyRecurring: { type: 'number' }, trialPipeline: { type: 'number' }, revenueCollectedFromManagedTenants: { type: 'number' },
          invoicesGenerated: { type: 'integer' }, paymentsConfirmed: { type: 'integer' }, paymentsConfirmedAmount: { type: 'number' },
        } } },
        totals: { type: 'object' },
      } }, 'Team report') },
    },
  },

  // ── tenant ownership ──
  '/platform/tenants/bulk-assign': {
    post: { tags: [TEN], summary: 'Give many tenants to one account manager', description: `${perm('platform:tenants:assign')} Also needs "View all tenants". Send \`accountManagerId: null\` to unassign.`, responses: { 200: envelope({ type: 'object', properties: { requested: { type: 'integer' }, changed: { type: 'integer' }, unchanged: { type: 'integer' }, tenants: { type: 'array', items: { type: 'object' } } } }, 'Reassigned') } },
  },
  '/platform/tenants/{id}/account-manager': {
    put: { tags: [TEN], summary: 'Choose which employee maintains a tenant', description: `${perm('platform:tenants:assign')} The employee must be active. Every change is kept in the assignment history. Send \`null\` to leave the tenant unassigned.`, parameters: idPathParams, responses: { 200: envelope({ type: 'object', properties: { tenantId: { type: 'string' }, tenantName: { type: 'string' }, from: { ...personSchema, nullable: true }, to: { ...personSchema, nullable: true } } }, 'Account manager updated'), 409: { description: 'Already assigned to this employee' } } },
  },
  '/platform/tenants/{id}/assignment-history': {
    get: { tags: [TEN], summary: 'Who has maintained this tenant over time', description: perm('tenants:read'), parameters: idPathParams, responses: { 200: envelope({ type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' }, reason: { type: 'string', nullable: true }, from: { ...personSchema, nullable: true }, to: { ...personSchema, nullable: true }, assignedBy: { ...personSchema, nullable: true } } } }, 'History') } },
  },
};

// ─── Resident complaints: server-driven configuration ───────────────
const rule = { type: 'object', properties: { name: { type: 'string', example: 'hourly' }, max: { type: 'integer', example: 5 }, windowSeconds: { type: 'integer', example: 3600 } } };
const complaintConfigSchema = {
  type: 'object',
  properties: {
    version: { type: 'string', description: 'Changes whenever anything in the config changes. Use it to know when to refresh your cached copy', example: '3f9c1a7b2d4e' },
    cacheSeconds: { type: 'integer', example: 300 },
    locale: { type: 'string', example: 'en' },
    viewer: { type: 'object', properties: { type: { type: 'string', example: 'RESIDENT' } } },
    categories: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'PLUMBING' }, label: { type: 'string', example: 'Plumbing' }, icon: { type: 'string' }, description: { type: 'string' },
          defaultPriority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] },
          subCategories: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', example: 'LEAKAGE' }, label: { type: 'string' }, defaultPriority: { type: 'string' } } } },
        },
      },
    },
    priorities: { type: 'array', items: { type: 'object', properties: { code: { type: 'string', example: 'HIGH' }, label: { type: 'string' }, colorHex: { type: 'string', example: '#F59E0B' }, selectable: { type: 'boolean' } } } },
    statuses: { type: 'array', items: { type: 'object', properties: { code: { type: 'string', example: 'IN_PROGRESS' }, label: { type: 'string', example: 'In progress' }, colorHex: { type: 'string', example: '#6366F1' }, description: { type: 'string' }, isOpen: { type: 'boolean' }, isFinal: { type: 'boolean' } } } },
    actions: { type: 'array', items: { type: 'object', properties: { code: { type: 'string', enum: ['CANCEL', 'COMMENT', 'ADD_ATTACHMENT', 'FEEDBACK', 'REOPEN'] }, label: { type: 'string' }, confirmMessage: { type: 'string' } } } },
    validation: {
      type: 'object',
      description: 'Length and range rules the server enforces. Use them to validate forms before sending',
      properties: {
        title: { type: 'object', properties: { minLength: { type: 'integer', example: 5 }, maxLength: { type: 'integer', example: 120 } } },
        description: { type: 'object', properties: { minLength: { type: 'integer', example: 10 }, maxLength: { type: 'integer', example: 2000 } } },
        comment: { type: 'object', properties: { minLength: { type: 'integer' }, maxLength: { type: 'integer' } } },
        cancelReason: { type: 'object' }, reopenReason: { type: 'object' },
        rating: { type: 'object', properties: { min: { type: 'integer', example: 1 }, max: { type: 'integer', example: 5 } } },
        review: { type: 'object' }, search: { type: 'object' }, pageSize: { type: 'object', properties: { default: { type: 'integer' }, max: { type: 'integer' } } },
      },
    },
    attachments: {
      type: 'object',
      properties: {
        uploadsEnabled: { type: 'boolean' }, maxFilesPerTicket: { type: 'integer' }, maxFilesPerComment: { type: 'integer' },
        maxFileSizeBytes: { type: 'integer', example: 10485760 }, maxFileSizeLabel: { type: 'string', example: '10 MB' },
        allowedMimeTypes: { type: 'array', items: { type: 'string' } }, allowedExtensions: { type: 'array', items: { type: 'string' } },
        maxFileNameLength: { type: 'integer' }, uploadUrlTtlSeconds: { type: 'integer' }, signedUrlTtlSeconds: { type: 'integer' },
      },
    },
    rateLimits: {
      type: 'object',
      description: 'Per-user limits. Going over one answers 429 with a Retry-After header. Every rule applies; the longest wait is reported',
      properties: { createComplaint: { type: 'array', items: rule }, addComment: { type: 'array', items: rule }, presignAttachment: { type: 'array', items: rule } },
    },
    idempotency: { type: 'object', properties: { header: { type: 'string', example: 'Idempotency-Key' }, keyPattern: { type: 'string' }, ttlSeconds: { type: 'integer' }, requiredFor: { type: 'array', items: { type: 'string' } }, optionalFor: { type: 'array', items: { type: 'string' } } } },
    duplicateDetection: { type: 'object', properties: { enabled: { type: 'boolean' }, forceCreateSupported: { type: 'boolean' } } },
    cancel: { type: 'object', properties: { allowedStatuses: { type: 'array', items: { type: 'string' } }, requiresUnassigned: { type: 'boolean' } } },
    feedback: { type: 'object', properties: { allowedStatuses: { type: 'array', items: { type: 'string' } } } },
    reopen: { type: 'object', properties: { windowDays: { type: 'integer' }, maxReopens: { type: 'integer' }, allowedFromStatuses: { type: 'array', items: { type: 'string' } } } },
    labels: {
      type: 'object',
      description: 'Every piece of text the complaint screens show, as flat camelCase keys',
      additionalProperties: { type: 'string' },
      properties: {
        commentsHeaderLabel: { type: 'string', example: 'Comments' },
        commentInputPlaceholder: { type: 'string', example: 'Write a reply...' },
        commentSendButton: { type: 'string', example: 'Send' },
        commentsEmptyMessage: { type: 'string', example: 'No replies yet' },
      },
    },
    messages: {
      type: 'object',
      description: 'Success texts (complaintCreated, commentAdded, ...) and warning/error texts keyed by the `code` the API returns (RATE_LIMITED, DUPLICATE_COMPLAINT, ...). {placeholders} are filled in by the app',
      additionalProperties: { type: 'string' },
    },
  },
};

// ─── Complaints desk ─────────────────────────────────────────────────
const str = (example, extra = {}) => ({ type: 'string', ...(example !== undefined && { example }), ...extra });
const dateTime = { type: 'string', format: 'date-time' };
const PRIORITY_ENUM = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const STATUS_ENUM = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'REOPENED', 'RESOLVED', 'CLOSED', 'REJECTED', 'CANCELLED'];
const ACTION_ENUM = ['CANCEL', 'COMMENT', 'ADD_ATTACHMENT', 'FEEDBACK', 'REOPEN', 'ASSIGN', 'UPDATE_STATUS'];

const complaintAttachmentView = {
  type: 'object',
  properties: {
    id: { type: 'integer', format: 'int64' }, commentId: { type: 'integer', format: 'int64', nullable: true },
    fileName: str('leak.png'), mimeType: str('image/png'), size: { type: 'integer', example: 120345 },
    kind: { type: 'string', enum: ['IMAGE', 'DOCUMENT'] },
    url: { type: 'string', description: 'Signed link, valid until `urlExpiresAt`. Request the ticket again to get a fresh one' },
    urlExpiresAt: dateTime,
    uploadedBy: { type: 'object', properties: { type: { type: 'string', enum: ['RESIDENT', 'STAFF'] }, name: { type: 'string', nullable: true } } },
    createdAt: dateTime,
  },
};
const complaintItemSchema = {
  type: 'object',
  properties: {
    id: { type: 'integer', format: 'int64' }, ticketNumber: str('CMP-000123'), title: str(), description: str(),
    category: str('Plumbing', { description: 'Category label (kept for older screens)' }),
    categoryId: str('PLUMBING'), subCategoryId: str('LEAKAGE', { nullable: true }), subCategory: str('Leakage', { nullable: true }),
    priority: { type: 'string', enum: PRIORITY_ENUM }, priorityLabel: str('High'), priorityColorHex: str('#F59E0B'),
    status: { type: 'string', enum: STATUS_ENUM }, statusLabel: str('Open'), statusColorHex: str('#F59E0B'),
    buildingId: { type: 'integer', format: 'int64' }, building: { type: 'object', properties: { id: str(), name: str() } },
    roomId: { type: 'integer', format: 'int64', nullable: true }, room: { type: 'object', nullable: true, properties: { id: str(), name: str(), number: str() } },
    assignedStaff: { type: 'object', nullable: true, properties: { id: str(), name: str('Sam Fixer'), firstName: str(), lastName: str(), designation: str('Plumber', { nullable: true }) } },
    commentCount: { type: 'integer' }, attachmentCount: { type: 'integer' }, rating: { type: 'integer', nullable: true }, reopenCount: { type: 'integer' },
    createdAt: dateTime, updatedAt: dateTime, resolvedAt: { ...dateTime, nullable: true }, closedAt: { ...dateTime, nullable: true }, cancelledAt: { ...dateTime, nullable: true },
    allowedActions: { type: 'array', items: { type: 'string', enum: ACTION_ENUM }, description: 'What the signed-in person can do with this ticket right now. Show only these buttons' },
    resident: { type: 'object', description: 'Only returned to staff', properties: { id: str(), name: str(), phone: str() } },
  },
};
const complaintDetailSchema = {
  type: 'object',
  allOf: [complaintItemSchema, {
    type: 'object',
    properties: {
      resolution: str(undefined, { nullable: true }), cancelReason: str(undefined, { nullable: true }),
      feedback: { type: 'object', nullable: true, properties: { rating: { type: 'integer' }, review: str(undefined, { nullable: true }), submittedAt: dateTime } },
      reopenInfo: {
        type: 'object',
        properties: {
          reopenCount: { type: 'integer' }, maxReopens: { type: 'integer' }, windowDays: { type: 'integer' }, canReopen: { type: 'boolean' },
          reasonCode: { type: 'string', nullable: true, enum: ['REOPEN_NOT_ALLOWED', 'REOPEN_LIMIT_REACHED', 'REOPEN_WINDOW_EXPIRED', null] },
          reopenUntil: { ...dateTime, nullable: true }, lastReopenedAt: { ...dateTime, nullable: true },
        },
      },
      timeline: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: str(), type: { type: 'string', enum: ['CREATED', 'ASSIGNED', 'STATUS_CHANGED', 'CANCELLED', 'FEEDBACK', 'REOPENED'] },
            title: str('Assigned to Sam Fixer'), message: str(undefined, { nullable: true }), fromStatus: str(undefined, { nullable: true }),
            status: str('ASSIGNED', { nullable: true }), statusLabel: str('Assigned', { nullable: true }), statusColorHex: str('#3B82F6', { nullable: true }),
            actor: { type: 'object', properties: { type: { type: 'string', enum: ['RESIDENT', 'STAFF'] }, name: str() } }, createdAt: dateTime,
          },
        },
      },
      attachments: { type: 'array', items: complaintAttachmentView },
    },
  }],
};
const complaintCommentView = {
  type: 'object',
  properties: {
    id: str(), complaintId: str(), comment: str(), authorType: { type: 'string', enum: ['RESIDENT', 'STAFF'] }, authorName: str(undefined, { nullable: true }),
    isMine: { type: 'boolean' }, attachments: { type: 'array', items: complaintAttachmentView }, createdAt: dateTime,
  },
};
const complaintDuplicateResult = {
  type: 'object',
  properties: {
    isDuplicate: { type: 'boolean' }, warningMessage: str(undefined, { nullable: true }),
    existingTicket: {
      type: 'object', nullable: true,
      properties: { id: str(), ticketNumber: str('CMP-000123'), title: str(), status: str('OPEN'), statusLabel: str('Open'), isOwnTicket: { type: 'boolean' }, createdAt: dateTime },
    },
  },
};
const complaintPresignResult = {
  type: 'object',
  properties: {
    attachmentId: str(), uploadUrl: str('https://api.cloudinary.com/v1_1/<cloud>/image/upload'), method: str('POST'), contentType: str('multipart/form-data'),
    fileFieldName: str('file'), fields: { type: 'object', additionalProperties: { type: 'string' }, description: 'Send every field as a form field together with the file. Do not change them' },
    fileKey: str('ezehub/<tenantId>/complaints/<complaintId>/<random>', { description: 'Pass this in `attachments` when you post a comment' }),
    expiresAt: dateTime, maxFileSizeBytes: { type: 'integer' },
  },
};

const idempotencyHeader = (required) => ({
  name: 'Idempotency-Key', in: 'header', required,
  description: `A unique value per user action (8 to 128 characters: letters, numbers, . _ : -). ${required ? 'Required.' : 'Optional.'} Retrying with the same key and body returns the first response (header \`Idempotent-Replayed: true\`); the same key with a different body is 422 IDEMPOTENCY_KEY_REUSED; a request still running is 409 IDEMPOTENCY_IN_FLIGHT.`,
  schema: { type: 'string', example: '6f1b1c9e-6d7a-4f3a-9a52-2f3d4c1e8b10' },
});
const failed = (extra = {}) => ({
  400: { description: 'Missing or invalid Idempotency-Key' },
  401: { description: 'Not signed in' },
  403: { description: 'Not allowed for this user, or the Complaints / Resident app feature is not enabled (FEATURE_NOT_ENABLED)' },
  ...extra,
});
const rateLimited = { description: 'Too many requests. Wait the number of seconds in the `Retry-After` header (code RATE_LIMITED)' };
const complaintListParams = (staff) => [
  ...pageParams,
  queryParam('status', { type: 'string', example: 'OPEN,ASSIGNED' }, `One or more status codes, comma separated (${STATUS_ENUM.join(', ')})`),
  queryParam('categoryId', { type: 'string', example: 'PLUMBING' }),
  queryParam('priority', { type: 'string', enum: PRIORITY_ENUM }),
  queryParam('search', { type: 'string' }, 'Matches the ticket number, title or description'),
  queryParam('sortBy', { type: 'string', enum: ['createdAt', 'updatedAt', 'priority'] }),
  queryParam('sortOrder', { type: 'string', enum: ['asc', 'desc'] }),
  ...(staff ? [queryParam('buildingId', { type: 'integer', format: 'int64' }), queryParam('assignedStaffId', { type: 'integer', format: 'int64' }), queryParam('residentId', { type: 'integer', format: 'int64' })] : []),
];

/**
 * The complaints desk lives in one router that is mounted twice, which the automatic route scan
 * cannot see. These docs are written by hand and generated for both mount points.
 *   /resident/complaints  residents only
 *   /complaints           residents and staff
 */
const buildComplaintPaths = (prefix, tag, { staff }) => {
  const who = staff
    ? 'Residents see their own complaints; staff see every complaint of their tenant (needs `complaints:read`).'
    : 'Resident app. Needs the Resident app and Complaints features.';
  const residentOnlyNote = 'Resident only.';
  const paths = {
    [`${prefix}/config`]: {
      get: {
        tags: [tag], summary: 'Complaint screen configuration (categories, priorities, statuses, rules, labels and messages)',
        description: `Everything the complaint screens need to render and validate themselves, built from the same values the API enforces. Cacheable (\`Cache-Control: private, max-age=300\`); compare \`version\` to know when it changed. ${who}`,
        responses: { 200: envelope(complaintConfigSchema, 'Complaint configuration'), ...failed() },
      },
    },
    [`${prefix}/checkduplicate`]: {
      post: {
        tags: [tag], summary: 'Check for a similar open complaint before submitting',
        description: `Looks at open complaints in the resident's building: same category and sub-category, or a similar title. Also available as \`${prefix}/check-duplicate\`. ${residentOnlyNote}`,
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['categoryId'], properties: { categoryId: str('PLUMBING'), subCategoryId: str('LEAKAGE'), title: str('Water leaking from bathroom tap') } } } } },
        responses: { 200: envelope(complaintDuplicateResult, 'Duplicate check result'), ...failed({ 409: { description: 'The resident has no bed assigned (NO_BED_ASSIGNED)' }, 422: { description: 'Invalid category (CATEGORY_INVALID / SUBCATEGORY_INVALID)' } }) },
      },
    },
    [prefix]: {
      get: {
        tags: [tag], summary: 'List complaints',
        description: `${who} \`meta.counts\` holds the number of complaints per status (ignoring the status filter) for tab badges.`,
        parameters: complaintListParams(staff),
        responses: { 200: paged(complaintItemSchema, 'Paginated complaints (`meta.pagination` and `meta.counts`)'), ...failed({ 422: { description: 'Invalid filter' } }) },
      },
      post: {
        tags: [tag], summary: 'Raise a complaint',
        description: `${residentOnlyNote} Needs an \`Idempotency-Key\` header. The resident is rate limited (429 with \`Retry-After\`). If a similar open complaint exists in the building the answer is 409 DUPLICATE_COMPLAINT with the warning in \`data\`; send \`forceCreate: true\` to submit anyway.`,
        parameters: [idempotencyHeader(true)],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object', required: ['categoryId', 'subCategoryId', 'title', 'description'],
            properties: {
              categoryId: str('PLUMBING'), subCategoryId: str('LEAKAGE'),
              priority: { type: 'string', enum: PRIORITY_ENUM, description: 'Optional. Defaults to the sub-category default' },
              title: str('Water leaking from bathroom tap', { description: '5 to 120 characters (see config.validation)' }),
              description: str('The tap keeps leaking since morning.', { description: '10 to 2000 characters' }),
              forceCreate: { type: 'boolean', default: false },
            },
          } } },
        },
        responses: {
          201: envelope(complaintDetailSchema, 'Complaint created (status OPEN)'),
          ...failed({
            409: { description: 'DUPLICATE_COMPLAINT (data has `isDuplicate`, `warningMessage`, `existingTicket`), NO_BED_ASSIGNED, or IDEMPOTENCY_IN_FLIGHT' },
            422: { description: 'Validation error, CATEGORY_INVALID, SUBCATEGORY_INVALID, or IDEMPOTENCY_KEY_REUSED' },
            429: rateLimited,
          }),
        },
      },
    },
    [`${prefix}/{id}`]: {
      get: {
        tags: [tag], summary: 'Complaint details',
        description: `Full details: staff assigned, status timeline, signed attachment links and \`allowedActions\`. ${who}`,
        parameters: idPathParams, responses: { 200: envelope(complaintDetailSchema), ...failed({ 404: { description: 'Not found (or not yours)' } }) },
      },
    },
    [`${prefix}/{id}/cancel`]: {
      post: {
        tags: [tag], summary: 'Cancel a complaint',
        description: `${residentOnlyNote} Only while nobody has been assigned. Returns the updated complaint (status CANCELLED).`,
        parameters: idPathParams,
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { reason: str('Sorted out', { description: 'Optional, up to 300 characters' }) } } } } },
        responses: { 200: envelope(complaintDetailSchema, 'Cancelled complaint'), ...failed({ 404: { description: 'Not found (or not yours)' }, 409: { description: 'COMPLAINT_ALREADY_ASSIGNED, COMPLAINT_ALREADY_CANCELLED or COMPLAINT_NOT_CANCELLABLE' } }) },
      },
    },
    [`${prefix}/{id}/attachments/presign`]: {
      post: {
        tags: [tag], summary: 'Get a signed upload for a file',
        description: 'Checks the file details against `config.attachments`, then returns a signed direct upload to private cloud storage. Post the file as `multipart/form-data` to `uploadUrl` with all `fields` plus the file in `fileFieldName`. Then send `fileKey` in `attachments` when you post a comment. Rate limited.',
        parameters: idPathParams,
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['fileName', 'mimeType', 'size'], properties: { fileName: str('leak.png'), mimeType: str('image/png', { enum: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] }), size: { type: 'integer', example: 120345, description: 'File size in bytes' } } } } } },
        responses: { 200: envelope(complaintPresignResult, 'Signed upload'), ...failed({ 404: { description: 'Not found (or not yours)' }, 409: { description: 'COMPLAINT_CANCELLED or ATTACHMENT_LIMIT_REACHED' }, 422: { description: 'ATTACHMENT_TYPE_NOT_ALLOWED or ATTACHMENT_TOO_LARGE' }, 429: rateLimited, 503: { description: 'File uploads are not available (ATTACHMENTS_UNAVAILABLE)' } }) },
      },
    },
    [`${prefix}/{id}/comments`]: {
      get: {
        tags: [tag], summary: 'List comments (replies)', description: `Oldest first. ${who}`,
        parameters: [...idPathParams, ...pageParams],
        responses: { 200: paged(complaintCommentView, 'Paginated comments'), ...failed({ 404: { description: 'Not found (or not yours)' } }) },
      },
      post: {
        tags: [tag], summary: 'Add a comment (reply)',
        description: 'The other side is notified. Supports an optional `Idempotency-Key`. Rate limited. Files must be uploaded first (see the presign endpoint); they are checked with the storage provider here.',
        parameters: [...idPathParams, idempotencyHeader(false)],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['comment'], properties: { comment: str('Thanks, it is fixed', { description: '1 to 1000 characters' }), attachments: { type: 'array', maxItems: 5, items: { type: 'string' }, description: 'File keys from the presign step (strings, or objects with `fileKey`)' } } } } } },
        responses: { 201: envelope(complaintCommentView, 'Comment added'), ...failed({ 404: { description: 'Not found (or not yours)' }, 409: { description: 'COMPLAINT_CANCELLED, ATTACHMENT_LIMIT_REACHED or IDEMPOTENCY_IN_FLIGHT' }, 422: { description: 'Validation error, ATTACHMENT_NOT_FOUND, ATTACHMENT_NOT_UPLOADED, ATTACHMENT_TOO_LARGE or ATTACHMENT_TYPE_NOT_ALLOWED' }, 429: rateLimited }) },
      },
    },
    [`${prefix}/{id}/feedback`]: {
      post: {
        tags: [tag], summary: 'Rate the resolution',
        description: `${residentOnlyNote} Only once, after the complaint is RESOLVED or CLOSED. Offered when \`allowedActions\` has FEEDBACK. Cleared if the complaint is reopened.`,
        parameters: idPathParams,
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['rating'], properties: { rating: { type: 'integer', minimum: 1, maximum: 5 }, review: str('Quick fix', { description: 'Optional, up to 1000 characters' }) } } } } },
        responses: { 200: envelope(complaintDetailSchema, 'Updated complaint'), ...failed({ 404: { description: 'Not found (or not yours)' }, 409: { description: 'FEEDBACK_NOT_ALLOWED' }, 422: { description: 'Validation error' } }) },
      },
    },
    [`${prefix}/{id}/reopen`]: {
      post: {
        tags: [tag], summary: 'Reopen a resolved complaint',
        description: `${residentOnlyNote} Within the allowed window and reopen limit (see \`config.reopen\`); offered when \`allowedActions\` has REOPEN. The reason is also added as a comment. Status becomes REOPENED.`,
        parameters: idPathParams,
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['reason'], properties: { reason: str('The leak came back', { description: '5 to 500 characters' }) } } } } },
        responses: { 200: envelope(complaintDetailSchema, 'Reopened complaint'), ...failed({ 404: { description: 'Not found (or not yours)' }, 409: { description: 'REOPEN_NOT_ALLOWED, REOPEN_WINDOW_EXPIRED or REOPEN_LIMIT_REACHED' }, 422: { description: 'Validation error' } }) },
      },
    },
    [`${prefix}/{id}/assign`]: {
      post: {
        tags: [tag], summary: 'Assign a complaint to a staff member',
        description: `Staff only. ${perm('complaints:manage')} Moves OPEN or REOPENED complaints to ASSIGNED, notifies the resident. Same as \`/tenant/complaints/{id}/assign\` but returns the full complaint.`,
        parameters: idPathParams,
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['assignedStaffId'], properties: { assignedStaffId: { type: 'integer', format: 'int64' } } } } } },
        responses: { 200: envelope(complaintDetailSchema, 'Updated complaint'), ...failed({ 404: { description: 'Complaint or staff member not found' }, 409: { description: 'COMPLAINT_CANCELLED or COMPLAINT_CHANGED' }, 422: { description: 'STAFF_NOT_ACTIVE' } }) },
      },
    },
    [`${prefix}/{id}/status`]: {
      post: {
        tags: [tag], summary: 'Change the status of a complaint',
        description: `Staff only. ${perm('complaints:manage')} Cancelled complaints cannot be changed. Notifies the resident. Same as \`PUT /tenant/complaints/{id}/status\` but returns the full complaint.`,
        parameters: idPathParams,
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REJECTED'] }, resolution: str('Replaced the washer') } } } } },
        responses: { 200: envelope(complaintDetailSchema, 'Updated complaint'), ...failed({ 404: { description: 'Not found' }, 409: { description: 'COMPLAINT_CANCELLED or COMPLAINT_CHANGED' }, 422: { description: 'Validation error' } }) },
      },
    },
  };

  // The same handler is registered under a hyphenated path too; document it so it is listed and callable from the docs.
  const duplicateCheck = paths[`${prefix}/checkduplicate`].post;
  paths[`${prefix}/check-duplicate`] = {
    post: {
      ...duplicateCheck,
      summary: `${duplicateCheck.summary} (hyphenated alias)`,
      description: `Alias of \`${prefix}/checkduplicate\`, identical behaviour. ${duplicateCheck.description}`,
    },
  };

  // Staff actions are only documented on the shared mount (on the resident mount they answer 403).
  if (!staff) {
    delete paths[`${prefix}/{id}/assign`];
    delete paths[`${prefix}/{id}/status`];
  }
  return paths;
};

const residentComplaintPaths = {
  ...buildComplaintPaths('/resident/complaints', 'Resident - Complaints', { staff: false }),
  ...buildComplaintPaths('/complaints', 'Complaints', { staff: true }),
};

// ─── Own profile (employees, tenant users and residents) ─────────────
const profileSchema = {
  type: 'object',
  description: 'The fields depend on who is signed in (`scope`). `editableFields` lists what this user may change with PUT /auth/me.',
  properties: {
    id: { type: 'integer', format: 'int64' }, scope: { type: 'string', enum: ['PLATFORM', 'TENANT', 'RESIDENT'] },
    firstName: { type: 'string' }, lastName: { type: 'string' }, name: { type: 'string', description: 'Employees only' },
    email: { type: 'string', nullable: true }, phone: { type: 'string', nullable: true },
    avatar: { type: 'string', nullable: true, description: 'Photo URL (residents: profilePhoto)' },
    role: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, code: { type: 'string' } } },
    tenant: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } },
    employeeCode: { type: 'string', description: 'Employees only' }, department: { type: 'string', nullable: true }, designation: { type: 'string', nullable: true },
    reportsTo: { type: 'object', nullable: true, description: 'Employees only' },
    hasPassword: { type: 'boolean', description: 'Residents only' },
    emergencyContact: { type: 'object', properties: { name: { type: 'string' }, relation: { type: 'string' }, phone: { type: 'string' } } },
    editableFields: { type: 'array', items: { type: 'string' } },
    lastLoginAt: { type: 'string', format: 'date-time', nullable: true }, createdAt: { type: 'string', format: 'date-time' },
  },
};

const profilePaths = {
  '/auth/me': {
    get: {
      tags: ['Auth'],
      summary: 'My profile',
      description: 'Works for employees, tenant users and residents. Returns the full profile and the list of fields the user may edit.',
      responses: { 200: envelope(profileSchema, 'Profile'), 401: { description: 'Not signed in' } },
    },
    put: {
      tags: ['Auth'],
      summary: 'Update my profile',
      description: 'Send only the fields to change. Fields that are not in `editableFields` for your account type are ignored (role, email, department and status can only be changed by an administrator). Employees\' changes are written to the activity log.',
      responses: { 200: envelope(profileSchema, 'Profile updated'), 422: { description: 'Validation failed, or nothing to update' } },
    },
  },
  '/auth/me/avatar': {
    post: {
      tags: ['Auth'],
      summary: 'Upload my profile photo',
      description: 'Image files only (JPEG, PNG, WebP, GIF), up to 10 MB.',
      requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } } } },
      responses: { 200: envelope(profileSchema, 'Photo updated'), 422: { description: 'Not an image, or no file sent' } },
    },
    delete: {
      tags: ['Auth'],
      summary: 'Remove my profile photo',
      responses: { 200: envelope(profileSchema, 'Photo removed') },
    },
  },
};

// ─── Resident profile photo (staff side) ─────────────────────────────
const residentPhotoResult = {
  type: 'object',
  properties: { id: { type: 'integer', format: 'int64' }, profilePhoto: { type: 'string', format: 'uri', nullable: true } },
};
const residentPhotoPaths = {
  '/tenant/residents/{id}/photo': {
    post: {
      tags: ['Tenant - Residents'], summary: 'Upload or replace a resident profile photo',
      description: `${perm('residents:update')} Send the image as \`multipart/form-data\` in the \`file\` field (JPEG, PNG, WebP or GIF, max 10 MB). The previous photo is replaced.`,
      parameters: idPathParams,
      requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary', description: 'Image file' } } } } } },
      responses: {
        200: envelope(residentPhotoResult, 'Photo updated'),
        401: { description: 'Not signed in' },
        403: { description: 'Missing the residents:update permission' },
        404: { description: 'Resident not found' },
        422: { description: 'No file sent, or the file is not an image' },
      },
    },
    delete: {
      tags: ['Tenant - Residents'], summary: 'Remove a resident profile photo',
      description: perm('residents:update'),
      parameters: idPathParams,
      responses: {
        200: envelope(residentPhotoResult, 'Photo removed (`profilePhoto` is null)'),
        401: { description: 'Not signed in' },
        403: { description: 'Missing the residents:update permission' },
        404: { description: 'Resident not found' },
      },
    },
  },
};

// ─── Health checks (public) ──────────────────────────────────────────
// `/health` lives under the API base. The others are mounted at the server root, so they
// carry their own server URL.
const HEALTH = 'Health';
const rootServers = [{ url: `http://localhost:${config.port}`, description: 'Server root (outside /api/v1)' }];
const healthChecks = {
  type: 'object',
  properties: {
    database: { type: 'string', enum: ['up', 'down'] },
    redis: { type: 'string', enum: ['up', 'down', 'disabled'], description: 'disabled when Redis is not configured' },
  },
};
const healthPaths = {
  '/health': {
    get: {
      tags: [HEALTH], summary: 'API is running', security: [],
      description: 'Public. Does not touch the database.',
      responses: { 200: { description: 'Running', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, message: { type: 'string' }, timestamp: { type: 'string', format: 'date-time' } } } } } } },
    },
  },
  '/': {
    servers: rootServers,
    get: {
      tags: [HEALTH], summary: 'Service banner', security: [],
      description: 'Public. Returns the environment, API version and the docs path.',
      responses: { 200: { description: 'Service information', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, message: { type: 'string' }, environment: { type: 'string' }, version: { type: 'string' }, documentation: { type: 'string' } } } } } } },
    },
  },
  '/api/health/live': {
    servers: rootServers,
    get: {
      tags: [HEALTH], summary: 'Liveness probe', security: [],
      description: 'Public. Cheap check that the process is up. Never touches the database or Redis.',
      responses: { 200: { description: 'Alive', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, status: { type: 'string', example: 'alive' }, timestamp: { type: 'string', format: 'date-time' } } } } } } },
    },
  },
  '/api/health': {
    servers: rootServers,
    get: {
      tags: [HEALTH], summary: 'Readiness probe', security: [],
      description: 'Public. Pings the database (and Redis when configured). Answers 503 when a dependency is down so load balancers stop sending traffic.',
      responses: {
        200: { description: 'Ready', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, status: { type: 'string', example: 'OK' }, checks: healthChecks, environment: { type: 'string' }, timestamp: { type: 'string', format: 'date-time' } } } } } },
        503: { description: 'A dependency is down (`status` is DEGRADED)', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean', example: false }, status: { type: 'string', example: 'DEGRADED' }, checks: healthChecks, environment: { type: 'string' }, timestamp: { type: 'string', format: 'date-time' } } } } } },
      },
    },
  },
};

const options = {
  definition: {
    openapi: '3.1.0',
    info: {
      title: 'EzeHub API',
      version: '1.0.0',
      description: 'Enterprise Multi-Tenant Accommodation Management SaaS API.\n\nThis API serves 3 user types:\n- **Platform Admin** — Manages tenants, subscriptions, billing\n- **Tenant (PG/Hostel Owner)** — Manages buildings, residents, rent, staff, inventory\n- **Resident** — Views rent, submits payment proof, raises complaints\n\nAuthentication uses JWT Bearer tokens. Residents can login via OTP or password.',
      contact: { name: 'EzeHub Support', email: 'support@ezehub.com' },
    },
    servers: [
      { url: `http://localhost:${config.port}/api/${config.apiVersion}`, description: 'Development' },
    ],
    tags: [
      { name: 'Health', description: 'Public service checks: banner, liveness and readiness (database / Redis)' },
      { name: 'Auth', description: 'Authentication — Login, OTP, Token refresh' },
      { name: 'Platform - Tenants', description: 'Platform admin tenant management' },
      { name: 'Platform - Employees', description: 'Your own team: employee records, org chart, roles, status, password reset, forced logout, and what each employee owns' },
      { name: 'Platform - Roles & Access', description: 'Roles and permissions for platform employees (ready-made roles + custom roles)' },
      { name: 'Platform - Activity & Reports', description: 'Who did what (activity log), sign-in history and per-employee performance reports' },
      { name: 'Platform - Billing', description: 'Per-bed rate, free-trial and tax controls, invoicing & payment confirmation' },
      { name: 'Subscription', description: 'Per-bed pricing, feature catalog, free trial and tenant subscription. Add-on features (Staff, Inventory, Maintenance, Complaints, Visitors, Food menu, Finance, Discounts, Online payments, Promotions, Documents, Reports, Resident app) answer 403 with code FEATURE_NOT_ENABLED until the platform enables them for the tenant' },
      { name: 'Tenant - Dashboard', description: 'Tenant dashboard & reports' },
      { name: 'Tenant - Buildings', description: 'Building CRUD operations' },
      { name: 'Tenant - Floors', description: 'Floor management within buildings' },
      { name: 'Tenant - Rooms', description: 'Room management within floors' },
      { name: 'Tenant - Beds', description: 'Bed management within rooms' },
      { name: 'Tenant - Residents', description: 'Resident check-in, transfer, checkout' },
      { name: 'Tenant - Staff', description: 'Staff, attendance & leave management' },
      { name: 'Tenant - Inventory', description: 'Asset register: lifecycle, QR, repairs, audits, valuation, export' },
      { name: 'Payments - Razorpay', description: 'Online payments: subscription invoices (tenant → platform) and rent (resident → tenant)' },
      { name: 'Tenant - Rent', description: 'Rent generation & charge management' },
      { name: 'Tenant - Payments', description: 'Payment recording, proof confirmation/rejection' },
      { name: 'Tenant - Payment Settings', description: 'Configure UPI/QR/Bank details for residents' },
      { name: 'Tenant - Complaints', description: 'Complaint management & assignment' },
      { name: 'Tenant - Visitors', description: 'Visitor management & OTP verification' },
      { name: 'Tenant - Finance', description: 'Income & expense tracking' },
      { name: 'Tenant - Maintenance', description: 'Maintenance request management' },
      { name: 'Tenant - Documents', description: 'Document upload & management' },
      { name: 'Tenant - Notifications', description: 'In-app notification management' },
      { name: 'Resident - Profile', description: 'Resident profile & personal data' },
      { name: 'Resident - Rent & Payments', description: 'View rent, submit payment proof, payment history' },
      { name: 'Resident - Complaints', description: 'Complaints desk for the resident app: config, list, raise (idempotent, rate limited, duplicate check), details, cancel, attachments, comments, feedback, reopen' },
      { name: 'Complaints', description: 'The same complaints desk on /complaints, shared by residents and staff (staff need complaints:read / complaints:manage). Platform users get 403' },
      { name: 'Resident - Visitors', description: 'Visitor pre-registration' },
      { name: 'Resident - Notifications', description: 'Resident notifications' },
      { name: 'Resident - Documents', description: 'Resident documents' },
      { name: 'Tenant - Discounts', description: 'Discount management' },
      { name: 'Tenant - Promotions', description: 'Promotional activities & partner tie-ups' },
      { name: 'Tenant - Food Menu', description: 'Building-wise food menu management' },
      { name: 'Tenant - Roles', description: 'Dynamic role & permission management' },
      { name: 'Tenant - Bed Map', description: 'Visual bed occupancy map' },
      { name: 'Resident - Discounts', description: 'View active discounts' },
      { name: 'Resident - Promotions', description: 'View partner promotions' },
      { name: 'Resident - Food Menu', description: 'View building food menu' },
    ],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
      schemas: {
        SuccessResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            message: { type: 'string' },
            data: { type: 'object' },
          },
        },
        ErrorResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            message: { type: 'string' },
            errors: { type: 'array', items: { type: 'object' } },
          },
        },
        PaginationMeta: {
          type: 'object',
          properties: {
            page: { type: 'integer' },
            limit: { type: 'integer' },
            total: { type: 'integer' },
            totalPages: { type: 'integer' },
            hasNext: { type: 'boolean' },
            hasPrev: { type: 'boolean' },
          },
        },
        LoginRequest: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email', example: 'admin@ezehub.com' },
            password: { type: 'string', example: 'password123' },
          },
        },
        ResidentOtpRequest: {
          type: 'object',
          required: ['phone'],
          properties: {
            phone: { type: 'string', example: '9876543210' },
          },
        },
        ResidentVerifyOtp: {
          type: 'object',
          required: ['phone', 'otp'],
          properties: {
            phone: { type: 'string', example: '9876543210' },
            otp: { type: 'string', example: '123456' },
          },
        },
        TokenResponse: {
          type: 'object',
          properties: {
            accessToken: { type: 'string' },
            refreshToken: { type: 'string' },
            user: { type: 'object' },
          },
        },
        PaymentProofSubmit: {
          type: 'object',
          required: ['transactionId'],
          properties: {
            transactionId: { type: 'string', example: 'UPI123456789' },
            paymentMethod: { type: 'string', enum: ['CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'ONLINE'], default: 'UPI' },
            amount: { type: 'number', description: 'Amount paid. Defaults to remaining balance if not provided' },
            notes: { type: 'string' },
            proof: { type: 'string', format: 'binary', description: 'Payment screenshot (optional)' },
          },
        },
        PaymentConfig: {
          type: 'object',
          properties: {
            tenantName: { type: 'string', example: 'Sunrise PG' },
            qrUrl: { type: 'string', example: 'https://res.cloudinary.com/.../qr.png' },
            upiId: { type: 'string', example: 'sunrise@upi' },
            bankName: { type: 'string', example: 'HDFC Bank' },
            accountNumber: { type: 'string', example: '1234567890' },
            ifscCode: { type: 'string', example: 'HDFC0001234' },
            accountHolder: { type: 'string', example: 'Sunrise PG Pvt Ltd' },
            instructions: { type: 'string' },
          },
        },
        PaymentSettings: {
          type: 'object',
          properties: {
            paymentQrUrl: { type: 'string' },
            paymentUpiId: { type: 'string' },
            paymentBankName: { type: 'string' },
            paymentAccountNumber: { type: 'string' },
            paymentIfscCode: { type: 'string' },
            paymentAccountHolder: { type: 'string' },
            paymentInstructions: { type: 'string' },
            razorpayKeyId: { type: 'string', description: 'Tenant\'s own Razorpay key id, used for resident online rent payments' },
            razorpayKeySecret: { type: 'string', description: 'Write-only. Responses return a masked value; sending the mask back keeps the stored secret' },
            razorpayConfigured: { type: 'boolean', readOnly: true, description: 'Returned by GET only' },
          },
        },
        RentCharge: {
          type: 'object',
          properties: {
            id: { type: 'integer', format: 'int64' },
            month: { type: 'integer', example: 7 },
            year: { type: 'integer', example: 2026 },
            rentAmount: { type: 'number', example: 8000 },
            electricity: { type: 'number' },
            water: { type: 'number' },
            wifi: { type: 'number' },
            totalAmount: { type: 'number', example: 9500 },
            paidAmount: { type: 'number', example: 0 },
            status: { type: 'string', enum: ['PENDING', 'PARTIAL', 'PAID', 'OVERDUE', 'CANCELLED'] },
            dueDate: { type: 'string', format: 'date-time' },
          },
        },
        Payment: {
          type: 'object',
          properties: {
            id: { type: 'integer', format: 'int64' },
            amount: { type: 'number' },
            method: { type: 'string', enum: ['CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'ONLINE'] },
            status: { type: 'string', enum: ['PENDING', 'PAID', 'CANCELLED'] },
            transactionId: { type: 'string' },
            receiptNumber: { type: 'string' },
            paymentProofUrl: { type: 'string' },
            notes: { type: 'string' },
            confirmedBy: { type: 'string' },
            confirmedAt: { type: 'string', format: 'date-time' },
            rejectedReason: { type: 'string' },
            paidAt: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
    security: [{ bearerAuth: [] }],
    paths: {
      // ═══════════════════════════════════════════════════════════
      // AUTH
      // ═══════════════════════════════════════════════════════════
      '/auth/platform/login': {
        post: {
          tags: ['Auth'],
          summary: 'Platform admin login',
          security: [],
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } } },
          responses: { 200: { description: 'Login successful', content: { 'application/json': { schema: { $ref: '#/components/schemas/TokenResponse' } } } } },
        },
      },
      '/auth/tenant/login': {
        post: {
          tags: ['Auth'],
          summary: 'Tenant user login',
          security: [],
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } } },
          responses: { 200: { description: 'Login successful' } },
        },
      },
      '/auth/resident/send-otp': {
        post: {
          tags: ['Auth'],
          summary: 'Send OTP to resident phone',
          security: [],
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ResidentOtpRequest' } } } },
          responses: { 200: { description: 'OTP sent' } },
        },
      },
      '/auth/resident/verify-otp': {
        post: {
          tags: ['Auth'],
          summary: 'Verify resident OTP and get token',
          security: [],
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ResidentVerifyOtp' } } } },
          responses: { 200: { description: 'Login successful with tokens' } },
        },
      },
      '/auth/resident/login': {
        post: {
          tags: ['Auth'],
          summary: 'Resident login with phone + password',
          security: [],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['phone', 'password'], properties: { phone: { type: 'string' }, password: { type: 'string' } } } } } },
          responses: { 200: { description: 'Login successful' } },
        },
      },
      '/auth/resident/set-password': {
        post: {
          tags: ['Auth'],
          summary: 'Resident sets password (after first OTP login)',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['password'], properties: { password: { type: 'string' } } } } } },
          responses: { 200: { description: 'Password set' } },
        },
      },
      '/auth/refresh': {
        post: {
          tags: ['Auth'],
          summary: 'Refresh access token',
          security: [],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['refreshToken'], properties: { refreshToken: { type: 'string' } } } } } },
          responses: { 200: { description: 'Token refreshed' } },
        },
      },
      '/auth/logout': {
        post: {
          tags: ['Auth'],
          summary: 'Logout and invalidate refresh token',
          security: [],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { refreshToken: { type: 'string' } } } } } },
          responses: { 200: { description: 'Logged out' } },
        },
      },
      '/auth/profile': {
        get: {
          tags: ['Auth'],
          summary: 'Get current user profile',
          responses: { 200: { description: 'Profile data' } },
        },
      },
      '/auth/change-password': {
        post: {
          tags: ['Auth'],
          summary: 'Change password (any user type)',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['currentPassword', 'newPassword'], properties: { currentPassword: { type: 'string' }, newPassword: { type: 'string' } } } } } },
          responses: { 200: { description: 'Password changed' } },
        },
      },

      // ═══════════════════════════════════════════════════════════
      // PLATFORM - TENANTS
      // ═══════════════════════════════════════════════════════════
      '/platform/tenants': {
        get: {
          tags: ['Platform - Tenants'],
          summary: 'List all tenants',
          parameters: [
            { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['PENDING', 'ACTIVE', 'ON_HOLD', 'SUSPENDED', 'DISMISSED'] } },
            { name: 'search', in: 'query', schema: { type: 'string' } },
          ],
          responses: { 200: { description: 'List of tenants with pagination' } },
        },
        post: {
          tags: ['Platform - Tenants'],
          summary: 'Create a new tenant',
          description: 'The tenant starts on a free trial (platform default days) at the platform default rate per bed. Send `features` (add-on codes) to choose exactly which add-on features the tenant gets; leave it out to use the platform default set. Core features are always on. Send `ratePerBed` and/or `trialDays` to override them for this tenant only; `trialDays: 0` skips the trial.',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name', 'email', 'adminEmail', 'adminPassword', 'adminFirstName', 'adminLastName'], properties: { name: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' }, ratePerBed: { type: 'number', description: 'Optional custom rate in rupees per bed per month' }, trialDays: { type: 'integer', description: 'Optional free-trial length in days (0 to 365)' }, adminEmail: { type: 'string' }, adminPassword: { type: 'string' }, adminFirstName: { type: 'string' }, adminLastName: { type: 'string' } } } } } },
          responses: { 201: { description: 'Tenant created with its trial subscription' } },
        },
      },
      '/platform/tenants/{id}': {
        get: {
          tags: ['Platform - Tenants'],
          summary: 'Get tenant details',
          description: 'Includes the subscription and a `billing` block: rate per bed, custom-rate flag, billable beds, estimated monthly amount and trial status.',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          responses: { 200: { description: 'Tenant details with billing summary' } },
        },
        put: {
          tags: ['Platform - Tenants'],
          summary: 'Update tenant',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          responses: { 200: { description: 'Tenant updated' } },
        },
        delete: {
          tags: ['Platform - Tenants'],
          summary: 'Soft delete tenant',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          responses: { 200: { description: 'Tenant deleted' } },
        },
      },
      '/platform/tenants/{id}/suspend': {
        post: {
          tags: ['Platform - Tenants'],
          summary: 'Suspend a tenant',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          responses: { 200: { description: 'Tenant suspended' } },
        },
      },
      '/platform/tenants/{id}/activate': {
        post: {
          tags: ['Platform - Tenants'],
          summary: 'Activate a tenant',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          responses: { 200: { description: 'Tenant activated' } },
        },
      },
      '/platform/tenants/analytics': {
        get: {
          tags: ['Platform - Tenants'],
          summary: 'Get platform analytics (total, active, suspended tenants)',
          responses: { 200: { description: 'Analytics data' } },
        },
      },

      // ═══════════════════════════════════════════════════════════
      // SUBSCRIPTION & BILLING
      // ═══════════════════════════════════════════════════════════
      '/subscription/payment-config': {
        get: {
          tags: ['Subscription'],
          summary: 'Get platform payment config (UPI/QR - public)',
          security: [],
          responses: { 200: { description: 'Payment QR and UPI ID' } },
        },
      },
      '/subscription/admin/analytics': {
        get: {
          tags: ['Platform - Billing'],
          summary: 'Subscription analytics (tenants by status, trials, beds, expected revenue)',
          description: 'Includes trialTenants, payingTenants, totalBillableBeds, estimatedMonthlyRecurring (paying tenants, before tax) and trialPipeline (what trial tenants would pay).',
          responses: { 200: { description: 'Analytics object' } },
        },
      },
      '/subscription/admin/invoices/{tenantId}': {
        get: {
          tags: ['Platform - Billing'],
          summary: 'Get all invoices for a tenant',
          parameters: [{ name: 'tenantId', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          responses: { 200: { description: 'List of invoices' } },
        },
        post: {
          tags: ['Platform - Billing'],
          summary: 'Generate a new invoice for a tenant',
          description: 'Bills every bed that exists today (empty or occupied, in live buildings) at the tenant\'s current rate per bed, plus one line for each enabled add-on feature that has a price (per bed × beds, or flat), plus the current tax %. The lines are saved in `lineItems`. The bed count, rate and tax % are saved on the invoice and never recalculated. The billing period starts when the free trial or current paid period ends and lasts 30 days. Fails with 422 if the tenant has no beds or the total would be 0.',
          parameters: [{ name: 'tenantId', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          responses: { 201: { description: 'Invoice generated (includes bedCount, ratePerBed, taxPercent, amount, tax, total)' }, 422: { description: 'No beds to bill, or total is 0' } },
        },
      },
      '/subscription/admin/invoices/{invoiceId}/confirm': {
        post: {
          tags: ['Platform - Billing'],
          summary: 'Confirm tenant payment (extends subscription)',
          parameters: [{ name: 'invoiceId', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          responses: { 200: { description: 'Payment confirmed, subscription extended' } },
        },
      },
      '/subscription/admin/invoices/{invoiceId}/reject': {
        post: {
          tags: ['Platform - Billing'],
          summary: 'Reject tenant payment proof',
          parameters: [{ name: 'invoiceId', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { reason: { type: 'string' } } } } } },
          responses: { 200: { description: 'Payment rejected, tenant notified' } },
        },
      },
      '/subscription/admin/{tenantId}/hold': {
        post: {
          tags: ['Platform - Billing'],
          summary: 'Put tenant on hold',
          parameters: [{ name: 'tenantId', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          responses: { 200: { description: 'Tenant on hold' } },
        },
      },
      '/subscription/admin/{tenantId}/dismiss': {
        post: {
          tags: ['Platform - Billing'],
          summary: 'Permanently dismiss tenant',
          parameters: [{ name: 'tenantId', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          responses: { 200: { description: 'Tenant dismissed' } },
        },
      },
      '/subscription/my': {
        get: {
          tags: ['Subscription'],
          summary: 'Get my subscription info (Tenant)',
          description: 'Returns subscription status (with free-trial days left), `enabledFeatures` (core + add-ons the tenant can use), the tenant\'s rate per bed, billable bed count per building, the estimated next invoice, recent invoices and payment config (QR/UPI).',
          responses: { 200: { description: 'Subscription, pricing and invoices' } },
        },
      },
      '/subscription/my/pay/{invoiceId}': {
        post: {
          tags: ['Subscription'],
          summary: 'Submit payment proof for invoice (Tenant)',
          parameters: [{ name: 'invoiceId', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['transactionId'], properties: { transactionId: { type: 'string' }, paymentMethod: { type: 'string', default: 'UPI' }, proof: { type: 'string', format: 'binary' }, notes: { type: 'string' } } } } } },
          responses: { 200: { description: 'Payment proof submitted' } },
        },
      },
      '/subscription/my/invoices': {
        get: {
          tags: ['Subscription'],
          summary: 'Get my invoices (Tenant)',
          responses: { 200: { description: 'List of invoices' } },
        },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - DASHBOARD & REPORTS
      // ═══════════════════════════════════════════════════════════
      '/tenant/dashboard': {
        get: {
          tags: ['Tenant - Dashboard'],
          summary: 'Get tenant dashboard stats',
          responses: { 200: { description: 'Dashboard data (occupancy, collections, etc.)' } },
        },
      },
      '/tenant/reports/occupancy': {
        get: {
          tags: ['Tenant - Dashboard'],
          summary: 'Occupancy report',
          responses: { 200: { description: 'Occupancy statistics' } },
        },
      },
      '/tenant/reports/rent-collection': {
        get: {
          tags: ['Tenant - Dashboard'],
          summary: 'Rent collection report',
          responses: { 200: { description: 'Collection statistics' } },
        },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - BUILDINGS
      // ═══════════════════════════════════════════════════════════
      '/tenant/buildings': {
        get: {
          tags: ['Tenant - Buildings'],
          summary: 'List buildings',
          parameters: [
            { name: 'page', in: 'query', schema: { type: 'integer' } },
            { name: 'limit', in: 'query', schema: { type: 'integer' } },
            { name: 'search', in: 'query', schema: { type: 'string' } },
          ],
          responses: { 200: { description: 'Buildings list with pagination' } },
        },
        post: {
          tags: ['Tenant - Buildings'],
          summary: 'Create building',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name', 'typeId', 'address'], properties: { name: { type: 'string' }, typeId: { type: 'string' }, address: { type: 'string' }, city: { type: 'string' }, totalFloors: { type: 'integer' } } } } } },
          responses: { 201: { description: 'Building created' } },
        },
      },
      '/tenant/buildings/{id}': {
        get: { tags: ['Tenant - Buildings'], summary: 'Get building details', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Building details' } } },
        put: { tags: ['Tenant - Buildings'], summary: 'Update building', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Building updated' } } },
        delete: { tags: ['Tenant - Buildings'], summary: 'Soft delete building', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Building deleted' } } },
      },
      '/tenant/buildings/{id}/stats': {
        get: { tags: ['Tenant - Buildings'], summary: 'Get building statistics', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Building stats' } } },
      },
      '/tenant/building-types': {
        get: { tags: ['Tenant - Buildings'], summary: 'Get building types', responses: { 200: { description: 'List of building types' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - FLOORS
      // ═══════════════════════════════════════════════════════════
      '/tenant/floors': {
        get: { tags: ['Tenant - Floors'], summary: 'List floors', parameters: [{ name: 'buildingId', in: 'query', schema: { type: 'string' } }, { name: 'page', in: 'query', schema: { type: 'integer' } }], responses: { 200: { description: 'Floors list' } } },
        post: { tags: ['Tenant - Floors'], summary: 'Create floor', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['buildingId', 'name', 'number'], properties: { buildingId: { type: 'string' }, name: { type: 'string' }, number: { type: 'integer' } } } } } }, responses: { 201: { description: 'Floor created' } } },
      },
      '/tenant/floors/{id}': {
        get: { tags: ['Tenant - Floors'], summary: 'Get floor', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Floor details' } } },
        put: { tags: ['Tenant - Floors'], summary: 'Update floor', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Floor updated' } } },
        delete: { tags: ['Tenant - Floors'], summary: 'Delete floor', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Floor deleted' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - ROOMS
      // ═══════════════════════════════════════════════════════════
      '/tenant/rooms': {
        get: { tags: ['Tenant - Rooms'], summary: 'List rooms', parameters: [{ name: 'buildingId', in: 'query', schema: { type: 'string' } }, { name: 'floorId', in: 'query', schema: { type: 'string' } }, { name: 'status', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'Rooms list' } } },
        post: { tags: ['Tenant - Rooms'], summary: 'Create room', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['floorId', 'name', 'number', 'type'], properties: { floorId: { type: 'string' }, name: { type: 'string' }, number: { type: 'string' }, type: { type: 'string' }, capacity: { type: 'integer' } } } } } }, responses: { 201: { description: 'Room created' } } },
      },
      '/tenant/rooms/{id}': {
        get: { tags: ['Tenant - Rooms'], summary: 'Get room', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Room details' } } },
        put: { tags: ['Tenant - Rooms'], summary: 'Update room', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Room updated' } } },
        delete: { tags: ['Tenant - Rooms'], summary: 'Delete room', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Room deleted' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - BEDS
      // ═══════════════════════════════════════════════════════════
      '/tenant/beds': {
        get: { tags: ['Tenant - Beds'], summary: 'List beds', parameters: [{ name: 'roomId', in: 'query', schema: { type: 'string' } }, { name: 'buildingId', in: 'query', schema: { type: 'string' } }, { name: 'status', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'Beds list' } } },
        post: { tags: ['Tenant - Beds'], summary: 'Create bed', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['roomId', 'number', 'rentAmount'], properties: { roomId: { type: 'string' }, number: { type: 'string' }, rentAmount: { type: 'number' }, type: { type: 'string' } } } } } }, responses: { 201: { description: 'Bed created' } } },
      },
      '/tenant/beds/{id}': {
        get: { tags: ['Tenant - Beds'], summary: 'Get bed', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Bed details' } } },
        put: { tags: ['Tenant - Beds'], summary: 'Update bed', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Bed updated' } } },
        delete: { tags: ['Tenant - Beds'], summary: 'Delete bed', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Bed deleted' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - RESIDENTS
      // ═══════════════════════════════════════════════════════════
      '/tenant/residents': {
        get: {
          tags: ['Tenant - Residents'],
          summary: 'List residents',
          parameters: [
            { name: 'page', in: 'query', schema: { type: 'integer' } },
            { name: 'limit', in: 'query', schema: { type: 'integer' } },
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['ACTIVE', 'CHECKED_OUT', 'SUSPENDED'] } },
            { name: 'buildingId', in: 'query', schema: { type: 'string' } },
            { name: 'search', in: 'query', schema: { type: 'string' } },
          ],
          responses: { 200: { description: 'Residents list' } },
        },
        post: {
          tags: ['Tenant - Residents'],
          summary: 'Create/check-in resident',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['firstName', 'lastName', 'phone', 'bedId'], properties: { firstName: { type: 'string' }, lastName: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' }, bedId: { type: 'string' }, checkInDate: { type: 'string', format: 'date' }, rentAmount: { type: 'number' } } } } } },
          responses: { 201: { description: 'Resident created' } },
        },
      },
      '/tenant/residents/{id}': {
        get: { tags: ['Tenant - Residents'], summary: 'Get resident profile', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Resident details with payments, complaints history' } } },
        put: { tags: ['Tenant - Residents'], summary: 'Update resident', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Resident updated' } } },
        delete: { tags: ['Tenant - Residents'], summary: 'Soft delete resident', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Resident deleted' } } },
      },
      '/tenant/residents/{id}/transfer': {
        post: {
          tags: ['Tenant - Residents'],
          summary: 'Transfer resident to another bed',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['toBedId'], properties: { toBedId: { type: 'string' }, reason: { type: 'string' } } } } } },
          responses: { 200: { description: 'Resident transferred' } },
        },
      },
      '/tenant/residents/{id}/checkout': {
        post: {
          tags: ['Tenant - Residents'],
          summary: 'Check-out resident',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { checkOutDate: { type: 'string', format: 'date' }, notes: { type: 'string' } } } } } },
          responses: { 200: { description: 'Resident checked out' } },
        },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - STAFF
      // ═══════════════════════════════════════════════════════════
      '/tenant/staff': {
        get: { tags: ['Tenant - Staff'], summary: 'List staff', parameters: [{ name: 'page', in: 'query', schema: { type: 'integer' } }], responses: { 200: { description: 'Staff list' } } },
        post: { tags: ['Tenant - Staff'], summary: 'Create staff member', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['firstName', 'lastName', 'email', 'phone', 'roleId', 'joiningDate'], properties: { firstName: { type: 'string' }, lastName: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' }, roleId: { type: 'string' }, buildingId: { type: 'string' }, department: { type: 'string' }, designation: { type: 'string' }, salary: { type: 'number' }, joiningDate: { type: 'string', format: 'date' } } } } } }, responses: { 201: { description: 'Staff created' } } },
      },
      '/tenant/staff/{id}': {
        get: { tags: ['Tenant - Staff'], summary: 'Get staff details', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Staff details' } } },
        put: { tags: ['Tenant - Staff'], summary: 'Update staff', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Staff updated' } } },
        delete: { tags: ['Tenant - Staff'], summary: 'Delete staff', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Staff deleted' } } },
      },
      '/tenant/attendance': {
        post: { tags: ['Tenant - Staff'], summary: 'Record attendance', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['staffId', 'date', 'status'], properties: { staffId: { type: 'string' }, date: { type: 'string', format: 'date' }, checkIn: { type: 'string' }, checkOut: { type: 'string' }, status: { type: 'string', enum: ['PRESENT', 'ABSENT', 'HALF_DAY', 'LATE'] } } } } } }, responses: { 201: { description: 'Attendance recorded' } } },
      },
      '/tenant/staff/{id}/leave': {
        post: { tags: ['Tenant - Staff'], summary: 'Create leave request', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['startDate', 'endDate', 'reason'], properties: { startDate: { type: 'string', format: 'date' }, endDate: { type: 'string', format: 'date' }, reason: { type: 'string' } } } } } }, responses: { 201: { description: 'Leave request created' } } },
      },
      '/tenant/staff/{id}/leave/{leaveId}': {
        put: { tags: ['Tenant - Staff'], summary: 'Approve/reject leave', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'leaveId', in: 'path', required: true, schema: { type: 'string' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['APPROVED', 'REJECTED'] } } } } } }, responses: { 200: { description: 'Leave status updated' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - INVENTORY
      // ═══════════════════════════════════════════════════════════
      ...inventoryPaths,
      ...extraPaths,
      ...billingPaths,
      ...featurePaths,
      ...teamPaths,
      ...residentComplaintPaths,
      ...residentPhotoPaths,
      ...healthPaths,
      ...profilePaths,

      // ═══════════════════════════════════════════════════════════
      // TENANT - RENT & PAYMENTS
      // ═══════════════════════════════════════════════════════════
      '/tenant/rent/generate': {
        post: {
          tags: ['Tenant - Rent'],
          summary: 'Generate monthly rent for all active residents',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['month', 'year'], properties: { month: { type: 'integer', minimum: 1, maximum: 12 }, year: { type: 'integer' }, buildingId: { type: 'string', description: 'Optional - generate for specific building only' } } } } } },
          responses: { 200: { description: 'Rent generated for X residents' } },
        },
      },
      '/tenant/rent/charges': {
        get: {
          tags: ['Tenant - Rent'],
          summary: 'List rent charges',
          parameters: [
            { name: 'page', in: 'query', schema: { type: 'integer' } },
            { name: 'limit', in: 'query', schema: { type: 'integer' } },
            { name: 'residentId', in: 'query', schema: { type: 'string' } },
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['PENDING', 'PARTIAL', 'PAID', 'OVERDUE'] } },
            { name: 'month', in: 'query', schema: { type: 'integer' } },
            { name: 'year', in: 'query', schema: { type: 'integer' } },
          ],
          responses: { 200: { description: 'Rent charges with pagination' } },
        },
      },
      '/tenant/rent/charges/{id}': {
        put: {
          tags: ['Tenant - Rent'],
          summary: 'Update rent charge (add utilities, late fee, discount)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { rentAmount: { type: 'number' }, electricity: { type: 'number' }, water: { type: 'number' }, wifi: { type: 'number' }, laundry: { type: 'number' }, food: { type: 'number' }, parking: { type: 'number' }, maintenance: { type: 'number' }, lateFee: { type: 'number' }, discount: { type: 'number' } } } } } },
          responses: { 200: { description: 'Charge updated with recalculated total' } },
        },
      },
      '/tenant/rent/outstanding': {
        get: {
          tags: ['Tenant - Rent'],
          summary: 'Get total outstanding balance across all residents',
          responses: { 200: { description: 'Outstanding balance with per-resident breakdown' } },
        },
      },
      '/tenant/payments': {
        get: {
          tags: ['Tenant - Payments'],
          summary: 'List all payments',
          parameters: [
            { name: 'page', in: 'query', schema: { type: 'integer' } },
            { name: 'limit', in: 'query', schema: { type: 'integer' } },
            { name: 'residentId', in: 'query', schema: { type: 'string' } },
            { name: 'method', in: 'query', schema: { type: 'string', enum: ['CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'ONLINE'] } },
          ],
          responses: { 200: { description: 'Payments list with pagination' } },
        },
        post: {
          tags: ['Tenant - Payments'],
          summary: 'Manually record a payment (cash, walk-in, etc.)',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['residentId', 'amount', 'method'], properties: { residentId: { type: 'string' }, rentChargeId: { type: 'string' }, amount: { type: 'number' }, method: { type: 'string', enum: ['CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'ONLINE'] }, transactionId: { type: 'string' }, notes: { type: 'string' } } } } } },
          responses: { 201: { description: 'Payment recorded' } },
        },
      },
      '/tenant/payments/pending-proofs': {
        get: {
          tags: ['Tenant - Payments'],
          summary: 'Get all pending payment proofs from residents (awaiting confirmation)',
          description: 'Returns payments submitted by residents via the mobile app that have status=PENDING. Tenant admin reviews proof and confirms or rejects.',
          responses: { 200: { description: 'List of pending payments with resident info and proof URLs', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, data: { type: 'array', items: { $ref: '#/components/schemas/Payment' } } } } } } } },
        },
      },
      '/tenant/payments/{paymentId}/confirm': {
        post: {
          tags: ['Tenant - Payments'],
          summary: 'Confirm resident payment proof',
          description: 'Marks the payment as PAID, updates the associated rent charge paid amount, and notifies the resident.',
          parameters: [{ name: 'paymentId', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          responses: {
            200: { description: 'Payment confirmed, rent charge updated, resident notified' },
            404: { description: 'Pending payment not found' },
          },
        },
      },
      '/tenant/payments/{paymentId}/reject': {
        post: {
          tags: ['Tenant - Payments'],
          summary: 'Reject resident payment proof',
          description: 'Marks the payment as CANCELLED with a reason. Resident is notified to resubmit.',
          parameters: [{ name: 'paymentId', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { reason: { type: 'string', example: 'Invalid transaction ID, amount mismatch' } } } } } },
          responses: {
            200: { description: 'Payment rejected, resident notified' },
            404: { description: 'Pending payment not found' },
          },
        },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - PAYMENT SETTINGS
      // ═══════════════════════════════════════════════════════════
      '/tenant/settings/payment': {
        get: {
          tags: ['Tenant - Payment Settings'],
          summary: 'Get payment settings (UPI, QR, bank details)',
          description: 'Returns the tenant\'s configured payment details that are shown to residents in the mobile app.',
          responses: { 200: { description: 'Payment settings', content: { 'application/json': { schema: { $ref: '#/components/schemas/PaymentSettings' } } } } },
        },
        put: {
          tags: ['Tenant - Payment Settings'],
          summary: 'Update payment settings',
          description: 'Configure UPI ID, QR code URL, bank account details, and custom instructions for residents.',
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/PaymentSettings' } } } },
          responses: { 200: { description: 'Payment settings updated' } },
        },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - COMPLAINTS
      // ═══════════════════════════════════════════════════════════
      '/tenant/complaints': {
        get: { tags: ['Tenant - Complaints'], summary: 'List complaints', parameters: [{ name: 'status', in: 'query', schema: { type: 'string', enum: ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] } }, { name: 'buildingId', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'Complaints list' } } },
        post: { tags: ['Tenant - Complaints'], summary: 'Create complaint (by staff)', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['buildingId', 'title', 'description'], properties: { buildingId: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' }, category: { type: 'string' }, priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] } } } } } }, responses: { 201: { description: 'Complaint created' } } },
      },
      '/tenant/complaints/{id}': {
        get: { tags: ['Tenant - Complaints'], summary: 'Get complaint details', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Complaint details' } } },
      },
      '/tenant/complaints/{id}/assign': {
        post: { tags: ['Tenant - Complaints'], summary: 'Assign complaint to staff', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['staffId'], properties: { staffId: { type: 'string' } } } } } }, responses: { 200: { description: 'Complaint assigned' } } },
      },
      '/tenant/complaints/{id}/status': {
        put: { tags: ['Tenant - Complaints'], summary: 'Update complaint status', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] }, resolution: { type: 'string' } } } } } }, responses: { 200: { description: 'Status updated' } } },
      },
      '/tenant/complaints/{id}/comments': {
        post: { tags: ['Tenant - Complaints'], summary: 'Add comment to complaint', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['comment'], properties: { comment: { type: 'string' }, attachments: { type: 'array', items: { type: 'string' }, description: 'File keys from `POST /complaints/{id}/attachments/presign`' } } } } } }, responses: { 201: { description: 'Comment added' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - VISITORS
      // ═══════════════════════════════════════════════════════════
      '/tenant/visitors': {
        get: { tags: ['Tenant - Visitors'], summary: 'List visitors', responses: { 200: { description: 'Visitors list' } } },
        post: { tags: ['Tenant - Visitors'], summary: 'Register visitor', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['buildingId', 'name', 'phone', 'hostName', 'hostPhone'], properties: { buildingId: { type: 'string' }, name: { type: 'string' }, phone: { type: 'string' }, purpose: { type: 'string' }, hostName: { type: 'string' }, hostPhone: { type: 'string' } } } } } }, responses: { 201: { description: 'Visitor registered' } } },
      },
      '/tenant/visitors/{id}': {
        get: { tags: ['Tenant - Visitors'], summary: 'Get visitor details', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Visitor details' } } },
      },
      '/tenant/visitors/{id}/verify-otp': {
        post: { tags: ['Tenant - Visitors'], summary: 'Verify visitor OTP', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['otp'], properties: { otp: { type: 'string' } } } } } }, responses: { 200: { description: 'OTP verified' } } },
      },
      '/tenant/visitors/{id}/check-in': {
        post: { tags: ['Tenant - Visitors'], summary: 'Check-in visitor', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Visitor checked in' } } },
      },
      '/tenant/visitors/{id}/check-out': {
        post: { tags: ['Tenant - Visitors'], summary: 'Check-out visitor', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Visitor checked out' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - FINANCE
      // ═══════════════════════════════════════════════════════════
      '/tenant/finance/dashboard': {
        get: { tags: ['Tenant - Finance'], summary: 'Finance dashboard (income, expenses, profit)', parameters: [{ name: 'startDate', in: 'query', schema: { type: 'string', format: 'date' } }, { name: 'endDate', in: 'query', schema: { type: 'string', format: 'date' } }], responses: { 200: { description: 'Finance summary' } } },
      },
      '/tenant/finance/income': {
        get: { tags: ['Tenant - Finance'], summary: 'List income records', parameters: [{ name: 'buildingId', in: 'query', schema: { type: 'string' } }, { name: 'category', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'Income list' } } },
        post: { tags: ['Tenant - Finance'], summary: 'Record income', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['buildingId', 'category', 'amount', 'date', 'description'], properties: { buildingId: { type: 'string' }, category: { type: 'string' }, amount: { type: 'number' }, date: { type: 'string', format: 'date' }, description: { type: 'string' } } } } } }, responses: { 201: { description: 'Income recorded' } } },
      },
      '/tenant/finance/expenses': {
        get: { tags: ['Tenant - Finance'], summary: 'List expense records', parameters: [{ name: 'buildingId', in: 'query', schema: { type: 'string' } }, { name: 'category', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'Expenses list' } } },
        post: { tags: ['Tenant - Finance'], summary: 'Record expense', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['buildingId', 'category', 'amount', 'date', 'description'], properties: { buildingId: { type: 'string' }, category: { type: 'string' }, amount: { type: 'number' }, date: { type: 'string', format: 'date' }, description: { type: 'string' } } } } } }, responses: { 201: { description: 'Expense recorded' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - MAINTENANCE
      // ═══════════════════════════════════════════════════════════
      '/tenant/maintenance': {
        get: { tags: ['Tenant - Maintenance'], summary: 'List maintenance requests', parameters: [{ name: 'buildingId', in: 'query', schema: { type: 'string' } }, { name: 'status', in: 'query', schema: { type: 'string' } }, { name: 'priority', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'Maintenance requests' } } },
        post: { tags: ['Tenant - Maintenance'], summary: 'Create maintenance request', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['buildingId', 'title', 'description'], properties: { buildingId: { type: 'string' }, roomId: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' }, priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] }, assignedStaffId: { type: 'string' }, scheduledDate: { type: 'string', format: 'date' } } } } } }, responses: { 201: { description: 'Request created' } } },
      },
      '/tenant/maintenance/{id}': {
        get: { tags: ['Tenant - Maintenance'], summary: 'Get maintenance request', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Request details' } } },
        put: { tags: ['Tenant - Maintenance'], summary: 'Update maintenance request', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Request updated' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - DOCUMENTS
      // ═══════════════════════════════════════════════════════════
      '/tenant/documents': {
        get: { tags: ['Tenant - Documents'], summary: 'List documents', responses: { 200: { description: 'Documents list' } } },
      },
      '/tenant/documents/upload': {
        post: { tags: ['Tenant - Documents'], summary: 'Upload document', requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' }, residentId: { type: 'integer', format: 'int64' }, entityType: { type: 'string', description: 'Defaults to "general"' }, entityId: { type: 'string' }, name: { type: 'string', description: 'Defaults to the file name' } } } } } }, responses: { 201: { description: 'Document uploaded' } } },
      },
      '/tenant/documents/{id}': {
        delete: { tags: ['Tenant - Documents'], summary: 'Delete document', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Document deleted' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - NOTIFICATIONS
      // ═══════════════════════════════════════════════════════════
      '/tenant/notifications': {
        get: { tags: ['Tenant - Notifications'], summary: 'List notifications', responses: { 200: { description: 'Notifications list' } } },
        post: { tags: ['Tenant - Notifications'], summary: 'Create notification', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['userId', 'userType', 'title', 'message'], properties: { userId: { type: 'string' }, userType: { type: 'string', enum: ['TENANT', 'RESIDENT'] }, title: { type: 'string' }, message: { type: 'string' }, channel: { type: 'string', enum: ['IN_APP', 'EMAIL', 'SMS', 'PUSH'] } } } } } }, responses: { 201: { description: 'Notification created' } } },
      },
      '/tenant/notifications/{id}/read': {
        put: { tags: ['Tenant - Notifications'], summary: 'Mark notification as read', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Marked as read' } } },
      },
      '/tenant/notifications/read-all': {
        put: { tags: ['Tenant - Notifications'], summary: 'Mark all notifications as read', responses: { 200: { description: 'All marked as read' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // RESIDENT - PROFILE
      // ═══════════════════════════════════════════════════════════
      '/resident/me': {
        get: {
          tags: ['Resident - Profile'],
          summary: 'Get own profile with building/room/bed details',
          responses: { 200: { description: 'Resident profile with full location info' } },
        },
      },

      // ═══════════════════════════════════════════════════════════
      // RESIDENT - RENT & PAYMENTS
      // ═══════════════════════════════════════════════════════════
      '/resident/rent': {
        get: {
          tags: ['Resident - Rent & Payments'],
          summary: 'Get own rent charges',
          description: 'Returns all rent charges for the logged-in resident with payment history per charge.',
          responses: { 200: { description: 'List of rent charges with associated payments', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, data: { type: 'array', items: { $ref: '#/components/schemas/RentCharge' } } } } } } } },
        },
      },
      '/resident/rent/payment-config': {
        get: {
          tags: ['Resident - Rent & Payments'],
          summary: 'Get payment QR/UPI details for paying rent',
          description: 'Returns the tenant\'s configured UPI ID, QR code, and bank details so resident can make the payment externally.',
          responses: { 200: { description: 'Payment configuration', content: { 'application/json': { schema: { $ref: '#/components/schemas/PaymentConfig' } } } } },
        },
      },
      '/resident/rent/{chargeId}/pay': {
        post: {
          tags: ['Resident - Rent & Payments'],
          summary: 'Submit payment proof for a rent charge',
          description: 'After paying via UPI/Bank, resident submits transaction ID and optional screenshot as proof. Payment stays in PENDING status until tenant admin confirms.',
          parameters: [{ name: 'chargeId', in: 'path', required: true, schema: { type: 'integer', format: 'int64' }, description: 'The rent charge ID to pay for' }],
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  required: ['transactionId'],
                  properties: {
                    transactionId: { type: 'string', description: 'UPI Transaction ID / UTR number', example: 'UPI123456789012' },
                    paymentMethod: { type: 'string', enum: ['UPI', 'BANK_TRANSFER', 'CARD', 'ONLINE'], default: 'UPI' },
                    amount: { type: 'number', description: 'Amount paid (defaults to remaining balance)' },
                    notes: { type: 'string', description: 'Any notes about the payment' },
                    proof: { type: 'string', format: 'binary', description: 'Payment screenshot (optional)' },
                  },
                },
              },
            },
          },
          responses: {
            201: { description: 'Payment proof submitted, awaiting confirmation', content: { 'application/json': { schema: { $ref: '#/components/schemas/Payment' } } } },
            400: { description: 'Charge already paid or missing transaction ID' },
            404: { description: 'Rent charge not found' },
          },
        },
      },
      '/resident/rent/payments': {
        get: {
          tags: ['Resident - Rent & Payments'],
          summary: 'Get own payment history',
          description: 'Returns all payments made by this resident with their confirmation status.',
          responses: { 200: { description: 'List of payments', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, data: { type: 'array', items: { $ref: '#/components/schemas/Payment' } } } } } } } },
        },
      },

      // ═══════════════════════════════════════════════════════════
      // RESIDENT - COMPLAINTS
      // ═══════════════════════════════════════════════════════════

      // ═══════════════════════════════════════════════════════════
      // RESIDENT - VISITORS
      // ═══════════════════════════════════════════════════════════
      '/resident/visitors': {
        get: {
          tags: ['Resident - Visitors'],
          summary: 'Get visitors I registered',
          responses: { 200: { description: 'Visitors list' } },
        },
        post: {
          tags: ['Resident - Visitors'],
          summary: 'Pre-register a visitor',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name', 'phone'], properties: { name: { type: 'string' }, phone: { type: 'string' }, purpose: { type: 'string', default: 'Visit' } } } } } },
          responses: { 201: { description: 'Visitor pre-registered' } },
        },
      },

      // ═══════════════════════════════════════════════════════════
      // RESIDENT - NOTIFICATIONS
      // ═══════════════════════════════════════════════════════════
      '/resident/notifications': {
        get: {
          tags: ['Resident - Notifications'],
          summary: 'Get own notifications',
          responses: { 200: { description: 'Notifications list' } },
        },
      },
      '/resident/notifications/{id}/read': {
        put: {
          tags: ['Resident - Notifications'],
          summary: 'Mark notification as read',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
          responses: { 200: { description: 'Marked as read' } },
        },
      },

      // ═══════════════════════════════════════════════════════════
      // RESIDENT - DOCUMENTS
      // ═══════════════════════════════════════════════════════════
      '/resident/documents': {
        get: {
          tags: ['Resident - Documents'],
          summary: 'Get own documents',
          responses: { 200: { description: 'Documents list' } },
        },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - DISCOUNTS
      // ═══════════════════════════════════════════════════════════
      '/tenant/discounts': {
        get: { tags: ['Tenant - Discounts'], summary: 'List discounts', parameters: [{ name: 'isActive', in: 'query', schema: { type: 'string' } }, { name: 'category', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'Discounts list' } } },
        post: { tags: ['Tenant - Discounts'], summary: 'Create discount', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name', 'type', 'value', 'startDate'], properties: { name: { type: 'string' }, description: { type: 'string' }, type: { type: 'string', enum: ['FLAT', 'PERCENTAGE'] }, value: { type: 'number' }, scope: { type: 'string', enum: ['ALL_RESIDENTS', 'SPECIFIC_RESIDENTS', 'SPECIFIC_BUILDINGS'] }, buildingIds: { type: 'array', items: { type: 'string' } }, residentIds: { type: 'array', items: { type: 'string' } }, category: { type: 'string' }, minStayMonths: { type: 'integer' }, startDate: { type: 'string', format: 'date' }, endDate: { type: 'string', format: 'date' }, maxUsage: { type: 'integer' } } } } } }, responses: { 201: { description: 'Discount created' } } },
      },
      '/tenant/discounts/{id}': {
        get: { tags: ['Tenant - Discounts'], summary: 'Get discount', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Discount details' } } },
        put: { tags: ['Tenant - Discounts'], summary: 'Update discount', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Discount updated' } } },
        delete: { tags: ['Tenant - Discounts'], summary: 'Delete discount', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Discount deleted' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - PROMOTIONS
      // ═══════════════════════════════════════════════════════════
      '/tenant/promotions': {
        get: { tags: ['Tenant - Promotions'], summary: 'List promotions', parameters: [{ name: 'isActive', in: 'query', schema: { type: 'string' } }, { name: 'category', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'Promotions list' } } },
        post: { tags: ['Tenant - Promotions'], summary: 'Create promotion', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['businessName', 'category', 'startDate'], properties: { businessName: { type: 'string' }, category: { type: 'string', enum: ['FOOD', 'LAUNDRY', 'GYM', 'HOTEL', 'TRANSPORT', 'PG', 'CLOUD_KITCHEN', 'OTHER'] }, description: { type: 'string' }, contactPhone: { type: 'string' }, contactEmail: { type: 'string' }, website: { type: 'string' }, address: { type: 'string' }, offerText: { type: 'string' }, photos: { type: 'array', items: { type: 'string' }, maxItems: 3 }, startDate: { type: 'string', format: 'date' }, endDate: { type: 'string', format: 'date' } } } } } }, responses: { 201: { description: 'Promotion created' } } },
      },
      '/tenant/promotions/{id}': {
        get: { tags: ['Tenant - Promotions'], summary: 'Get promotion', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Promotion details' } } },
        put: { tags: ['Tenant - Promotions'], summary: 'Update promotion', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Promotion updated' } } },
        delete: { tags: ['Tenant - Promotions'], summary: 'Delete promotion', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Promotion deleted' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - FOOD MENU
      // ═══════════════════════════════════════════════════════════
      '/tenant/menu/{buildingId}': {
        get: { tags: ['Tenant - Food Menu'], summary: 'Get weekly menu for a building', parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Weekly menu organized by day' } } },
      },
      '/tenant/menu/{buildingId}/today': {
        get: { tags: ['Tenant - Food Menu'], summary: 'Get today menu for a building', parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Today meals' } } },
      },
      '/tenant/menu': {
        post: { tags: ['Tenant - Food Menu'], summary: 'Save a menu item', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['buildingId', 'dayOfWeek', 'mealType', 'items'], properties: { buildingId: { type: 'string' }, dayOfWeek: { type: 'integer', minimum: 0, maximum: 6, description: '0=Sunday, 6=Saturday' }, mealType: { type: 'string', enum: ['BREAKFAST', 'LUNCH', 'SNACKS', 'DINNER'] }, items: { type: 'array', items: { type: 'string' } } } } } } }, responses: { 200: { description: 'Menu saved' } } },
      },
      '/tenant/menu/bulk': {
        post: { tags: ['Tenant - Food Menu'], summary: 'Bulk save menu items', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['buildingId', 'menus'], properties: { buildingId: { type: 'string' }, menus: { type: 'array', items: { type: 'object', properties: { dayOfWeek: { type: 'integer' }, mealType: { type: 'string' }, items: { type: 'array', items: { type: 'string' } } } } } } } } } }, responses: { 200: { description: 'Menu items saved' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - ROLES & PERMISSIONS
      // ═══════════════════════════════════════════════════════════
      '/tenant/roles': {
        get: { tags: ['Tenant - Roles'], summary: 'List all roles with permissions', description: 'Requires the `roles:manage` permission. A role can only be accessed by the tenant that owns it (other tenants get 404).', responses: { 200: { description: 'Roles with permission count' } } },
        post: { tags: ['Tenant - Roles'], summary: 'Create a new role', description: 'Requires the `roles:manage` permission. A role can only be accessed by the tenant that owns it (other tenants get 404). Platform permissions (tenants:*, platform:*) cannot be granted (403).', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, description: { type: 'string' }, permissionIds: { type: 'array', items: { type: 'string' } } } } } } }, responses: { 201: { description: 'Role created' } } },
      },
      '/tenant/roles/{id}': {
        put: { tags: ['Tenant - Roles'], summary: 'Update role name / description', description: 'Requires the `roles:manage` permission. A role can only be accessed by the tenant that owns it (other tenants get 404).', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Role updated' }, 404: { description: 'Role not found (or owned by another tenant)' } } },
        delete: { tags: ['Tenant - Roles'], summary: 'Delete role', description: 'Requires the `roles:manage` permission. A role can only be accessed by the tenant that owns it (other tenants get 404). System roles and roles still assigned to users or staff cannot be deleted (409).', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], responses: { 200: { description: 'Role deleted' }, 404: { description: 'Role not found (or owned by another tenant)' }, 409: { description: 'System role, or still assigned to users / staff' } } },
      },
      '/tenant/permissions': {
        get: { tags: ['Tenant - Roles'], summary: 'List all available permissions', description: 'Requires the `roles:manage` permission.', responses: { 200: { description: 'All system permissions grouped by module' } } },
      },
      '/tenant/roles/{id}/permissions': {
        put: { tags: ['Tenant - Roles'], summary: 'Replace the permissions of a role', description: 'Requires the `roles:manage` permission. A role can only be accessed by the tenant that owns it (other tenants get 404). Send the complete list; platform permissions cannot be granted (403) and unknown ids are rejected (422). The change is atomic.', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['permissionIds'], properties: { permissionIds: { type: 'array', items: { type: 'string' } } } } } } }, responses: { 200: { description: 'Permissions updated' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // TENANT - BED MAP
      // ═══════════════════════════════════════════════════════════
      '/tenant/bed-map/{buildingId}': {
        get: { tags: ['Tenant - Bed Map'], summary: 'Get visual bed map for a building', description: 'Returns floors → rooms → beds with occupancy status and resident gender. Blue=Boy occupied, Pink=Girl occupied, Grey=Available.', parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Bed map data with gender info' } } },
      },

      // ═══════════════════════════════════════════════════════════
      // RESIDENT - DISCOUNTS, PROMOTIONS, MENU
      // ═══════════════════════════════════════════════════════════
      '/resident/discounts': {
        get: { tags: ['Resident - Discounts'], summary: 'Get active discounts for me', responses: { 200: { description: 'Applicable discounts' } } },
      },
      '/resident/promotions': {
        get: { tags: ['Resident - Promotions'], summary: 'Get active promotions & offers', responses: { 200: { description: 'Active promotions' } } },
      },
      '/resident/menu': {
        get: { tags: ['Resident - Food Menu'], summary: 'Get weekly menu for my building', responses: { 200: { description: 'Weekly menu' } } },
      },
      '/resident/menu/today': {
        get: { tags: ['Resident - Food Menu'], summary: 'Get today menu', responses: { 200: { description: 'Today meals' } } },
      },
    },
  },
  apis: [],
};

const swaggerSpec = swaggerJsdoc(options);

// Align request bodies / query params with the real validators and report routes
// that exist in code but have no documentation.
export const swaggerSyncReport = syncSpecWithRoutes(swaggerSpec);
if (swaggerSyncReport.undocumented.length) {
  logger.warn({ routes: swaggerSyncReport.undocumented }, 'Routes missing from Swagger');
}

export default swaggerSpec;
