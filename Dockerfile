
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Install system dependencies required by Prisma
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Copy dependency manifests
COPY package.json package-lock.json ./

# Copy Prisma configuration
COPY prisma ./prisma
COPY prisma.config.ts ./

# Install dependencies
RUN npm ci

# Copy application source code
COPY . .

# Generate Prisma Client
RUN npm run build

# Production runtime
FROM builder AS runner

ENV NODE_ENV=production
ENV PORT=3000

# Give the node user ownership of application files
RUN chown -R node:node /app

# Run as a non-root user
USER node

EXPOSE 3000

CMD ["npm", "start"]
