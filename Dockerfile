# syntax=docker/dockerfile:1

FROM node:24-alpine AS frontend
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# Writes the bundle to /build/src/ha_workbench/static
RUN npm run build

FROM python:3.14-alpine AS wheel
WORKDIR /build
COPY pyproject.toml README.md LICENSE ./
COPY src/ src/
COPY --from=frontend /build/src/ha_workbench/static/ src/ha_workbench/static/
RUN pip wheel --no-cache-dir --wheel-dir /wheels .

FROM python:3.14-alpine
RUN apk add --no-cache bash git nano openssh-client
RUN --mount=type=bind,from=wheel,source=/wheels,target=/wheels \
    pip install --no-cache-dir --no-index --find-links /wheels ha-workbench

ENV HC_BASEPATH=/config
WORKDIR /config
EXPOSE 3218
ENTRYPOINT ["ha-workbench"]
