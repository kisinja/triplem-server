const prisma = require("../lib/prisma");

const { roomInclude } = require("../services/watchRoom.service");
const { lockRoom } = require("../services/watchRoom.service");

const {
  getParticipantStatus,
  removeUserPresence,
  clearRoomPresence,
} = require("./presence");

const {
  removeVoiceConnection,
  closeVoiceRoom,
  reconcileVoiceRoom,
  broadcastVoiceState,
} = require("./voice.events");

let io = null;

function initializeRoomEvents(socketServer) {
  io = socketServer;
}

function roomChannel(roomId) {
  return `watch-room:${roomId}`;
}

async function buildRoomState(roomId) {
  const room = await prisma.watchRoom.findUnique({
    where: {
      id: roomId,
    },

    include: roomInclude,
  });

  if (!room) return null;

  const members = room.members.map((member) => {
    const presence = getParticipantStatus(room.id, member.userId);

    return {
      ...member,
      ...presence,
    };
  });

  return {
    ...room,
    members,

    memberCount: members.length,

    onlineCount: members.filter((member) => member.online).length,

    readyCount: members.filter((member) => member.online && member.ready)
      .length,
  };
}

async function evictParticipant(roomId, userId, reason = "left") {
  if (!io) return;

  // Remove the participant from voice first.
  await removeVoiceConnection(roomId, userId, null, reason);

  const channel = roomChannel(roomId);

  const sockets = await io.in(channel).fetchSockets();

  for (const socket of sockets) {
    if (socket.data.userId !== userId) {
      continue;
    }

    socket.emit("room:removed", {
      roomId,
      reason,
    });

    await socket.leave(channel);

    const localSocket = io.sockets.sockets.get(socket.id);

    if (localSocket?.data.roomId === roomId) {
      localSocket.data.roomId = null;
      localSocket.data.roomCode = null;
      localSocket.data.voiceRoomId = null;
    }
  }

  removeUserPresence(roomId, userId);
}

async function closeRoom(roomId) {
  if (!io) return;

  // Remove all voice participants.
  await closeVoiceRoom(roomId, "room-ended");

  const channel = roomChannel(roomId);

  const sockets = await io.in(channel).fetchSockets();

  for (const socket of sockets) {
    socket.emit("room:ended", {
      roomId,
      message: "The watch party has ended.",
    });

    await socket.leave(channel);

    const localSocket = io.sockets.sockets.get(socket.id);

    if (localSocket?.data.roomId === roomId) {
      localSocket.data.roomId = null;
      localSocket.data.roomCode = null;
      localSocket.data.voiceRoomId = null;
    }
  }

  clearRoomPresence(roomId);
}

async function broadcastRoomState(roomId) {
  if (!io) return;

  const room = await buildRoomState(roomId);

  if (!room || room.status === "ENDED") {
    await closeRoom(roomId);

    return;
  }

  const allowedUsers = new Set(room.members.map((member) => member.userId));

  const sockets = await io.in(roomChannel(roomId)).fetchSockets();

  const unauthorizedUsers = new Set();

  for (const socket of sockets) {
    if (!allowedUsers.has(socket.data.userId)) {
      unauthorizedUsers.add(socket.data.userId);
    }
  }

  for (const userId of unauthorizedUsers) {
    await evictParticipant(roomId, userId, "membership-ended");
  }

  const updatedRoom = await prisma.$transaction(async (tx) => {
    const currentRoom = await lockRoom(tx, room.roomCode);

    if (currentRoom.status === "ENDED") {
      return null;
    }

    // Enforce current voice permissions
    // and remove unauthorized voice users.
    await reconcileVoiceRoom(currentRoom);

    const members = currentRoom.members.map((member) => ({
      ...member,

      ...getParticipantStatus(currentRoom.id, member.userId),
    }));

    const state = {
      ...currentRoom,

      members,

      memberCount: members.length,

      onlineCount: members.filter((member) => member.online).length,

      readyCount: members.filter((member) => member.online && member.ready)
        .length,
    };

    const currentAllowedUsers = new Set(members.map((member) => member.userId));

    const socketIds = io.sockets.adapter.rooms.get(roomChannel(roomId));

    if (socketIds) {
      for (const socketId of socketIds) {
        const participant = io.sockets.sockets.get(socketId);

        if (!participant?.connected) {
          continue;
        }

        if (!currentAllowedUsers.has(participant.data.userId)) {
          continue;
        }

        if (participant.data.roomId !== roomId) {
          continue;
        }

        if (
          participant.data.tokenExpiresAt &&
          Date.now() >= participant.data.tokenExpiresAt
        ) {
          continue;
        }

        participant.emit("room:state", state);
      }
    }

    // Synchronize the voice participant list
    // with all authorized room members.
    broadcastVoiceState(currentRoom);

    return state;
  });

  if (!updatedRoom) {
    await closeRoom(roomId);

    return;
  }

  return updatedRoom;
}

const roomQueues = new Map();

function withRoomQueue(roomId, operation) {
  const previous = roomQueues.get(roomId) || Promise.resolve();

  const current = previous.catch(() => {}).then(operation);

  roomQueues.set(roomId, current);

  const cleanup = () => {
    if (roomQueues.get(roomId) === current) {
      roomQueues.delete(roomId);
    }
  };

  current.then(cleanup, cleanup);

  return current;
}

async function notifyRoomChanged(roomId) {
  try {
    await withRoomQueue(roomId, () => broadcastRoomState(roomId));
  } catch (error) {
    console.error("Watch party broadcast failed:", error);
  }
}

module.exports = {
  initializeRoomEvents,
  roomChannel,
  buildRoomState,
  broadcastRoomState,
  evictParticipant,
  closeRoom,
  withRoomQueue,
  notifyRoomChanged,
};
