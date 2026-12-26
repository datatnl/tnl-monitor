FROM node:22-bookworm
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/browsers NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
RUN npx playwright install --with-deps chromium firefox webkit
COPY . .
ARG VERSION=unknown
ENV VERSION=$VERSION
ENTRYPOINT ["node", "src/index.js"]
CMD ["check"]
