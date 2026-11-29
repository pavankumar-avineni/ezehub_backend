import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { authorize, requireTenant } from '../middleware/authorize.js';
import { tenantIsolation } from '../middleware/tenant.js';
import { validate } from '../middleware/validate.js';
import { requireFeature } from '../middleware/feature.js';
import { uploadSingle } from '../middleware/upload.js';
import { PERMISSIONS } from '../constants/index.js';
import {
  createBuildingSchema, createFloorSchema, createRoomSchema, createBedSchema,
  createResidentSchema, createStaffSchema, createInventorySchema, createPaymentSchema,
  createComplaintSchema, createVisitorSchema, createFinanceRecordSchema, createMaintenanceSchema,
  createNotificationSchema, transferResidentSchema, checkoutResidentSchema,
  assignComplaintSchema, updateComplaintStatusSchema, verifyVisitorOtpSchema,
  attendanceSchema, leaveRequestSchema, generateRentSchema, idParamSchema, paginationSchema,
  bulkCreateInventorySchema, updateInventorySchema, transferInventorySchema, bulkTransferInventorySchema,
  setInventoryStatusSchema, assignInventorySchema, unassignInventorySchema, disposeInventorySchema,
  listInventorySchema, inventoryHistoryQuerySchema, inventorySummarySchema, inventoryAlertsSchema,
  inventoryCodeParamSchema, inventoryQrQuerySchema, inventoryAttachmentParamsSchema,
  inventoryAttachmentUploadSchema, createInventoryServiceLogSchema, completeInventoryServiceLogSchema,
  inventoryServiceLogIdSchema, listInventoryServiceLogsSchema, createInventoryAuditSchema,
  listInventoryAuditsSchema, inventoryAuditDetailSchema, scanInventoryAuditSchema,
  completeInventoryAuditSchema, inventoryExportSchema, listItemInventoryServiceLogsSchema,
  createRoleSchema, updateRoleSchema, updateRolePermissionsSchema,
  createTenantUserSchema, updateTenantUserSchema,
} from '../validators/index.js';
import * as inv from '../controllers/inventory.controller.js';

// Middleware to block write ops for ON_HOLD tenants
const requireActiveSubscription = (req, res, next) => {
  if (req.user?.isOnHold && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return res.status(403).json({ success: false, message: 'Your subscription is on hold. Please renew to continue.' });
  }
  next();
};
import * as ctrl from '../controllers/tenant-modules.controller.js';

const router = Router();

router.use(authenticate, requireTenant, tenantIsolation, requireActiveSubscription);

// Feature gates. Core features (property setup, residents, rent & payments, dashboard,
// notifications, roles) have no gate. Add-ons answer 403 FEATURE_NOT_ENABLED until the
// platform enables them for the tenant.
router.use(['/staff', '/attendance'], requireFeature('STAFF'));
router.use('/inventory', requireFeature('INVENTORY'));
router.use('/maintenance', requireFeature('MAINTENANCE'));
router.use('/complaints', requireFeature('COMPLAINTS'));
router.use('/visitors', requireFeature('VISITORS'));
router.use('/menu', requireFeature('FOOD_MENU'));
router.use('/finance', requireFeature('FINANCE'));
router.use('/discounts', requireFeature('DISCOUNTS'));
router.use('/promotions', requireFeature('PROMOTIONS'));
router.use('/documents', requireFeature('DOCUMENTS'));
router.use('/reports', requireFeature('REPORTS'));

// Dashboard & Reports
router.get('/dashboard', ctrl.getTenantDashboard);
router.get('/reports/occupancy', authorize(PERMISSIONS.REPORTS_READ), ctrl.getOccupancyReport);
router.get('/reports/rent-collection', authorize(PERMISSIONS.REPORTS_READ), ctrl.getRentCollectionReport);

// Buildings
router.get('/buildings', authorize(PERMISSIONS.BUILDINGS_READ), validate(paginationSchema), ctrl.getBuildings);
router.post('/buildings', authorize(PERMISSIONS.BUILDINGS_CREATE), validate(createBuildingSchema), ctrl.createBuilding);
router.get('/buildings/:id', authorize(PERMISSIONS.BUILDINGS_READ), validate(idParamSchema), ctrl.getBuilding);
router.get('/buildings/:id/stats', authorize(PERMISSIONS.BUILDINGS_READ), validate(idParamSchema), ctrl.getBuildingStats);
router.get('/building-types', ctrl.getBuildingTypes);
router.put('/buildings/:id', authorize(PERMISSIONS.BUILDINGS_UPDATE), validate(idParamSchema), ctrl.updateBuilding);
router.delete('/buildings/:id', authorize(PERMISSIONS.BUILDINGS_DELETE), validate(idParamSchema), ctrl.deleteBuilding);

