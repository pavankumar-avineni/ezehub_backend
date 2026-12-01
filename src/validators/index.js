import { z } from 'zod';
import { ADDON_FEATURE_CODES, FEATURE_CODES } from '../constants/features.js';
import { EMPLOYMENT_TYPES, EMPLOYEE_STATUSES } from '../constants/platformAccess.js';
import { VALIDATION as COMPLAINT_RULES, ATTACHMENTS as COMPLAINT_ATTACHMENTS, STATUS_CODES as COMPLAINT_STATUS_CODES } from '../config/complaints.js';

/**
 * Database ids are sequential whole numbers (1, 2, 3 ...). Numeric strings from URLs and query strings
 * are accepted and turned into numbers, anything else is refused.
 */
export const idSchema = z.preprocess(
  (v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v),
  z.number({ invalid_type_error: 'Invalid id', required_error: 'Id is required' }).int('Invalid id').positive('Invalid id').safe('Invalid id'),
);

/** ?page=1,2,3... and ?limit=1..100 (default 20). Anything else is a 400 instead of being silently replaced. */
export const pageParam = z.string().regex(/^[1-9]\d{0,5}$/, 'page must be a whole number of 1 or more').optional();
export const limitParam = z
  .string()
  .regex(/^[1-9]\d{0,2}$/, 'limit must be a whole number from 1 to 100')
  .refine((v) => Number(v) <= 100, 'limit must be a whole number from 1 to 100')
  .optional();

export const paginationSchema = z.object({
  query: z.object({
    page: pageParam,
    limit: limitParam,
    search: z.string().optional(),
    sortBy: z.string().optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
  }),
});

export const idParamSchema = z.object({
  params: z.object({ id: idSchema }),
});

export const loginSchema = z.object({
  body: z.object({
    email: z.string().email(),
    password: z.string().min(6),
    scope: z.enum(['PLATFORM', 'TENANT']).optional(),
  }),
});

export const signupSchema = z.object({
  body: z.object({
    businessName: z.string().min(2, 'Business name must be at least 2 characters').max(100),
    firstName: z.string().min(1, 'First name is required'),
    lastName: z.string().min(1, 'Last name is required'),
    email: z.string().email('Invalid email address'),
    phone: z.string().regex(/^\d{10}$/, 'Phone must be exactly 10 digits'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
  }),
});

export const refreshTokenSchema = z.object({
  body: z.object({ refreshToken: z.string() }),
});

export const changePasswordSchema = z.object({
  body: z.object({
    currentPassword: z.string().min(6),
    newPassword: z.string().min(8),
  }),
});

// ── Resident authentication ──────────────────────────────────────────
const phoneSchema = z.string().regex(/^\d{10}$/, 'Phone must be 10 digits');

export const residentSendOtpSchema = z.object({
  body: z.object({ phone: phoneSchema }),
});

export const residentVerifyOtpSchema = z.object({
  body: z.object({
    phone: phoneSchema,
    otp: z.string().regex(/^\d{4,6}$/, 'OTP must be 4-6 digits'),
  }),
});

export const residentLoginSchema = z.object({
  body: z.object({
    phone: phoneSchema,
    password: z.string().min(6),
  }),
});

// ── Resident self-service ────────────────────────────────────────────
export const residentPayRentSchema = z.object({
  params: z.object({ chargeId: idSchema }),
  body: z.object({
    transactionId: z.string().min(3, 'Transaction ID is required'),
    paymentMethod: z.string().optional(),
    amount: z.coerce.number().positive().optional(),
    notes: z.string().max(500).optional(),
  }),
});

export const residentCreateComplaintSchema = z.object({
  body: z.object({
    title: z.string().min(3).max(200),
    description: z.string().min(3).max(2000),
    category: z.string().optional(),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
    buildingId: idSchema.optional(),
  }),
});

export const residentCreateVisitorSchema = z.object({
  body: z.object({
    name: z.string().min(2).max(100),
    phone: phoneSchema,
    purpose: z.string().min(2).max(200),
  }),
});

export const createTenantSchema = z.object({
  body: z.object({
    name: z.string().min(2).max(100),
    email: z.string().email(),
    phone: z.string().regex(/^\d{10}$/, 'Phone must be 10 digits').optional().or(z.literal('')),
    address: z.string().optional(),
    city: z.string().optional(),
    state: z.string().optional(),
    pincode: z.string().optional(),
    // Optional per-tenant billing overrides. Leave out to use the platform defaults.
    ratePerBed: z.number().min(0).max(100000).multipleOf(0.01).optional(),
    trialDays: z.number().int().min(0).max(365).optional(),
    // Add-on feature codes to switch on for this tenant. Leave out to use the platform default set.
    features: z.array(z.enum(ADDON_FEATURE_CODES)).optional(),
    // Employee who will maintain the tenant. Defaults to the employee creating it.
    accountManagerId: idSchema.optional(),
    adminFirstName: z.string().min(1),
    adminLastName: z.string().min(1),
    adminEmail: z.string().email(),
    adminPassword: z.string().min(8).regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, 'Password must contain at least one uppercase letter, one lowercase letter, and one number'),
  }),
});

