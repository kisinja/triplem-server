const prisma = require("../lib/prisma");

const { AppError } = require("../middleware/error-handler");

const {
  lockRoom,
  assertRoomActive,
  requireRoomMember,
  MAX_ROOM_MEMBERS,
} = require("../services/watchRoom.service");

const {
  getVoiceParticipant,
  getVoiceParticipantBySocket,
  addVoiceParticipant,
  updateVoiceParticipant,
  getVoiceCount,
} = require("./voice.presence");

const {
  voiceRoomChannel,
  isActiveRoomSocket,
  buildVoiceState,
  broadcastVoiceState,
  removeSocketVoice,
  reconcileVoiceRoom,
} = require("./voice.events");

const { withRoomQueue } = require("./room.events");

const { registerEvent } = require("./room.socket");

// Maximum sizes for signaling payloads.
const MAX_SDP_LENGTH = 20000;
const MAX_CANDIDATE_LENGTH = 4096;

function assertVoiceParticipant(socket, roomId) {
  const participant = getVoiceParticipant(roomId, socket.data.userId);

  if (
    !participant ||
    participant.socketId !== socket.id ||
    socket.data.voiceRoomId !== roomId ||
    !socket.rooms.has(voiceRoomChannel(roomId))
  ) {
    throw new AppError(403, "Join the voice channel first.");
  }

  return participant;
}

function assertVoiceEnabled(room) {
  if (!room.voiceChatEnabled) {
    throw new AppError(403, "Voice chat has been disabled by the host.");
  }
}

function assertBoolean(value, field) {
  if (typeof value !== "boolean") {
    throw new AppError(400, `${field} must be a boolean.`);
  }
}

function validateTargetSocketId(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 128) {
    throw new AppError(400, "Invalid target socket ID.");
  }

  return value;
}

function validateDescription(description, type) {
  if (
    !description ||
    description.type !== type ||
    typeof description.sdp !== "string" ||
    !description.sdp.trim() ||
    description.sdp.length > MAX_SDP_LENGTH
  ) {
    throw new AppError(400, `Invalid WebRTC ${type}.`);
  }

  return {
    type,
    sdp: description.sdp,
  };
}

function validateCandidate(candidate) {
  // A null candidate indicates that ICE
  // candidate gathering has completed.
  if (candidate === null) {
    return null;
  }

  if (
    !candidate ||
    typeof candidate !== "object" ||
    typeof candidate.candidate !== "string" ||
    candidate.candidate.length > MAX_CANDIDATE_LENGTH
  ) {
    throw new AppError(400, "Invalid ICE candidate.");
  }

  const { sdpMid, sdpMLineIndex, usernameFragment } = candidate;

  if (sdpMid != null && (typeof sdpMid !== "string" || sdpMid.length > 128)) {
    throw new AppError(400, "Invalid SDP mid.");
  }

  if (
    sdpMLineIndex != null &&
    (!Number.isInteger(sdpMLineIndex) ||
      sdpMLineIndex < 0 ||
      sdpMLineIndex > 65535)
  ) {
    throw new AppError(400, "Invalid SDP media line index.");
  }

  if (
    usernameFragment != null &&
    (typeof usernameFragment !== "string" || usernameFragment.length > 256)
  ) {
    throw new AppError(400, "Invalid ICE username fragment.");
  }

  return {
    candidate: candidate.candidate,
    sdpMid: sdpMid ?? null,
    sdpMLineIndex: sdpMLineIndex ?? null,
    usernameFragment: usernameFragment ?? null,
  };
}

// Serialize voice operations with the existing
// room queue and PostgreSQL membership lock.
async function withAuthorizedRoom(socket, operation) {
  const roomId = socket.data.roomId;
  const roomCode = socket.data.roomCode;

  if (!roomId || !roomCode) {
    throw new AppError(403, "Join a watch party first.");
  }

  return withRoomQueue(roomId, async () => {
    if (!isActiveRoomSocket(socket, roomId)) {
      throw new AppError(403, "Your room connection is no longer active.");
    }

    return prisma.$transaction(async (tx) => {
      const room = await lockRoom(tx, roomCode);

      assertRoomActive(room);

      if (room.id !== roomId || !isActiveRoomSocket(socket, roomId)) {
        throw new AppError(403, "Invalid room connection.");
      }

      await requireRoomMember(room.id, socket.data.userId, tx);

      await reconcileVoiceRoom(room);

      return operation(room);
    });
  });
}

