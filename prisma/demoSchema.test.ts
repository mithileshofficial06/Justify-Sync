import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { DEMO_SCHEMA_SQL } from "./demoSchema";

const lines = (sql: string) => sql.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);

it("matches schema.prisma", () => {
  const sql = execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "diff", "--from-empty", "--to-schema-datamodel", "prisma/schema.prisma", "--script"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
  );
  expect(lines(DEMO_SCHEMA_SQL)).toEqual(lines(sql));
}, 60_000);
