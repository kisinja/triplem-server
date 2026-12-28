const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

// ==============================================
// TEST DATABASE SAFETY
// ==============================================

const connectionString = process.env.RELEASE_TEST_DATABASE_URL;

if (!connectionString) {
  throw new Error("RELEASE_TEST_DATABASE_URL must be configured.");
}

const databaseUrl = new URL(connectionString);

if (
  !["postgresql:", "postgres:"].includes(databaseUrl.protocol) ||
  databaseUrl.hostname !== "127.0.0.1" ||
  databaseUrl.port !== "55432" ||
  databaseUrl.pathname !== "/triplem_payment_test"
) {
  throw new Error(
    "Refusing to run outside the dedicated PostgreSQL test database.",
  );
}

// Override the default database before importing Prisma.

process.env.DATABASE_URL = connectionString;

process.env.APP_RELEASE_GITHUB_REPOSITORY = "example/triplem-releases";

const prisma = require("../lib/prisma");

const controller = require("../controllers/app-release.controller");

// ==============================================
// CONTROLLER RESPONSE MOCK
// ==============================================

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    redirectUrl: null,

    status(code) {
      this.statusCode = code;
      return this;
    },

    json(body) {
      this.body = body;
      return this;
    },

    set(name, value) {
      this.headers[name] = value;
      return this;
    },

    redirect(code, url) {
      this.statusCode = code;
      this.redirectUrl = url;
      return this;
    },
  };
}

async function invoke(handler, request = {}) {
  const response = createResponse();

  await handler(
    {
      body: {},
      query: {},
      params: {},
      ...request,
    },
    response,
  );

  return response;
}

// ==============================================
// RELEASE FIXTURES
// ==============================================

function makeRelease(platform, version, buildNumber) {
  const isTV = platform === "ANDROID_TV";

  const tag = isTV ? `tv-v${version}` : `v${version}`;

  const filename = isTV ? "triple-m-tv.apk" : "triple-m.apk";

  return {
    platform,
    version,
    buildNumber,

    title: isTV ? `Triple M TV ${version}` : `Triple M ${version}`,

    releaseNotes: "Automated integration test release.",

    downloadUrl:
      `https://github.com/example/triplem-releases` +
      `/releases/download/${tag}/${filename}`,

    minimumVersion: "0.8.0",
    minimumBuildNumber: 1,
    forceUpdate: false,
  };
}

async function createRelease(adminId, input) {
  const response = await invoke(controller.createRelease, {
    userId: adminId,
    body: input,
  });

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.success, true);

  return response.body.release;
}

async function publishRelease(adminId, releaseId) {
  const response = await invoke(controller.publishRelease, {
    userId: adminId,
    params: {
      id: releaseId,
    },
  });

  assert.equal(response.body.success, true);

  return response.body.release;
}

// ==============================================
// POSTGRESQL INTEGRATION TESTS
// ==============================================

