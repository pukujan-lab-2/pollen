FROM node:24-alpine AS build
WORKDIR /lab
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
COPY caretaker ./caretaker
COPY deploy/build-client.mjs ./deploy/
RUN node --test caretaker/test.mjs && node deploy/build-client.mjs

FROM node:24-alpine
WORKDIR /lab
COPY --from=build /lab/public ./public
COPY --from=build /lab/src/style.css ./src/
COPY --from=build /lab/caretaker/*.mjs ./caretaker/
COPY --from=build /lab/caretaker/index.html /lab/caretaker/style.css ./caretaker/
COPY --from=build /lab/caretaker/previews ./caretaker/previews
COPY notices ./notices
RUN mkdir -p caretaker/.state && chown node:node caretaker/.state && chmod 700 caretaker/.state
USER node
ENV NODE_ENV=production
EXPOSE 8080
CMD ["node","caretaker/server.mjs"]
