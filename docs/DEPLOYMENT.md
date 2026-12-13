# Production Deployment Guide

> [!NOTE]
> PulseChart is currently packaged as a private preview and **no external live deployment is active** in this repository. Use this guide once hosting permissions, TLS domain, and Twelve Data data-redistribution terms are approved by the organizer/owner.

## 1. Architecture & Same-Origin TLS/WSS

```text
Browser (HTTPS / WSS) ──▶ Reverse Proxy (deploy/Caddyfile) ──▶ PulseChart Gateway (dist/server/main.js)
                                                                    │
                                            Twelve Data REST + WS ◀─┘ (TWELVE_DATA_API_KEY env only)
```

- **TLS & WSS termination:** Terminate HTTPS and WSS at the reverse proxy ([deploy/Caddyfile](file:///e:/PROJECTS/Twelve%20Data%20Viewer/deploy/Caddyfile)) and route same-origin `/`, `/sdk/*`, `/examples/*`, `/api/history`, `/api/resources`, and `/api/stream` to `dist/server/main.js`.
- **Origin policy:** Set `PULSE_ALLOWED_ORIGINS=https://chart.example.com` so cross-site browser requests and WebSocket upgrades from untrusted origins are rejected with HTTP `403`.
- **Security headers:** The gateway emits `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and `Referrer-Policy: no-referrer` on responses and `Cache-Control: no-store` on API JSON.

## 2. Environment & Secret Injection

Inject environment variables via your orchestrator/secret manager (never bake into Vite/browser bundles or commit to Git):

| Variable | Purpose | Production Default / Example |
|---|---|---|
| `TWELVE_DATA_API_KEY` | Required Twelve Data credential (backend only) | Injected via secret store |
| `PULSE_GATEWAY_HOST` | Bind interface | `0.0.0.0` (container) / `127.0.0.1` (local) |
| `PULSE_GATEWAY_PORT` | HTTP/WS port | `8787` |
| `PULSE_ALLOWED_ORIGINS` | Comma-separated allowed browser origins | `https://chart.example.com` |
| `TWELVE_DATA_SYMBOLS` | Comma-separated symbol allowlist (max 8) | `BTC/USD` |
| `TWELVE_DATA_REST_PER_MINUTE` | Local per-process REST budget | `8` (adjust only per account entitlement) |

## 3. Quota & Scaling Policy

- **Single shared provider WebSocket per gateway process:** Keep gateway replicas at `1` unless Twelve Data account upstream connection limits (`3` max upstream WebSocket connections) and shared REST budgets (`610` credits/min observed on 2026-12-13) are explicitly partitioned across instances.
- **Per-process REST cap:** `TWELVE_DATA_REST_PER_MINUTE` enforces an in-memory rolling window per process; it does not coordinate across multiple instances.
- **Public authentication:** The built-in gateway uses origin checks and symbol allowlists rather than end-user login. Place an auth proxy or signed token gate in front of `/api/*` for multi-tenant public deployments.

## 4. Deploy on Render (Blueprint or Docker Web Service)

This repository includes [render.yaml](file:///e:/PROJECTS/Twelve%20Data%20Viewer/render.yaml) and [Dockerfile](file:///e:/PROJECTS/Twelve%20Data%20Viewer/Dockerfile) preconfigured for Render:

- **Runtime & port binding:** `server/main.ts` reads Render's injected `PORT` (falling back to `PULSE_GATEWAY_PORT` / `8787`), binds `0.0.0.0` in production, and automatically trusts `RENDER_EXTERNAL_URL` for same-origin REST and WebSocket requests.
- **Health check:** Render probes `GET /api/health`.
- **Blueprint steps:**
  1. Ensure your target branch (`antigravity-development` or merged `main`) is pushed to GitHub.
  2. In the [Render Dashboard](https://dashboard.render.com/blueprint/new), connect the repository (`nafithaslam/Twelve-Data-Viewer`) and select the branch.
  3. Provide your private `TWELVE_DATA_API_KEY` when prompted (`sync: false` keeps it out of Git).
  4. Wait for the Docker build (`npm ci`, `npm run build`, `npm run build:gateway`) and `/api/health` green status.

## 5. Manual Container Build, Health & Rollback

```sh
docker build -t pulsechart:0.1.0 .
docker run -d --name pulsechart -p 8787:8787 \
  -e TWELVE_DATA_API_KEY="<secret>" \
  -e PULSE_ALLOWED_ORIGINS="https://chart.example.com" \
  pulsechart:0.1.0
```

- **Health check:** `GET /api/health` returns `200 {"status":"ok","symbols":[...]}` (returning `503` once shutdown starts).
- **Graceful shutdown:** `SIGINT` / `SIGTERM` closes all active browser sockets, destroys `ProviderStream` and active `TwelveDataRest` aborts, and stops the HTTP listener.
- **Smoke verification:** After startup, verify `GET /api/health`, `GET /api/resources`, and zero provider credentials in `/`, `/sdk/index.js`, and `/sdk/pulsechart.iife.js`.
- **Rollback:** Keep the previous immutable container image tag (`pulsechart:<prior>`) and swap back via `docker stop pulsechart && docker run ... pulsechart:<prior>` if health or provider stream checks fail.
