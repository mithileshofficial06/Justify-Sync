import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/lib/db";
import { encryptField, decryptField } from "@/lib/crypto";

/**
 * Every read/write of ExtractedFact.value and .sourceSentence goes through
 * here — centralized so encryption (v5 §5.5) can't be accidentally
 * skipped at one of the several call sites (extraction, manual override,
 * demo seeding) the way scattered raw db.extractedFact.* calls would risk.
 */

export interface FactToStore {
  caseId: string;
  fieldName: string;
  value: string;
  sourceSentence: string;
  confidence: number;
  method?: "AI_DOUBLE_PASS" | "PRECOMPUTED_FIXTURE" | "MANUAL_OVERRIDE" | "SYNTHETIC_ASSUMPTION" | "COURT_METADATA";
  reviewedById?: string;
}

export async function storeExtractedFacts(facts: FactToStore[], db: PrismaClient = defaultDb): Promise<void> {
  if (facts.length === 0) return;
  await db.extractedFact.createMany({
    data: facts.map((f) => ({
      caseId: f.caseId,
      fieldName: f.fieldName,
      value: encryptField(f.value),
      sourceSentence: encryptField(f.sourceSentence),
      confidence: f.confidence,
      method: f.method,
      reviewedById: f.reviewedById,
    })),
  });
}

export async function getExtractedFacts(caseId: string) {
  const facts = await defaultDb.extractedFact.findMany({ where: { caseId }, orderBy: { extractedAt: "desc" } });
  return facts.map((f) => ({ ...f, value: decryptField(f.value), sourceSentence: decryptField(f.sourceSentence) }));
}

export async function getLatestExtractedFact(caseId: string, fieldName: string, minConfidence = 0, db: PrismaClient = defaultDb) {
  const fact = await db.extractedFact.findFirst({
    where: { caseId, fieldName, confidence: { gte: minConfidence } },
    orderBy: { extractedAt: "desc" },
  });
  if (!fact) return null;
  return { ...fact, value: decryptField(fact.value), sourceSentence: decryptField(fact.sourceSentence) };
}
