const prisma = require("../lib/prisma");
const { AppError } = require("../middleware/error-handler");

const {
  compareVersions,
  parsePlatform,
  parseQueryInteger,
  parseVersion,
  validateDownloadUrl,
  validateReleaseInput,
  toPublicRelease,
  getUpdateDecision,
} = require("../services/app-release.service");

const RELEASE_STATUSES = ["DRAFT", "PUBLISHED", "ARCHIVED"];

// ==========================================
// HELPERS
// ==========================================

async function findRelease(db, id) {
  const release = await db.appRelease.findUnique({
    where: { id },
  });

  if (!release) {
    throw new AppError(404, "Application release was not found.");
  }

  return release;
}

async function findLatestRelease(db, platform) {
  return db.appRelease.findFirst({
    where: {
      platform,
      status: "PUBLISHED",
    },

    orderBy: {
      buildNumber: "desc",
    },
  });
}

async function writeReleaseAudit(tx, req, action, release) {
  await tx.auditLog.create({
    data: {
      adminId: req.userId,
      action,
      targetType: "appRelease",
      targetId: release.id,

      details: {
        platform: release.platform,
        version: release.version,
        buildNumber: release.buildNumber,
        status: release.status,
        forceUpdate: release.forceUpdate,
        minimumVersion: release.minimumVersion,
        minimumBuildNumber: release.minimumBuildNumber,
      },
    },
  });
}

// Serialize competing release modifications.
// PostgreSQL may reject conflicting transactions,
// so retry them a limited number of times.

async function releaseTransaction(handler) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(handler, {
        isolationLevel: "Serializable",
      });
    } catch (error) {
      if (error.code !== "P2034") {
        throw error;
      }

      if (attempt === 2) {
        throw new AppError(
          409,
          "Another release operation is in progress. Please try again.",
        );
      }
    }
  }
}

// ==========================================
// PUBLIC: LATEST RELEASE
// ==========================================

async function getLatestRelease(req, res) {
  const platform = parsePlatform(req.query.platform ?? "ANDROID");

  const release = await findLatestRelease(prisma, platform);

  res.set("Cache-Control", "no-store");

  return res.json({
    success: true,
    release: toPublicRelease(release),
  });
}

// ==========================================
// PUBLIC: CHECK FOR UPDATES
// ==========================================

async function checkForUpdates(req, res) {
  const platform = parsePlatform(req.query.platform ?? "ANDROID");

  const installedVersion = parseVersion(req.query.version, "Installed version");

  const installedBuildNumber = parseQueryInteger(
    req.query.buildNumber,
    "Installed build number",
  );

  const release = await findLatestRelease(prisma, platform);

  const decision = getUpdateDecision(
    release,
    installedVersion,
    installedBuildNumber,
  );

  res.set("Cache-Control", "no-store");

  return res.json({
    success: true,

    installedVersion,
    installedBuildNumber,

    ...decision,
  });
}

// ==========================================
// PUBLIC: DOWNLOAD APK
// ==========================================

async function downloadRelease(req, res) {
  const release = await prisma.appRelease.findFirst({
    where: {
      id: req.params.id,
      status: "PUBLISHED",
    },
  });

  if (!release) {
    throw new AppError(404, "This application release is not available.");
  }

  // Validate again before redirecting.
  const downloadUrl = validateDownloadUrl(
    release.downloadUrl,
    release.version,
    release.platform,
  );

  const result = await prisma.appRelease.updateMany({
    where: {
      id: release.id,
      status: "PUBLISHED",
      downloadCount: {
        lt: 2147483647,
      },
    },

    data: {
      downloadCount: {
        increment: 1,
      },
    },
  });

  if (result.count === 0) {
    const current = await prisma.appRelease.findUnique({
      where: {
        id: release.id,
      },
    });

    if (!current || current.status !== "PUBLISHED") {
      throw new AppError(
        404,
        "This application release is no longer available.",
      );
    }
  }

  res.set("Cache-Control", "no-store");

  return res.redirect(302, downloadUrl);
}

// ==========================================
// ADMIN: LIST RELEASES
// ==========================================

