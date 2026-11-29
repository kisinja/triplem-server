const crypto = require("node:crypto");

const prisma = require("../lib/prisma");
const { AppError } = require("../middleware/error-handler");

const MAX_ROOM_MEMBERS = 4;

const publicUserSelect = {
  id: true,
  name: true,
  avatarUrl: true,
};

const roomInclude = {
  host: {
    select: publicUserSelect,
  },

  members: {
    where: {
      leftAt: null,
      kickedAt: null,
    },

    include: {
      user: {
        select: publicUserSelect,
      },
    },

    orderBy: {
      joinedAt: "asc",
    },
  },
};

// Generate Room codes e.g url https://watchtriplem.co.ke/watch-party/a3f8c21d9b074e65f108c432
function generateRoomCode() {
  return crypto.randomBytes(12).toString("hex");
}

function normalizeRoomCode(value) {
  const code = String(value || "")
    .trim()
    .toLowerCase();

  if (!/^[a-f0-9]{24}$/.test(code)) {
    throw new AppError(400, "Invalid room code.");
  }

  return code;
}

async function findRoomByCode(roomCode, db = prisma) {
  const code = normalizeRoomCode(roomCode);

  const room = await db.watchRoom.findUnique({
    where: {
      roomCode: code,
    },

    include: roomInclude,
  });

  if (!room) {
    throw new AppError(404, "Watch party not found.");
  }

  return room;
}

function assertRoomActive(room) {
  if (room.status === "ENDED") {
    throw new AppError(410, "This watch party has ended.");
  }
}

async function requireRoomMember(roomId, userId, db = prisma) {
  const member = await db.watchRoomMember.findUnique({
    where: {
      roomId_userId: {
        roomId,
        userId,
      },
    },
  });

  if (!member || member.leftAt || member.kickedAt) {
    throw new AppError(403, "You are not a member of this watch party.");
  }

  return member;
}

// Check host's permissions
function assertRoomHost(room, userId) {
  if (room.hostId !== userId) {
    throw new AppError(403, "Only the host can perform this action.");
  }
}

// Database level room locking
async function lockRoom(db, roomCode) {
  const code = normalizeRoomCode(roomCode);

  const rows = await db.$queryRaw`
        SELECT "id"
        FROM "WatchRoom"
        WHERE "roomCode" = ${code}
        FOR UPDATE
    `;

  if (!rows.length) {
    throw new AppError(404, "Watch party not found.");
  }

  return findRoomByCode(code, db);
}

// EXPORTS
module.exports = {
  MAX_ROOM_MEMBERS,
  roomInclude,
  generateRoomCode,
  normalizeRoomCode,
  findRoomByCode,
  assertRoomActive,
  requireRoomMember,
  assertRoomHost,
  lockRoom,
  publicUserSelect
};
