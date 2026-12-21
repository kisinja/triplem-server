require("dotenv").config();

const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");

const DEVELOPMENT_HOST =
  "ep-ancient-pine-bajsn8va-pooler.c-8.eu-central-1.aws.neon.tech";

const DEVELOPMENT_DATABASE = "neondb";

const DAY_MS = 24 * 60 * 60 * 1000;

// --------------------------------------------------
// Safety checks
// --------------------------------------------------

function validateEnvironment() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Development seeding is prohibited in production.");
  }

  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error("DATABASE_URL is missing.");
  }

  const url = new URL(connectionString);

  if (
    url.hostname !== DEVELOPMENT_HOST ||
    url.pathname !== `/${DEVELOPMENT_DATABASE}`
  ) {
    throw new Error("Unsafe database connection. Seeding aborted.");
  }

  if (url.searchParams.get("sslmode") !== "verify-full") {
    throw new Error("Development database must use sslmode=verify-full.");
  }

  const password = process.env.DEV_SEED_PASSWORD;

  if (
    !password ||
    password.length < 12 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    throw new Error(
      "DEV_SEED_PASSWORD must be at least 12 characters " +
        "and no more than 72 UTF-8 bytes.",
    );
  }

  return {
    connectionString,
    password,
  };
}

// --------------------------------------------------
// Password hashing
// --------------------------------------------------

function loadBcrypt() {
  for (const packageName of ["bcryptjs", "bcrypt"]) {
    try {
      require.resolve(packageName);
      return require(packageName);
    } catch (error) {
      if (error.code !== "MODULE_NOT_FOUND") {
        throw error;
      }
    }
  }

  throw new Error("Neither bcrypt nor bcryptjs is available.");
}

// --------------------------------------------------
// Seed data
// --------------------------------------------------

async function main() {
  const { connectionString, password } = validateEnvironment();

  const bcrypt = loadBcrypt();

  const adapter = new PrismaPg({
    connectionString,
  });

  const prisma = new PrismaClient({ adapter });

  try {
    console.log("---------------------------------------");
    console.log("Triple M Movies — Development Seeder");
    console.log("---------------------------------------");
    console.log("Development database confirmed.");

    const now = new Date();

    const passwordHash = await bcrypt.hash(password, 12);

    const users = [
      {
        name: "Development Admin",
        email: "admin@triplem.test",
        role: "ADMIN",
        subscriptionExpiresAt: null,
      },
      {
        name: "Development Free User",
        email: "free@triplem.test",
        role: "USER",
        subscriptionExpiresAt: null,
      },
      {
        name: "Development Premium User",
        email: "premium@triplem.test",
        role: "USER",
        subscriptionExpiresAt: new Date(now.getTime() + 30 * DAY_MS),
      },
      {
        name: "Development Expired User",
        email: "expired@triplem.test",
        role: "USER",
        subscriptionExpiresAt: new Date(now.getTime() - 7 * DAY_MS),
      },
    ];

    const result = await prisma.$transaction(
      async (tx) => {
        const seededUsers = [];

        // Create or update development accounts.
        for (const user of users) {
          const seededUser = await tx.user.upsert({
            where: {
              email: user.email,
            },
            update: {
              name: user.name,
              role: user.role,
              passwordHash,
              subscriptionExpiresAt: user.subscriptionExpiresAt,
              passwordResetToken: null,
              passwordResetExpires: null,
            },
            create: {
              ...user,
              passwordHash,
            },
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
              subscriptionExpiresAt: true,
            },
          });

          seededUsers.push(seededUser);
        }

        const admin = seededUsers.find((user) => user.role === "ADMIN");

        // Seed the existing Android v0.8.0 release.
        const release = await tx.appRelease.upsert({
          where: {
            platform_version: {
              platform: "ANDROID",
              version: "0.8.0",
            },
          },

          // Preserve any changes made during release testing.
          update: {},

          create: {
            platform: "ANDROID",
            version: "0.8.0",
            buildNumber: 8,

            title: "Initial Android release",

            releaseNotes:
              "The first public Android release of Triple M Movies.",

            downloadUrl:
              "https://github.com/kisinja/triplem-releases/releases/download/v0.8.0/triple-m.apk",

            minimumVersion: "0.8.0",
            minimumBuildNumber: 8,

            forceUpdate: false,
            status: "PUBLISHED",

            publishedAt: now,

            createdById: admin.id,
          },

          select: {
            id: true,
            platform: true,
            version: true,
            buildNumber: true,
            status: true,
          },
        });

        return {
          users: seededUsers,
          release,
        };
      },
      {
        maxWait: 10000,
        timeout: 30000,
      },
    );

    console.log("\nDevelopment accounts:");
    console.table(
      result.users.map((user) => ({
        email: user.email,
        role: user.role,
        expiresAt:
          user.subscriptionExpiresAt?.toISOString() || "No subscription",
      })),
    );

    console.log("\nAndroid release:");
    console.table([result.release]);

    console.log("\nDevelopment seed completed successfully.");
    console.log("You can now use the development accounts.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("\nDevelopment seed failed:");
  console.error(error.message);

  process.exitCode = 1;
});