export const updateTenantSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    name: z.string().min(2).max(100).optional(),
    email: z.string().email().optional(),
    phone: z.string().optional(),
    address: z.string().optional(),
    city: z.string().optional(),
    state: z.string().optional(),
    pincode: z.string().optional(),
    gstNumber: z.string().optional(),
    panNumber: z.string().optional(),
    timezone: z.string().optional(),
    currency: z.string().optional(),
    settings: z.record(z.unknown()).optional(),
  }),
});

export const createBuildingSchema = z.object({
  body: z.object({
    buildingTypeId: idSchema,
    name: z.string().min(2).max(100),
    code: z.string().min(2).max(20).transform(val => val.toUpperCase()),
    address: z.string().min(5),
    city: z.string().optional(),
    state: z.string().optional(),
    pincode: z.string().regex(/^\d{6}$/, 'Pincode must be 6 digits').optional().or(z.literal('')),
    amenities: z.array(z.string()).optional(),
    settings: z.record(z.unknown()).optional(),
  }),
});

export const createFloorSchema = z.object({
  body: z.object({
    buildingId: idSchema,
    name: z.string().min(1),
    number: z.number().int().min(0),
  }),
});

export const createRoomSchema = z.object({
  body: z.object({
    floorId: idSchema,
    name: z.string().min(1),
    number: z.string().min(1).transform(val => val.toUpperCase()),
    type: z.string().optional(),
    capacity: z.number().int().min(1).default(1),
    rentAmount: z.number().min(0).default(0),
    amenities: z.array(z.string()).optional(),
  }),
});

export const createBedSchema = z.object({
  body: z.object({
    roomId: idSchema,
    label: z.string().min(1).transform(val => val.toUpperCase()),
    rentAmount: z.number().min(0).default(0),
  }),
});

export const createResidentSchema = z.object({
  body: z.object({
    bedId: idSchema.optional(),
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    email: z.string().email().optional(),
    phone: z.string().min(10),
    alternatePhone: z.string().optional(),
    dateOfBirth: z.string().datetime().optional(),
    gender: z.enum(['MALE', 'FEMALE', 'OTHER']).optional(),
    bloodGroup: z.enum(['A_POSITIVE', 'A_NEGATIVE', 'B_POSITIVE', 'B_NEGATIVE', 'AB_POSITIVE', 'AB_NEGATIVE', 'O_POSITIVE', 'O_NEGATIVE']).optional(),
    foodPreference: z.enum(['VEGETARIAN', 'NON_VEGETARIAN', 'VEGAN', 'JAIN']).optional(),
    occupation: z.string().optional(),
    company: z.string().optional(),
    college: z.string().optional(),
    idProofType: z.string().optional(),
    idProofNumber: z.string().optional(),
    emergencyContact: z.record(z.unknown()).optional(),
    parentDetails: z.record(z.unknown()).optional(),
    vehicleDetails: z.array(z.unknown()).optional(),
    parkingSlot: z.string().optional(),
    depositAmount: z.number().min(0).default(0),
    advanceRent: z.number().min(0).default(0),
    checkInDate: z.string().datetime().optional(),
    notes: z.string().optional(),
  }),
});

export const createStaffSchema = z.object({
  body: z
    .object({
      buildingId: idSchema.optional(),
      roleId: idSchema,
      firstName: z.string().min(1),
      lastName: z.string().min(1),
      email: z.string().email(),
      phone: z.string().min(10),
      department: z.string().optional(),
      designation: z.string().optional(),
      joiningDate: z.string().datetime(),
      salary: z.number().min(0).default(0),
      address: z.string().optional(),
      emergencyContact: z.record(z.unknown()).optional(),
      createUserAccount: z.boolean().default(false),
      // Optional separate email for the login account. The staff service
      // uses this when provided, falling back to `email`.
      loginEmail: z.string().email().optional().or(z.literal('')),
      password: z.string().min(8).optional(),
    })
    // When a login account is requested, a valid 8+ char password is required.
    .refine((d) => !d.createUserAccount || (d.password && d.password.length >= 8), {
      message: 'Password (min 8 characters) is required to create a login account',
      path: ['password'],
    }),
});

// ─── Inventory ──────────────────────────────────────────────────
const inventoryCondition = z.enum(['NEW', 'GOOD', 'FAIR', 'POOR', 'DAMAGED', 'DISPOSED']);
const inventoryStatus = z.enum(['IN_USE', 'IN_STORAGE', 'UNDER_REPAIR', 'LOST', 'DISPOSED']);
const dateString = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date');
const trimmed = (max = 255) => z.string().trim().min(1).max(max);
const uniqueCodeField = z.string().trim().min(1).max(60).transform((v) => v.toUpperCase());
const csvBool = z.enum(['true', 'false']).transform((v) => v === 'true');

