# pinned: the scrapers run sites' own JS/wasm, which fingerprints the runtime — Hexa's
# wasm rejects Bun 1.4.5 (E18) but runs on 1.3.13. Re-run the providers before bumping.
FROM oven/bun:1.3.13-alpine
WORKDIR /app
COPY package.json bun.lock* ./
COPY patches/ patches/
RUN bun install --frozen-lockfile 2>/dev/null || bun install
COPY src/ src/
COPY public/ public/
USER bun
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["bun", "src/index.js"]
