// A stand-in for the "cloudflare:workers" module in tests, which run in Node.
// vite.config.ts uses it in place of the real module.

export class WorkerEntrypoint<Env> {
  constructor(
    readonly ctx: unknown,
    readonly env: Env,
  ) {}
}
