const voiceRooms = new Map();

function getVoiceRoom(roomId, create = false) {
  let room = voiceRooms.get(roomId);

  if (!room && create) {
    room = new Map();

    voiceRooms.set(roomId, room);
  }

  return room;
}

function getVoiceParticipants(roomId) {
  const room = getVoiceRoom(roomId);

  return room ? Array.from(room.values()) : [];
}

function getVoiceParticipant(roomId, userId) {
  return getVoiceRoom(roomId)?.get(userId) || null;
}

function getVoiceParticipantBySocket(roomId, socketId) {
  return (
    getVoiceParticipants(roomId).find(
      (participant) => participant.socketId === socketId,
    ) || null
  );
}

function addVoiceParticipant(roomId, socket, user) {
  const room = getVoiceRoom(roomId, true);

  const participant = {
    userId: socket.data.userId,
    socketId: socket.id,

    user: {
      id: user.id,
      name: user.name,
      avatarUrl: user.avatarUrl,
    },

    muted: true,
    deafened: false,

    joinedAt: new Date().toISOString(),
  };

  room.set(participant.userId, participant);

  return participant;
}

function updateVoiceParticipant(roomId, userId, socketId, changes) {
  const participant = getVoiceParticipant(roomId, userId);

  if (!participant || participant.socketId !== socketId) {
    return null;
  }

  if (typeof changes.muted === "boolean") {
    participant.muted = changes.muted;
  }

  if (typeof changes.deafened === "boolean") {
    participant.deafened = changes.deafened;
  }

  // A deafened participant must also be muted.
  if (participant.deafened) {
    participant.muted = true;
  }

  return participant;
}

function removeVoiceParticipant(roomId, userId, socketId = null) {
  const room = getVoiceRoom(roomId);

  if (!room) return null;

  const participant = room.get(userId);

  if (!participant) return null;

  // Prevent an old socket from removing a
  // newer voice connection for the same account.
  if (socketId && participant.socketId !== socketId) {
    return null;
  }

  room.delete(userId);

  if (room.size === 0) {
    voiceRooms.delete(roomId);
  }

  return participant;
}

function clearVoiceRoom(roomId) {
  const participants = getVoiceParticipants(roomId);

  voiceRooms.delete(roomId);

  return participants;
}

function getVoiceCount(roomId) {
  return getVoiceRoom(roomId)?.size || 0;
}

module.exports = {
  getVoiceParticipants,
  getVoiceParticipant,
  getVoiceParticipantBySocket,
  addVoiceParticipant,
  updateVoiceParticipant,
  removeVoiceParticipant,
  clearVoiceRoom,
  getVoiceCount,
};
