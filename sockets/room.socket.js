const { AppError } = require("../middleware/error-handler");

const {
  findRoomByCode,
  assertRoomActive,
  requireRoomMember,
} = require("../services/watchRoom.service");

const { addPresence, removePresence, setReady } = require("./presence");

const {
  roomChannel,
  broadcastRoomState,
  withRoomQueue,
} = require("./room.events");

const { removeSocketVoice } = require("./voice.events");

function registerEvent(socket, event, handler) {
  socket.on(event, async (data, ack) => {
    const reply = typeof ack === "function" ? ack : () => {};

    try {
      if (
        socket.data.tokenExpiresAt &&
        Date.now() >= socket.data.tokenExpiresAt
      ) {
        throw new AppError(401, "Your session has expired.");
      }

      const result = await handler(data);

      reply({
        success: true,
        ...result,
      });
    } catch (error) {
      const knownError = error instanceof AppError;

      if (!knownError) {
        console.error(`Socket event failed: ${event}`, error);
      }

      const response = {
        success: false,
        status: knownError ? error.statusCode : 500,
        error: knownError ? error.message : "Something went wrong.",
      };

      reply(response);

      if (typeof ack !== "function") {
        socket.emit("room:error", response);
      }

      if (response.status === 401) {
        socket.disconnect(true);
      }
    }
  });
}

async function detachSocket(socket) {
  const roomId = socket.data.roomId;

  if (!roomId) return;

  await withRoomQueue(roomId, async () => {
    if (socket.data.roomId !== roomId) {
      return;
    }

    // Disconnect voice before clearing
    // the main room connection.
    await removeSocketVoice(socket, roomId, "room-disconnected");

    socket.data.roomId = null;
    socket.data.roomCode = null;
    socket.data.voiceRoomId = null;

    await socket.leave(roomChannel(roomId));

    removePresence(roomId, socket.data.userId, socket.id);

    await broadcastRoomState(roomId);
  });
}

function registerRoomHandlers(socket) {
  // Serialize events from this particular socket.
  let eventQueue = Promise.resolve();

  function on(event, handler) {
    registerEvent(socket, event, (data) => {
      const operation = eventQueue.then(() => {
        if (!socket.connected) {
          throw new AppError(409, "Socket disconnected.");
        }

        return handler(data);
      });

      eventQueue = operation.catch(() => {});

      return operation;
    });
  }

  // Room handlers go here.
  on("room:join", async (data) => {
    const roomCode = data?.roomCode;

    const initialRoom = await findRoomByCode(roomCode);

    assertRoomActive(initialRoom);

    await requireRoomMember(initialRoom.id, socket.data.userId);

    // Leave the previous live room first.
    if (socket.data.roomId && socket.data.roomId !== initialRoom.id) {
      await detachSocket(socket);
    }

    return withRoomQueue(initialRoom.id, async () => {
      // Recheck authorization before joining.
      const room = await findRoomByCode(roomCode);

      assertRoomActive(room);

      await requireRoomMember(room.id, socket.data.userId);

      if (!socket.connected) {
        throw new AppError(409, "Socket disconnected.");
      }

      socket.data.roomId = room.id;
      socket.data.roomCode = room.roomCode;

      await socket.join(roomChannel(room.id));

      if (!socket.connected) {
        socket.data.roomId = null;
        socket.data.roomCode = null;

        await socket.leave(roomChannel(room.id));

        throw new AppError(409, "Socket disconnected.");
      }

      addPresence(room.id, socket.data.userId, socket.id);

      const state = await broadcastRoomState(room.id);

      if (!state || socket.data.roomId !== room.id) {
        throw new AppError(403, "Room access is no longer available.");
      }

      return {
        room: state,
      };
    });
  });

  on("room:leave", async () => {
    await detachSocket(socket);

    return {
      message: "Disconnected from watch party.",
    };
  });

  on("room:ready", async (data) => {
    if (typeof data?.ready !== "boolean") {
      throw new AppError(400, "Ready status must be a boolean.");
    }

    const roomId = socket.data.roomId;

    if (!roomId) {
      throw new AppError(403, "Join a watch party first.");
    }

    return withRoomQueue(roomId, async () => {
      if (socket.data.roomId !== roomId) {
        throw new AppError(403, "Room connection is no longer active.");
      }

      const room = await findRoomByCode(socket.data.roomCode);

      assertRoomActive(room);

      await requireRoomMember(room.id, socket.data.userId);

      const updated = setReady(room.id, socket.data.userId, data.ready);

      if (!updated) {
        throw new AppError(409, "Participant is not connected.");
      }

      await broadcastRoomState(room.id);

      return {
        ready: data.ready,
      };
    });
  });

  socket.on("disconnect", () => {
    eventQueue = eventQueue
      .catch(() => {})
      .then(() => detachSocket(socket))
      .catch((error) => {
        console.error("Socket disconnect cleanup failed:", error);
      });
  });
}

module.exports = {
  registerRoomHandlers,
  registerEvent,
};
