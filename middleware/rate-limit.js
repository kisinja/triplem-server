const { AppError } = require("./error-handler");

function rateLimit({
  windowMs,
  max,
  message = "Too many requests. Please try again later.",
}) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }, windowMs).unref();

  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || "unknown";
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    if (++entry.count > max) {
      res.set("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
      return next(new AppError(429, message));
    }
    next();
  };
}

const roomLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  message: "Too many watch party requests. Please try again.",
});

const createRoomLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  message: "Too many rooms created. Please try again.",
});

const adminLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 300,
  message: "Too many admin requests. Please try again later.",
});

module.exports = { rateLimit, roomLimiter, createRoomLimiter, adminLimiter };
