# Newspaper

Each evening at 5 PM Central, newspaper reads a list of RSS, Atom and [JSON Feed](https://www.jsonfeed.org) feeds, takes the articles from the last 24 hours, and emails them to my Kindle as one EPUB called "Newspaper Dec 19th, 2026".

It also includes newsletters and articles from my inbox, which the `mailman` worker finds and sends here.

It lives at [newspaper.georgeblack.workers.dev](https://newspaper.georgeblack.workers.dev), behind the "Newspaper" Cloudflare Access app. The page there lists the feeds, where you add, rename and remove them, and the inbox emails that wait for the next newspaper.

## How it works

- **Feeds** are stored in the `newspaper` D1 database. When you add a URL, the worker loads it. If it is a web page and not a feed, the worker uses the feed that the page links to.
- **The cron job** runs at 22:00 and 23:00 UTC. Only the run at 5 PM in Chicago sends, so the time stays correct through daylight saving time.
- **Articles** come from the feed's own content (`content:encoded`, Atom `<content>` or JSON Feed `content_html`), or from the summary if the feed has no full text. Articles without a date are skipped. Nothing records which articles were sent: each edition is the 24 hours before the cron run.
- **Inbox emails:** mailman's Clef classifier marks newsletters and articles (category `newspaper` in `mailman/src/rules.ts`). Mailman archives them without a notification and calls `NewspaperService.addEmail` (in `src/index.ts`) through a service binding. The `emails` table keeps each one until a newspaper that includes it is sent, then deletes it. Email HTML gets more cleaning: layout tables, hidden preview text and tracking images are removed.
- **The EPUB** is made with [Quarto](https://jsr.io/@voidberg/quarto), one chapter for each article, with images included. If the book is larger than 15 MiB, it is made again without images.
- **Kindle layout:** Amazon delivers a book with a fixed layout, like a PDF (error E016), if it has anything that can't reflow. So `src/clean.ts` keeps only text elements and removes audio, video, SVG, math, embeds, links and inline styles. Tables with more than 4 columns or 12 rows become lists. Only JPEG, PNG and GIF images stay; SVG, WebP, AVIF, HEIC and images over 1.5 MB are left out.
- **Email** goes through Cloudflare Email Sending (the `EMAIL` binding) from `SENDER_EMAIL` to the `KINDLE_EMAIL` secret. The sender must be on the Kindle's approved sender list (Amazon → Manage Your Content and Devices → Preferences → Personal Document Settings).
- **`SEND_ENABLED`** must be `"true"` to send. With any other value, the worker makes the EPUB and logs what it would send.

## Deploying a change

```sh
pnpm run check
pnpm run test
pnpm run deploy
```

Workers Builds deploys on a push to `master` that changes `newspaper/`.

## Secrets

```sh
cf workers secrets update newspaper KINDLE_EMAIL
```

## Changing the database

1. Add a new file to `migrations/`, numbered after the last one (e.g. `0002_something.sql`).
2. Apply it to the live database:

   ```sh
   pnpm run db:migrate
   ```

3. Then deploy the code that uses it.

## Sending one now

The **Send now** button in the UI (`POST /api/publish`) makes and sends a newspaper immediately, from the last 24 hours of articles. To test the cron job locally:

```sh
cp .dev.vars.example .dev.vars
pnpm run db:migrate:local
pnpm run dev
# In another terminal. Time is in milliseconds. 23:00 UTC is 5 PM Chicago in winter.
curl "http://localhost:8787/cdn-cgi/local/scheduled?time=1797721200000"
```

`cf dev` loads only the variables that `cloudflare.config.ts` declares, so `LOCAL_DEV` in `.dev.vars` has no effect and the API refuses local requests. The cron job does not use the API, so it still works.