const inventoryItemFields = {
  buildingId: idSchema,
  roomId: idSchema.nullable().optional(),
  name: trimmed(),
  category: trimmed(100),
  uniqueCode: uniqueCodeField.optional(),
  serialNumber: z.string().trim().max(100).nullable().optional(),
  brand: z.string().trim().max(100).nullable().optional(),
  model: z.string().trim().max(100).nullable().optional(),
  vendor: z.string().trim().max(150).nullable().optional(),
  invoiceNumber: z.string().trim().max(100).nullable().optional(),
  purchaseDate: dateString.nullable().optional(),
  purchasePrice: z.number().min(0).nullable().optional(),
  salvageValue: z.number().min(0).nullable().optional(),
  usefulLifeYears: z.number().int().min(1).max(100).nullable().optional(),
  warrantyUntil: dateString.nullable().optional(),
  nextServiceDate: dateString.nullable().optional(),
  condition: inventoryCondition.default('NEW'),
  status: z.enum(['IN_USE', 'IN_STORAGE']).optional(),
  notes: z.string().max(2000).nullable().optional(),
};

export const createInventorySchema = z.object({
  body: z.object(inventoryItemFields),
});

export const bulkCreateInventorySchema = z.object({
  body: z.object({
    // Either an explicit list or a template repeated `quantity` times.
    items: z.array(z.object(inventoryItemFields)).min(1).max(200).optional(),
    template: z.object(inventoryItemFields).optional(),
    quantity: z.number().int().min(1).max(200).optional(),
  }).refine((b) => (b.items && !b.template) || (!b.items && b.template && b.quantity), {
    message: 'Provide either `items`, or `template` together with `quantity`',
  }),
});

export const updateInventorySchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    ...inventoryItemFields,
    condition: inventoryCondition.optional(),
  }).omit({ buildingId: true, roomId: true, status: true }).partial()
    .refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' }),
});

export const transferInventorySchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    toBuildingId: idSchema.optional(),
    toRoomId: idSchema.nullable().optional(),
    reason: z.string().max(500).optional(),
  }).refine((b) => b.toBuildingId !== undefined || b.toRoomId !== undefined, {
    message: 'Provide toBuildingId and/or toRoomId',
  }),
});

export const bulkTransferInventorySchema = z.object({
  body: z.object({
    itemIds: z.array(idSchema).min(1).max(200),
    toBuildingId: idSchema.optional(),
    toRoomId: idSchema.nullable().optional(),
    reason: z.string().max(500).optional(),
  }).refine((b) => b.toBuildingId !== undefined || b.toRoomId !== undefined, {
    message: 'Provide toBuildingId and/or toRoomId',
  }),
});

export const setInventoryStatusSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    status: z.enum(['IN_USE', 'IN_STORAGE', 'LOST']),
    reason: z.string().max(500).optional(),
  }),
});

export const assignInventorySchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    residentId: idSchema,
    notes: z.string().max(500).optional(),
  }),
});

export const unassignInventorySchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    condition: inventoryCondition.optional(),
    notes: z.string().max(500).optional(),
  }).default({}),
});

export const disposeInventorySchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    reason: z.string().trim().min(3).max(500),
    disposalValue: z.number().min(0).optional(),
  }),
});

export const listInventorySchema = z.object({
  query: z.object({
    page: pageParam,
    limit: limitParam,
    search: z.string().optional(),
    sortBy: z.string().optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
    buildingId: idSchema.optional(),
    roomId: idSchema.optional(),
    category: z.string().optional(),
    condition: inventoryCondition.optional(),
    status: inventoryStatus.optional(),
    assignedResidentId: idSchema.optional(),
    unassigned: csvBool.optional(),
    inStorage: csvBool.optional(),
    warrantyExpiringInDays: z.coerce.number().int().min(1).max(3650).optional(),
    warrantyExpired: csvBool.optional(),
    serviceDue: csvBool.optional(),
    purchasedFrom: dateString.optional(),
    purchasedTo: dateString.optional(),
    includeDisposed: csvBool.optional(),
    onlyDeleted: csvBool.optional(),
  }),
});

export const inventoryHistoryQuerySchema = z.object({
  params: z.object({ id: idSchema }),
  query: z.object({
    page: pageParam,
    limit: limitParam,
  }),
});

export const inventorySummarySchema = z.object({
  query: z.object({ buildingId: idSchema.optional() }),
});

export const inventoryAlertsSchema = z.object({
  query: z.object({
    buildingId: idSchema.optional(),
    days: z.coerce.number().int().min(1).max(365).default(30),
  }),
});

