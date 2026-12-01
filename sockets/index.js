const { Server } = require("socket.io");

const { authenticateSocket } = require("./auth.socket");

const { initializeRoomEvents } = require("./room.events");

const { registerRoomHandlers } = require("./room.socket");

const { registerChatHandlers } = require("./chat.socket");

const { initializeVoiceEvents } = require("./voice.events");

const { registerVoiceHandlers } = require("./voice.socket");

const MAX_SOCKET_EVENTS = 250;

function initializeSocketServer(httpServer, allowedOrigins = []) {
  const io = new Server(httpServer, {
    cors: {
      origin: allowedOrigins,
      methods: ["GET", "POST"],
    },

    allowRequest: (req, callback) => {
      const origin = req.headers.origin;

      const allowed = !origin || allowedOrigins.includes(origin);

      callback(null, allowed);
    },

    pingInterval: 25000,
    pingTimeout: 20000,

    maxHttpBufferSize: 64 * 1024,
  });

  initializeRoomEvents(io);
  initializeVoiceEvents(io);

  // Authenticate every new socket connection.
  io.use(authenticateSocket);

  io.on("connection", (socket) => {
    socket.data.roomId = null;
    socket.data.roomCode = null;
    socket.data.voiceRoomId = null;

    console.log(`Socket connected: ${socket.id}`);

    registerRoomHandlers(socket);

    registerChatHandlers(io, socket);
    registerVoiceHandlers(io, socket);

    // Basic per-connection event rate limiting.
    let eventCount = 0;
    let windowStartedAt = Date.now();

    socket.use(([event], next) => {
      const now = Date.now();

      if (now - windowStartedAt >= 10000) {
        eventCount = 0;
        windowStartedAt = now;
      }

      eventCount++;

      if (eventCount > MAX_SOCKET_EVENTS) {
        socket.emit("room:error", {
          success: false,
          status: 429,
          error: "Too many real-time requests.",
        });

        socket.disconnect(true);

        return next(new Error("Rate limit exceeded."));
      }

      next();
    });

    // Disconnect sockets when their JWT expires.
    const expirationCheck = setInterval(() => {
      const expiresAt = socket.data.tokenExpiresAt;

      if (expiresAt && Date.now() >= expiresAt) {
        socket.emit("session:expired");

        socket.disconnect(true);
      }
    }, 15000);

    socket.emit("socket:connected", {
      socketId: socket.id,
      user: socket.data.user,
    });

    socket.on("error", (error) => {
      console.error("Socket error:", error.message);
    });

    socket.on("disconnect", (reason) => {
      clearInterval(expirationCheck);

      console.log(`Socket disconnected: ${socket.id}`, reason);
    });
  });

  return io;
}

module.exports = {
  initializeSocketServer,
};
