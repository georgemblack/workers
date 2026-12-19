// Talks to Fastmail over JMAP, its JSON email API: https://jmap.io/spec-mail.html

import type { Mailbox } from "./rules";
import { clearCachedConfig, getCachedConfig, setCachedConfig } from "./state";

const SESSION_URL = "https://api.fastmail.com/jmap/session/";
const PURGATORY_NAME = "Purgatory";

export type FastmailConfig = {
  accountId: string;
  apiUrl: string;
  mailboxIds: Record<Mailbox | "inbox", string>;
};

export type Email = {
  id: string;
  from: string;
  subject: string;
  body: string;
};

// JMAP responses, trimmed to the fields this file reads.
type JmapSession = {
  primaryAccounts: Partial<Record<string, string>>;
  apiUrl: string;
};

type MailboxGetResult = {
  list: Array<{ id: string; name: string; role: string | null }>;
};

type EmailGetResult = {
  list: Array<{
    id: string;
    subject?: string | null;
    from?: Array<{ name?: string | null; email?: string | null }> | null;
    textBody?: Array<{ partId?: string | null }> | null;
    bodyValues?: Partial<Record<string, { value?: string }>> | null;
  }>;
};

type EmailSetResult = {
  notUpdated?: Partial<Record<string, { type: string; description?: string }>> | null;
};

// Any value that can be sent as JSON.
type Json = string | number | boolean | null | Array<Json> | { [key: string]: Json };

// The raw response for each method call: its name, its result, and its call ID.
type MethodResponses<Results extends Array<unknown>> = {
  [K in keyof Results]: [name: string, result: Results[K], callId: string];
};

