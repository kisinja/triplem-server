-- CreateEnum
CREATE TYPE "AdminEmailStatus" AS ENUM ('PENDING', 'SENT', 'UNKNOWN');

-- CreateTable
CREATE TABLE "AdminUserEmail" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "adminId" TEXT,
    "sender" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" "AdminEmailStatus" NOT NULL DEFAULT 'PENDING',
    "providerMessageId" TEXT,
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "AdminUserEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdminUserEmail_userId_createdAt_idx" ON "AdminUserEmail"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AdminUserEmail_adminId_createdAt_idx" ON "AdminUserEmail"("adminId", "createdAt");

-- CreateIndex
CREATE INDEX "AdminUserEmail_status_createdAt_idx" ON "AdminUserEmail"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "AdminUserEmail" ADD CONSTRAINT "AdminUserEmail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminUserEmail" ADD CONSTRAINT "AdminUserEmail_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
