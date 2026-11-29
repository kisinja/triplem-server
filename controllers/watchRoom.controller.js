const prisma = require("../lib/prisma");

const { AppError } = require("../middleware/error-handler");
const { notifyRoomChanged } = require("../sockets/room.events");

const {
  MAX_ROOM_MEMBERS,
  roomInclude,
  generateRoomCode,
  findRoomByCode,
  assertRoomActive,
  requireRoomMember,
  assertRoomHost,
  lockRoom,
  publicUserSelect,
} = require("../services/watchRoom.service");

// Validate Room Creation data
function validateRoomData(body = {}) {
  const {
    name,
    type,
    tmdbId,
    title,
    poster,
    season,
    episode,
    maxMembers = 4,
    textChatEnabled = true,
    voiceChatEnabled = true,
  } = body;

  if (typeof name !== "string" || !name.trim() || name.length > 80) {
    throw new AppError(400, "Room name must contain 1 to 80 characters.");
  }

  if (!["movie", "tv"].includes(type)) {
    throw new AppError(400, "Invalid media type.");
  }

  const mediaId = Number(tmdbId);

  if (
    !/^\d+$/.test(String(tmdbId)) ||
    !Number.isInteger(mediaId) ||
    mediaId <= 0 ||
    mediaId > 2147483647
  ) {
    throw new AppError(400, "Invalid TMDB ID.");
  }

  if (typeof title !== "string" || !title.trim() || title.length > 500) {
    throw new AppError(400, "A valid movie or TV show title is required.");
  }

  if (poster != null && (typeof poster !== "string" || poster.length > 2048)) {
    throw new AppError(400, "Invalid poster.");
  }

  if (
    !Number.isInteger(maxMembers) ||
    maxMembers < 2 ||
    maxMembers > MAX_ROOM_MEMBERS
  ) {
    throw new AppError(400, "Room capacity must be between 2 and 4.");
  }

  if (
    typeof textChatEnabled !== "boolean" ||
    typeof voiceChatEnabled !== "boolean"
  ) {
    throw new AppError(400, "Invalid chat settings.");
  }

  let seasonNumber = null;
  let episodeNumber = null;

  if (type === "tv") {
    seasonNumber = season ?? 1;
    episodeNumber = episode ?? 1;

    if (
      !Number.isInteger(seasonNumber) ||
      seasonNumber < 0 ||
      seasonNumber > 100000
    ) {
      throw new AppError(400, "Invalid season number.");
    }

    if (
      !Number.isInteger(episodeNumber) ||
      episodeNumber < 1 ||
      episodeNumber > 100000
    ) {
      throw new AppError(400, "Invalid episode number.");
    }
  }

  return {
    name: name.trim(),
    type,
    tmdbId: mediaId,
    title: title.trim(),
    poster: poster ?? null,
    season: seasonNumber,
    episode: episodeNumber,
    maxMembers,
    textChatEnabled,
    voiceChatEnabled,
  };
}

// Room Creation
async function createRoom(req, res, next) {
  try {
    const userId = req.userId;

    const data = validateRoomData(req.body);

    let room;

    // Retry in the unlikely event of a code collision.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        room = await prisma.watchRoom.create({
          data: {
            ...data,
            roomCode: generateRoomCode(),
            hostId: userId,
            members: {
              create: {
                userId,
                role: "HOST",
              },
            },
          },
          include: roomInclude,
        });

        break;
      } catch (error) {
        if (error.code !== "P2002" || attempt === 2) {
          throw error;
        }
      }
    }

    return res.status(201).json({
      success: true,
      message: "Watch Party created successfully.",
      room,
    });
  } catch (err) {
    next(err);
  }
}

// Get the user's active rooms
async function getMyRooms(req, res, next) {
  try {
    const rooms = await prisma.watchRoom.findMany({
      where: {
        status: {
          not: "ENDED",
        },

        members: {
          some: {
            userId: req.userId,
            leftAt: null,
            kickedAt: null,
          },
        },
      },
      include: roomInclude,
      orderBy: {
        updatedAt: "desc",
      },
    });

    return res.json({
      success: true,
      rooms,
    });
  } catch (err) {
    next(err);
  }
}

