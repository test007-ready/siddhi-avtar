FROM node:20-alpine
RUN apk add --no-cache postgresql-client bash curl wget unzip docker-cli ffmpeg
WORKDIR /app
COPY package.json package-lock.json* /app/
COPY vendor /app/vendor
RUN npm install --production --no-audit --no-fund
COPY server.js /app/server.js
COPY lib /app/lib
ENV NODE_ENV=production PORT=3100
CMD ["node", "/app/server.js"]