export const inventoryCodeParamSchema = z.object({
  params: z.object({ code: z.string().trim().min(1).max(60) }),
});

export const inventoryQrQuerySchema = z.object({
  params: z.object({ id: idSchema }),
  query: z.object({
    format: z.enum(['png', 'json']).default('png'),
    size: z.coerce.number().int().min(100).max(1000).default(300),
  }),
});

export const inventoryAttachmentParamsSchema = z.object({
  params: z.object({ id: idSchema, attachmentId: idSchema }),
});

export const inventoryAttachmentUploadSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    kind: z.enum(['IMAGE', 'INVOICE', 'WARRANTY', 'OTHER']).default('IMAGE'),
  }).default({}),
});

export const createInventoryServiceLogSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    type: z.enum(['REPAIR', 'SERVICE', 'INSPECTION']).default('REPAIR'),
    description: z.string().trim().min(3).max(1000),
    vendor: z.string().trim().max(150).optional(),
    cost: z.number().min(0).optional(),
    nextServiceDate: dateString.optional(),
  }),
});

export const completeInventoryServiceLogSchema = z.object({
  params: z.object({ logId: idSchema }),
  body: z.object({
    resolution: z.string().max(1000).optional(),
    cost: z.number().min(0).optional(),
    nextServiceDate: dateString.optional(),
    condition: inventoryCondition.optional(),
    // When a cost is present, book it as a Maintenance expense in finance.
    recordExpense: z.boolean().default(true),
  }).default({}),
});

export const inventoryServiceLogIdSchema = z.object({
  params: z.object({ logId: idSchema }),
});

export const listInventoryServiceLogsSchema = z.object({
  query: z.object({
    page: pageParam,
    limit: limitParam,
    status: z.enum(['OPEN', 'COMPLETED', 'CANCELLED']).optional(),
    type: z.enum(['REPAIR', 'SERVICE', 'INSPECTION']).optional(),
    buildingId: idSchema.optional(),
    inventoryItemId: idSchema.optional(),
  }),
});

export const listItemInventoryServiceLogsSchema = z.object({
  params: z.object({ id: idSchema }),
  query: z.object({
    page: pageParam,
    limit: limitParam,
    status: z.enum(['OPEN', 'COMPLETED', 'CANCELLED']).optional(),
    type: z.enum(['REPAIR', 'SERVICE', 'INSPECTION']).optional(),
  }),
});

export const createInventoryAuditSchema = z.object({
  body: z.object({
    buildingId: idSchema,
    roomId: idSchema.optional(),
    title: z.string().trim().min(1).max(150).optional(),
    notes: z.string().max(1000).optional(),
  }),
});

export const listInventoryAuditsSchema = z.object({
  query: z.object({
    page: pageParam,
    limit: limitParam,
    status: z.enum(['IN_PROGRESS', 'COMPLETED', 'CANCELLED']).optional(),
    buildingId: idSchema.optional(),
  }),
});

export const inventoryAuditDetailSchema = z.object({
  params: z.object({ id: idSchema }),
  query: z.object({
    result: z.enum(['PENDING', 'FOUND', 'MISSING', 'UNEXPECTED']).optional(),
  }),
});

export const scanInventoryAuditSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    // Accepts a raw unique code or the QR payload (EZEHUB:INV:<code>)
    code: z.string().trim().min(1).max(100),
    foundRoomId: idSchema.optional(),
    notes: z.string().max(500).optional(),
  }),
});

export const completeInventoryAuditSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    markMissingAsLost: z.boolean().default(false),
    notes: z.string().max(1000).optional(),
  }).default({}),
});

export const inventoryExportSchema = listInventorySchema;

export const createPaymentSchema = z.object({
  body: z.object({
    residentId: idSchema,
    rentChargeId: idSchema.optional(),
    amount: z.number().positive(),
    method: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'ONLINE']),
    transactionId: z.string().optional(),
    notes: z.string().optional(),
  }),
});

export const createComplaintSchema = z.object({
  body: z.object({
    buildingId: idSchema,
    roomId: idSchema.optional(),
    residentId: idSchema,
    title: z.string().min(3),
    description: z.string().min(10),
    category: z.string().min(1),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  }),
});

export const createVisitorSchema = z.object({
  body: z.object({
    buildingId: idSchema,
    name: z.string().min(2),
    phone: z.string().min(10),
    email: z.string().email().optional(),
    purpose: z.string().min(3),
    hostName: z.string().optional(),
    hostPhone: z.string().optional(),
    residentId: idSchema.optional(),
    idProofType: z.string().optional(),
    idProofNumber: z.string().optional(),
    vehicleNumber: z.string().optional(),
  }),
});

