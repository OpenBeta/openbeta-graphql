FROM node:22-bookworm AS tippecanoe-builder

ARG TIPPECANOE_VERSION=2.79.0

RUN apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      build-essential \
      ca-certificates \
      git \
      libsqlite3-dev \
      zlib1g-dev && \
    rm -rf /var/lib/apt/lists/* && \
    git clone --depth 1 --branch "${TIPPECANOE_VERSION}" https://github.com/felt/tippecanoe.git /tmp/tippecanoe && \
    make -C /tmp/tippecanoe -j"$(nproc)" && \
    make -C /tmp/tippecanoe install

FROM node:22-bookworm

ENV APP_DIR=/apps/openbeta-graphql

RUN apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates \
      libsqlite3-0 \
      rclone \
      zlib1g && \
    rm -rf /var/lib/apt/lists/*

COPY --from=tippecanoe-builder /usr/local/bin/tippecanoe /usr/local/bin/tippecanoe

# Catch missing or broken maptiles exporter dependencies at image build time.
RUN tippecanoe --version && rclone version

WORKDIR ${APP_DIR}
EXPOSE 4000

RUN mkdir -p ${APP_DIR}

COPY . *.env ./


RUN yarn install --no-progress && \
    yarn build-release

CMD node --max-old-space-size=1024 --max-semi-space-size=128 --optimize-for-size --gc-interval=100 --expose-gc --experimental-json-modules build/main.js
