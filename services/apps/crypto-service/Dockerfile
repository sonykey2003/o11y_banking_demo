# Build context = services
FROM node:22-slim
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/crypto-service ./apps/crypto-service

RUN npm install \
  && npm run build -w @sea-bank/common \
  && npm run build -w @sea-bank/crypto-service

ENV NODE_ENV=production
ENV SERVICE_NAME=crypto-service
EXPOSE 8084
CMD ["node", "apps/crypto-service/dist/index.js"]
