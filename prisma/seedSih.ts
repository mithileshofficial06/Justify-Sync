/**
 * Loads the SIH demo dataset (seedData/sihCases.ts) through the real pipeline:
 * grounded facts are stored encrypted, applied to the case, computeCase()
 * decides exclusions/tier/Track B, drafts are attached, and the status
 * history is written. No live LLM call unless --live-ai is passed.
 *
 * Idempotent: rows it owns carry a fixtureKey starting "sih-" and are replaced
 * on every run. Nothing else is touched unless --purge-undecryptable is passed,
 * which removes cases whose facts were encrypted under a different
 * ENCRYPTION_KEY and can no longer be opened (they would crash the case page).
 *
 * Usage: npm run db:seed-sih [-- --purge-undecryptable] [-- --live-ai]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { decryptField } from "../src/lib/crypto";
import { DISTRICTS } from "./constants";
import { seedSihCases } from "./seeders";

const prisma = new PrismaClient();
const args = new Set(process.argv.slice(2));
const LIVE_AI = args.has("--live-ai");
const PURGE_UNDECRYPTABLE = args.has("--purge-undecryptable");

async function deleteCases(caseIds: string[]) {
  if (caseIds.length === 0) return;
  const personIds = (await prisma.case.findMany({ where: { id: { in: caseIds } }, select: { personId: true } })).map((c) => c.personId);
  await prisma.$transaction([
    prisma.extractedFact.deleteMany({ where: { caseId: { in: caseIds } } }),
    prisma.formulaResult.deleteMany({ where: { caseId: { in: caseIds } } }),
    prisma.trackBFlag.deleteMany({ where: { caseId: { in: caseIds } } }),
    prisma.application.deleteMany({ where: { caseId: { in: caseIds } } }),
    prisma.caseStatusEvent.deleteMany({ where: { caseId: { in: caseIds } } }),
    prisma.case.deleteMany({ where: { id: { in: caseIds } } }),
  ]);
  await prisma.person.deleteMany({ where: { id: { in: personIds }, cases: { none: {} } } });
}

async function findUndecryptableCaseIds(): Promise<string[]> {
  const facts = await prisma.extractedFact.findMany({ select: { caseId: true, value: true } });
  const broken = new Set<string>();
  for (const f of facts) {
    try {
      decryptField(f.value);
    } catch {
      broken.add(f.caseId);
    }
  }
  return [...broken];
}

async function main() {
  const now = new Date();

  if ((await prisma.knowledgeBaseSection.count()) === 0) {
    throw new Error('Knowledge base is empty — run "npm run db:seed" first.');
  }
  for (const d of DISTRICTS) {
    await prisma.district.upsert({ where: { id: d.id }, update: {}, create: { ...d } });
  }

  if (PURGE_UNDECRYPTABLE) {
    const broken = await findUndecryptableCaseIds();
    if (broken.length > 0) {
      const backup = await prisma.case.findMany({
        where: { id: { in: broken } },
        include: { person: true, extractedFacts: true, formulaResult: true, trackBFlag: true, applications: true, statusEvents: true },
      });
      mkdirSync(".backups", { recursive: true });
      const file = join(".backups", `undecryptable-cases-${now.toISOString().replace(/[:.]/g, "-")}.json`);
      writeFileSync(file, JSON.stringify(backup, null, 2));
      console.log(`Backed up ${broken.length} undecryptable case(s), ciphertext intact, to ${file}`);
    }
    await deleteCases(broken);
    console.log(`Purged ${broken.length} case(s) whose facts could not be decrypted with the current ENCRYPTION_KEY.`);
  }

  const owned = await prisma.case.findMany({ where: { fixtureKey: { startsWith: "sih-" } }, select: { id: true } });
  await deleteCases(owned.map((c) => c.id));
  if (owned.length) console.log(`Replaced ${owned.length} previously seeded SIH case(s).`);

  const useLiveAi = LIVE_AI && Boolean(process.env.NVIDIA_API_KEY);
  if (LIVE_AI && !useLiveAi) console.log("--live-ai ignored: NVIDIA_API_KEY is not set. Using pre-computed facts.");

  const summary = await seedSihCases(prisma, { now, useLiveAi });
  if (summary.mismatches.length) {
    console.error(`\nOutcome mismatches:\n  ${summary.mismatches.join("\n  ")}`);
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
