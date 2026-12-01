import { bindIdParams } from '../utils/ids.js';
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { uploadSingle } from '../middleware/upload.js';
import { uploadToCloudinary } from '../config/cloudinary.js';
import prisma from '../config/database.js';
import { successResponse, paginatedResponse, generateReceiptNumber } from '../utils/response.js';
import { validate } from '../middleware/validate.js';
import { requireFeature } from '../middleware/feature.js';
import { complaintCoreRouter } from './complaint.routes.js';

import { findPage } from '../utils/paginate.js';
import {
  residentCreateVisitorSchema, paginationSchema,
} from '../validators/index.js';

const router = bindIdParams(Router());

// All routes require resident authentication
router.use(authenticate);

// Middleware to ensure only residents access these routes
router.use((req, res, next) => {
  if (req.user.scope !== 'RESIDENT') {
    return res.status(403).json({ success: false, message: 'Resident access only' });
  }
  next();
});

// The whole resident app is an add-on, and several screens need their own feature too.
router.use(requireFeature('RESIDENT_APP'));
router.use('/complaints', requireFeature('COMPLAINTS'));
router.use('/visitors', requireFeature('VISITORS'));
router.use('/menu', requireFeature('FOOD_MENU'));
router.use('/discounts', requireFeature('DISCOUNTS'));
router.use('/promotions', requireFeature('PROMOTIONS'));
router.use('/documents', requireFeature('DOCUMENTS'));

// GET /resident/me - Get own profile with full details
router.get('/me', async (req, res, next) => {
  try {
    const resident = await prisma.resident.findFirst({
      where: { id: req.user.userId, deletedAt: null },
      include: {
        tenant: true,
        bed: { include: { room: { include: { floor: { include: { building: true } } } } } },
        documents: { where: { deletedAt: null } },
      },
    });
    successResponse(res, resident);
  } catch (error) { next(error); }
});

// GET /resident/rent - Get own rent charges with payment status
router.get('/rent', validate(paginationSchema), async (req, res, next) => {
  try {
    const { items, pagination } = await findPage(prisma.rentCharge, {
      where: { residentId: req.user.userId },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
      include: { payments: true },
    }, req.query);
    paginatedResponse(res, items, pagination);
  } catch (error) { next(error); }
});

// GET /resident/rent/payment-config - Get tenant's payment QR and UPI for this resident
router.get('/rent/payment-config', async (req, res, next) => {
  try {
    const tenant = await prisma.tenant.findFirst({
      where: { id: req.user.tenantId },
      select: { settings: true, name: true },
    });
    if (!tenant) return res.status(404).json({ success: false, message: 'Tenant not found' });

    const settings = typeof tenant.settings === 'string' ? JSON.parse(tenant.settings) : (tenant.settings || {});
    successResponse(res, {
      tenantName: tenant.name,
      qrUrl: settings.paymentQrUrl || '',
      upiId: settings.paymentUpiId || '',
      bankName: settings.paymentBankName || '',
      accountNumber: settings.paymentAccountNumber || '',
      ifscCode: settings.paymentIfscCode || '',
      accountHolder: settings.paymentAccountHolder || '',
      instructions: settings.paymentInstructions || 'Pay using any UPI app (GPay, PhonePe, Paytm) and submit proof below.',
    });
  } catch (error) { next(error); }
});

