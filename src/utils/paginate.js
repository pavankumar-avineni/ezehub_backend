import { parsePagination } from './response.js';

/**
 * One page of rows plus the total count, for any Prisma model.
 *   const { items, pagination } = await findPage(prisma.payment, { where, orderBy, include }, req.query);
 *   paginatedResponse(res, items, pagination);
 * The row query and the count run together. Paginated findMany calls get a stable id tiebreak from the
 * Prisma wrapper in config/database.js, so pages never overlap.
 */
export const findPage = async (delegate, args, query = {}, defaults = {}) => {
  const { page, limit, skip } = parsePagination({ ...defaults, ...query });
  const [items, total] = await Promise.all([
    delegate.findMany({ ...args, skip, take: limit }),
    delegate.count({ where: args.where }),
  ]);
  return { items, pagination: { page, limit, total } };
};
