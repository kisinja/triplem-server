-- CreateEnum
CREATE TYPE "WatchRoomStatus" AS ENUM ('WAITING', 'WATCHING', 'ENDED');

-- CreateEnum
CREATE TYPE "WatchRoomRole" AS ENUM ('HOST', 'GUEST');

-- CreateTable
CREATE TABLE "WatchRoom" (
    "id" TEXT NOT NULL,
    "roomCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "type" "TitleType" NOT NULL,
    "tmdbId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "poster" TEXT,
    "season" INTEGER,
    "episode" INTEGER,
    "maxMembers" INTEGER NOT NULL DEFAULT 4,
    "isLocked" BOOLEAN NOT NULL DEFAULT false,
    "status" "WatchRoomStatus" NOT NULL DEFAULT 'WAITING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "WatchRoom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WatchRoomMember" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "WatchRoomRole" NOT NULL DEFAULT 'GUEST',
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMP(3),

    CONSTRAINT "WatchRoomMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WatchRoomMessage" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WatchRoomMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WatchRoom_roomCode_key" ON "WatchRoom"("roomCode");

-- CreateIndex
CREATE INDEX "WatchRoomMember_roomId_idx" ON "WatchRoomMember"("roomId");

-- CreateIndex
CREATE UNIQUE INDEX "WatchRoomMember_roomId_userId_key" ON "WatchRoomMember"("roomId", "userId");

-- CreateIndex
CREATE INDEX "WatchRoomMessage_roomId_createdAt_idx" ON "WatchRoomMessage"("roomId", "createdAt");