// Floors
router.get('/floors', authorize(PERMISSIONS.FLOORS_MANAGE), validate(paginationSchema), ctrl.getFloors);
router.post('/floors', authorize(PERMISSIONS.FLOORS_MANAGE), validate(createFloorSchema), ctrl.createFloor);
router.get('/floors/:id', authorize(PERMISSIONS.FLOORS_MANAGE), validate(idParamSchema), ctrl.getFloor);
router.put('/floors/:id', authorize(PERMISSIONS.FLOORS_MANAGE), validate(idParamSchema), ctrl.updateFloor);
router.delete('/floors/:id', authorize(PERMISSIONS.FLOORS_MANAGE), validate(idParamSchema), ctrl.deleteFloor);

// Rooms
router.get('/rooms', authorize(PERMISSIONS.ROOMS_MANAGE), validate(paginationSchema), ctrl.getRooms);
router.post('/rooms', authorize(PERMISSIONS.ROOMS_MANAGE), validate(createRoomSchema), ctrl.createRoom);
router.get('/rooms/:id', authorize(PERMISSIONS.ROOMS_MANAGE), validate(idParamSchema), ctrl.getRoom);
router.put('/rooms/:id', authorize(PERMISSIONS.ROOMS_MANAGE), validate(idParamSchema), ctrl.updateRoom);
router.delete('/rooms/:id', authorize(PERMISSIONS.ROOMS_MANAGE), validate(idParamSchema), ctrl.deleteRoom);

// Beds
router.get('/beds', authorize(PERMISSIONS.BEDS_MANAGE), validate(paginationSchema), ctrl.getBeds);
router.post('/beds', authorize(PERMISSIONS.BEDS_MANAGE), validate(createBedSchema), ctrl.createBed);
router.get('/beds/:id', authorize(PERMISSIONS.BEDS_MANAGE), validate(idParamSchema), ctrl.getBed);
router.put('/beds/:id', authorize(PERMISSIONS.BEDS_MANAGE), validate(idParamSchema), ctrl.updateBed);
router.delete('/beds/:id', authorize(PERMISSIONS.BEDS_MANAGE), validate(idParamSchema), ctrl.deleteBed);

// Residents
router.get('/residents', authorize(PERMISSIONS.RESIDENTS_READ), validate(paginationSchema), ctrl.getResidents);
router.post('/residents', authorize(PERMISSIONS.RESIDENTS_CREATE), validate(createResidentSchema), ctrl.createResident);
router.get('/residents/:id', authorize(PERMISSIONS.RESIDENTS_READ), validate(idParamSchema), ctrl.getResident);
router.put('/residents/:id', authorize(PERMISSIONS.RESIDENTS_UPDATE), validate(idParamSchema), ctrl.updateResident);
router.post('/residents/:id/transfer', authorize(PERMISSIONS.RESIDENTS_TRANSFER), validate(transferResidentSchema), ctrl.transferResident);
router.post('/residents/:id/checkout', authorize(PERMISSIONS.RESIDENTS_CHECKOUT), validate(checkoutResidentSchema), ctrl.checkoutResident);
router.delete('/residents/:id', authorize(PERMISSIONS.RESIDENTS_DELETE), validate(idParamSchema), ctrl.deleteResident);

// Staff
router.get('/staff', authorize(PERMISSIONS.STAFF_MANAGE), validate(paginationSchema), ctrl.getStaff);
router.post('/staff', authorize(PERMISSIONS.STAFF_MANAGE), validate(createStaffSchema), ctrl.createStaff);
router.get('/staff/:id', authorize(PERMISSIONS.STAFF_MANAGE), validate(idParamSchema), ctrl.getStaffMember);
router.put('/staff/:id', authorize(PERMISSIONS.STAFF_MANAGE), validate(idParamSchema), ctrl.updateStaff);
router.delete('/staff/:id', authorize(PERMISSIONS.STAFF_MANAGE), validate(idParamSchema), ctrl.deleteStaff);
router.post('/attendance', authorize(PERMISSIONS.ATTENDANCE_MANAGE), validate(attendanceSchema), ctrl.recordAttendance);
router.post('/staff/:id/leave', authorize(PERMISSIONS.LEAVE_MANAGE), validate(leaveRequestSchema), ctrl.createLeaveRequest);
router.put('/staff/:id/leave/:leaveId', authorize(PERMISSIONS.LEAVE_MANAGE), ctrl.updateLeaveStatus);