export const createFinanceRecordSchema = z.object({
  body: z.object({
    buildingId: idSchema.optional(),
    category: z.string().min(1),
    amount: z.number().positive(),
    description: z.string().optional(),
    date: z.string(),
    reference: z.string().optional(),
  }),
});

export const createMaintenanceSchema = z.object({
  body: z.object({
    buildingId: idSchema,
    roomId: idSchema.optional(),
    title: z.string().min(3),
    description: z.string().min(10),
    category: z.string().min(1),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
    scheduledDate: z.string().datetime().optional(),
    assignedStaffId: idSchema.optional(),
  }),
});

export const createNotificationSchema = z.object({
  body: z.object({
    userId: idSchema,
    userType: z.string(),
    title: z.string().min(1),
    message: z.string().min(1),
    channel: z.enum(['PUSH', 'EMAIL', 'SMS', 'WHATSAPP', 'IN_APP']).default('IN_APP'),
    scheduledAt: z.string().datetime().optional(),
    data: z.record(z.unknown()).optional(),
  }),
});

// ─── Roles & permissions (tenant) ───────────────────────────────
export const createRoleSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(300).optional(),
    permissionIds: z.array(idSchema).max(200).optional(),
  }),
});

export const updateRoleSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    name: z.string().trim().min(2).max(100).optional(),
    description: z.string().trim().max(300).optional(),
  }).refine((b) => b.name !== undefined || b.description !== undefined, { message: 'Provide name or description' }),
});

export const updateRolePermissionsSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    // The complete permission list for the role. Send [] to remove every permission.
    permissionIds: z.array(idSchema).max(200),
  }),
});

// ─── Platform team: employees, roles, assignments, activity ─────
const phone10 = z.string().regex(/^\d{10}$/, 'Phone must be 10 digits');
const strongPassword = z.string().min(8).max(100).regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, 'Password must contain an uppercase letter, a lowercase letter and a number');

const employeeFields = {
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  phone: phone10.nullable().optional(),
  personalEmail: z.string().email().nullable().optional(),
  personalPhone: phone10.nullable().optional(),
  department: z.string().trim().max(100).nullable().optional(),
  designation: z.string().trim().max(100).nullable().optional(),
  reportsToId: idSchema.nullable().optional(),
  joiningDate: dateString.nullable().optional(),
  employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
  address: z.string().trim().max(300).nullable().optional(),
  city: z.string().trim().max(100).nullable().optional(),
  state: z.string().trim().max(100).nullable().optional(),
  pincode: z.string().regex(/^\d{6}$/, 'Pincode must be 6 digits').nullable().optional(),
  emergencyContact: z.object({
    name: z.string().trim().max(100).optional(),
    relation: z.string().trim().max(50).optional(),
    phone: phone10.optional(),
  }).optional(),
  idProofType: z.string().trim().max(50).nullable().optional(),
  idProofNumber: z.string().trim().max(50).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  avatar: z.string().trim().max(500).nullable().optional(),
};

export const createEmployeeSchema = z.object({
  body: z.object({
    ...employeeFields,
    email: z.string().trim().email().max(150),
    roleId: idSchema,
    // Optional. When left out a strong temporary password is generated and returned once.
    password: strongPassword.optional(),
  }),
});

export const updateEmployeeSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object(employeeFields).partial().refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' }),
});

export const listEmployeesSchema = z.object({
  query: z.object({
    page: pageParam,
    limit: limitParam,
    search: z.string().optional(),
    sortBy: z.string().optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
    status: z.enum(EMPLOYEE_STATUSES).optional(),
    isActive: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
    roleId: idSchema.optional(),
    department: z.string().optional(),
    reportsToId: idSchema.optional(),
  }),
});

export const setEmployeeRoleSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({ roleId: idSchema }),
});

export const setEmployeeStatusSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    status: z.enum(EMPLOYEE_STATUSES),
    reason: z.string().trim().max(300).optional(),
    exitDate: dateString.optional(),
    // When an employee leaves, the tenants they maintain must go to someone.
    reassignTenantsTo: idSchema.optional(),
  }),
});

export const resetEmployeePasswordSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({ password: strongPassword.optional() }).default({}),
});

export const employeeTenantsQuerySchema = z.object({
  params: z.object({ id: idSchema }),
  query: z.object({
    page: pageParam,
    limit: limitParam,
    relation: z.enum(['managed', 'created', 'all']).default('managed'),
  }),
});

export const activityQuerySchema = z.object({
  query: z.object({
    page: pageParam,
    limit: limitParam,
    actorId: idSchema.optional(),
    tenantId: idSchema.optional(),
    entity: z.string().max(50).optional(),
    entityId: z.string().max(100).optional(),
    event: z.string().max(80).optional(),
    from: dateString.optional(),
    to: dateString.optional(),
    search: z.string().max(100).optional(),
  }),
});

