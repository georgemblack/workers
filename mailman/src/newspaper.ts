// Sends newsletters and articles to the newspaper worker with a service
// binding. The newspaper worker puts them in the next newspaper for the Kindle.

import { getEmailContent } from "./fastmail";
import type { EmailContent, FastmailConfig } from "./fastmail";

// The email that the newspaper worker's addEmail method accepts.
type NewspaperEmail = EmailContent & { id: string; subject: string };

// The newspaper worker's RPC entrypoint (NewspaperService in newspaper/src/index.ts).
// The binding's generated type doesn't know its methods, because the newspaper
// worker is a different project.
interface NewspaperService extends Rpc.WorkerEntrypointBranded {
  addEmail(email: NewspaperEmail): Promise<boolean>;
}

// Returns true if the newspaper stored the email, or false if it already had it.
export async function sendToNewspaper(
  env: Env,
  config: FastmailConfig,
  email: { id: string; subject: string },
): Promise<boolean> {
  const content = await getEmailContent(env, config, email.id);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const newspaper = env.NEWSPAPER as Fetcher<NewspaperService>;
  return newspaper.addEmail({ id: email.id, subject: email.subject, ...content });
}