// POST /resident/rent/:chargeId/pay - Submit payment proof for a rent charge
router.post('/rent/:chargeId/pay', uploadSingle('proof'), async (req, res, next) => {
  try {
    const { chargeId } = req.params;
    const { transactionId, paymentMethod, amount, notes } = req.body;

    if (!transactionId) {
      return res.status(400).json({ success: false, message: 'Transaction ID is required' });
    }

    // Verify charge belongs to this resident
    const charge = await prisma.rentCharge.findFirst({
      where: { id: chargeId, residentId: req.user.userId },
    });
    if (!charge) return res.status(404).json({ success: false, message: 'Rent charge not found' });
    if (charge.status === 'PAID') return res.status(400).json({ success: false, message: 'This charge is already fully paid' });

    // Upload proof image if provided
    let paymentProofUrl = null;
    if (req.file) {
      const result = await uploadToCloudinary(req.file.buffer, { folder: `ezehub/${req.user.tenantId}/rent-proofs` });
      paymentProofUrl = result.secure_url;
    }

    const paymentAmount = amount ? parseFloat(amount) : Number(charge.totalAmount) - Number(charge.paidAmount);

    // Create payment record with PENDING status (awaiting tenant confirmation)
    const payment = await prisma.payment.create({
      data: {
        tenantId: req.user.tenantId,
        residentId: req.user.userId,
        rentChargeId: chargeId,
        amount: paymentAmount,
        method: paymentMethod || 'UPI',
        status: 'PENDING',
        transactionId,
        receiptNumber: generateReceiptNumber(),
        notes: notes || null,
        paymentProofUrl,
      },
    });

    // Notify tenant about the payment proof submission
    const tenantUser = await prisma.tenantUser.findFirst({
      where: { tenantId: req.user.tenantId, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    if (tenantUser) {
      const resident = await prisma.resident.findFirst({ where: { id: req.user.userId } });
      await prisma.notification.create({
        data: {
          tenantId: req.user.tenantId,
          userId: tenantUser.id,
          userType: 'TENANT',
          title: 'Rent Payment Proof Submitted',
          message: `${resident?.firstName} ${resident?.lastName} submitted payment proof of ₹${paymentAmount} for ${charge.month}/${charge.year}. Transaction ID: ${transactionId}`,
          channel: 'IN_APP',
          status: 'PENDING',
        },
      });
    }

    successResponse(res, payment, 'Payment proof submitted. Awaiting confirmation.', 201);
  } catch (error) { next(error); }
});

// GET /resident/rent/payments - Get own payment history
router.get('/rent/payments', validate(paginationSchema), async (req, res, next) => {
  try {
    const { items, pagination } = await findPage(prisma.payment, {
      where: { residentId: req.user.userId },
      orderBy: { createdAt: 'desc' },
      include: { rentCharge: { select: { month: true, year: true, totalAmount: true } } },
    }, req.query);
    paginatedResponse(res, items, pagination);
  } catch (error) { next(error); }
});

// Complaints desk (config, list, create, details, cancel, attachments, comments, feedback, reopen).
// Shared with staff; see routes/complaint.routes.js. The feature gate for COMPLAINTS is applied above.
router.use('/complaints', complaintCoreRouter);

// GET /resident/visitors - Get visitors I registered
router.get('/visitors', validate(paginationSchema), async (req, res, next) => {
  try {
    const { items, pagination } = await findPage(prisma.visitor, {
      where: { residentId: req.user.userId },
      orderBy: { createdAt: 'desc' },
    }, req.query);
    paginatedResponse(res, items, pagination);
  } catch (error) { next(error); }
});

// POST /resident/visitors - Pre-register a visitor
router.post('/visitors', validate(residentCreateVisitorSchema), async (req, res, next) => {
  try {
    const resident = await prisma.resident.findFirst({
      where: { id: req.user.userId },
      include: { bed: true },
    });
    if (!resident) return res.status(404).json({ success: false, message: 'Resident not found' });

    const visitor = await prisma.visitor.create({
      data: {
        tenantId: req.user.tenantId,
        buildingId: resident.bed?.buildingId || req.body.buildingId,
        residentId: resident.id,
        name: req.body.name,
        phone: req.body.phone,
        purpose: req.body.purpose || 'Visit',
        hostName: `${resident.firstName} ${resident.lastName}`,
        hostPhone: resident.phone,
      },
    });
    successResponse(res, visitor, 'Visitor pre-registered', 201);
  } catch (error) { next(error); }
});

// GET /resident/notifications - Get notifications
router.get('/notifications', validate(paginationSchema), async (req, res, next) => {
  try {
    const where = { userId: req.user.userId, userType: 'RESIDENT' };
    const [{ items, pagination }, unreadCount] = await Promise.all([
      findPage(prisma.notification, { where, orderBy: { createdAt: 'desc' } }, req.query),
      prisma.notification.count({ where: { ...where, readAt: null } }),
    ]);
    paginatedResponse(res, items, pagination, 'Success', { unreadCount });
  } catch (error) { next(error); }
});

// PUT /resident/notifications/:id/read
router.put('/notifications/:id/read', async (req, res, next) => {
  try {
    // Ids are only unique per table, so the owner and owner type must match.
    const { count } = await prisma.notification.updateMany({
      where: { id: req.params.id, userId: req.user.userId, userType: 'RESIDENT' },
      data: { readAt: new Date(), status: 'READ' },
    });
    if (!count) return res.status(404).json({ success: false, message: 'Notification not found' });
    successResponse(res, null, 'Marked as read');
  } catch (error) { next(error); }
});

// GET /resident/documents - Get own documents
router.get('/documents', validate(paginationSchema), async (req, res, next) => {
  try {
    const { items, pagination } = await findPage(prisma.document, {
      where: { residentId: req.user.userId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    }, req.query);
    paginatedResponse(res, items, pagination);
  } catch (error) { next(error); }
});

// GET /resident/discounts - Get active discounts for this resident
router.get('/discounts', async (req, res, next) => {
  try {
    const { default: discountService } = await import('../services/discount.service.js');
    const discounts = await discountService.getResidentDiscounts(req.user.tenantId, req.user.userId);
    successResponse(res, discounts);
  } catch (error) { next(error); }
});

// GET /resident/promotions - Get active promotions from tenant
router.get('/promotions', async (req, res, next) => {
  try {
    const { default: promotionService } = await import('../services/promotion.service.js');
    const promotions = await promotionService.getActivePromotions(req.user.tenantId);
    successResponse(res, promotions);
  } catch (error) { next(error); }
});

// GET /resident/menu - Get food menu for my building
router.get('/menu', async (req, res, next) => {
  try {
    const resident = await prisma.resident.findFirst({
      where: { id: req.user.userId },
      include: { bed: true },
    });
    if (!resident?.bed?.buildingId) return successResponse(res, {});
    const { default: foodMenuService } = await import('../services/foodmenu.service.js');
    const menu = await foodMenuService.getWeeklyMenu(req.user.tenantId, resident.bed.buildingId);
    successResponse(res, menu);
  } catch (error) { next(error); }
});

// GET /resident/menu/today - Get today's menu
router.get('/menu/today', async (req, res, next) => {
  try {
    const resident = await prisma.resident.findFirst({
      where: { id: req.user.userId },
      include: { bed: true },
    });
    if (!resident?.bed?.buildingId) return successResponse(res, []);
    const { default: foodMenuService } = await import('../services/foodmenu.service.js');
    const menu = await foodMenuService.getTodayMenu(req.user.tenantId, resident.bed.buildingId);
    successResponse(res, menu);
  } catch (error) { next(error); }
});

export default router;