export const employeeActivityQuerySchema = z.object({
  params: z.object({ id: idSchema }),
  query: activityQuerySchema.shape.query,
});

export const loginHistoryQuerySchema = z.object({
  query: z.object({
    page: pageParam,
    limit: limitParam,
    userId: idSchema.optional(),
    success: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
    from: dateString.optional(),
    to: dateString.optional(),
  }),
});

export const employeeLoginHistoryQuerySchema = z.object({
  params: z.object({ id: idSchema }),
  query: loginHistoryQuerySchema.shape.query.omit({ userId: true }),
});

export const listPlatformTenantsSchema = z.object({
  query: z.object({
    page: pageParam,
    limit: limitParam,
    search: z.string().optional(),
    sortBy: z.string().optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
    status: z.string().optional(),
    accountManagerId: idSchema.optional(),
    createdById: idSchema.optional(),
    unassigned: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  }),
});

export const assignAccountManagerSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    // null = leave the tenant without an account manager
    accountManagerId: idSchema.nullable(),
    reason: z.string().trim().max(300).optional(),
  }),
});

export const bulkAssignTenantsSchema = z.object({
  body: z.object({
    tenantIds: z.array(idSchema).min(1).max(200),
    accountManagerId: idSchema.nullable(),
    reason: z.string().trim().max(300).optional(),
  }),
});

export const createPlatformRoleSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(300).optional(),
    permissionIds: z.array(idSchema).max(100).optional(),
  }),
});

export const updatePlatformRoleSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    name: z.string().trim().min(2).max(100).optional(),
    description: z.string().trim().max(300).optional(),
  }).refine((b) => b.name !== undefined || b.description !== undefined, { message: 'Provide name or description' }),
});

export const setPlatformRolePermissionsSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({ permissionIds: z.array(idSchema).max(100) }),
});

export const teamReportQuerySchema = z.object({
  query: z.object({
    from: dateString.optional(),
    to: dateString.optional(),
  }),
});

// ─── Per-bed billing (platform controls) ────────────────────────
const rateField = z.number().min(0).max(100000).multipleOf(0.01);

export const updateBillingSettingsSchema = z.object({
  body: z.object({
    defaultRatePerBed: rateField.optional(),
    trialDays: z.number().int().min(0).max(365).optional(),
    taxPercent: z.number().min(0).max(100).multipleOf(0.01).optional(),
    // Add-on features given to new tenants when none are chosen (self sign-up and "create tenant" without `features`).
    defaultFeatures: z.array(z.enum(ADDON_FEATURE_CODES)).optional(),
    // Re-price tenants that are on the default rate (custom-rate tenants are never touched).
    applyToExistingTenants: z.boolean().default(false),
  }).refine(
    (b) => b.defaultRatePerBed !== undefined || b.trialDays !== undefined || b.taxPercent !== undefined || b.defaultFeatures !== undefined,
    { message: 'Provide at least one of defaultRatePerBed, trialDays, taxPercent, defaultFeatures' },
  ).refine(
    (b) => !b.applyToExistingTenants || b.defaultRatePerBed !== undefined,
    { message: 'applyToExistingTenants only makes sense together with defaultRatePerBed', path: ['applyToExistingTenants'] },
  ),
});

/** Lists of one tenant's records: /…/:tenantId plus ?page & ?limit. */
export const tenantListSchema = z.object({
  params: z.object({ tenantId: idSchema }),
  query: z.object({ page: pageParam, limit: limitParam }),
});

/** Lists under /…/:id plus ?page & ?limit. */
export const idListSchema = z.object({
  params: z.object({ id: idSchema }),
  query: z.object({ page: pageParam, limit: limitParam }),
});

export const tenantIdParamSchema = z.object({
  params: z.object({ tenantId: idSchema }),
});

export const setTenantRateSchema = z.object({
  params: z.object({ tenantId: idSchema }),
  body: z.object({
    ratePerBed: rateField.optional(),
    // true = stop using a custom rate and follow the platform default again
    useDefault: z.boolean().optional(),
    reason: z.string().trim().max(300).optional(),
  }).refine((b) => (b.ratePerBed !== undefined) !== (b.useDefault === true), {
    message: 'Provide either ratePerBed, or useDefault: true',
  }),
});

// ─── Feature catalog + per-tenant features (platform controls) ──
const featurePrice = z.number().min(0).max(1000000).multipleOf(0.01);
const featureCodeParam = z.enum(FEATURE_CODES);

export const featureCodeParamSchema = z.object({
  params: z.object({ code: featureCodeParam }),
});

