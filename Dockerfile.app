# Dockerfile for IKAROS node.js deployment
# Based on work by Viral Ganatra (https://github.com/viralganatra/docker-nodejs-best-practices ) under the MIT license

# Base stage
# ---------------------------------------
FROM node:26-alpine3.24 AS base
WORKDIR /app
COPY app/package*.json ./
COPY app/jsconfig.json ./
COPY app/vite.config.mjs ./
COPY app/index.html ./

RUN echo "# Environmental variables for Ikaros" > .env

# Development stage
# ---------------------------------------
# Use Debian-slim (glibc) + Node LTS for the dev image. Vite 7 / esbuild 0.27
# have shown intermittent "service is no longer running: write EPIPE" crashes
# when run on Node 25 + Alpine (musl); switching to glibc + LTS resolved it.
# Base image versions are kept in step across all Dockerfiles; see
# CLAUDE.md, "Base images".
FROM node:26-trixie-slim AS development
WORKDIR /app
COPY app/package*.json ./
COPY app/jsconfig.json ./
COPY app/vite.config.mjs ./
COPY app/index.html ./
RUN echo "# Environmental variables for Ikaros" > .env
ARG VITE_DB_API
ARG VITE_DOMAIN
ARG VITE_TITLE
ARG VITE_MODULES
ARG VITE_ONLINE
ARG VITE_KC_URL
ARG VITE_KC_REALM
ARG VITE_KC_CLIENT
ARG VITE_KC_ROLE_CLIENT
ARG VITE_ANONYMOUS_ACCESS
ARG VITE_APP
ARG VITE_DESCRIPTION
ARG VITE_GOOGLE_API_KEY
ARG VITE_GPS_WS_URL
ARG VITE_CESIUM_ION_TOKEN
ARG VITE_WIKI_URL
ARG VITE_IIIF_URL
ARG VITE_NIIMPRINT_URL
ARG VITE_ACCESS_CONTACT_NAME
ARG VITE_ACCESS_CONTACT_EMAIL
ARG WDS_SOCKET_PORT
ENV NODE_OPTIONS=--max-old-space-size=4096
WORKDIR /app

RUN echo "VITE_DB_API=${VITE_DB_API}" >> .env
RUN echo "VITE_DOMAIN=${VITE_DOMAIN}" >> .env
RUN echo "VITE_TITLE=${VITE_TITLE}" >> .env
RUN echo "VITE_APP=${VITE_APP}" >> .env
RUN echo "VITE_DESCRIPTION=${VITE_DESCRIPTION}" >> .env
RUN echo "VITE_MODULES=${VITE_MODULES}" >> .env
RUN echo "VITE_ONLINE=${VITE_ONLINE}" >> .env
RUN echo "VITE_KC_URL=${VITE_KC_URL}" >> .env
RUN echo "VITE_KC_REALM=${VITE_KC_REALM}" >> .env
RUN echo "VITE_KC_CLIENT=${VITE_KC_CLIENT}" >> .env
RUN echo "VITE_KC_ROLE_CLIENT=${VITE_KC_ROLE_CLIENT}" >> .env
RUN echo "VITE_ANONYMOUS_ACCESS=${VITE_ANONYMOUS_ACCESS}" >> .env
RUN echo "VITE_GOOGLE_API_KEY=${VITE_GOOGLE_API_KEY}" >> .env
RUN echo "VITE_GPS_WS_URL=${VITE_GPS_WS_URL}" >> .env
RUN echo "VITE_CESIUM_ION_TOKEN=${VITE_CESIUM_ION_TOKEN}" >> .env
RUN echo "VITE_WIKI_URL=${VITE_WIKI_URL}" >> .env
RUN echo "VITE_IIIF_URL=${VITE_IIIF_URL}" >> .env
RUN echo "VITE_NIIMPRINT_URL=${VITE_NIIMPRINT_URL}" >> .env
RUN echo "VITE_ACCESS_CONTACT_NAME=${VITE_ACCESS_CONTACT_NAME}" >> .env
RUN echo "VITE_ACCESS_CONTACT_EMAIL=${VITE_ACCESS_CONTACT_EMAIL}" >> .env
RUN echo "WDS_SOCKET_PORT=${WDS_SOCKET_PORT=$}" >> .env