function registerVoiceHandlers(io, socket) {
  // JOIN VOICE CHANNEL
  registerEvent(socket, "voice:join", async () => {
    return withAuthorizedRoom(socket, async (room) => {
      assertVoiceEnabled(room);

      const existing = getVoiceParticipant(room.id, socket.data.userId);

      if (existing) {
        if (existing.socketId === socket.id) {
          return {
            participant: existing,
            voiceState: buildVoiceState(room.id),
          };
        }

        throw new AppError(
          409,
          "Voice chat is already active in another tab or device.",
        );
      }

      const capacity = Math.min(room.maxMembers, MAX_ROOM_MEMBERS);

      if (getVoiceCount(room.id) >= capacity) {
        throw new AppError(409, "The voice channel is full.");
      }

      const member = room.members.find(
        (member) => member.userId === socket.data.userId,
      );

      if (!member) {
        throw new AppError(403, "Room membership is unavailable.");
      }

      await socket.join(voiceRoomChannel(room.id));

      if (!isActiveRoomSocket(socket, room.id)) {
        await socket.leave(voiceRoomChannel(room.id));

        throw new AppError(409, "Socket disconnected.");
      }

      socket.data.voiceRoomId = room.id;

      const participant = addVoiceParticipant(room.id, socket, member.user);

      const voiceState = broadcastVoiceState(room);

      return {
        participant,
        voiceState,
      };
    });
  });

  // LEAVE VOICE CHANNEL
  registerEvent(socket, "voice:leave", async () => {
    if (!socket.data.voiceRoomId) {
      return {
        message: "Already disconnected from voice.",
      };
    }

    return withAuthorizedRoom(socket, async (room) => {
      await removeSocketVoice(socket, room.id, "left");

      const voiceState = broadcastVoiceState(room);

      return {
        message: "Disconnected from voice.",
        voiceState,
      };
    });
  });

  // RETRIEVE VOICE STATE
  registerEvent(socket, "voice:get-state", async () => {
    return withAuthorizedRoom(socket, async (room) => {
      const voiceState = broadcastVoiceState(room);

      return {
        voiceState,
      };
    });
  });

  // MUTE / UNMUTE
  registerEvent(socket, "voice:mute", async (data) => {
    assertBoolean(data?.muted, "Muted status");

    return withAuthorizedRoom(socket, async (room) => {
      assertVoiceEnabled(room);

      const current = assertVoiceParticipant(socket, room.id);

      if (current.deafened && !data.muted) {
        throw new AppError(400, "Undeafen before unmuting.");
      }

      const participant = updateVoiceParticipant(
        room.id,
        socket.data.userId,
        socket.id,
        {
          muted: data.muted,
        },
      );

      const voiceState = broadcastVoiceState(room);

      return {
        participant,
        voiceState,
      };
    });
  });

  // DEAFEN / UNDEAFEN
  registerEvent(socket, "voice:deafen", async (data) => {
    assertBoolean(data?.deafened, "Deafened status");

    return withAuthorizedRoom(socket, async (room) => {
      assertVoiceEnabled(room);

      assertVoiceParticipant(socket, room.id);

      const participant = updateVoiceParticipant(
        room.id,
        socket.data.userId,
        socket.id,
        {
          deafened: data.deafened,

          // Remain muted after undeafening.
          muted: true,
        },
      );

      const voiceState = broadcastVoiceState(room);

      return {
        participant,
        voiceState,
      };
    });
  });

  // SHARED WEBRTC SIGNALING HANDLER
  async function relaySignal(event, data) {
    const targetSocketId = validateTargetSocketId(data?.targetSocketId);

    if (targetSocketId === socket.id) {
      throw new AppError(400, "Cannot signal your own connection.");
    }

    let payload;

    if (event === "webrtc:offer") {
      payload = {
        description: validateDescription(data.description, "offer"),
      };
    } else if (event === "webrtc:answer") {
      payload = {
        description: validateDescription(data.description, "answer"),
      };
    } else {
      payload = {
        candidate: validateCandidate(data.candidate),
      };
    }

    return withAuthorizedRoom(socket, async (room) => {
      assertVoiceEnabled(room);

      const sender = assertVoiceParticipant(socket, room.id);

      const target = getVoiceParticipantBySocket(room.id, targetSocketId);

      if (!target) {
        throw new AppError(404, "Voice participant is unavailable.");
      }

      const targetSocket = io.sockets.sockets.get(targetSocketId);

      if (
        !isActiveRoomSocket(targetSocket, room.id) ||
        targetSocket.data.userId !== target.userId ||
        targetSocket.data.voiceRoomId !== room.id ||
        !targetSocket.rooms.has(voiceRoomChannel(room.id))
      ) {
        throw new AppError(404, "Target voice connection is unavailable.");
      }

      const targetIsMember = room.members.some(
        (member) => member.userId === target.userId,
      );

      if (!targetIsMember) {
        throw new AppError(403, "Target is not an active room member.");
      }

      // Send signaling only to the intended peer.
      targetSocket.emit(event, {
        roomId: room.id,

        fromSocketId: socket.id,
        fromUserId: socket.data.userId,

        user: sender.user,

        ...payload,
      });

      return {
        delivered: true,
        targetSocketId,
      };
    });
  }

  // WEBRTC OFFER
  registerEvent(socket, "webrtc:offer", (data) => {
    return relaySignal("webrtc:offer", data);
  });

  // WEBRTC ANSWER
  registerEvent(socket, "webrtc:answer", (data) => {
    return relaySignal("webrtc:answer", data);
  });

  // WEBRTC ICE CANDIDATE
  registerEvent(socket, "webrtc:ice-candidate", (data) => {
    return relaySignal("webrtc:ice-candidate", data);
  });
}

module.exports = {
  registerVoiceHandlers,
};