// Get Room Details
async function getRoom(req, res, next) {
  try {
    const room = await findRoomByCode(req.params.code);

    const membership = await prisma.watchRoomMember.findUnique({
      where: {
        roomId_userId: {
          roomId: room.id,
          userId: req.userId,
        },
      },
    });

    const isMember = Boolean(
      membership && !membership.leftAt && !membership.kickedAt,
    );

    if (membership?.kickedAt) {
      throw new AppError(403, "You have been removed from this room.");
    }

    if (!isMember) {
      assertRoomActive(room);

      return res.json({
        success: true,
        isMember: false,

        room: {
          roomCode: room.roomCode,
          name: room.name,
          type: room.type,
          tmdbId: room.tmdbId,
          title: room.title,
          poster: room.poster,
          season: room.season,
          episode: room.episode,
          host: {
            name: room.host.name,
            avatarUrl: room.host.avatarUrl,
          },
          status: room.status,
          isLocked: room.isLocked,
          maxMembers: room.maxMembers,
          memberCount: room.members.length,
          textChatEnabled: room.textChatEnabled,
          voiceChatEnabled: room.voiceChatEnabled,
        },
      });
    }

    return res.json({
      success: true,
      isMember: true,
      isHost: room.hostId === req.userId,
      room,
    });
  } catch (error) {
    next(error);
  }
}

// Joining a Room
async function joinRoom(req, res, next) {
  try {
    const userId = req.userId;

    const room = await prisma.$transaction(async (tx) => {
      const currentRoom = await lockRoom(tx, req.params.code);

      assertRoomActive(currentRoom);

      const existingMember = await tx.watchRoomMember.findUnique({
        where: {
          roomId_userId: {
            roomId: currentRoom.id,
            userId,
          },
        },
      });

      // Removed participants cannot rejoin.
      if (existingMember?.kickedAt) {
        throw new AppError(403, "You have been removed from this room.");
      }

      // Already a member: return the existing room.
      if (existingMember && !existingMember.leftAt) {
        return currentRoom;
      }

      if (currentRoom.isLocked) {
        throw new AppError(403, "This watch party is locked.");
      }

      const memberCount = await tx.watchRoomMember.count({
        where: {
          roomId: currentRoom.id,
          leftAt: null,
          kickedAt: null,
        },
      });

      if (memberCount >= Math.min(currentRoom.maxMembers, MAX_ROOM_MEMBERS)) {
        throw new AppError(409, "This watch party is full.");
      }

      await tx.watchRoomMember.upsert({
        where: {
          roomId_userId: {
            roomId: currentRoom.id,
            userId,
          },
        },

        create: {
          roomId: currentRoom.id,
          userId,
          role: "GUEST",
        },

        update: {
          leftAt: null,
          joinedAt: new Date(),
          role: "GUEST",
        },
      });

      await tx.watchRoom.update({
        where: {
          id: currentRoom.id,
        },

        data: {
          updatedAt: new Date(),
        },
      });

      return findRoomByCode(currentRoom.roomCode, tx);
    });

    await notifyRoomChanged(room.id);

    return res.json({
      success: true,
      message: "Joined watch party successfully.",
      room,
    });
  } catch (error) {
    next(error);
  }
}

// Leaving a Room
async function leaveRoom(req, res, next) {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const room = await lockRoom(tx, req.params.code);

      assertRoomActive(room);

      const member = await requireRoomMember(room.id, req.userId, tx);

      const now = new Date();

      await tx.watchRoomMember.update({
        where: {
          id: member.id,
        },

        data: {
          leftAt: now,
          role: "GUEST",
        },
      });

      const remainingMembers = await tx.watchRoomMember.findMany({
        where: {
          roomId: room.id,
          leftAt: null,
          kickedAt: null,
        },

        orderBy: [{ joinedAt: "asc" }, { id: "asc" }],
      });

      // End the room if everyone has left.
      if (!remainingMembers.length) {
        await tx.watchRoom.update({
          where: {
            id: room.id,
          },

          data: {
            status: "ENDED",
            endedAt: now,
            isLocked: true,
          },
        });

        return {
          roomId: room.id,
          ended: true,
          newHostId: null,
        };
      }

      // Transfer ownership if the host leaves.
      if (room.hostId === req.userId) {
        const newHost = remainingMembers[0];

        await tx.watchRoomMember.update({
          where: {
            id: newHost.id,
          },

          data: {
            role: "HOST",
          },
        });

        await tx.watchRoom.update({
          where: {
            id: room.id,
          },

          data: {
            hostId: newHost.userId,
          },
        });

        return {
          roomId: room.id,
          ended: false,
          newHostId: newHost.userId,
        };
      }

      await tx.watchRoom.update({
        where: {
          id: room.id,
        },
        data: {
          updatedAt: now,
        },
      });

      return {
        roomId: room.id,
        ended: false,
        newHostId: null,
      };
    });

    const { roomId, ...response } = result;

    await notifyRoomChanged(roomId);

    return res.json({
      success: true,
      message: "You have left the watch party.",
      ...response,
    });
  } catch (error) {
    next(error);
  }
}

