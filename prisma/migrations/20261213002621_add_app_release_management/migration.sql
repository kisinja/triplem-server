-- CreateEnum
CREATE TYPE "AppPlatform" AS ENUM ('ANDROID', 'IOS');

-- CreateEnum
CREATE TYPE "AppReleaseStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- AlterEnum
ALTER TYPE "AuditTargetType" ADD VALUE 'appRelease';

-- CreateTable
CREATE TABLE "AppRelease" (
    "id" TEXT NOT NULL,
    "platform" "AppPlatform" NOT NULL DEFAULT 'ANDROID',
    "version" VARCHAR(32) NOT NULL,
    "buildNumber" INTEGER NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "releaseNotes" TEXT NOT NULL,
    "downloadUrl" TEXT NOT NULL,
    "fileSizeBytes" INTEGER,
    "minimumVersion" VARCHAR(32) NOT NULL,
    "minimumBuildNumber" INTEGER NOT NULL DEFAULT 1,
    "forceUpdate" BOOLEAN NOT NULL DEFAULT false,
    "status" "AppReleaseStatus" NOT NULL DEFAULT 'DRAFT',
    "downloadCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppRelease_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AppRelease_platform_status_buildNumber_idx" ON "AppRelease"("platform", "status", "buildNumber");

-- CreateIndex
CREATE INDEX "AppRelease_createdById_idx" ON "AppRelease"("createdById");

-- CreateIndex
CREATE INDEX "AppRelease_createdAt_idx" ON "AppRelease"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AppRelease_platform_version_key" ON "AppRelease"("platform", "version");

-- CreateIndex
CREATE UNIQUE INDEX "AppRelease_platform_buildNumber_key" ON "AppRelease"("platform", "buildNumber");

-- AddForeignKey
ALTER TABLE "AppRelease" ADD CONSTRAINT "AppRelease_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
