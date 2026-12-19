# newspaper

Personal Cloudflare Worker that emails a daily EPUB of new RSS articles to my Kindle, with a small React + Kumo UI to manage the feeds. All work for newspaper stays in this directory. Use pnpm and the cf CLI via package scripts; configure infrastructure in cloudflare.config.ts.

- `pnpm run check`: formatting, Oxlint and TypeScript
- `pnpm run test`: feed parsing, EPUB and API tests (API tests use SQLite with the real migrations)
- `pnpm run dryrun`: build the UI and validate the deploy without deploying
- `pnpm run db:migrate` / `pnpm run db:migrate:local`: apply migrations

Layout: `src/` is the Hono API, cron job and RPC entrypoint (`feeds.ts` reads feeds, `emails.ts` stores inbox emails from mailman, `clean.ts` makes HTML Kindle-safe, `newspaper.ts` builds and sends the EPUB), `src/shared/` is code the API and UI both use, and `ui/` is the React + Kumo UI, built into `dist/client`.

Rules:

- Keep the UI to one page: add, rename and remove feeds, the list of waiting inbox emails, and a "Send now" button for testing. No header, navigation or footer.
- Times are stored as UTC milliseconds. Scheduling and display use America/Chicago.
- The cron runs at 22:00 and 23:00 UTC and sends only at 17:00 in Chicago. Keep it that way so daylight saving time works.
- Do not store which articles were sent. Each edition is the 24 hours before the cron run. Inbox emails are the exception: they wait in D1 until a newspaper with them is sent, then they are deleted.
- `NewspaperService` is called by the `mailman` worker. Keep its `addEmail` input compatible with `mailman/src/newspaper.ts`, or change both together.
- Do not bypass Access authentication on deployed hosts. Never add LOCAL_DEV to deployed configuration.
