# syntax=docker/dockerfile:1
# Build from this folder: docker build -t margaya-geometry services/geometry
# Test:                   docker build --target test services/geometry

# OpenCASCADE and FCL come from Debian and are linked dynamically, so a fixed
# or changed library can take their place without building this program again.
FROM rust:1.100-slim-trixie AS tools
RUN apt-get update && \
  apt-get install -y --no-install-recommends \
    ca-certificates g++ pkg-config \
    libssl-dev libfcl-dev \
    libocct-foundation-dev libocct-modeling-data-dev \
    libocct-modeling-algorithms-dev libocct-ocaf-dev \
    libocct-data-exchange-dev libocct-visualization-dev && \
  rm -rf /var/lib/apt/lists/* && \
  rustup component add clippy rustfmt
WORKDIR /src
# The C++ files need about 1 GB each while they compile.
ARG JOBS=2
ENV CARGO_BUILD_JOBS=$JOBS CARGO_TARGET_DIR=/target
COPY Cargo.toml Cargo.lock ./
COPY core core
COPY kernel kernel
COPY service service

FROM tools AS test
ARG TARGETARCH
RUN --mount=type=cache,target=/usr/local/cargo/registry \
  --mount=type=cache,target=/target,id=margaya-geometry-test-$TARGETARCH \
  cargo fmt --all --check && \
  cargo clippy --locked --workspace --all-targets --features margaya-geometry-kernel/samples -- -D warnings && \
  cargo test --locked --workspace --features margaya-geometry-kernel/samples

FROM tools AS build
ARG TARGETARCH
COPY docker/collect.sh /collect.sh
RUN --mount=type=cache,target=/usr/local/cargo/registry \
  --mount=type=cache,target=/target,id=margaya-geometry-build-$TARGETARCH \
  cargo build --locked --release -p margaya-geometry-service && \
  sh /collect.sh /target/release/margaya-geometry /out

FROM debian:trixie-slim
COPY --from=build /out/ /
COPY README.md THIRD-PARTY.md /usr/share/doc/margaya-geometry/
RUN ldconfig && \
  useradd --system --uid 10001 --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin margaya
USER 10001:10001
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["margaya-geometry", "health"]
ENTRYPOINT ["margaya-geometry"]
