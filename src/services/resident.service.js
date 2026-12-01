import prisma from '../config/database.js';
import { NotFoundError, ConflictError, ValidationError } from '../utils/errors.js';
import { parsePagination, parseSort, parseSearch } from '../utils/response.js';
import { uploadToCloudinary } from '../config/cloudinary.js';

class ResidentService {
  async create(tenantId, data) {
    // Validate bed availability up front so we fail before opening a tx.
    let bed = null;
    if (data.bedId) {
      bed = await prisma.bed.findFirst({
        where: { id: data.bedId, tenantId, status: 'AVAILABLE', deletedAt: null },
      });
      if (!bed) throw new ConflictError('Bed is not available');
    }

    // All writes atomic: if the resident create fails, the bed/room status
    // changes roll back instead of leaving a bed stuck as OCCUPIED.
    return prisma.$transaction(async (tx) => {
      if (bed) {
        await tx.bed.update({ where: { id: bed.id }, data: { status: 'OCCUPIED' } });
        await this._updateRoomStatus(bed.roomId, tx);
      }

      return tx.resident.create({
        data: {
          ...data,
          tenantId,
          checkInDate: data.checkInDate ? new Date(data.checkInDate) : new Date(),
          status: 'ACTIVE',
        },
        include: { bed: { include: { room: { include: { floor: { include: { building: true } } } } } } },
      });
    });
  }

  async findAll(tenantId, query) {
    const { page, limit, skip } = parsePagination(query);
    const orderBy = parseSort(query, ['createdAt', 'firstName', 'checkInDate'], 'createdAt');
    const search = parseSearch(query, ['firstName', 'lastName', 'phone', 'email']);

    const where = { tenantId, deletedAt: null, ...search };
    if (query.status) where.status = query.status;
    if (query.buildingId) {
      where.bed = { buildingId: query.buildingId };
    }

    const [residents, total] = await Promise.all([
      prisma.resident.findMany({
        where, skip, take: limit, orderBy,
        include: {
          bed: { include: { room: { include: { floor: { include: { building: true } } } } } },
        },
      }),
      prisma.resident.count({ where }),
    ]);

    return { residents: await this._withPhotoFallback(tenantId, residents), pagination: { page, limit, total } };
  }

  async findById(tenantId, id) {
    const resident = await prisma.resident.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: {
        bed: { include: { room: { include: { floor: { include: { building: true } } } } } },
        agreements: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' } },
        payments: { orderBy: { paidAt: 'desc' }, take: 10 },
        complaints: { orderBy: { createdAt: 'desc' }, take: 5 },
        transferHistory: { orderBy: { transferredAt: 'desc' }, take: 5 },
        documents: { where: { deletedAt: null } },
      },
    });
    if (!resident) throw new NotFoundError('Resident');
    const [withPhoto] = await this._withPhotoFallback(tenantId, [resident]);
    return withPhoto;
  }

  async update(tenantId, id, data) {
    await this.findById(tenantId, id);
    return prisma.resident.update({
      where: { id },
      data,
      include: { bed: true },
    });
  }

  /**
   * Older check-ins stored the photo only as a document ("Profile Photo - ..."), so
   * resident.profilePhoto was empty. Fill it from that document so the photo still shows.
   */
  async _withPhotoFallback(tenantId, residents) {
    const missing = residents.filter((r) => !r.profilePhoto).map((r) => r.id);
    if (!missing.length) return residents;
    const docs = await prisma.document.findMany({
      where: {
        tenantId, residentId: { in: missing }, deletedAt: null,
        name: { startsWith: 'Profile Photo' }, mimeType: { startsWith: 'image/' },
      },
      orderBy: { createdAt: 'desc' },
      select: { residentId: true, url: true },
    });
    const latest = new Map();
    docs.forEach((d) => { if (!latest.has(d.residentId)) latest.set(d.residentId, d.url); });
    return residents.map((r) => (r.profilePhoto || !latest.has(r.id) ? r : { ...r, profilePhoto: latest.get(r.id) }));
  }

  async setPhoto(tenantId, id, file) {
    if (!file) throw new ValidationError('Image file is required');
    if (!file.mimetype?.startsWith('image/')) throw new ValidationError('Only image files are allowed');
    await this.findById(tenantId, id);
    const result = await uploadToCloudinary(file.buffer, { folder: `ezehub/${tenantId}/residents`, resourceType: 'image' });
    return prisma.resident.update({ where: { id }, data: { profilePhoto: result.secure_url }, select: { id: true, profilePhoto: true } });
  }

  async removePhoto(tenantId, id) {
    await this.findById(tenantId, id);
    return prisma.resident.update({ where: { id }, data: { profilePhoto: null }, select: { id: true, profilePhoto: true } });
  }

  async transfer(tenantId, id, toBedId, reason) {
    const resident = await this.findById(tenantId, id);
    const toBed = await prisma.bed.findFirst({
      where: { id: toBedId, tenantId, status: 'AVAILABLE', deletedAt: null },
    });
    if (!toBed) throw new ConflictError('Target bed is not available');

    return prisma.$transaction(async (tx) => {
      if (resident.bedId) {
        await tx.bed.update({ where: { id: resident.bedId }, data: { status: 'AVAILABLE' } });
        await this._updateRoomStatus(resident.bed.roomId, tx);
      }

      await tx.bed.update({ where: { id: toBedId }, data: { status: 'OCCUPIED' } });
      await this._updateRoomStatus(toBed.roomId, tx);

      await tx.transferHistory.create({
        data: { tenantId, residentId: id, fromBedId: resident.bedId, toBedId, reason },
      });

      return tx.resident.update({
        where: { id },
        data: { bedId: toBedId },
        include: { bed: { include: { room: true } } },
      });
    });
  }

  async checkout(tenantId, id, checkOutDate, notes) {
    const resident = await this.findById(tenantId, id);

    return prisma.$transaction(async (tx) => {
      if (resident.bedId) {
        await tx.bed.update({ where: { id: resident.bedId }, data: { status: 'AVAILABLE' } });
        await this._updateRoomStatus(resident.bed.roomId, tx);
      }

      return tx.resident.update({
        where: { id },
        data: {
          status: 'CHECKED_OUT',
          checkOutDate: checkOutDate ? new Date(checkOutDate) : new Date(),
          bedId: null,
          notes: notes || resident.notes,
        },
      });
    });
  }

  async softDelete(tenantId, id) {
    const resident = await this.findById(tenantId, id);
    if (resident.status === 'ACTIVE') {
      await this.checkout(tenantId, id);
    }
    return prisma.resident.update({ where: { id }, data: { deletedAt: new Date() } });
  }

  async _updateRoomStatus(roomId, tx = prisma) {
    const [beds, occupied] = await Promise.all([
      tx.bed.count({ where: { roomId, deletedAt: null } }),
      tx.bed.count({ where: { roomId, status: 'OCCUPIED', deletedAt: null } }),
    ]);

    let status = 'AVAILABLE';
    if (occupied === beds && beds > 0) status = 'OCCUPIED';
    else if (occupied > 0) status = 'PARTIAL';

    await tx.room.update({ where: { id: roomId }, data: { status } });
  }
}

export default new ResidentService();
