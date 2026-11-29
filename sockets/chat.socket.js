const prisma = require("../lib/prisma");

const { AppError } = require("../middleware/error-handler");

const {
  lockRoom,
  assertRoomActive,
  requireRoomMember,
  publicUserSelect,
} = require("../services/watchRoom.service");

const { roomChannel, withRoomQueue } = require("./room.events");

const { registerEvent } = require("./room.socket");

const MAX_MESSAGE_LENGTH = 1000;

const MESSAGE_LIMIT = 8;
const MESSAGE_WINDOW = 10000;

const TYPING_LIMIT = 12;
const TYPING_WINDOW = 10000;

const rateLimits = new Map();

// Remove expired rate limit entries.
const cleanupTimer = setInterval(() => {
  const now = Date.now();

  for (const [key, entry] of rateLimits) {
    if (entry.expiresAt <= now) {
      rateLimits.delete(key);
    }
  }
}, 60000);

cleanupTimer.unref();

function checkRateLimit(key, limit, windowMs) {
  const now = Date.now();

  let entry = rateLimits.get(key);

  if (!entry || entry.expiresAt <= now) {
    entry = {
      count: 0,
      expiresAt: now + windowMs,
    };

    rateLimits.set(key, entry);
  }

  if (entry.count >= limit) {
    throw new AppError(
      429,
      "You're sending requests too quickly. Please wait.",
    );
  }

  entry.count++;
}

function validateMessage(value) {
  if (typeof value !== "string") {
    throw new AppError(400, "Message must be a string.");
  }

  const message = value.trim();

  if (!message) {
    throw new AppError(400, "Message cannot be empty.");
  }

  if (message.length > MAX_MESSAGE_LENGTH) {
    throw new AppError(
      400,
      `Messages cannot exceed ${MAX_MESSAGE_LENGTH} characters.`,
    );
  }

  return message;
}

function assertSocketRoom(socket, roomId) {
  if (
    !socket.connected ||
    socket.data.roomId !== roomId ||
    !socket.rooms.has(roomChannel(roomId))
  ) {
    throw new AppError(403, "Your room connection is no longer active.");
  }

  if (socket.data.tokenExpiresAt && Date.now() >= socket.data.tokenExpiresAt) {
    throw new AppError(401, "Your session has expired.");
  }
}

async function withAuthorizedChat(socket, operation) {
  const roomId = socket.data.roomId;
  const roomCode = socket.data.roomCode;

  if (!roomId || !roomCode) {
    throw new AppError(403, "Join a watch party before using chat.");
  }

  return withRoomQueue(roomId, async () => {
    assertSocketRoom(socket, roomId);

    return prisma.$transaction(async (tx) => {
      // Uses the same database lock as join, leave,
      // kick, end and room settings operations.
      const room = await lockRoom(tx, roomCode);

      assertRoomActive(room);

      assertSocketRoom(socket, roomId);

      if (room.id !== roomId) {
        throw new AppError(403, "Invalid room connection.");
      }

      await requireRoomMember(room.id, socket.data.userId, tx);

      if (!room.textChatEnabled) {
        throw new AppError(403, "Text chat has been disabled by the host.");
      }

      return operation(tx, room);
    });
  });
}

function emitToAuthorizedMembers(
  io,
  room,
  event,
  payload,
  excludeUserId = null,
) {
  const allowedUsers = new Set(room.members.map((member) => member.userId));

  const channel = roomChannel(room.id);

  const socketIds = io.sockets.adapter.rooms.get(channel);

  if (!socketIds) return;

  for (const socketId of socketIds) {
    const participant = io.sockets.sockets.get(socketId);

    if (!participant?.connected) continue;

    const userId = participant.data.userId;

    if (!allowedUsers.has(userId)) continue;

    if (participant.data.roomId !== room.id) continue;

    if (excludeUserId === userId) continue;

    if (
      participant.data.tokenExpiresAt &&
      Date.now() >= participant.data.tokenExpiresAt
    ) {
      continue;
    }

    participant.emit(event, payload);
  }
}

async function deliverSavedMessage(io, roomCode, message) {
  return withRoomQueue(message.roomId, async () => {
    return prisma.$transaction(async (tx) => {
      const room = await lockRoom(tx, roomCode);

      if (room.status === "ENDED" || !room.textChatEnabled) {
        return;
      }

      // Deliver while the room membership lock is held.
      // A concurrent kick or leave must wait.
      emitToAuthorizedMembers(io, room, "chat:message", message);
    });
  });
}

function registerChatHandlers(io, socket) {
  // SEND MESSAGE
  registerEvent(socket, "chat:send", async (data) => {
    const message = validateMessage(data?.message);

    checkRateLimit(
      `message:${socket.data.userId}`,
      MESSAGE_LIMIT,
      MESSAGE_WINDOW,
    );

    const roomCode = socket.data.roomCode;

    const savedMessage = await withAuthorizedChat(socket, async (tx, room) => {
      return tx.watchRoomMessage.create({
        data: {
          roomId: room.id,
          userId: socket.data.userId,
          message,
        },

        include: {
          user: {
            select: publicUserSelect,
          },
        },
      });
    });

    // The database transaction has committed.
    // Broadcast only after the message is persisted.
    try {
      await deliverSavedMessage(io, roomCode, savedMessage);
    } catch (error) {
      // The message is already saved.
      // History retrieval can recover it.
      console.error("Chat message delivery failed:", error.message);
    }

    return {
      message: savedMessage,
    };
  });

  // TYPING INDICATOR
  registerEvent(socket, "chat:typing", async (data) => {
    if (typeof data?.typing !== "boolean") {
      throw new AppError(400, "Typing status must be a boolean.");
    }

    checkRateLimit(`typing:${socket.data.userId}`, TYPING_LIMIT, TYPING_WINDOW);

    await withAuthorizedChat(socket, async (tx, room) => {
      const member = room.members.find(
        (member) => member.userId === socket.data.userId,
      );

      if (!member) {
        throw new AppError(403, "Room membership is unavailable.");
      }

      emitToAuthorizedMembers(
        io,
        room,
        "chat:typing",
        {
          roomId: room.id,
          userId: socket.data.userId,
          user: member.user,
          typing: data.typing,
        },
        socket.data.userId,
      );
    });

    return {
      typing: data.typing,
    };
  });
}

module.exports = {
  registerChatHandlers,
};
