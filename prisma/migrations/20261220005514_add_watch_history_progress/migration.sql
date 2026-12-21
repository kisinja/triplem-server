-- AlterTable
ALTER TABLE "WatchHistoryItem" ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "durationSeconds" INTEGER,
ADD COLUMN     "positionSeconds" INTEGER,
ADD COLUMN     "progressUpdatedAt" TIMESTAMP(3);
