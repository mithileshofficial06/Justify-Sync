import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PrismaClient } from "@prisma/client";
import { PrismaPGlite } from "pglite-prisma-adapter";
import { computeCase } from "@/lib/caseCompute";
import { DEMO_SCHEMA_SQL } from "../../prisma/demoSchema";
import { seedDemoAccounts, seedKnowledgeBase, seedSihCases } from "../../prisma/seeders";

/** Written by scripts/buildDemoDatabase.ts during the build. Seeding takes seconds, loading this does not. */
export const SNAPSHOT_PATH = join(process.cwd(), ".demo", "database.tar.gz");

const uuidFrom = (text: string) => {
  const h = `md5(${text})`;
  return `substr(${h},1,8)||'-'||substr(${h},9,4)||'-4'||substr(${h},14,3)||'-8'||substr(${h},18,3)||'-'||substr(${h},21,12)`;
};

/**
 * Sessions and case links carry row ids, and a later deployment seeds its own copy. Deriving the ids
 * from the data makes every copy identical. Foreign keys follow (ON UPDATE CASCADE).
 */
const STABLE_IDS_SQL = `
  UPDATE "User" SET id = ${uuidFrom(`'user:'||"barEnrolmentNo"`)};
  UPDATE "Case" SET id = ${uuidFrom(`'case:'||"fixtureKey"`)};
  UPDATE "Person" p SET id = ${uuidFrom(`'person:'||c.id`)} FROM "Case" c WHERE c."personId" = p.id;
  UPDATE "Application" SET id = ${uuidFrom(`'application:'||"caseId"||type`)};
`;

const connect = (pg: PGlite) => new PrismaClient({ adapter: new PrismaPGlite(pg) });
const today = () => new Date().toISOString().slice(0, 10);

/** An empty in-memory Postgres, filled with the synthetic demo cases through the real pipeline. */
export async function seedDemoPostgres(): Promise<PGlite> {
  const pg = await PGlite.create();
  await pg.exec(DEMO_SCHEMA_SQL);
  const client = connect(pg);
  const quiet = () => {};
  await seedKnowledgeBase(client, quiet);
  await seedDemoAccounts(client, quiet);
  await seedSihCases(client, { log: quiet });
  await pg.exec(STABLE_IDS_SQL);
  await pg.exec(`CREATE TABLE demo_snapshot AS SELECT '${today()}'::text AS computed_on`);
  return pg;
}

/** Custody grows by a day every day, so results from an older snapshot are worked out again. */
async function recomputeIfOld(pg: PGlite, client: PrismaClient) {
  const { rows } = await pg.query<{ computed_on: string }>("SELECT computed_on FROM demo_snapshot");
  if (rows[0]?.computed_on === today()) return;
  const cases = await client.case.findMany({ where: { custodyStatus: "in_custody" }, select: { id: true } });
  for (const { id } of cases) await computeCase(id, client);
}

/** An in-memory Postgres that lives and dies with this server instance. */
export async function createDemoDatabase(): Promise<PrismaClient> {
  const started = Date.now();
  const snapshot = existsSync(SNAPSHOT_PATH);
  const pg = snapshot
    ? await PGlite.create({ loadDataDir: new Blob([await readFile(SNAPSHOT_PATH)]) })
    : await seedDemoPostgres();
  const client = connect(pg);
  await recomputeIfOld(pg, client);
  console.log(`[db] Built-in demo database ready in ${Date.now() - started} ms (${snapshot ? "snapshot" : "seeded"})`);
  return client;
}
