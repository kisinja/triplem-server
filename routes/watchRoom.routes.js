const express = require("express");

const { requireAuth, requireSubscription } = require("../middleware/auth");

const {
  createRoom,
  getMyRooms,
  getRoom,
  joinRoom,
  leaveRoom,
  updateRoom,
  kickMember,
  endRoom,
  getRoomMessages,
} = require("../controllers/watchRoom.controller");
const { createRoomLimiter, roomLimiter } = require("../middleware/rate-limit");

const router = express.Router();



// All room endpoints require authentication.
router.use(requireAuth);

router.use(roomLimiter);

// Prevent private room responses from being cached.
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Create a room.
router.post("/", createRoomLimiter, requireSubscription, createRoom);

// Get the current user's rooms.
router.get("/me", getMyRooms);

// Get room details or invitation preview.
router.get("/:code", getRoom);

// Join a room.
router.post("/:code/join", joinRoom);

// Leave a room.
router.post("/:code/leave", leaveRoom);

// Update room settings.
router.patch("/:code", updateRoom);

// Remove a participant.
router.delete("/:code/members/:userId", kickMember);

// End a room.
router.post("/:code/end", endRoom);

// Get room chat history.
router.get("/:code/messages", getRoomMessages);

module.exports = router;
