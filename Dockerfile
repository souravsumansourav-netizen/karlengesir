# Container for Google Cloud Run (built automatically by Cloud Build from GitHub).

FROM node:22-alpine AS deps
WORKDIR /app
# .npmrc carries legacy-peer-deps=true, needed for the React 19 RC peer ranges
COPY package.json package-lock.json .npmrc ./
RUN npm ci

FROM node:22-alpine AS build
WORKDIR /app
# Browser-visible settings are baked into the JS at build time. These are public
# values (project URL and publishable key); override with --build-arg if needed.
ARG NEXT_PUBLIC_SUPABASE_URL=https://fkoyahvizzyvnugdpogh.supabase.co
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_fVYYTzb_z23E5mf_sv000g_R62bBNdg
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=8080
RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
USER app
EXPOSE 8080
CMD ["node", "server.js"]
