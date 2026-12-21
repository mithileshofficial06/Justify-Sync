import { Prisma, PrismaClient } from "@prisma/client";
import { isDemoMode } from "@/lib/demo";

const PROBE_TIMEOUT_MS = 4000;
/** An answer slower than this starts the demo database in the background, to save time if it is needed. */
const HEAD_START_MS = 1000;

const globals = globalThis as unknown as { primary?: PrismaClient; active?: Promise<PrismaClient> };
const primary = (globals.primary ??= new PrismaClient());

const after = <T>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(resolve, ms, value));

function isReachable(client: PrismaClient): Promise<boolean> {
  const probe = client.$queryRaw`SELECT 1`.then(() => true, () => false);
  return Promise.race([probe, after(PROBE_TIMEOUT_MS, false)]);
}

async function chooseClient(): Promise<PrismaClient> {
  const reachable = isReachable(primary);
  if ((await Promise.race([reachable, after(HEAD_START_MS, null)])) === true) return primary;

  const standIn = import("@/lib/demoDatabase").then(({ createDemoDatabase }) => createDemoDatabase());
  standIn.catch(() => {}); // reported below when it is needed
  if (await reachable) return primary;
  console.warn("[db] Configured database is offline. Using the built-in demo database.");
  return standIn;
}

/**
 * The configured database, or the built-in demo one when that is offline and DEMO_MODE is on.
 * Decided once per server instance, so a restored database is picked up by the next one.
 */
function activeClient(): Promise<PrismaClient> {
  if (!isDemoMode()) return Promise.resolve(primary);
  globals.active ??= chooseClient().catch((error) => {
    globals.active = undefined; // let the next request try again
    throw error;
  });
  return globals.active;
}

/** Gets the database ready ahead of the first query. */
export async function warmUpDatabase(): Promise<void> {
  await activeClient().catch((error) => console.error("[db] Warm-up failed", error));
}

/** True while this server runs on the built-in demo database: changes are not kept. */
export async function isUsingDemoDatabase(): Promise<boolean> {
  return (await activeClient()) !== primary;
}

type AnyClient = Record<string, Record<string, (args: unknown) => Promise<unknown>>>;

export const db = primary.$extends({
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        const client = await activeClient();
        if (client === primary) return query(args);
        const delegate = model[0].toLowerCase() + model.slice(1);
        return (client as unknown as AnyClient)[delegate][operation](args);
      },
    },
  },
}) as unknown as PrismaClient;

/** Runs the writes in one transaction. The built-in demo database has a single user, so there they just run in order. */
export async function inTransaction<T extends Prisma.PrismaPromise<unknown>[]>(
  writes: [...T]
): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
  if (!(await isUsingDemoDatabase())) return db.$transaction(writes) as never;
  const results: unknown[] = [];
  for (const write of writes) results.push(await write);
  return results as never;
}

/** True when the database itself could not be reached, as opposed to a failed query. */
export function isDatabaseDown(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientInitializationError;
}