export const updateCatalogFeatureSchema = z.object({
  params: z.object({ code: featureCodeParam }),
  body: z.object({
    name: z.string().trim().min(2).max(100).optional(),
    description: z.string().trim().max(500).optional(),
    price: featurePrice.optional(),
    // PER_BED = price x beds per month, FLAT = price per tenant per month
    priceType: z.enum(['PER_BED', 'FLAT']).optional(),
    // false = cannot be newly assigned (tenants that already have it keep it)
    isActive: z.boolean().optional(),
    reason: z.string().trim().max(300).optional(),
  }).refine(
    (b) => ['name', 'description', 'price', 'priceType', 'isActive'].some((k) => b[k] !== undefined),
    { message: 'Provide at least one field to change' },
  ),
});

export const setTenantFeaturesSchema = z.object({
  params: z.object({ tenantId: idSchema }),
  body: z.object({
    // The complete list of add-ons the tenant should have. Core features are always on.
    features: z.array(z.enum(ADDON_FEATURE_CODES)),
    reason: z.string().trim().max(300).optional(),
  }),
});

export const tenantFeatureActionSchema = z.object({
  params: z.object({ tenantId: idSchema, code: z.enum(ADDON_FEATURE_CODES) }),
  body: z.object({ reason: z.string().trim().max(300).optional() }).default({}),
});

export const setTenantFeaturePriceSchema = z.object({
  params: z.object({ tenantId: idSchema, code: z.enum(ADDON_FEATURE_CODES) }),
  body: z.object({
    price: featurePrice.optional(),
    // true = go back to the catalog price
    useCatalogPrice: z.boolean().optional(),
    reason: z.string().trim().max(300).optional(),
  }).refine((b) => (b.price !== undefined) !== (b.useCatalogPrice === true), {
    message: 'Provide either price, or useCatalogPrice: true',
  }),
});

export const featureHistoryQuerySchema = z.object({
  query: z.object({
    page: pageParam,
    limit: limitParam,
    tenantId: idSchema.optional(),
    featureCode: featureCodeParam.optional(),
    scope: z.enum(['catalog']).optional(),
  }),
});

export const setTenantTrialSchema = z.object({
  params: z.object({ tenantId: idSchema }),
  body: z.object({
    trialEndsAt: z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date').optional(),
    extendDays: z.number().int().min(1).max(365).optional(),
  }).refine((b) => (b.trialEndsAt !== undefined) !== (b.extendDays !== undefined), {
    message: 'Provide either trialEndsAt or extendDays',
  }),
});

export const createTenantUserSchema = z.object({
  body: z.object({
    email: z.string().email(),
    password: z.string().min(8),
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    phone: z.string().optional(),
    roleId: idSchema,
  }),
});

export const transferResidentSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    toBedId: idSchema,
    reason: z.string().optional(),
  }),
});

export const checkoutResidentSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    checkOutDate: z.string().datetime().optional(),
    notes: z.string().optional(),
  }),
});

export const assignComplaintSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({ assignedStaffId: idSchema }),
});

export const updateComplaintStatusSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({
    status: z.enum(['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REJECTED']),
    resolution: z.string().optional(),
  }),
});

export const verifyVisitorOtpSchema = z.object({
  params: z.object({ id: idSchema }),
  body: z.object({ otp: z.string().length(6) }),
});

export const attendanceSchema = z.object({
  body: z.object({
    staffId: idSchema,
    date: z.string(),
    checkIn: z.string().datetime().optional(),
    checkOut: z.string().datetime().optional(),
    status: z.enum(['PRESENT', 'ABSENT', 'HALF_DAY', 'LATE', 'ON_LEAVE']).default('PRESENT'),
    notes: z.string().optional(),
  }),
});

export const leaveRequestSchema = z.object({
  body: z.object({
    startDate: z.string(),
    endDate: z.string(),
    reason: z.string().min(5),
  }),
});

export const generateRentSchema = z.object({
  body: z.object({
    month: z.number().int().min(1).max(12),
    year: z.number().int().min(2020),
    buildingId: idSchema.optional(),
  }),
});

// -- Own profile (every kind of user) -------------------------------
const optionalDigits = (n, label) => z.string().trim().regex(new RegExp(`^\\d{${n}}$`), `${label} must be ${n} digits`).or(z.literal(''));
export const updateMyProfileSchema = z.object({
  body: z.object({
    firstName: z.string().trim().min(1).max(60).optional(),
    lastName: z.string().trim().min(1).max(60).optional(),
    phone: optionalDigits(10, 'Phone').optional(),
    personalEmail: z.string().trim().email().or(z.literal('')).optional(),
    personalPhone: optionalDigits(10, 'Personal phone').optional(),
    alternatePhone: optionalDigits(10, 'Alternate phone').optional(),
    email: z.string().trim().email().or(z.literal('')).optional(),
    address: z.string().trim().max(300).optional(),
    city: z.string().trim().max(80).optional(),
    state: z.string().trim().max(80).optional(),
    pincode: optionalDigits(6, 'Pincode').optional(),
    occupation: z.string().trim().max(120).optional(),
    company: z.string().trim().max(120).optional(),
    college: z.string().trim().max(120).optional(),
    bloodGroup: z.string().trim().or(z.literal('')).optional(),
    foodPreference: z.string().trim().or(z.literal('')).optional(),
    emergencyContact: z.object({
      name: z.string().trim().max(80).optional(),
      relation: z.string().trim().max(40).optional(),
      phone: optionalDigits(10, 'Emergency phone').optional(),
    }).nullable().optional(),
  }),
});