// Inventory. `inventory:manage` is accepted everywhere as the superset permission.
// Static paths are registered before `/inventory/:id` so they are not captured by it.
const invRead = authorize(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_MANAGE);
const invWrite = authorize(PERMISSIONS.INVENTORY_WRITE, PERMISSIONS.INVENTORY_MANAGE);
const invDelete = authorize(PERMISSIONS.INVENTORY_DELETE, PERMISSIONS.INVENTORY_MANAGE);
const invAudit = authorize(PERMISSIONS.INVENTORY_AUDIT, PERMISSIONS.INVENTORY_MANAGE);

router.get('/inventory/summary', invRead, validate(inventorySummarySchema), inv.getSummary);
router.get('/inventory/alerts', invRead, validate(inventoryAlertsSchema), inv.getAlerts);
router.get('/inventory/categories', invRead, inv.getCategories);
router.get('/inventory/export', invRead, validate(inventoryExportSchema), inv.exportItems);
router.get('/inventory/by-code/:code', invRead, validate(inventoryCodeParamSchema), inv.getItemByCode);
router.post('/inventory/bulk', invWrite, validate(bulkCreateInventorySchema), inv.bulkCreateItems);
router.post('/inventory/bulk-transfer', invWrite, validate(bulkTransferInventorySchema), inv.bulkTransferItems);

// Service / repair logs
router.get('/inventory/service-logs', invRead, validate(listInventoryServiceLogsSchema), inv.listServiceLogs);
router.post('/inventory/service-logs/:logId/complete', invWrite, validate(completeInventoryServiceLogSchema), inv.completeServiceLog);
router.post('/inventory/service-logs/:logId/cancel', invWrite, validate(inventoryServiceLogIdSchema), inv.cancelServiceLog);

// Stock-take audits
router.get('/inventory/audits', invRead, validate(listInventoryAuditsSchema), inv.listAudits);
router.post('/inventory/audits', invAudit, validate(createInventoryAuditSchema), inv.createAudit);
router.get('/inventory/audits/:id', invRead, validate(inventoryAuditDetailSchema), inv.getAudit);
router.post('/inventory/audits/:id/scan', invAudit, validate(scanInventoryAuditSchema), inv.scanAuditItem);
router.post('/inventory/audits/:id/complete', invAudit, validate(completeInventoryAuditSchema), inv.completeAudit);
router.post('/inventory/audits/:id/cancel', invAudit, validate(idParamSchema), inv.cancelAudit);

// Items
router.get('/inventory', invRead, validate(listInventorySchema), inv.listItems);
router.post('/inventory', invWrite, validate(createInventorySchema), inv.createItem);
router.get('/inventory/:id', invRead, validate(idParamSchema), inv.getItem);
router.put('/inventory/:id', invWrite, validate(updateInventorySchema), inv.updateItem);
router.delete('/inventory/:id', invDelete, validate(idParamSchema), inv.deleteItem);
router.get('/inventory/:id/history', invRead, validate(inventoryHistoryQuerySchema), inv.getItemHistory);
router.get('/inventory/:id/qr', invRead, validate(inventoryQrQuerySchema), inv.getItemQr);
router.post('/inventory/:id/transfer', invWrite, validate(transferInventorySchema), inv.transferItem);
router.post('/inventory/:id/status', invWrite, validate(setInventoryStatusSchema), inv.setItemStatus);
router.post('/inventory/:id/assign', invWrite, validate(assignInventorySchema), inv.assignItem);
router.post('/inventory/:id/unassign', invWrite, validate(unassignInventorySchema), inv.unassignItem);
router.post('/inventory/:id/dispose', invDelete, validate(disposeInventorySchema), inv.disposeItem);
router.post('/inventory/:id/restore', invDelete, validate(idParamSchema), inv.restoreItem);
router.get('/inventory/:id/service-logs', invRead, validate(listItemInventoryServiceLogsSchema), inv.listItemServiceLogs);
router.post('/inventory/:id/service-logs', invWrite, validate(createInventoryServiceLogSchema), inv.openServiceLog);
router.post('/inventory/:id/attachments', invWrite, uploadSingle('file'), validate(inventoryAttachmentUploadSchema), inv.uploadAttachment);
router.delete('/inventory/:id/attachments/:attachmentId', invWrite, validate(inventoryAttachmentParamsSchema), inv.deleteAttachment);

