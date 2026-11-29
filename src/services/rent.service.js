import prisma from '../config/database.js';
import { NotFoundError } from '../utils/errors.js';
import { parsePagination, parseSort } from '../utils/response.js';
import { generateReceiptNumber } from '../utils/response.js';

class RentService {
  async generateMonthlyRent(tenantId, month, year, buildingId) {
    const where = { tenantId, status: 'ACTIVE', deletedAt: null };
    if (buildingId) where.bed = { buildingId };

    // 1) Load candidate residents (with their bed rent) in one query.
    const residents = await prisma.resident.findMany({
      where,
      include: { bed: { select: { rentAmount: true } } },
    });

    if (residents.length === 0) {
      return { generated: 0, skipped: 0, charges: [] };
    }

    // 2) Fetch all existing charges for this period in one query instead of
    //    one findUnique per resident (removes the N+1).
    const residentIds = residents.map((r) => r.id);
    const existing = await prisma.rentCharge.findMany({
      where: { tenantId, month, year, residentId: { in: residentIds } },
      select: { residentId: true },
    });
    const alreadyCharged = new Set(existing.map((c) => c.residentId));

    const dueDate = new Date(year, month, 5);
    const toCreate = residents
      .filter((r) => !alreadyCharged.has(r.id))
      .map((r) => {
        const rentAmount = r.bed?.rentAmount || 0;
        return {
          tenantId,
          residentId: r.id,
          month,
          year,
          rentAmount,
          totalAmount: rentAmount,
          dueDate,
        };
      });

    if (toCreate.length === 0) {
      return { generated: 0, skipped: residents.length, charges: [] };
    }

    // 3) Bulk insert + read back inside a single transaction so the whole
    //    run is atomic (no partial generation on failure).
    const charges = await prisma.$transaction(async (tx) => {
      await tx.rentCharge.createMany({ data: toCreate, skipDuplicates: true });
      return tx.rentCharge.findMany({
        where: { tenantId, month, year, residentId: { in: toCreate.map((c) => c.residentId) } },
      });
    });

    return {
      generated: charges.length,
      skipped: residents.length - toCreate.length,
      charges,
    };
  }

  async findAllCharges(tenantId, query) {
    const { page, limit, skip } = parsePagination(query);
    const orderBy = parseSort(query, ['dueDate', 'createdAt'], 'dueDate');

    const where = { tenantId };
    if (query.residentId) where.residentId = query.residentId;
    if (query.status) where.status = query.status;
    if (query.month) where.month = parseInt(query.month);
    if (query.year) where.year = parseInt(query.year);

    const [charges, total] = await Promise.all([
      prisma.rentCharge.findMany({
        where, skip, take: limit, orderBy,
        include: { resident: { select: { id: true, firstName: true, lastName: true, phone: true } } },
      }),
      prisma.rentCharge.count({ where }),
    ]);

    return { charges, pagination: { page, limit, total } };
  }

  async updateCharge(tenantId, id, data) {
    const charge = await prisma.rentCharge.findFirst({ where: { id, tenantId } });
    if (!charge) throw new NotFoundError('Rent charge');

    const totalAmount =
      Number(data.rentAmount ?? charge.rentAmount) +
      Number(data.electricity ?? charge.electricity) +
      Number(data.water ?? charge.water) +
      Number(data.wifi ?? charge.wifi) +
      Number(data.laundry ?? charge.laundry) +
      Number(data.food ?? charge.food) +
      Number(data.parking ?? charge.parking) +
      Number(data.maintenance ?? charge.maintenance) +
      Number(data.lateFee ?? charge.lateFee) -
      Number(data.discount ?? charge.discount);

    return prisma.rentCharge.update({
      where: { id },
      data: { ...data, totalAmount },
    });
  }

