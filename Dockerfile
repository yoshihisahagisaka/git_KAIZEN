# ADAPT: atlib-msp-customer-portal/Dockerfile; clean FACTACT dependencies and Node 24.
FROM node@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/web/package.json apps/web/package.json
COPY packages/domain/package.json packages/domain/package.json
COPY packages/application/package.json packages/application/package.json
RUN npm ci
COPY tsconfig.json ./
COPY apps ./apps
COPY packages ./packages
COPY scripts/request-push-delivery.ts ./scripts/request-push-delivery.ts
RUN npm run build

FROM node@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --chmod=0644 package.json package-lock.json .npmrc ./
COPY --chmod=0644 apps/web/package.json apps/web/package.json
COPY --chmod=0644 packages/domain/package.json packages/domain/package.json
COPY --chmod=0644 packages/application/package.json packages/application/package.json
RUN chmod 0755 /app /app/apps /app/apps/web /app/packages /app/packages/domain /app/packages/application \
 && npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# Public runtime code must remain readable even when the source archive was
# extracted under umask 077. Keep root ownership and run as an unprivileged user.
RUN chmod -R a+rX /app/dist
USER node
EXPOSE 8080
CMD ["node", "dist/server/main.js"]

# Verified runtime-only candidate. Do not deploy before security Gate PASS.
FROM gcr.io/distroless/nodejs24-debian13@sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55 AS final
ENV NODE_ENV=production
WORKDIR /app

COPY --from=runtime /app/package.json ./package.json
COPY --from=runtime /app/package-lock.json ./package-lock.json
COPY --from=runtime /app/apps ./apps
COPY --from=runtime /app/packages ./packages
COPY --from=runtime /app/node_modules ./node_modules
COPY --from=runtime /app/dist ./dist

USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/nodejs/bin/node"]
CMD ["dist/server/main.js"]