// Rent & Payments
router.post('/rent/generate', authorize(PERMISSIONS.RENT_MANAGE), validate(generateRentSchema), ctrl.generateRent);
router.get('/rent/charges', authorize(PERMISSIONS.RENT_MANAGE), validate(paginationSchema), ctrl.getRentCharges);
router.put('/rent/charges/:id', authorize(PERMISSIONS.RENT_MANAGE), validate(idParamSchema), ctrl.updateRentCharge);
router.get('/rent/outstanding', authorize(PERMISSIONS.RENT_MANAGE), ctrl.getOutstandingBalance);
router.get('/payments', authorize(PERMISSIONS.PAYMENTS_MANAGE), validate(paginationSchema), ctrl.getPayments);
router.post('/payments', authorize(PERMISSIONS.PAYMENTS_MANAGE), validate(createPaymentSchema), ctrl.recordPayment);
router.get('/payments/pending-proofs', authorize(PERMISSIONS.PAYMENTS_MANAGE), ctrl.getPendingPaymentProofs);
router.post('/payments/:paymentId/confirm', authorize(PERMISSIONS.PAYMENTS_MANAGE), ctrl.confirmResidentPayment);
router.post('/payments/:paymentId/reject', authorize(PERMISSIONS.PAYMENTS_MANAGE), ctrl.rejectResidentPayment);

// Payment Settings (UPI, QR, Bank details for residents)
router.get('/settings/payment', ctrl.getPaymentSettings);
router.put('/settings/payment', ctrl.updatePaymentSettings);

// Complaints
router.get('/complaints', authorize(PERMISSIONS.COMPLAINTS_READ), validate(paginationSchema), ctrl.getComplaints);
router.post('/complaints', authorize(PERMISSIONS.COMPLAINTS_CREATE), validate(createComplaintSchema), ctrl.createComplaint);
router.get('/complaints/:id', authorize(PERMISSIONS.COMPLAINTS_READ), validate(idParamSchema), ctrl.getComplaint);
router.post('/complaints/:id/assign', authorize(PERMISSIONS.COMPLAINTS_MANAGE), validate(assignComplaintSchema), ctrl.assignComplaint);
router.put('/complaints/:id/status', authorize(PERMISSIONS.COMPLAINTS_MANAGE), validate(updateComplaintStatusSchema), ctrl.updateComplaintStatus);
router.post('/complaints/:id/comments', authorize(PERMISSIONS.COMPLAINTS_READ), validate(idParamSchema), ctrl.addComplaintComment);

// Visitors
router.get('/visitors', authorize(PERMISSIONS.VISITORS_MANAGE), validate(paginationSchema), ctrl.getVisitors);
router.post('/visitors', authorize(PERMISSIONS.VISITORS_MANAGE), validate(createVisitorSchema), ctrl.createVisitor);
router.get('/visitors/:id', authorize(PERMISSIONS.VISITORS_MANAGE), validate(idParamSchema), ctrl.getVisitor);
router.post('/visitors/:id/verify-otp', authorize(PERMISSIONS.VISITORS_MANAGE), validate(verifyVisitorOtpSchema), ctrl.verifyVisitorOtp);
router.post('/visitors/:id/check-in', authorize(PERMISSIONS.VISITORS_MANAGE), validate(idParamSchema), ctrl.checkInVisitor);
router.post('/visitors/:id/check-out', authorize(PERMISSIONS.VISITORS_MANAGE), validate(idParamSchema), ctrl.checkOutVisitor);

