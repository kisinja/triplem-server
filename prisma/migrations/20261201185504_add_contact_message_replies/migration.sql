-- CreateEnum
CREATE TYPE "ContactReplyStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'UNKNOWN');

-- CreateTable
CREATE TABLE "ContactMessageReply" (
    "id" TEXT NOT NULL,
    "contactMessageId" TEXT NOT NULL,
    "adminId" TEXT,
    "subject" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "providerMessageId" TEXT,
    "status" "ContactReplyStatus" NOT NULL DEFAULT 'PENDING',
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "ContactMessageReply_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContactMessageReply_contactMessageId_createdAt_idx" ON "ContactMessageReply"("contactMessageId", "createdAt");

-- CreateIndex
CREATE INDEX "ContactMessageReply_adminId_idx" ON "ContactMessageReply"("adminId");

-- CreateIndex
CREATE INDEX "ContactMessageReply_status_idx" ON "ContactMessageReply"("status");

-- AddForeignKey
ALTER TABLE "ContactMessageReply" ADD CONSTRAINT "ContactMessageReply_contactMessageId_fkey" FOREIGN KEY ("contactMessageId") REFERENCES "ContactMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactMessageReply" ADD CONSTRAINT "ContactMessageReply_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
