// In-memory presence state: room ID -> user ID -> participant connection state.
// Each user can have multiple active sockets, so a user remains online until
// every one of those sockets has disconnected.
const rooms = new Map();

function getRoomPresence(roomId) {
  // Create the room map lazily to avoid retaining empty room entries.
  if (!rooms.has(roomId)) {
    rooms.set(roomId, new Map());
  }

  return rooms.get(roomId);
}

function getPresence(roomId, userId) {
  return rooms.get(roomId)?.get(userId);
}

function addPresence(roomId, userId, socketId) {
  const room = getRoomPresence(roomId);

  let participant = room.get(userId);

  // Track readiness separately from socket presence. This allows a user to
  // connect on multiple devices while sharing one room-ready state.
  if (!participant) {
    participant = {
      sockets: new Set(),
      ready: false,
    };

    room.set(userId, participant);
  }

  participant.sockets.add(socketId);

  return participant;
}

function removePresence(roomId, userId, socketId) {
  const room = rooms.get(roomId);

  // The room may already have been cleared by another disconnect or event.
  if (!room) return;

  const participant = room.get(userId);

  if (!participant) return;

  participant.sockets.delete(socketId);

  // Only mark the user offline after their final active socket disconnects.
  if (participant.sockets.size === 0) {
    room.delete(userId);
  }

  // Remove empty maps so room presence state does not accumulate indefinitely.
  if (room.size === 0) {
    rooms.delete(roomId);
  }
}

function removeUserPresence(roomId, userId) {
  const room = rooms.get(roomId);

  if (!room) return;

  // Disconnect cleanup is user-wide and removes all of the user's sockets.
  room.delete(userId);

  if (room.size === 0) {
    rooms.delete(roomId);
  }
}

function setReady(roomId, userId, ready) {
  const participant = getPresence(roomId, userId);

  // Ignore readiness updates for users who are no longer present.
  if (!participant) {
    return false;
  }

  participant.ready = ready;

  return true;
}

function getParticipantStatus(roomId, userId) {
  const participant = getPresence(roomId, userId);

  return {
    // Presence is based on socket count rather than room-map membership.
    online: Boolean(participant?.sockets.size),
    ready: participant?.ready ?? false,
  };
}

function clearRoomPresence(roomId) {
  rooms.delete(roomId);
}

module.exports = {
  addPresence,
  removePresence,
  removeUserPresence,
  getParticipantStatus,
  setReady,
  clearRoomPresence,
};
