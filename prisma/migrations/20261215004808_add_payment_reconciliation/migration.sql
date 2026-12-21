-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "lastProviderCheckAt" TIMESTAMP(3),
ADD COLUMN     "nextProviderCheckAt" TIMESTAMP(3),
ADD COLUMN     "providerCheckCount" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "Payment_provider_status_nextProviderCheckAt_idx" ON "Payment"("provider", "status", "nextProviderCheckAt");