async function listReleases(req, res) {
  const platform = parsePlatform(req.query.platform ?? "ANDROID");

  const page = parseQueryInteger(req.query.page ?? "1", "Page");

  const limit = Math.min(
    parseQueryInteger(req.query.limit ?? "20", "Limit"),
    100,
  );

  if (page > 1000000) {
    throw new AppError(400, "Page is out of range.");
  }

  const where = { platform };

  if (req.query.status !== undefined) {
    if (!RELEASE_STATUSES.includes(req.query.status)) {
      throw new AppError(400, "Invalid release status.");
    }

    where.status = req.query.status;
  }

  const [releases, total, latestRelease, publishedCount] = await Promise.all([
    prisma.appRelease.findMany({
      where,

      orderBy: {
        buildNumber: "desc",
      },

      skip: (page - 1) * limit,
      take: limit,

      include: {
        createdBy: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    }),

    prisma.appRelease.count({
      where,
    }),

    findLatestRelease(prisma, platform),

    prisma.appRelease.count({
      where: {
        platform,
        status: "PUBLISHED",
      },
    }),
  ]);

  return res.json({
    success: true,

    releases,

    summary: {
      latestRelease,
      publishedCount,
    },

    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
}

// ==========================================
// ADMIN: GET RELEASE DETAILS
// ==========================================

async function getRelease(req, res) {
  const release = await prisma.appRelease.findUnique({
    where: {
      id: req.params.id,
    },

    include: {
      createdBy: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  if (!release) {
    throw new AppError(404, "Application release was not found.");
  }

  return res.json({
    success: true,
    release,
  });
}

// ==========================================
// ADMIN: CREATE DRAFT
// ==========================================

async function createRelease(req, res) {
  const input = validateReleaseInput(req.body);

  const release = await releaseTransaction(async (tx) => {
    const created = await tx.appRelease.create({
      data: {
        ...input,
        status: "DRAFT",
        createdById: req.userId,
      },
    });

    await writeReleaseAudit(tx, req, "APP_RELEASE_CREATED", created);

    return created;
  });

  return res.status(201).json({
    success: true,
    message: "Application release draft created.",
    release,
  });
}

// ==========================================
// ADMIN: UPDATE RELEASE
// ==========================================

async function updateRelease(req, res) {
  const release = await releaseTransaction(async (tx) => {
    const existing = await findRelease(tx, req.params.id);

    if (existing.status === "ARCHIVED") {
      throw new AppError(409, "Archived releases cannot be edited.");
    }

    const input = validateReleaseInput(req.body, existing);

    // A published APK's identity must remain
    // unchanged. Upload new binaries as new releases.

    if (existing.status === "PUBLISHED") {
      const immutableFields = [
        "platform",
        "version",
        "buildNumber",
        "downloadUrl",
        "fileSizeBytes",
      ];

      const changedField = immutableFields.find(
        (field) => input[field] !== existing[field],
      );

      if (changedField) {
        throw new AppError(
          409,
          `${changedField} cannot be changed after publication.`,
        );
      }
    }

    const updated = await tx.appRelease.update({
      where: {
        id: existing.id,
      },

      data: input,
    });

    await writeReleaseAudit(tx, req, "APP_RELEASE_UPDATED", updated);

    return updated;
  });

  return res.json({
    success: true,
    message: "Application release updated.",
    release,
  });
}

// ==========================================
// ADMIN: PUBLISH RELEASE
// ==========================================

async function publishRelease(req, res) {
  const release = await releaseTransaction(async (tx) => {
    const existing = await findRelease(tx, req.params.id);

    if (existing.status !== "DRAFT") {
      throw new AppError(409, "Only draft releases can be published.");
    }

    validateReleaseInput({}, existing);

    // Include previously archived releases so
    // Android build numbers are never reused.

    const previous = await tx.appRelease.findFirst({
      where: {
        platform: existing.platform,

        publishedAt: {
          not: null,
        },
      },

      orderBy: {
        buildNumber: "desc",
      },
    });

    if (previous) {
      if (existing.buildNumber <= previous.buildNumber) {
        throw new AppError(
          409,
          "Build number must exceed every previously published build.",
        );
      }

      if (compareVersions(existing.version, previous.version) <= 0) {
        throw new AppError(
          409,
          "Release version must exceed the previously published version.",
        );
      }
    }

    const published = await tx.appRelease.update({
      where: {
        id: existing.id,
      },

      data: {
        status: "PUBLISHED",
        publishedAt: new Date(),
      },
    });

    await writeReleaseAudit(tx, req, "APP_RELEASE_PUBLISHED", published);

    return published;
  });

  return res.json({
    success: true,
    message: "Application release published.",
    release,
  });
}

// ==========================================
// ADMIN: ARCHIVE RELEASE
// ==========================================

async function archiveRelease(req, res) {
  const release = await releaseTransaction(async (tx) => {
    const existing = await findRelease(tx, req.params.id);

    if (existing.status !== "PUBLISHED") {
      throw new AppError(409, "Only published releases can be archived.");
    }

    const latest = await findLatestRelease(tx, existing.platform);

    // Prevent accidentally removing the current
    // downloadable version or offering a downgrade.

    if (latest?.id === existing.id) {
      throw new AppError(
        409,
        "The latest release cannot be archived. Publish a replacement first.",
      );
    }

    const archived = await tx.appRelease.update({
      where: {
        id: existing.id,
      },

      data: {
        status: "ARCHIVED",
        archivedAt: new Date(),
        forceUpdate: false,
      },
    });

    await writeReleaseAudit(tx, req, "APP_RELEASE_ARCHIVED", archived);

    return archived;
  });

  return res.json({
    success: true,
    message: "Application release archived.",
    release,
  });
}

// ==========================================
// ADMIN: DELETE DRAFT
// ==========================================

async function deleteRelease(req, res) {
  await releaseTransaction(async (tx) => {
    const existing = await findRelease(tx, req.params.id);

    if (existing.status !== "DRAFT") {
      throw new AppError(409, "Only unpublished drafts can be deleted.");
    }

    await writeReleaseAudit(tx, req, "APP_RELEASE_DELETED", existing);

    await tx.appRelease.delete({
      where: {
        id: existing.id,
      },
    });
  });

  return res.json({
    success: true,
    message: "Application release draft deleted.",
  });
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
  getLatestRelease,
  checkForUpdates,
  downloadRelease,

  listReleases,
  getRelease,
  createRelease,
  updateRelease,
  publishRelease,
  archiveRelease,
  deleteRelease,
};
