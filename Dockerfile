# Builds one example server: docker build --build-arg SERVER=business-days -t business-days .
FROM node:22-slim
ARG SERVER=business-days
ENV SERVER=${SERVER} NODE_ENV=production PORT=3000
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY servers ./servers
USER node
EXPOSE 3000
CMD ["sh", "-c", "exec npx tsx servers/${SERVER}/src/main.ts"]
