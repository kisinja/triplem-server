const jwt = require("jsonwebtoken");
const prisma = require("../lib/prisma");

const { publicUserSelect } = require("../services/watchRoom.service");

async function authenticateSocket(socket, next) {
  try {
    const token = socket.handshake.auth?.token;

    if (!token || typeof token !== "string") {
      return next(new Error("Please sign in."));
    }

    const payload = jwt.verify(token, process.env.JWT_SECRET);

    const userId = payload.sub || payload.id;

    if (!userId || typeof userId !== "string") {
      return next(new Error("Invalid session."));
    }

    const user = await prisma.user.findUnique({
      where: {
        id: userId,
      },

      select: publicUserSelect,
    });

    if (!user) {
      return next(new Error("Account not found."));
    }

    socket.data.userId = user.id;
    socket.data.user = user;
    socket.data.tokenExpiresAt = payload.exp ? payload.exp * 1000 : null;

    return next();
  } catch (error) {
    return next(new Error("Your session is invalid or has expired."));
  }
}

module.exports = {
  authenticateSocket,
};
