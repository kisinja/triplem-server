require("dotenv").config();
const express = require("express");
const cors = require("cors");
const morgan = require("morgan");

const http = require("node:http");

const { initializeSocketServer } = require("./sockets");

const playerRoutes = require("./routes/player.route");
const authRoutes = require("./routes/auth.routes");
const paymentRoutes = require("./routes/payment.routes");
const searchRoutes = require("./routes/search.routes");
const discoveryRoutes = require("./routes/discovery.routes");
const meRoute = require("./routes/me.routes");
const feedRoutes = require("./routes/feed.route");
const detailsRoutes = require("./routes/details.routes");
const contactRoutes = require("./routes/contact.routes");
const publicRoutes = require("./routes/public.routes");
const adminRoutes = require("./routes/admin.routes");
const promoterRoutes = require("./routes/promoter.routes");
const libraryRoutes = require("./routes/library.routes");
const watchRoomRoutes = require("./routes/watchRoom.routes");
const playbackRoutes = require("./routes/playback.route");
const peopleRoutes = require("./routes/people.routes");
const aiSearchRoutes = require("./routes/ai-search.routes");
const tvAppRoutes = require("./routes/tv-app.routes");
const {
  startPaymentReconciliation,
  stopPaymentReconciliation,
} = require("./controllers/payment.controller");

const { requireAuth } = require("./middleware/auth");
const { requireAdmin } = require("./middleware/admin");
const { errorHandler, notFoundHandler } = require("./middleware/error-handler");
const { adminLimiter } = require("./middleware/rate-limit");

const app = express();
const httpServer = http.createServer(app);
app.set("trust proxy", 1); // Render is behind a proxy; needed for per-IP limits
const PORT = process.env.PORT || 3000;

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim())
  : [];

const io = initializeSocketServer(httpServer, allowedOrigins);

app.set("io", io);

app.use(
  cors({
    origin: allowedOrigins,
  }),
);
app.use(
  express.json({
    // Paystack signs the exact raw bytes, so keep them for the webhook.
    verify: (req, res, buf) => {
      req.rawBody = buf.toString("utf-8");
    },
  }),
);
app.use(morgan("dev"));

/* ================ Routes ================= */
app.use("/api/auth", authRoutes);
app.use("/api/tv-app", tvAppRoutes);
app.use("/api/contact", contactRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/search", aiSearchRoutes);
app.use("/api/search", searchRoutes);
app.use("/api", discoveryRoutes);
app.use("/api/people", peopleRoutes);
app.use("/api/public", publicRoutes);
app.use("/api", detailsRoutes);
app.use("/api", meRoute);
app.use("/api/", playerRoutes);
app.use("/api/playback", playbackRoutes);
app.use("/api/feed", feedRoutes);
app.use("/api/promoter", promoterRoutes);
app.use("/api/library", libraryRoutes);
app.use("/api/watch-rooms", watchRoomRoutes);

app.use("/api/admin", adminLimiter, requireAuth, requireAdmin, adminRoutes);

app.get("/", (_req, res) => {
  res.json({
    message: "Movie discovery server (KES 30/week via Paystack)",
    endpoints: {
      auth: {
        register: "POST /api/auth/register",
        login: "POST /api/auth/login",
        me: "GET /api/me",
      },
      payments: {
        initialize: "POST /api/payments/initialize",
        verify: "GET /api/payments/verify/:reference",
        webhook: "POST /api/payments/webhook (Paystack only)",
      },
      search: {
        unified: "GET /api/search?q=Invincible&type=all|movie|tv&limit=10",
        movies: "GET /api/search/movies?q=Avengers&limit=10",
        tv: "GET /api/search/tv?q=Invincible&limit=10",
      },
      discovery: {
        genres: "GET /api/genres?type=all",

        languages: "GET /api/discover/languages",

        discover: "GET /api/discover?type=movie&genres=28&minRating=7&page=1",
      },
      player: {
        movie: "GET /api/movie/:tmdbId",
        tv: "GET /api/tv/:tmdbId",
        tvEpisode: "GET /api/tv/:tmdbId?season=1&episode=1",
      },
      feed: {
        home: "GET /api/feed?limit=12",
        movies: "GET /api/feed/movies?limit=12",
        tv: "GET /api/feed/tv?limit=12",
      },
    },
  });
});

app.use(notFoundHandler);
app.use(errorHandler);

httpServer.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);

  console.log("Socket.IO server initialized.");

  startPaymentReconciliation();
});

httpServer.on("close", () => {
  stopPaymentReconciliation();
});
