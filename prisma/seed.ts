import { PrismaClient } from "@prisma/client";
import { seedKnowledgeBase } from "./seeders";

const prisma = new PrismaClient();

seedKnowledgeBase(prisma)
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
