-- DropIndex
DROP INDEX "WatchRoomMember_roomId_idx";

-- AlterTable
ALTER TABLE "WatchRoom" ADD COLUMN     "textChatEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "voiceChatEnabled" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "WatchRoomMember" ADD COLUMN     "kickedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "WatchRoom_hostId_status_idx" ON "WatchRoom"("hostId", "status");

-- CreateIndex
CREATE INDEX "WatchRoom_status_updatedAt_idx" ON "WatchRoom"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "WatchRoomMember_roomId_leftAt_idx" ON "WatchRoomMember"("roomId", "leftAt");

-- CreateIndex
CREATE INDEX "WatchRoomMember_userId_leftAt_idx" ON "WatchRoomMember"("userId", "leftAt");

-- AddForeignKey
ALTER TABLE "WatchRoom" ADD CONSTRAINT "WatchRoom_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchRoomMember" ADD CONSTRAINT "WatchRoomMember_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "WatchRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchRoomMember" ADD CONSTRAINT "WatchRoomMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchRoomMessage" ADD CONSTRAINT "WatchRoomMessage_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "WatchRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchRoomMessage" ADD CONSTRAINT "WatchRoomMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
