# Copyright 2026 Daniel Lees
# SPDX-License-Identifier: Apache-2.0

FROM node:24-slim

WORKDIR /app

COPY --chown=node:node signaling.mjs /app/signaling.mjs

USER node

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080

EXPOSE 8080

CMD ["node", "signaling.mjs"]