function headers(env: Env) {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${env.FASTMAIL_API_KEY}`,
  };
}

// Sends a batch of JMAP method calls and returns each call's response, in order.
// `Results` lists the result shape expected from each call.
async function call<Results extends Array<unknown>>(
  env: Env,
  config: Pick<FastmailConfig, "apiUrl">,
  methodCalls: Array<[string, { [key: string]: Json }]>,
): Promise<MethodResponses<Results>> {
  const res = await fetch(config.apiUrl, {
    method: "POST",
    headers: headers(env),
    body: JSON.stringify({
      using: ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"],
      methodCalls: methodCalls.map(([name, args], i) => [name, args, String(i)]),
    }),
  });
  if (!res.ok) {
    throw new Error(`JMAP request failed: ${res.status}`);
  }
  const data = await res.json<{ methodResponses: MethodResponses<Results> }>();
  return data.methodResponses;
}

// Returns the account and mailbox IDs, from the cache when possible.
export async function getConfig(env: Env): Promise<FastmailConfig> {
  const cached = await getCachedConfig<FastmailConfig>(env);
  if (cached) {
    return cached;
  }
  const config = await discoverConfig(env);
  await setCachedConfig(env, config);
  return config;
}

// Forces the IDs to be looked up again next time, e.g. after a request fails because one went stale.
export const forgetConfig = clearCachedConfig;

async function discoverConfig(env: Env): Promise<FastmailConfig> {
  const res = await fetch(SESSION_URL, { headers: headers(env) });
  if (!res.ok) {
    throw new Error(`Session discovery failed: ${res.status}`);
  }
  const session = await res.json<JmapSession>();
  const accountId = session.primaryAccounts["urn:ietf:params:jmap:mail"];
  if (!accountId) {
    throw new Error("Session has no mail account");
  }
  const apiUrl = session.apiUrl;

  const [[, { list: mailboxes }]] = await call<[MailboxGetResult]>(env, { apiUrl }, [
    ["Mailbox/get", { accountId, ids: null, properties: ["id", "name", "role"] }],
  ]);
  const find = (description: string, match: (m: (typeof mailboxes)[number]) => boolean) => {
    const mailbox = mailboxes.find(match);
    if (!mailbox) {
      throw new Error(`Mailbox not found: ${description}`);
    }
    return mailbox.id;
  };

  return {
    accountId,
    apiUrl,
    mailboxIds: {
      inbox: find("inbox", (m) => m.role === "inbox"),
      archive: find("archive", (m) => m.role === "archive"),
      purgatory: find(PURGATORY_NAME, (m) => m.name === PURGATORY_NAME),
    },
  };
}

export async function getUnreadInboxEmails(
  env: Env,
  config: FastmailConfig,
): Promise<Array<Email>> {
  const [, [, { list }]] = await call<[unknown, EmailGetResult]>(env, config, [
    [
      "Email/query",
      {
        accountId: config.accountId,
        filter: { inMailbox: config.mailboxIds.inbox, notKeyword: "$seen" },
      },
    ],
    [
      "Email/get",
      {
        accountId: config.accountId,
        "#ids": { resultOf: "0", name: "Email/query", path: "/ids" },
        properties: ["id", "subject", "from", "textBody", "bodyValues"],
        fetchTextBodyValues: true,
      },
    ],
  ]);

  return list.map((email) => {
    const sender = email.from?.[0];
    const partId = email.textBody?.[0]?.partId;
    return {
      id: email.id,
      from: sender?.name ? `${sender.name} <${sender.email ?? ""}>` : sender?.email || "Unknown",
      subject: email.subject || "No subject",
      body: (partId && email.bodyValues?.[partId]?.value) || "",
    };
  });
}

type EmailContentResult = {
  list: Array<{
    id: string;
    from?: Array<{ name?: string | null; email?: string | null }> | null;
    receivedAt?: string | null;
    htmlBody?: Array<{ partId?: string | null; type?: string | null }> | null;
    textBody?: Array<{ partId?: string | null; type?: string | null }> | null;
    bodyValues?: Partial<Record<string, { value?: string }>> | null;
  }>;
};

export type EmailContent = {
  // The sender's name, or their address if there is no name.
  sender: string;
  html: string;
  text: string;
  // UTC milliseconds.
  receivedAt: number;
};

// Gets the full HTML and text of one email, for the newspaper.
export async function getEmailContent(
  env: Env,
  config: FastmailConfig,
  emailId: string,
): Promise<EmailContent> {
  const [[, { list }]] = await call<[EmailContentResult]>(env, config, [
    [
      "Email/get",
      {
        accountId: config.accountId,
        ids: [emailId],
        properties: ["id", "from", "receivedAt", "htmlBody", "textBody", "bodyValues"],
        fetchHTMLBodyValues: true,
        fetchTextBodyValues: true,
      },
    ],
  ]);
  const email = list[0];
  if (!email) {
    throw new Error(`Email not found: ${emailId}`);
  }
  // The body parts of one type, joined. An email can have more than one.
  const join = (parts: EmailContentResult["list"][number]["htmlBody"], type: string) =>
    (parts ?? [])
      .filter((part) => part.type === type && part.partId)
      .map((part) => email.bodyValues?.[part.partId ?? ""]?.value ?? "")
      .join("\n");
  const sender = email.from?.[0];
  return {
    sender: sender?.name || sender?.email || "",
    html: join(email.htmlBody, "text/html"),
    text: join(email.textBody, "text/plain"),
    receivedAt: email.receivedAt ? Date.parse(email.receivedAt) : Date.now(),
  };
}

export async function moveAndMarkRead(
  env: Env,
  config: FastmailConfig,
  emailId: string,
  mailbox: Mailbox | "inbox",
): Promise<void> {
  const [[, { notUpdated }]] = await call<[EmailSetResult]>(env, config, [
    [
      "Email/set",
      {
        accountId: config.accountId,
        update: {
          [emailId]: {
            mailboxIds: { [config.mailboxIds[mailbox]]: true },
            "keywords/$seen": true,
          },
        },
      },
    ],
  ]);
  if (notUpdated?.[emailId]) {
    throw new Error(`Could not move ${emailId}: ${JSON.stringify(notUpdated[emailId])}`);
  }
}
