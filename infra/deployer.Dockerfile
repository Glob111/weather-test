FROM node:22-bookworm
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# a type error fails the image build, so nothing gets deployed
RUN npx prisma generate && npm run typecheck
CMD ["node", "--import", "tsx", "infra/deploy.ts"]
