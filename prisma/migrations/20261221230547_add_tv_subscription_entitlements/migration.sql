-- CreateEnum
CREATE TYPE "SubscriptionProduct" AS ENUM ('STANDARD', 'TV');

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "product" "SubscriptionProduct" NOT NULL DEFAULT 'STANDARD';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "tvSubscriptionExpiresAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Payment_product_status_idx" ON "Payment"("product", "status");

-- CreateIndex
CREATE INDEX "User_tvSubscriptionExpiresAt_idx" ON "User"("tvSubscriptionExpiresAt");
