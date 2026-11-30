import { PrismaClient, Prisma } from '@prisma/client';
import logger from '../utils/logger.js';

const base = new PrismaClient({
  log: process.env.NODE_ENV === 'development'
    ? [{ emit: 'event', level: 'query' }, { emit: 'stdout', level: 'error' }]
    : [{ emit: 'stdout', level: 'error' }],
});

if (process.env.NODE_ENV === 'development') {
  base.$on('query', (e) => {
    logger.debug({ query: e.query, duration: `${e.duration}ms` });
  });
}

/**
 * Every id column is a BigInt (1, 2, 3 ...). Inside the app ids are plain JS numbers, which are exact up to
 * 9,007,199,254,740,991 and serialise to JSON without extra work. This layer keeps that true:
 *  - results: BigInt values are turned into numbers.
 *  - arguments: numeric strings given for a BigInt column ("12") are turned into numbers, so a stray string
 *    from a URL or request body cannot make Prisma throw.
 */
const modelFields = new Map(
  Prisma.dmmf.datamodel.models.map((m) => [m.name, new Map(m.fields.map((f) => [f.name, f]))]),
);

const isPlain = (v) => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const NUMERIC = /^[1-9]\d*$/;

/** BigInt columns accept a value or a filter such as { in: [...], not: ..., gt: ... }. */
const coerceBigIntValue = (v) => {
  if (typeof v === 'string') return NUMERIC.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : v;
  if (Array.isArray(v)) return v.map(coerceBigIntValue);
  if (isPlain(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, coerceBigIntValue(x)]));
  return v;
};

const coerceNode = (modelName, node) => {
  if (Array.isArray(node)) return node.map((n) => coerceNode(modelName, n));
  if (!isPlain(node)) return node;
  const fields = modelFields.get(modelName);
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    const field = fields?.get(key);
    if (field?.kind === 'object') out[key] = coerceNode(field.type, value);
    else if (field?.type === 'BigInt') out[key] = coerceBigIntValue(value);
    else if (field) out[key] = value; // other column types are left alone (including Json)
    else out[key] = coerceNode(modelName, value); // operators and keywords: where, data, OR, some, create ...
  }
  return out;
};

/** The top-level argument names (where, data, select ...) are keywords, never columns. */
export const coerceArgs = (modelName, args) => {
  if (!isPlain(args)) return args;
  return Object.fromEntries(Object.entries(args).map(([k, v]) => [k, coerceNode(modelName, v)]));
};

export const bigIntsToNumbers = (v) => {
  if (typeof v === 'bigint') return Number(v);
  if (Array.isArray(v)) return v.map(bigIntsToNumbers);
  if (isPlain(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, bigIntsToNumbers(x)]));
  return v;
};

// Safety net for anything that still serialises a BigInt directly.
// eslint-disable-next-line no-extend-native
BigInt.prototype.toJSON = function toJSON() {
  return Number.isSafeInteger(Number(this)) ? Number(this) : this.toString();
};

const prisma = base.$extends({
  name: 'numeric-ids',
  query: {
    $allModels: {
      async $allOperations({ model, args, query }) {
        return bigIntsToNumbers(await query(coerceArgs(model, args)));
      },
    },
    async $queryRaw({ args, query }) {
      return bigIntsToNumbers(await query(args));
    },
    async $queryRawUnsafe({ args, query }) {
      return bigIntsToNumbers(await query(args));
    },
  },
});

export default prisma;