// ─── Complaints desk (resident app and staff) ────────────────────
// Limits come from src/config/complaints.js, so GET /complaints/config always matches what is enforced.
const complaintId = z.object({ id: idSchema });
const complaintTitle = z.string().trim()
  .min(COMPLAINT_RULES.title.minLength, `Title must be at least ${COMPLAINT_RULES.title.minLength} characters`)
  .max(COMPLAINT_RULES.title.maxLength, `Title can be at most ${COMPLAINT_RULES.title.maxLength} characters`);
const complaintCodeField = z.string().trim().min(1).max(60);

export const listComplaintsSchema = z.object({
  query: z.object({
    page: pageParam,
    limit: limitParam,
    status: z.string().max(200).optional()
      .refine((v) => !v || v.split(',').every((s) => COMPLAINT_STATUS_CODES.includes(s.trim().toUpperCase())), {
        message: `status must be one or more of: ${COMPLAINT_STATUS_CODES.join(', ')} (comma separated)`,
      }),
    categoryId: complaintCodeField.optional(),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
    search: z.string().trim().max(COMPLAINT_RULES.search.maxLength).optional(),
    sortBy: z.enum(['createdAt', 'updatedAt', 'priority']).optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
    buildingId: idSchema.optional(),
    assignedStaffId: idSchema.optional(),
    residentId: idSchema.optional(),
  }),
});

export const checkComplaintDuplicateSchema = z.object({
  body: z.object({
    categoryId: complaintCodeField,
    subCategoryId: complaintCodeField.optional(),
    title: z.string().trim().max(COMPLAINT_RULES.title.maxLength).optional(),
  }),
});

export const createComplaintTicketSchema = z.object({
  body: z.object({
    categoryId: complaintCodeField,
    subCategoryId: complaintCodeField,
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
    title: complaintTitle,
    description: z.string().trim()
      .min(COMPLAINT_RULES.description.minLength, `Description must be at least ${COMPLAINT_RULES.description.minLength} characters`)
      .max(COMPLAINT_RULES.description.maxLength, `Description can be at most ${COMPLAINT_RULES.description.maxLength} characters`),
    forceCreate: z.boolean().optional().default(false),
  }),
});

export const cancelComplaintSchema = z.object({
  params: complaintId,
  body: z.object({
    reason: z.string().trim().max(COMPLAINT_RULES.cancelReason.maxLength).optional(),
  }).optional().default({}),
});

export const presignComplaintAttachmentSchema = z.object({
  params: complaintId,
  body: z.object({
    fileName: z.string().trim().min(1).max(COMPLAINT_RULES.fileName.maxLength),
    mimeType: z.string().trim().toLowerCase().min(1).max(100),
    size: z.number().int().positive(),
  }),
});

export const listComplaintCommentsSchema = z.object({
  params: complaintId,
  query: z.object({ page: pageParam, limit: limitParam }),
});

export const addComplaintCommentSchema = z.object({
  params: complaintId,
  body: z.object({
    comment: z.string().trim()
      .min(COMPLAINT_RULES.comment.minLength, 'Comment cannot be empty')
      .max(COMPLAINT_RULES.comment.maxLength, `Comment can be at most ${COMPLAINT_RULES.comment.maxLength} characters`),
    // File keys returned by the presign call. Plain strings or { fileKey } objects.
    attachments: z.array(z.union([
      z.string().trim().min(1).max(300),
      z.object({ fileKey: z.string().trim().min(1).max(300) }),
    ])).max(COMPLAINT_ATTACHMENTS.maxFilesPerComment, `At most ${COMPLAINT_ATTACHMENTS.maxFilesPerComment} files per comment`).optional().default([]),
  }),
});

export const complaintFeedbackSchema = z.object({
  params: complaintId,
  body: z.object({
    rating: z.number().int().min(COMPLAINT_RULES.rating.min).max(COMPLAINT_RULES.rating.max),
    review: z.string().trim().max(COMPLAINT_RULES.review.maxLength).optional(),
  }),
});

export const reopenComplaintSchema = z.object({
  params: complaintId,
  body: z.object({
    reason: z.string().trim()
      .min(COMPLAINT_RULES.reopenReason.minLength, `Reason must be at least ${COMPLAINT_RULES.reopenReason.minLength} characters`)
      .max(COMPLAINT_RULES.reopenReason.maxLength),
  }),
});
