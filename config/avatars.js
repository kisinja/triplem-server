const ADDITIONAL_AVATARS = require("./additional-avatars");

const AVATARS = [
  // ==================================================
  // WILD ONES
  // ==================================================
  {
    id: "fox",
    name: "The Fox",
    category: "Wild Ones",
    url: "/images/avatars/fox.webp",
  },
  {
    id: "lion",
    name: "The King",
    category: "Wild Ones",
    url: "/images/avatars/lion.webp",
  },
  {
    id: "cat",
    name: "The Cat",
    category: "Wild Ones",
    url: "/images/avatars/cat.webp",
  },
  {
    id: "wolf",
    name: "The Lone Wolf",
    category: "Wild Ones",
    url: "/images/avatars/wolf.webp",
  },

  // ==================================================
  // CINEMATIC LEGENDS
  // ==================================================
  {
    id: "hero",
    name: "The Hero",
    category: "Cinematic Legends",
    url: "/images/avatars/hero.webp",
  },
  {
    id: "ninja",
    name: "The Ninja",
    category: "Cinematic Legends",
    url: "/images/avatars/ninja.webp",
  },
  {
    id: "detective",
    name: "The Detective",
    category: "Cinematic Legends",
    url: "/images/avatars/detective.webp",
  },
  {
    id: "villain",
    name: "The Villain",
    category: "Cinematic Legends",
    url: "/images/avatars/villain.webp",
  },

  // ==================================================
  // BEYOND EARTH
  // ==================================================
  {
    id: "robot",
    name: "The Robot",
    category: "Beyond Earth",
    url: "/images/avatars/robot.webp",
  },
  {
    id: "alien",
    name: "The Alien",
    category: "Beyond Earth",
    url: "/images/avatars/alien.webp",
  },
  {
    id: "astronaut",
    name: "The Explorer",
    category: "Beyond Earth",
    url: "/images/avatars/astronaut.webp",
  },
  {
    id: "ghost",
    name: "The Ghost",
    category: "Beyond Earth",
    url: "/images/avatars/ghost.webp",
  },
];

// ==================================================
// DEFAULT AVATAR
// ==================================================

const DEFAULT_AVATAR = "/images/default-avatar.png";

// ==================================================
// COMBINE ALL AVATAR COLLECTIONS
// ==================================================

if (!Array.isArray(ADDITIONAL_AVATARS)) {
  throw new Error("additional-avatars.js must export an array of avatars.");
}

const ALL_AVATARS = [...AVATARS, ...ADDITIONAL_AVATARS];

// ==================================================
// VALIDATE AVATAR CONFIGURATION
// ==================================================

const avatarIds = new Set();

for (const avatar of ALL_AVATARS) {
  if (
    !avatar ||
    typeof avatar.id !== "string" ||
    typeof avatar.name !== "string" ||
    typeof avatar.category !== "string" ||
    typeof avatar.url !== "string" ||
    !avatar.id.trim() ||
    !avatar.name.trim() ||
    !avatar.category.trim() ||
    !avatar.url.trim()
  ) {
    throw new Error(`Invalid avatar configuration: ${JSON.stringify(avatar)}`);
  }

  if (avatarIds.has(avatar.id)) {
    throw new Error(`Duplicate avatar ID: ${avatar.id}`);
  }

  avatarIds.add(avatar.id);
}

// ==================================================
// EXPORTS
// ==================================================

module.exports = {
  AVATARS: ALL_AVATARS,
  DEFAULT_AVATAR,
};
