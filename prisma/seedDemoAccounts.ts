/**
 * SIH build Module 1: three permanently ACTIVE demo accounts, one per role,
 * so a judge can reach a populated dashboard without contacting the team.
 * Idempotent — re-running resets their passwords, status and lockout state.
 *
 * Usage: npm run db:seed-demo-accounts
 */
import { PrismaClient } from "@prisma/client";
import { seedDemoAccounts } from "./seeders";

const prisma = new PrismaClient();

async function main() {
  await seedDemoAccounts(prisma);
  console.log("\nDemo accounts ready. Set DEMO_MODE=\"true\" for OTP auto-fill and the landing-page panel.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
