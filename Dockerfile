FROM node:24-bookworm-slim
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /srv/scout
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --no-fund --no-audit
COPY . .
RUN npm run build && mkdir -p .local && chown -R node:node .local .next
USER node
ENV NODE_ENV=production
CMD ["node","node_modules/next/dist/bin/next","start","-H","0.0.0.0"]
