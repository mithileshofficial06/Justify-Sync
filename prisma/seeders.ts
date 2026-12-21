/**
 * The demo data, as functions that take the database to fill. Used by the db:seed scripts for the
 * real database and by src/lib/demoDatabase.ts for the built-in one.
 */
import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { computeCase } from "../src/lib/caseCompute";
import { buildCaseUpdateFromFacts } from "../src/lib/ai/applyExtraction";
import { extractFactsWithSelfCheck } from "../src/lib/ai/extraction";
import { draftWithFallback, templateDraft, type DraftInput } from "../src/lib/ai/drafting";
import { hashPassword } from "../src/lib/auth/password";
import { DEMO_ACCOUNTS } from "../src/lib/demo";
import { storeExtractedFacts } from "../src/lib/extractedFactStore";
import { DISTRICTS, PILOT_DISTRICT_ID } from "./constants";
import { sections } from "./seedData/sections";
import { SIH_CASES, buildCase, daysAgoAt } from "./seedData/sihCases";

type Log = (message: string) => void;

/** Districts and the statutory knowledge base. */
export async function seedKnowledgeBase(prisma: PrismaClient, log: Log = console.log) {
  for (const d of DISTRICTS) {
    await prisma.district.upsert({
      where: { id: d.id },
      update: { name: d.name, state: d.state, slsaContact: d.slsaContact },
      create: { ...d },
    });
  }
  log(`Seeded ${DISTRICTS.length} districts.`);

  for (const section of sections) {
    await prisma.knowledgeBaseSection.upsert({
      where: { id: section.id },
      update: section,
      create: section,
    });
  }
  log(`Seeded ${sections.length} knowledge base sections.`);
}

/** One ACTIVE account per role, plus registrations waiting for approval. Re-running resets them. */
export async function seedDemoAccounts(prisma: PrismaClient, log: Log = console.log) {
  for (const d of DISTRICTS) {
    await prisma.district.upsert({
      where: { id: d.id },
      update: { name: d.name, state: d.state, slsaContact: d.slsaContact },
      create: { ...d },
    });
  }
  log(`Districts ready: ${DISTRICTS.map((d) => d.name).join(", ")}`);

  for (const account of DEMO_ACCOUNTS) {
    const passwordHash = await hashPassword(account.password);
    const districtId = account.role === "STATE_ADMIN" ? null : PILOT_DISTRICT_ID;
    const data = {
      fullName: account.fullName,
      role: account.role,
      districtId,
      email: account.email,
      mobileNumber: account.mobileNumber,
      passwordHash,
      status: "ACTIVE" as const,
      failedLoginAttempts: 0,
      lockedUntil: null,
      otpCodeHash: null,
      otpExpiresAt: null,
    };
    await prisma.user.upsert({
      where: { barEnrolmentNo: account.barEnrolmentNo },
      update: data,
      create: { barEnrolmentNo: account.barEnrolmentNo, ...data },
    });
    log(`  ${account.roleLabel.padEnd(15)} ${account.barEnrolmentNo}  /  ${account.password}`);
  }

  // Registrations for the District Admin to approve or reject on stage. They
  // cannot log in (random passwords) and re-running resets them to pending.
  const pendingLawyers = [
    { barEnrolmentNo: "TN/2231/2021", fullName: "Adv. Priya Venkatesan", email: "pending.priya@jurisync.demo", mobileNumber: "+910000000011", daysAgo: 2 },
    { barEnrolmentNo: "TN/0874/2019", fullName: "Adv. Farhan Ali", email: "pending.farhan@jurisync.demo", mobileNumber: "+910000000012", daysAgo: 5 },
  ];
  for (const p of pendingLawyers) {
    const data = {
      fullName: p.fullName,
      role: "LAWYER" as const,
      districtId: PILOT_DISTRICT_ID,
      email: p.email,
      mobileNumber: p.mobileNumber,
      passwordHash: await hashPassword(randomBytes(24).toString("base64")),
      status: "PENDING_VERIFICATION" as const,
      createdAt: new Date(Date.now() - p.daysAgo * 86_400_000),
    };
    await prisma.user.upsert({ where: { barEnrolmentNo: p.barEnrolmentNo }, update: data, create: { barEnrolmentNo: p.barEnrolmentNo, ...data } });
  }
  log(`  ${pendingLawyers.length} pending lawyer registrations for the District Admin to review`);
}

