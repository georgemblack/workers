// Checks a DID's PLC document on a schedule and sends a push notification when it
// changes. The /data endpoint includes the rotation keys, which the plain DID
// document leaves out, so a change to who controls the identity is caught too.

const KEY = "last";

async function check(env: Cloudflare.Env) {
  const res = await fetch(`https://plc.directory/${env.DID}/data`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`plc.directory returned ${res.status}`);
  }
  const current = JSON.stringify(await res.json(), null, 2);
  const previous = await env.KV.get(KEY);

  if (previous === current) {
    console.log("no change");
    return;
  }

  // The first run has nothing to compare against, so it only saves a copy.
  if (previous !== null) {
    await notify(env);
  }
  await env.KV.put(KEY, current);
  console.log(previous === null ? "saved first copy" : "changed, alert sent");
}

async function notify(env: Cloudflare.Env) {
  const res = await fetch(env.BRRR_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "DID document changed",
      message: `${env.DID} was updated. If you didn't do this, you have 72 hours to override it with your recovery key.`,
      thread_id: "didwatch",
      open_url: `https://plc.directory/${env.DID}/log/audit`,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  // Throwing here leaves the old copy in KV, so the next run tries again.
  if (!res.ok) {
    throw new Error(`couldn't send alert: ${res.status} ${await res.text()}`);
  }
}

export default {
  // Nothing to serve. Local dev needs a fetch handler to trigger the cron.
  fetch: () => new Response("Not found", { status: 404 }),
  async scheduled(_controller, env) {
    await check(env);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
