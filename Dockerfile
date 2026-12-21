FROM node:22-alpine AS frontend-build
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.13-slim
WORKDIR /app
COPY backend/ /app/backend/
COPY --from=frontend-build /app/frontend/dist /app/frontend/dist

ENV FORGEIQ_HOST=0.0.0.0
ENV FORGEIQ_PORT=8000
ENV FORGEIQ_DB_PATH=/app/backend/data/forgeiq.db
ENV FORGEIQ_SEED=0
ENV FORGEIQ_REQUIRE_AUTH=0

EXPOSE 8000
VOLUME ["/app/backend/data"]

CMD ["python", "/app/backend/server.py"]
