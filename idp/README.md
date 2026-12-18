# IdP

My personal identity provider: I sign in here once with a passkey, and my other apps trust it to know it's me.

It lives at [idp.george.black](https://idp.george.black). Everything below is how to look after it.

## Deploying a change

```sh
pnpm run check
pnpm run test
pnpm run deploy
```

## Changing the database

1. Add a new file to `migrations/`, numbered after the last one (e.g. `0005_something.sql`).
2. Apply it to the live database:

   ```sh
   pnpm run db:migrate
   ```

3. Then deploy the code that uses it.

## Adding a passkey

Registration is closed by default, even while signed in. To add a passkey (a new device, for example):

1. Open registration. It closes by itself after 15 minutes.

   ```sh
   pnpm run registration:open
   ```

2. Sign in at [/admin](https://idp.george.black/admin) and click **Add passkey**.
3. Close it again when you're done:

   ```sh
   pnpm run registration:close
   ```

## Connecting a new app

1. Sign in at [/admin](https://idp.george.black/admin) and click **New client**.
2. Give it a name and the app's redirect URL(s).
3. Copy the client ID and secret into the app. The secret is only shown once; if you lose it, delete the client and make a new one.

To change a client's name, email, redirect URLs or signing algorithm later, open it in the list and click **Edit client**. Its ID, secret and auth method can't be changed.

## Signing algorithms

Each client's tokens are signed with one algorithm:

- **ES256**, the default. Every OIDC library supports it.
- **ML-DSA-44**, post-quantum ([RFC 9964](https://www.rfc-editor.org/rfc/rfc9964.html)). Few OIDC libraries support it yet, so check the app's library before switching it. Tokens are about 3.5 KB, so an app that keeps them in a cookie may break.

Pick one per client in the admin page; clients left on "Default" use ES256. Apps find the right key by the `kid` in each token's header. There are two key sets:

- `/.well-known/jwks.json` has only the ES256 keys. The discovery document points here. Some apps (like Tailscale) reject a whole key set that has a key type they don't know, such as ML-DSA's `AKP`, so ML-DSA keys stay out of it. The discovery document also leaves ML-DSA-44 out of `id_token_signing_alg_values_supported`.
- `/.well-known/jwks-all.json` has all keys, also ML-DSA. An app set to ML-DSA-44 must be given this URL as its JWKS URL, because discovery won't lead it there.

Switching a client is safe both ways: tokens it already has keep working until they expire.

ML-DSA needs the `webcrypto_modern_algorithms` compatibility flag, set in `cloudflare.config.ts`.

## Activity log

[/admin/activity](https://idp.george.black/admin/activity) lists successful sign-ins (with a passkey, and into each app), sign-outs, and changes to passkeys and clients, newest first. Click an entry to see where it came from: IP address, approximate location, network, and browser. Entries are kept for 90 days.

Opening registration with `pnpm run registration:open` changes the database directly, so it doesn't show up here.

## Secrets

These are set on the worker, not stored in the repo. Changing one takes effect right away, with no deploy needed.

| Secret              | What it is                                         | Changing it means…                                                                                |
| ------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `SIGNING_JWK`       | The ES256 key that signs sign-in tokens            | Tokens already handed out stop working, so apps may ask you to sign in again                      |
| `SIGNING_JWK_MLDSA` | The ML-DSA-44 key, for clients set to it. Optional | Same, for those clients. If it's removed, those clients can't sign in until they're switched back |
| `SESSION_SECRET`    | Signs your browser session                         | You're signed out of the idp                                                                      |
| `USER_EMAIL`        | The email address apps receive                     | Apps see the new email next sign-in                                                               |
| `BRRR_URL`          | Brrr webhook for sign-in alerts                    | Sign-in push notifications go to the new URL                                                      |

To set or change one:

```sh
# Signing keys
cf workers secrets update SIGNING_JWK --worker idp --type secret_text --text "$(pnpm -s run keygen)"
cf workers secrets update SIGNING_JWK_MLDSA --worker idp --type secret_text --text "$(pnpm -s run keygen ML-DSA-44)"

# Session secret
cf workers secrets update SESSION_SECRET --worker idp --type secret_text --text "$(openssl rand -hex 32)"

# Email
cf workers secrets update USER_EMAIL --worker idp --type secret_text --text "you@example.com"

# Brrr webhook for sign-in push notifications
cf workers secrets update BRRR_URL --worker idp --type secret_text --text "https://api.brrr.now/v1/br_usr_..."
```

## Getting back in if every passkey is lost

Normally there's no way to register a passkey without already being signed in. To get back in, temporarily turn on the bootstrap secret:

1. Add `BOOTSTRAP_SECRET: bindings.secret(),` to `env` in `cloudflare.config.ts`.
2. Set it and deploy:

   ```sh
   cf workers secrets update BOOTSTRAP_SECRET --worker idp --type secret_text --text "$(openssl rand -hex 32)"
   pnpm run deploy
   ```

3. Open registration (`pnpm run registration:open`), go to [/register](https://idp.george.black/register), paste the secret, and add your passkey. This only works while no passkeys exist, so delete old ones from the `credentials` table first if needed.
4. Turn it back off: remove the line from `cloudflare.config.ts`, then delete the secret and deploy.

   ```sh
   cf workers secrets delete BOOTSTRAP_SECRET --worker idp
   pnpm run deploy
   ```

## Setting it up from scratch

Only needed if the idp is ever rebuilt somewhere new.

1. Create a D1 database, and put its ID in `cloudflare.config.ts` and the `db:*` / `registration:*` scripts in `package.json`.
2. Apply the migrations: `pnpm run db:migrate`
3. Set `SIGNING_JWK`, `SESSION_SECRET` and `USER_EMAIL` (see [Secrets](#secrets)).
4. Deploy: `pnpm run deploy`
5. Add your first passkey with the bootstrap secret (see [Getting back in](#getting-back-in-if-every-passkey-is-lost)).
