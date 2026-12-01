const {
  getVoiceParticipants,
  getVoiceParticipant,
  removeVoiceParticipant,
  clearVoiceRoom,
} = require("./voice.presence");

let io = null;

function initializeVoiceEvents(socketServer) {
  io = socketServer;
}

function voiceRoomChannel(roomId) {
  return `watch-voice:${roomId}`;
}

function isActiveRoomSocket(socket, roomId) {
  if (!socket?.connected) {
    return false;
  }

  if (socket.data.roomId !== roomId) {
    return false;
  }

  if (!socket.rooms.has(`watch-room:${roomId}`)) {
    return false;
  }

  const expiresAt = socket.data.tokenExpiresAt;

  if (expiresAt && Date.now() >= expiresAt) {
    return false;
  }

  return true;
}

function buildVoiceState(roomId) {
  const participants = getVoiceParticipants(roomId);

  return {
    roomId,

    participantCount: participants.length,

    participants,
  };
}

// The caller must supply a current room snapshot
// obtained under the database room lock.
function broadcastVoiceState(room) {
  const state = buildVoiceState(room.id);

  if (!io) return state;

  const allowedUsers = new Set(room.members.map((member) => member.userId));

  const channel = `watch-room:${room.id}`;

  const socketIds = io.sockets.adapter.rooms.get(channel);

  if (!socketIds) return state;

  for (const socketId of socketIds) {
    const socket = io.sockets.sockets.get(socketId);

    if (!isActiveRoomSocket(socket, room.id)) {
      continue;
    }

    if (!allowedUsers.has(socket.data.userId)) {
      continue;
    }

    socket.emit("voice:state", state);
  }

  return state;
}

async function removeVoiceConnection(
  roomId,
  userId,
  socketId = null,
  reason = "left",
) {
  const participant = removeVoiceParticipant(roomId, userId, socketId);

  if (!participant) return null;

  const socket = io?.sockets.sockets.get(participant.socketId);

  if (socket) {
    if (socket.data.voiceRoomId === roomId) {
      socket.data.voiceRoomId = null;
    }

    await socket.leave(voiceRoomChannel(roomId));

    socket.emit("voice:removed", {
      roomId,
      reason,
    });
  }

  return participant;
}

async function removeSocketVoice(socket, roomId, reason = "left") {
  return removeVoiceConnection(roomId, socket.data.userId, socket.id, reason);
}

async function closeVoiceRoom(roomId, reason = "room-ended") {
  const participants = clearVoiceRoom(roomId);

  for (const participant of participants) {
    const socket = io?.sockets.sockets.get(participant.socketId);

    if (!socket) continue;

    if (socket.data.voiceRoomId === roomId) {
      socket.data.voiceRoomId = null;
    }

    await socket.leave(voiceRoomChannel(roomId));

    socket.emit("voice:removed", {
      roomId,
      reason,
    });
  }
}

async function reconcileVoiceRoom(room) {
  if (room.status === "ENDED" || !room.voiceChatEnabled) {
    await closeVoiceRoom(
      room.id,
      room.status === "ENDED" ? "room-ended" : "voice-disabled",
    );

    return buildVoiceState(room.id);
  }

  const allowedUsers = new Set(room.members.map((member) => member.userId));

  const participants = getVoiceParticipants(room.id);

  for (const participant of participants) {
    const socket = io?.sockets.sockets.get(participant.socketId);

    const allowed = allowedUsers.has(participant.userId);

    const connected =
      isActiveRoomSocket(socket, room.id) &&
      socket.data.voiceRoomId === room.id &&
      socket.rooms.has(voiceRoomChannel(room.id));

    if (!allowed || !connected) {
      await removeVoiceConnection(
        room.id,
        participant.userId,
        participant.socketId,
        !allowed ? "membership-ended" : "disconnected",
      );
    }
  }

  return buildVoiceState(room.id);
}

function getVoiceSocket(roomId, userId) {
  const participant = getVoiceParticipant(roomId, userId);

  if (!participant) return null;

  const socket = io?.sockets.sockets.get(participant.socketId);

  return isActiveRoomSocket(socket, roomId) ? socket : null;
}

module.exports = {
  initializeVoiceEvents,
  voiceRoomChannel,
  isActiveRoomSocket,
  buildVoiceState,
  broadcastVoiceState,
  removeVoiceConnection,
  removeSocketVoice,
  closeVoiceRoom,
  reconcileVoiceRoom,
  getVoiceSocket,
};
