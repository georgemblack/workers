# Black Market

An allowance economy for the kids, paid in tokens. Each kid has a cash balance and can invest in the Black Market, a household fund whose price moves on its own. It's meant to teach saving, investing and taxes.

It lives at [blackmarket.georgeblack.workers.dev](https://blackmarket.georgeblack.workers.dev), behind the "Black Market" Cloudflare Access app. Only the admin UI exists for now; there's no kid-facing view yet.

## How it works

- **Paychecks** go out on the schedule set under More → Payroll settings (weekly or every two weeks, Central time). Each one is the kid's allowance plus any chores logged since the last paycheck, minus progressive tax. Tax just disappears. "Pay now" on the home page pays the next paychecks early; nobody is paid again on that payday.
- **Chores** are logged from the Chores page. They can be edited or deleted until payday. After that, fix mistakes with a bank adjustment.
- **The bank** is for physical tokens going in and out, plus adjustments (which need a note).
- **The market** moves every 2 hours. It follows a hidden trend line that grows at the monthly rate set under More → Market controls, wanders around it, and now and then has a week-long downturn that recovers. Setting the price by hand restarts the trend from there.

## Deploying a change

```sh
pnpm run check
pnpm run test
pnpm run deploy
```

## Changing the database

1. Add a new file to `migrations/`, numbered after the last one (e.g. `0002_something.sql`).
2. Apply it to the live database:

   ```sh
   pnpm run db:migrate
   ```

3. Then deploy the code that uses it.

## Running it locally

```sh
cp .dev.vars.example .dev.vars
pnpm run db:migrate:local
pnpm run dev
```

`LOCAL_DEV=true` in `.dev.vars` skips the Access check. To run the cron job (market moves and payroll) once:

```sh
curl "http://localhost:8787/cdn-cgi/local/scheduled"
```