/** The synthetic cases, run through the real pipeline. Expects none of them to exist yet. */
export async function seedSihCases(
  prisma: PrismaClient,
  { now = new Date(), useLiveAi = false, log = console.log }: { now?: Date; useLiveAi?: boolean; log?: Log } = {}
) {
  const summary = { tier1: 0, tier2: 0, notYet: 0, review: 0, excluded: 0, trackB: 0, mismatches: [] as string[] };

  for (const spec of SIH_CASES) {
    const built = buildCase(spec, now);

    const person = await prisma.person.create({ data: { nameVariants: [spec.name], approxAge: spec.age } });
    const dbCase = await prisma.case.create({
      data: {
        personId: person.id,
        districtId: spec.districtId,
        arrestDate: built.arrestDate,
        custodyStatus: spec.custody,
        isJuvenile: spec.isJuvenile ?? false,
        specialActFlag: spec.specialActFlag ?? false,
        pendingCaseFlag: "UNKNOWN",
        dataSource: "SYNTHETIC_CHARGE_SHEET",
        sourceDataset: "JuriSync synthetic charge sheet (fictional persons and FIRs)",
        sourceRef: spec.key,
        custodySource: "SIMULATED",
        fixtureKey: spec.key,
      },
    });

    const facts = useLiveAi ? await extractFactsWithSelfCheck(built.chargeSheetText) : built.facts;
    await storeExtractedFacts(
      facts.map((f) => ({
        caseId: dbCase.id,
        fieldName: f.fieldName,
        value: f.value,
        sourceSentence: f.sourceSentence,
        confidence: f.confidence,
        method: useLiveAi ? "AI_DOUBLE_PASS" : "PRECOMPUTED_FIXTURE",
      })),
      prisma
    );
    const update = buildCaseUpdateFromFacts(facts);
    if (Object.keys(update).length > 0) {
      await prisma.case.update({ where: { id: dbCase.id }, data: update });
    }

    const result = await computeCase(dbCase.id, prisma);
    const fr = await prisma.formulaResult.findUnique({ where: { caseId: dbCase.id }, include: { governingSection: true } });
    const tb = await prisma.trackBFlag.findUnique({ where: { caseId: dbCase.id } });

    const drafts: DraftInput[] = [];
    if (fr?.tier) {
      drafts.push({
        type: "release",
        personName: spec.name,
        governingSectionCode: `${fr.governingSection.law} ${fr.governingSection.code}`,
        applicableFraction: fr.applicableFraction,
        thresholdDays: fr.thresholdDays,
        daysInCustody: fr.daysInCustody,
        overdueDays: fr.overdueDays ?? 0,
        tier: fr.tier === "TIER_1" ? 1 : 2,
      });
    }
    if (tb?.bailOrderDate && tb.daysSinceBail !== null) {
      drafts.push({ type: "surety", personName: spec.name, bailOrderDate: tb.bailOrderDate.toISOString().slice(0, 10), daysSinceBail: tb.daysSinceBail });
    }
    for (const input of drafts) {
      const drafted = useLiveAi ? await draftWithFallback(input) : { draftText: templateDraft(input), generator: "TEMPLATE" as const };
      await prisma.application.create({ data: { caseId: dbCase.id, type: input.type, draftText: drafted.draftText, generator: drafted.generator } });
    }

    for (const step of spec.history) {
      await prisma.caseStatusEvent.create({
        data: { caseId: dbCase.id, status: step.status, source: step.source, note: step.note, eventTime: daysAgoAt(step.daysAgo, now) },
      });
    }
    const last = spec.history.at(-1);
    await prisma.case.update({
      where: { id: dbCase.id },
      data: last
        ? { caseStatus: last.status, statusUpdatedAt: daysAgoAt(last.daysAgo, now), createdAt: daysAgoAt(spec.history[0].daysAgo, now) }
        : { statusUpdatedAt: now },
    });

    const exclusion = result.exclusion.status.toUpperCase();
    const tier = fr?.tier === "TIER_1" ? 1 : fr?.tier === "TIER_2" ? 2 : null;
    if (exclusion !== spec.expect.exclusion || tier !== spec.expect.tier || Boolean(tb && result.trackB.status === "flagged") !== spec.expect.trackB) {
      summary.mismatches.push(`${spec.key}: got ${exclusion}/tier ${tier}, expected ${spec.expect.exclusion}/tier ${spec.expect.tier}`);
    }
    if (exclusion === "EXCLUDED") summary.excluded++;
    else if (exclusion === "NEEDS_HUMAN_REVIEW") summary.review++;
    else if (tier === 1) summary.tier1++;
    else if (tier === 2) summary.tier2++;
    else summary.notYet++;
    if (tb) summary.trackB++;

    const label = tier ? `Tier ${tier}, ${fr!.overdueDays} days overdue` : exclusion === "CLEAR" ? (tb ? "Track B" : "not yet eligible") : exclusion;
    log(`  ${spec.key.padEnd(28)} ${spec.name.padEnd(26)} ${label}`);
  }

  await prisma.auditLog.create({
    data: { actorUserId: null, action: `seed_sih_dataset: ${SIH_CASES.length} synthetic cases (${useLiveAi ? "live AI" : "pre-computed facts"})`, entity: "System" },
  });

  log(
    `\nSeeded ${SIH_CASES.length} cases — Tier 1: ${summary.tier1}, Tier 2: ${summary.tier2}, not yet eligible: ${summary.notYet}, needs review: ${summary.review}, excluded: ${summary.excluded}, Track B: ${summary.trackB}.`
  );
  return summary;
}
