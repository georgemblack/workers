# didwatch

Personal Cloudflare Worker that checks my DID's PLC document (`plc.directory/<did>/data`) every 6 hours and sends a Brrr push notification when it changes. All work for didwatch stays in this directory. Use pnpm and the cf CLI via package scripts; configure infrastructure in cloudflare.config.ts.

- `pnpm run check`: formatting, Oxlint and TypeScript
- `pnpm run dryrun`: validate the deploy without deploying
- `pnpm run dev`: run the Worker locally (put `BRRR_URL=...` in .dev.vars first)

The last copy of the document is kept in the `didwatch` KV namespace under the key `last`. The first run only saves a copy. If an alert fails to send, the old copy stays in KV so the next run tries again.
