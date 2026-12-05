import type { MiddlewareHandler } from "hono";
import { createRemoteJWKSet, jwtVerify } from "jose";

// Cloudflare Access sits in front of the whole site (the "Black Market" Access
// app). As a second lock, the worker also checks the token Access adds to each
// API request it lets through, so a misconfigured or deleted Access app doesn't
// expose any data. The admin UI's files are served without the worker and hold
// no data, so they aren't checked here.
//
// `ctx.access` can't be used instead: Cloudflare doesn't pass it to Workers
// that serve static assets, which this one does.

const ACCESS_TEAM_DOMAIN = "https://georgeblack.cloudflareaccess.com";

// Access's public signing keys, fetched once and cached by jose.
const accessKeys = createRemoteJWKSet(new URL(`${ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`));

export const requireAccess: MiddlewareHandler<{ Bindings: Cloudflare.Env }> = async (c, next) => {
  // Set only in .dev.vars, for running locally where there's no Access.
  if (c.env.LOCAL_DEV === "true") {
    return next();
  }
  if (!c.env.ACCESS_AUD) {
    return c.json({ error: "Access isn't set up yet." }, 503);
  }
  const token = c.req.header("cf-access-jwt-assertion");
  if (!token) {
    return c.json({ error: "Forbidden" }, 403);
  }
  try {
    await jwtVerify(token, accessKeys, { issuer: ACCESS_TEAM_DOMAIN, audience: c.env.ACCESS_AUD });
  } catch {
    return c.json({ error: "Forbidden" }, 403);
  }
  return next();
};
