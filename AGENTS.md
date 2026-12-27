# Workers

This project is a monorepo containing personal Cloudflare workers. Each top-level directory contains a worker:

* `mailman`: Sorts incoming email with Workers AI, files it, and sends push notifications. Sends newsletters and articles to `newspaper` through a service binding
* `linkmgr`: Web app for collecting and displaying interesting links
* `linkproc`: Queue consumer that fetches link metadata via Browser Rendering API
* `gringotts`: Web app for tracking finances and spending
* `goblin`: Queue consumer that generates merchant suggestions for gringotts transactions via Workers AI
* `tacklebox`: Static landing page for tackleboxapp.net
* `terminal`: Hono API that stores data in D1 and exposes an aggregated view for a terminal display
* `didwatch`: Cron job that sends a push notification when my DID's PLC document changes
* `blackmarket`: Allowance economy for the kids (paychecks, taxes, chores and a pretend stock market), with a React admin UI
* `brain2`: Chat-driven organizer for tasks, people and other areas of life, with Workers AI
* `idp`: Personal identity provider at idp.george.black: passkey sign-in that other apps trust
* `newspaper`: Emails a daily EPUB of new RSS articles and inbox newsletters to my Kindle, with a React UI to manage the feeds
* `tbdev`: Test worker that uses many bindings and writes example logs, traces and errors for the dashboard
* `pds`: Single-user AT Protocol Personal Data Server. It stays on wrangler and can use different Node and pnpm versions. Leave it out of repo-wide changes unless asked
  * TODO: Remove the temporary patch `pds/patches/@atcute__identity-resolver@1.2.3.patch` when a Cirrus release accepts `application/did+json` DID documents (`@atcute/identity-resolver` 3.0.2 accepts them). Without the patch or that release, Tangled fails with "DID not found". Check this at each Cirrus upgrade
  * TODO: Remove the temporary patch `pds/patches/@getcirrus__oauth-provider@0.8.0.patch` when a Cirrus release accepts any port for `http://127.0.0.1` redirect URIs (https://github.com/ascorbic/cirrus/pull/283). Without the patch or that release, `tangled auth login` fails with "redirect_uri is not registered for this client". Check this at each Cirrus upgrade

Some projects (`blackmarket`, `brain2`, `didwatch` and `newspaper`) have their own `AGENTS.md` with more instructions. Read it before you change that project.

## Commands

All projects use `pnpm`, and share the following commands (which should be run to validate changes):

* `pnpm run check`
* `pnpm run test`
* `pnpm run dryrun`

All projects deploy with `pnpm run deploy`, and Cloudflare types can be generated via `pnpm run typegen` (except `tacklebox`, which has no TypeScript). Workers Builds deploys every project on a push to `master`, except `tacklebox` and `pds`, which deploy by hand.

Each worker manages its dependencies independently. Run scripts from the worker's directory:

```sh
cd goblin
pnpm run check
pnpm run dryrun
pnpm run deploy
```

## Package setup

There is no root workspace or root `package.json`. Each worker is its own standalone pnpm project with its own `package.json`, `pnpm-lock.yaml`, and `pnpm-workspace.yaml` (used only for pnpm settings such as `allowBuilds`). Run `pnpm install` from inside the worker's directory.

Every worker pins the same pnpm and Node versions in two places:

* `package.json`, under `devEngines`, so pnpm downloads and uses the right versions automatically:

  ```json
  "devEngines": {
    "packageManager": { "name": "pnpm", "version": "12.29.0", "onFail": "download" },
    "runtime": { "name": "node", "version": "26.15.0", "onFail": "download" }
  }
  ```

* `.node-version`, containing just `26.15.0`, for version managers and Cloudflare Workers Builds (which doesn't read the Node version from `devEngines`).

Do not add a `volta` field to `package.json`. It overrides `devEngines` on machines that use Volta.

Each `package.json` has the keys `name`, `private: true`, `type`, `scripts`, `dependencies`, `devDependencies` and `devEngines`, in that order, and no `version`. The root `.gitignore` applies to every worker, so add a worker `.gitignore` only for paths that are special to that worker.

When creating a new worker, copy this setup. When upgrading pnpm or Node, update every worker at once and run `pnpm install` in each to refresh its lockfile.

## Rules

You MUST follow the rules in this list.

* Prefer using a command in the project's `package.json` instead of running it directly. i.e. `pnpm run deploy` instead of `npx wrangler deploy`.
* Always use `pnpm` and `pnpx` over `npm` and `npx`
* If the user doesn't specify which project to modify, ask before continuing
