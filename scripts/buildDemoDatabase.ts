/**
 * Prepares the built-in demo database during the build, so a server can load it instead of seeding it.
 * Only needed when DEMO_MODE is on. Never fails the build: without the file, the server seeds at run time.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { seedDemoPostgres, SNAPSHOT_PATH } from "../src/lib/demoDatabase";

async function main() {
  if (process.env.DEMO_MODE !== "true") {
    console.log("DEMO_MODE is off: no demo database prepared.");
    return;
  }
  const pg = await seedDemoPostgres();
  const file = await pg.dumpDataDir("gzip");
  mkdirSync(dirname(SNAPSHOT_PATH), { recursive: true });
  writeFileSync(SNAPSHOT_PATH, Buffer.from(await file.arrayBuffer()));
  console.log(`Demo database prepared: ${(file.size / 1_048_576).toFixed(1)} MB`);
}

main()
  .catch((error) => console.error("Demo database not prepared:", error))
  .finally(() => process.exit(0));
