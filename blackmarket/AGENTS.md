# blackmarket

Personal Cloudflare Worker that runs a token allowance economy for my kids: paychecks with progressive tax, chores, a bank, and a household fund called the Black Market. All work for blackmarket stays in this directory. Use pnpm and the cf CLI via package scripts; configure infrastructure in cloudflare.config.ts.

- `pnpm run check`: formatting, Oxlint and TypeScript
- `pnpm run test`: payroll, tax, trading and market tests against SQLite with the real migrations
- `pnpm run dryrun`: build the UI and validate the deploy without deploying
- `pnpm run dev`: build the UI and run the Worker locally (copy .dev.vars.example to .dev.vars first)
- `pnpm run db:migrate` / `pnpm run db:migrate:local`: apply migrations

Layout: `src/` is the Hono API and cron job, `src/shared/` is code the API and UI both use (tax, trade quotes, response types), and `ui/` is the React + Kumo admin UI (TanStack Router and Query), built into `dist/client`.

Rules:

- Tokens are whole numbers. Shares are stored in millionths (`micro_shares`). Every rounding choice goes in the kid's favor.
- Balances on `kids` must always match the sum of their `ledger` rows. Change both in one D1 batch, and never edit or delete ledger rows (fixes are new `adjustment` rows with a note).
- Times are stored as UTC milliseconds. Scheduling and display use America/Chicago.
- The cron runs every 15 minutes and each job decides whether it's due, so running it twice or skipping one must be harmless.
- The market's trend line is hidden from kids; keep it to the admin UI.
- Do not bypass Access authentication on deployed hosts. Never add LOCAL_DEV to deployed configuration.