test("Android mobile and TV release isolation", async (t) => {
  let adminId;

  try {
    // ==========================================
    // VERIFY ACTUAL DATABASE
    // ==========================================

    const [database] = await prisma.$queryRaw`
        SELECT current_database() AS name
      `;

    assert.equal(database.name, "triplem_payment_test");

    // Avoid interference with unrelated release fixtures.

    assert.equal(
      await prisma.appRelease.count(),
      0,
      "The test database must contain no existing application releases.",
    );

    const admin = await prisma.user.create({
      data: {
        email: `release-test-${randomUUID()}@triplem.test`,
        name: "Release Integration Test Admin",
        role: "ADMIN",
      },
    });

    adminId = admin.id;

    let mobileRelease;
    let tvRelease;
    let nextTVRelease;

    // ==========================================
    // PUBLISH MOBILE
    // ==========================================

    await t.test("publishes the mobile release", async () => {
      const draft = await createRelease(
        adminId,
        makeRelease("ANDROID", "0.9.0", 9),
      );

      mobileRelease = await publishRelease(adminId, draft.id);

      assert.equal(mobileRelease.platform, "ANDROID");

      assert.equal(mobileRelease.status, "PUBLISHED");
    });

    // ==========================================
    // NO TV FALLBACK
    // ==========================================

    await t.test("does not return mobile when TV has no release", async () => {
      const response = await invoke(controller.getLatestRelease, {
        query: {
          platform: "ANDROID_TV",
        },
      });

      assert.equal(response.body.release, null);
    });

    // ==========================================
    // PUBLISH TV
    // ==========================================

    await t.test(
      "publishes TV with independent version and build",
      async () => {
        const draft = await createRelease(
          adminId,
          makeRelease("ANDROID_TV", "1.0.0", 2),
        );

        tvRelease = await publishRelease(adminId, draft.id);

        assert.equal(tvRelease.platform, "ANDROID_TV");

        assert.equal(tvRelease.buildNumber, 2);
        assert.equal(tvRelease.status, "PUBLISHED");
      },
    );

    // ==========================================
    // LEGACY MOBILE COMPATIBILITY
    // ==========================================

    await t.test("default latest endpoint still returns mobile", async () => {
      const response = await invoke(controller.getLatestRelease);

      assert.equal(response.body.release.id, mobileRelease.id);

      assert.equal(response.body.release.platform, "ANDROID");
    });

    // ==========================================
    // TV LATEST RELEASE
    // ==========================================

    await t.test("explicit TV lookup returns the TV release", async () => {
      const response = await invoke(controller.getLatestRelease, {
        query: {
          platform: "ANDROID_TV",
        },
      });

      assert.equal(response.body.release.id, tvRelease.id);
    });

    // ==========================================
    // MOBILE UPDATE CHECK
    // ==========================================

    await t.test(
      "older mobile installation receives mobile update",
      async () => {
        const response = await invoke(controller.checkForUpdates, {
          query: {
            version: "0.8.0",
            buildNumber: "8",
          },
        });

        assert.equal(response.body.updateAvailable, true);

        assert.equal(response.body.latestRelease.id, mobileRelease.id);
      },
    );

    // ==========================================
    // TV UPDATE CHECK
    // ==========================================

    await t.test("older TV installation receives TV update", async () => {
      const response = await invoke(controller.checkForUpdates, {
        query: {
          platform: "ANDROID_TV",
          version: "0.9.0",
          buildNumber: "1",
        },
      });

      assert.equal(response.body.updateAvailable, true);

      assert.equal(response.body.latestRelease.id, tvRelease.id);
    });

    // ==========================================
    // CURRENT TV VERSION
    // ==========================================

    await t.test("current TV installation receives no update", async () => {
      const response = await invoke(controller.checkForUpdates, {
        query: {
          platform: "ANDROID_TV",
          version: "1.0.0",
          buildNumber: "2",
        },
      });

      assert.equal(response.body.status, "UP_TO_DATE");

      assert.equal(response.body.updateAvailable, false);
    });

    // ==========================================
    // ADMIN RELEASE FILTERING
    // ==========================================

    await t.test("admin mobile history excludes TV releases", async () => {
      const response = await invoke(controller.listReleases, {
        query: {
          platform: "ANDROID",
        },
      });

      assert.equal(response.body.releases.length, 1);

      assert.equal(response.body.releases[0].id, mobileRelease.id);
    });

    await t.test("admin TV history excludes mobile releases", async () => {
      const response = await invoke(controller.listReleases, {
        query: {
          platform: "ANDROID_TV",
        },
      });

      assert.equal(response.body.releases.length, 1);

      assert.equal(response.body.releases[0].id, tvRelease.id);
    });

    // ==========================================
    // DOWNLOAD VALIDATION
    // ==========================================

    await t.test("mobile download redirects to mobile APK", async () => {
      const response = await invoke(controller.downloadRelease, {
        params: {
          id: mobileRelease.id,
        },
      });

      assert.equal(response.statusCode, 302);

      assert.equal(response.redirectUrl, mobileRelease.downloadUrl);
    });

    await t.test("TV download redirects to TV APK", async () => {
      const response = await invoke(controller.downloadRelease, {
        params: {
          id: tvRelease.id,
        },
      });

      assert.equal(response.statusCode, 302);

      assert.equal(response.redirectUrl, tvRelease.downloadUrl);
    });

    // ==========================================
    // PREVENT ARCHIVING CURRENT TV RELEASE
    // ==========================================

    await t.test("cannot archive the latest TV release", async () => {
      await assert.rejects(
        () =>
          invoke(controller.archiveRelease, {
            userId: adminId,
            params: {
              id: tvRelease.id,
            },
          }),
        {
          statusCode: 409,
        },
      );
    });

    // ==========================================
    // PUBLISH TV REPLACEMENT
    // ==========================================

    await t.test("publishing a TV replacement preserves mobile", async () => {
      const draft = await createRelease(
        adminId,
        makeRelease("ANDROID_TV", "1.1.0", 3),
      );

      nextTVRelease = await publishRelease(adminId, draft.id);

      const response = await invoke(controller.getLatestRelease);

      assert.equal(response.body.release.id, mobileRelease.id);

      const tvResponse = await invoke(controller.getLatestRelease, {
        query: {
          platform: "ANDROID_TV",
        },
      });

      assert.equal(tvResponse.body.release.id, nextTVRelease.id);
    });

    // ==========================================
    // ARCHIVE OLD TV RELEASE
    // ==========================================

    await t.test("archiving old TV release preserves mobile", async () => {
      await invoke(controller.archiveRelease, {
        userId: adminId,
        params: {
          id: tvRelease.id,
        },
      });

      const archived = await prisma.appRelease.findUnique({
        where: {
          id: tvRelease.id,
        },
      });

      assert.equal(archived.status, "ARCHIVED");

      const mobile = await prisma.appRelease.findUnique({
        where: {
          id: mobileRelease.id,
        },
      });

      assert.equal(mobile.status, "PUBLISHED");
    });

    // ==========================================
    // ARCHIVED DOWNLOAD PROTECTION
    // ==========================================

    await t.test("archived TV release cannot be downloaded", async () => {
      await assert.rejects(
        () =>
          invoke(controller.downloadRelease, {
            params: {
              id: tvRelease.id,
            },
          }),
        {
          statusCode: 404,
        },
      );
    });
  } finally {
    try {
      if (adminId) {
        // Delete only records belonging to this test.

        await prisma.auditLog.deleteMany({
          where: {
            adminId,
          },
        });

        await prisma.appRelease.deleteMany({
          where: {
            createdById: adminId,
          },
        });

        await prisma.user.deleteMany({
          where: {
            id: adminId,
          },
        });
      }
    } finally {
      await prisma.$disconnect();
    }
  }
});