COPY app/start.sh ./
# Install with optional deps so the correct platform-specific esbuild binary
# (@esbuild/linux-x64 / @esbuild/linux-arm64) is fetched.
RUN npm ci --include=optional && npm cache clean --force

# Copy custom health check script
COPY ./scripts/healthcheck_dev.sh /usr/local/bin/healthcheck.sh
RUN chmod +x /usr/local/bin/healthcheck.sh

EXPOSE 3000

# Source stage
# ---------------------------------------
FROM base AS source
ARG VITE_DB_API
ARG VITE_DOMAIN
ARG VITE_TITLE
ARG VITE_MODULES
ARG VITE_ONLINE
ARG VITE_KC_URL
ARG VITE_KC_REALM
ARG VITE_KC_CLIENT
ARG VITE_KC_ROLE_CLIENT
ARG VITE_ANONYMOUS_ACCESS
ARG VITE_APP
ARG VITE_DESCRIPTION
ARG VITE_GOOGLE_API_KEY
ARG VITE_GOOGLE_ANALYTICS_ID
ARG VITE_GPS_WS_URL
ARG VITE_CESIUM_ION_TOKEN
ARG VITE_WIKI_URL
ARG VITE_IIIF_URL
# Was missing here, so a production build silently ignored IKAROS_NIIMPRINT_URL
# and fell back to the default in store.jsx.
ARG VITE_NIIMPRINT_URL
ARG VITE_ACCESS_CONTACT_NAME
ARG VITE_ACCESS_CONTACT_EMAIL

WORKDIR /app

RUN echo "VITE_DB_API=${VITE_DB_API}" >> .env
RUN echo "VITE_DOMAIN=${VITE_DOMAIN}" >> .env
RUN echo "VITE_TITLE=${VITE_TITLE}" >> .env
RUN echo "VITE_APP=${VITE_APP}" >> .env
RUN echo "VITE_DESCRIPTION=${VITE_DESCRIPTION}" >> .env
RUN echo "VITE_MODULES=${VITE_MODULES}" >> .env
RUN echo "VITE_ONLINE=${VITE_ONLINE}" >> .env
RUN echo "VITE_KC_URL=${VITE_KC_URL}" >> .env
RUN echo "VITE_KC_REALM=${VITE_KC_REALM}" >> .env
RUN echo "VITE_KC_CLIENT=${VITE_KC_CLIENT}" >> .env
RUN echo "VITE_KC_ROLE_CLIENT=${VITE_KC_ROLE_CLIENT}" >> .env
RUN echo "VITE_ANONYMOUS_ACCESS=${VITE_ANONYMOUS_ACCESS}" >> .env
RUN echo "VITE_GOOGLE_API_KEY=${VITE_GOOGLE_API_KEY}" >> .env
RUN echo "VITE_GOOGLE_ANALYTICS_ID=${VITE_GOOGLE_ANALYTICS_ID}" >> .env
RUN echo "VITE_GPS_WS_URL=${VITE_GPS_WS_URL}" >> .env
RUN echo "VITE_CESIUM_ION_TOKEN=${VITE_CESIUM_ION_TOKEN}" >> .env
RUN echo "VITE_WIKI_URL=${VITE_WIKI_URL}" >> .env
RUN echo "VITE_IIIF_URL=${VITE_IIIF_URL}" >> .env
RUN echo "VITE_NIIMPRINT_URL=${VITE_NIIMPRINT_URL}" >> .env
RUN echo "VITE_ACCESS_CONTACT_NAME=${VITE_ACCESS_CONTACT_NAME}" >> .env
RUN echo "VITE_ACCESS_CONTACT_EMAIL=${VITE_ACCESS_CONTACT_EMAIL}" >> .env

COPY ./app/src ./src
COPY ./app/public ./public

RUN npm ci --omit=dev && npm run build

# Test stage
# ---------------------------------------
#FROM source AS test

# COPY --from=development /app/node_modules /app/node_modules
# RUN npm run test && npm run lint

# Production stage
# ---------------------------------------
# Floating 1.30 tag: rebuild with --pull to get patch releases (at least 1.30.7, #98)
FROM nginx:1.30-alpine3.24-slim AS production

COPY --from=source /app/dist /usr/share/nginx/html

# Copy in Nginx configuration that redirects to index.html
COPY scripts/nginx/default.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
