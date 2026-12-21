import { Prisma, PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = db;
}

/** True when the database itself could not be reached, as opposed to a failed query. */
export function isDatabaseDown(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientInitializationError;
}