// Update Room Settings
async function updateRoom(req, res, next) {
  try {
    const body = req.body || {};

    const room = await prisma.$transaction(async (tx) => {
      const currentRoom = await lockRoom(tx, req.params.code);

      assertRoomActive(currentRoom);

      assertRoomHost(currentRoom, req.userId);

      await requireRoomMember(currentRoom.id, req.userId, tx);

      const data = {};

      if (body.name !== undefined) {
        if (
          typeof body.name !== "string" ||
          !body.name.trim() ||
          body.name.length > 80
        ) {
          throw new AppError(400, "Invalid room name.");
        }

        data.name = body.name.trim();
      }

      const booleanFields = ["isLocked", "textChatEnabled", "voiceChatEnabled"];

      for (const field of booleanFields) {
        if (body[field] !== undefined) {
          if (typeof body[field] !== "boolean") {
            throw new AppError(400, `${field} must be a boolean.`);
          }

          data[field] = body[field];
        }
      }

      if (body.maxMembers !== undefined) {
        const capacity = body.maxMembers;

        if (
          !Number.isInteger(capacity) ||
          capacity < 2 ||
          capacity > MAX_ROOM_MEMBERS
        ) {
          throw new AppError(400, "Room capacity must be between 2 and 4.");
        }

        const memberCount = await tx.watchRoomMember.count({
          where: {
            roomId: currentRoom.id,
            leftAt: null,
            kickedAt: null,
          },
        });

        if (capacity < memberCount) {
          throw new AppError(
            409,
            "Capacity cannot be lower than the current member count.",
          );
        }

        data.maxMembers = capacity;
      }

      if (!Object.keys(data).length) {
        throw new AppError(400, "No valid room settings provided.");
      }

      return tx.watchRoom.update({
        where: {
          id: currentRoom.id,
        },

        data,

        include: roomInclude,
      });
    });

    await notifyRoomChanged(room.id);

    return res.json({
      success: true,
      message: "Room settings updated.",
      room,
    });
  } catch (error) {
    next(error);
  }
}

// Removing a Participant
async function kickMember(req, res, next) {
  try {
    const targetUserId = req.params.userId;

    const room = await prisma.$transaction(async (tx) => {
      const currentRoom = await lockRoom(tx, req.params.code);

      assertRoomActive(currentRoom);

      assertRoomHost(currentRoom, req.userId);

      await requireRoomMember(currentRoom.id, req.userId, tx);

      if (targetUserId === currentRoom.hostId) {
        throw new AppError(400, "The host cannot remove themselves.");
      }

      const member = await requireRoomMember(currentRoom.id, targetUserId, tx);

      const now = new Date();

      await tx.watchRoomMember.update({
        where: {
          id: member.id,
        },

        data: {
          leftAt: now,
          kickedAt: now,
          role: "GUEST",
        },
      });

      await tx.watchRoom.update({
        where: {
          id: currentRoom.id,
        },
        data: {
          updatedAt: now,
        },
      });

      return findRoomByCode(currentRoom.roomCode, tx);
    });

    await notifyRoomChanged(room.id);

    return res.json({
      success: true,
      message: "Participant removed successfully.",
      room,
    });
  } catch (error) {
    next(error);
  }
}

// Ending a Watch Party
async function endRoom(req, res, next) {
  try {
    const roomId = await prisma.$transaction(async (tx) => {
      const room = await lockRoom(tx, req.params.code);

      assertRoomHost(room, req.userId);

      if (room.status === "ENDED") {
        return room.id;
      }

      await requireRoomMember(room.id, req.userId, tx);

      const now = new Date();

      await tx.watchRoom.update({
        where: {
          id: room.id,
        },
        data: {
          status: "ENDED",
          endedAt: now,
          isLocked: true,
        },
      });

      await tx.watchRoomMember.updateMany({
        where: {
          roomId: room.id,
          leftAt: null,
        },
        data: {
          leftAt: now,
        },
      });

      return room.id;
    });

    await notifyRoomChanged(roomId);

    return res.json({
      success: true,
      message: "Watch Party ended successfully.",
    });
  } catch (err) {
    next(err);
  }
}

// Retrieve Chat History
async function getRoomMessages(req, res, next) {
  try {
    const requestedLimit = Number(req.query.limit ?? 50);

    const limit = Number.isInteger(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 100)
      : 50;

    const messages = await prisma.$transaction(async (tx) => {
      const room = await lockRoom(tx, req.params.code);

      assertRoomActive(room);

      await requireRoomMember(room.id, req.userId, tx);

      return tx.watchRoomMessage.findMany({
        where: {
          roomId: room.id,
        },

        include: {
          user: {
            select: publicUserSelect,
          },
        },

        orderBy: [{ createdAt: "desc" }, { id: "desc" }],

        take: limit,
      });
    });

    return res.json({
      success: true,
      messages: messages.reverse(),
    });
  } catch (error) {
    next(error);
  }
}

// Controller Exports
module.exports = {
  createRoom,
  getMyRooms,
  getRoom,
  joinRoom,
  leaveRoom,
  updateRoom,
  kickMember,
  endRoom,
  getRoomMessages,
};