  async recordPayment(tenantId, data, recordedBy = null) {
    const resident = await prisma.resident.findFirst({
      where: { id: data.residentId, tenantId, deletedAt: null },
    });
    if (!resident) throw new NotFoundError('Resident');

    return prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          tenantId,
          residentId: data.residentId,
          rentChargeId: data.rentChargeId,
          amount: data.amount,
          method: data.method,
          transactionId: data.transactionId,
          receiptNumber: generateReceiptNumber(),
          notes: data.notes,
        },
      });

      if (data.rentChargeId) {
        const charge = await tx.rentCharge.findUnique({ where: { id: data.rentChargeId } });
        const newPaidAmount = Number(charge.paidAmount) + Number(data.amount);
        const status = newPaidAmount >= Number(charge.totalAmount) ? 'PAID' : 'PARTIAL';

        await tx.rentCharge.update({
          where: { id: data.rentChargeId },
          data: { paidAmount: newPaidAmount, status },
        });
      }

      const methodLabel = data.method === 'CASH' ? 'Cash' : data.method.replace(/_/g, ' ');
      const formattedAmount = Number(data.amount).toLocaleString('en-IN');

      // Notify the resident
      await tx.notification.create({
        data: {
          tenantId,
          userId: resident.id,
          userType: 'RESIDENT',
          title: data.method === 'CASH' ? 'Cash Payment Receipt' : 'Payment Recorded',
          message: `${methodLabel} payment of ₹${formattedAmount} has been recorded. Receipt: ${payment.receiptNumber}`,
          channel: 'IN_APP',
          status: 'PENDING',
          data: { paymentId: payment.id, method: data.method, amount: Number(data.amount), receiptNumber: payment.receiptNumber },
        },
      });

      // Notify active tenant portal admins/team users so cash & manual receipts trigger portal alerts
      const teamUsers = await tx.tenantUser.findMany({
        where: { tenantId, isActive: true, deletedAt: null },
        select: { id: true },
      });
      if (teamUsers.length > 0) {
        await tx.notification.createMany({
          data: teamUsers.map((u) => ({
            tenantId,
            userId: u.id,
            userType: 'TENANT_USER',
            title: data.method === 'CASH' ? 'Cash Payment Collected' : `${methodLabel} Payment Recorded`,
            message: `${methodLabel} payment of ₹${formattedAmount} collected from ${resident.firstName} ${resident.lastName} (Receipt: ${payment.receiptNumber}).`,
            channel: 'IN_APP',
            status: 'PENDING',
            data: { paymentId: payment.id, residentId: resident.id, method: data.method, amount: Number(data.amount), recordedBy },
          })),
        });
      }

      return payment;
    });
  }

  async findAllPayments(tenantId, query) {
    const { page, limit, skip } = parsePagination(query);
    const orderBy = parseSort(query, ['paidAt', 'createdAt'], 'paidAt');

    const where = { tenantId };
    if (query.residentId) where.residentId = query.residentId;
    if (query.method) where.method = query.method;

    const [payments, total] = await Promise.all([
      prisma.payment.findMany({
        where, skip, take: limit, orderBy,
        include: {
          resident: { select: { id: true, firstName: true, lastName: true } },
          rentCharge: true,
        },
      }),
      prisma.payment.count({ where }),
    ]);

    return { payments, pagination: { page, limit, total } };
  }

  async getOutstandingBalance(tenantId) {
    const charges = await prisma.rentCharge.findMany({
      where: { tenantId, status: { in: ['PENDING', 'PARTIAL', 'OVERDUE'] } },
      include: { resident: { select: { firstName: true, lastName: true, phone: true } } },
    });

    const now = new Date();
    const totalOutstanding = charges.reduce(
      (sum, c) => sum + (Number(c.totalAmount) - Number(c.paidAmount)), 0
    );

    const overdueCharges = charges.filter((c) => new Date(c.dueDate) < now && c.status !== 'PAID');
    const overdueAmount = overdueCharges.reduce(
      (sum, c) => sum + (Number(c.totalAmount) - Number(c.paidAmount)), 0
    );

    const residentsWithDue = new Set(charges.map((c) => c.residentId)).size;

    return { totalOutstanding, overdueAmount, residentsWithDue, charges };
  }
}

export default new RentService();
