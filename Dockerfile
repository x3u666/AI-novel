FROM node:24-bookworm-slim AS web-build
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
COPY prisma/ ./prisma/
RUN npm ci --no-audit --no-fund

COPY next.config.ts postcss.config.mjs tailwind.config.ts tsconfig.json ./
COPY scripts/copy-standalone-assets.mjs ./scripts/
COPY src/ ./src/
COPY public/ ./public/
# The build script puts public and .next/static inside the standalone output.
RUN npm run build

FROM python:3.9.25-slim-bookworm
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    NARRATOR_ENGINE_PORT=8765 \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

# Brian compiles Cython extensions on the first simulation session.
RUN apt-get update \
    && apt-get install -y --no-install-recommends g++ libc6-dev \
    && rm -rf /var/lib/apt/lists/*

COPY muxa/requirements-lock.txt ./muxa/
RUN python -m pip install --no-cache-dir --disable-pip-version-check -r muxa/requirements-lock.txt \
    && python -m pip check

COPY --from=web-build /usr/local/bin/node /usr/local/bin/node
COPY --from=web-build /app/.next/standalone/ ./
COPY muxa/story_server.py muxa/turn_simulation.py muxa/behaviour_inputs.py \
    muxa/behaviour_rules.py muxa/compare_stimuli.py muxa/story_persistence.py ./muxa/
COPY muxa/Drosophila_brain_model/model.py \
    muxa/Drosophila_brain_model/Completeness_783.csv \
    muxa/Drosophila_brain_model/Connectivity_783.parquet \
    muxa/Drosophila_brain_model/example.ipynb \
    muxa/Drosophila_brain_model/figures.ipynb \
    muxa/Drosophila_brain_model/LICENSE \
    muxa/Drosophila_brain_model/Readme.md ./muxa/Drosophila_brain_model/
COPY docker/start.sh docker/healthcheck.mjs ./docker/

RUN groupadd --gid 10001 app \
    && useradd --uid 10001 --gid app --create-home app \
    && install -d -o app -g app /app/muxa/runs /app/.next/cache \
    && sed -i 's/\r$//' /app/docker/start.sh \
    && chmod 0755 /app/docker/start.sh

USER app
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
    CMD ["node", "/app/docker/healthcheck.mjs"]
CMD ["/app/docker/start.sh"]