// Finance
router.get('/finance/dashboard', authorize(PERMISSIONS.FINANCE_READ), ctrl.getFinanceDashboard);
router.get('/finance/income', authorize(PERMISSIONS.FINANCE_READ), validate(paginationSchema), ctrl.getIncome);
router.post('/finance/income', authorize(PERMISSIONS.FINANCE_MANAGE), validate(createFinanceRecordSchema), ctrl.createIncome);
router.get('/finance/expenses', authorize(PERMISSIONS.FINANCE_READ), validate(paginationSchema), ctrl.getExpenses);
router.post('/finance/expenses', authorize(PERMISSIONS.FINANCE_MANAGE), validate(createFinanceRecordSchema), ctrl.createExpense);

// Maintenance
router.get('/maintenance', authorize(PERMISSIONS.MAINTENANCE_MANAGE), validate(paginationSchema), ctrl.getMaintenance);
router.post('/maintenance', authorize(PERMISSIONS.MAINTENANCE_MANAGE), validate(createMaintenanceSchema), ctrl.createMaintenance);
router.get('/maintenance/:id', authorize(PERMISSIONS.MAINTENANCE_MANAGE), validate(idParamSchema), ctrl.getMaintenanceRequest);
router.put('/maintenance/:id', authorize(PERMISSIONS.MAINTENANCE_MANAGE), validate(idParamSchema), ctrl.updateMaintenance);

// Documents
router.get('/documents', authorize(PERMISSIONS.DOCUMENTS_MANAGE), validate(paginationSchema), ctrl.getDocuments);
router.post('/documents/upload', authorize(PERMISSIONS.DOCUMENTS_MANAGE), uploadSingle('file'), ctrl.uploadDocument);
router.delete('/documents/:id', authorize(PERMISSIONS.DOCUMENTS_MANAGE), validate(idParamSchema), ctrl.deleteDocument);

// Notifications
router.get('/notifications', ctrl.getNotifications);
router.post('/notifications', authorize(PERMISSIONS.NOTIFICATIONS_MANAGE), validate(createNotificationSchema), ctrl.createNotification);
router.put('/notifications/:id/read', validate(idParamSchema), ctrl.markNotificationRead);
router.put('/notifications/read-all', ctrl.markAllNotificationsRead);

// Discounts
router.get('/discounts', ctrl.getDiscounts);
router.post('/discounts', ctrl.createDiscount);
router.get('/discounts/:id', ctrl.getDiscount);
router.put('/discounts/:id', ctrl.updateDiscount);
router.delete('/discounts/:id', ctrl.deleteDiscount);

// Promotions
router.get('/promotions', ctrl.getPromotions);
router.post('/promotions', ctrl.createPromotion);
router.get('/promotions/:id', ctrl.getPromotion);
router.put('/promotions/:id', ctrl.updatePromotion);
router.delete('/promotions/:id', ctrl.deletePromotion);

// Food Menu
router.get('/menu/:buildingId', ctrl.getWeeklyMenu);
router.get('/menu/:buildingId/today', ctrl.getTodayMenu);
router.post('/menu', ctrl.upsertMenu);
router.post('/menu/bulk', ctrl.bulkUpsertMenu);
router.delete('/menu/:id', ctrl.deleteMenu);

// Roles & Permissions
// Only users with roles:manage may read or change roles. Without this any tenant user
// (for example a guard) could give their own role every permission.
const rolesManage = authorize(PERMISSIONS.ROLES_MANAGE);
router.get('/roles', rolesManage, ctrl.getRoles);
router.post('/roles', rolesManage, validate(createRoleSchema), ctrl.createRole);
router.put('/roles/:id', rolesManage, validate(updateRoleSchema), ctrl.updateRole);
router.delete('/roles/:id', rolesManage, validate(idParamSchema), ctrl.deleteRole);
router.get('/permissions', rolesManage, ctrl.getPermissions);
router.put('/roles/:id/permissions', rolesManage, validate(updateRolePermissionsSchema), ctrl.updateRolePermissions);

// IAM Sub-Admin Users (managed under Roles & Access)
const usersManage = authorize(PERMISSIONS.ROLES_MANAGE, PERMISSIONS.USERS_MANAGE);
router.get('/users', usersManage, ctrl.getTenantUsers);
router.post('/users', usersManage, validate(createTenantUserSchema), ctrl.createTenantUser);
router.put('/users/:id', usersManage, validate(updateTenantUserSchema), ctrl.updateTenantUser);
router.delete('/users/:id', usersManage, validate(idParamSchema), ctrl.deleteTenantUser);

// Bed Visual Map
router.get('/bed-map/:buildingId', ctrl.getBedMap);

export default router;
