// Clef scores each category from 0 to 1, and a category counts as matched above this threshold.
// It's set high so that when Clef is unsure, the email stays in the inbox.
export const MATCH_THRESHOLD = 0.8;

export type Mailbox = "archive" | "purgatory";

type Rule = {
  // The yes/no question Clef answers about the email.
  question: string;
  // Where a matching email is moved (and marked as read).
  mailbox: Mailbox;
  // Shown at the start of the notification.
  emoji: string;
  // Defaults to always notifying.
  shouldNotify?: () => boolean;
  // Send the email to the newspaper worker, which puts it in the next
  // newspaper for the Kindle. There is no notification.
  newspaper?: boolean;
};

// Listed in priority order: an email is handled by the first category it matches.
// Archive categories come first, then Purgatory. Emails that match nothing stay unread in the inbox.
export const CATEGORIES = {
  bill: {
    question:
      "Is this email a bill, invoice, statement, or payment reminder for the recipient, such as an amount due or an upcoming payment?",
    mailbox: "archive",
    emoji: "🧾",
  },
  order: {
    question:
      "Is this email about an order the recipient placed, such as a confirmation, receipt, shipping or delivery update, or return/refund?",
    mailbox: "archive",
    emoji: "📦",
  },
  travel: {
    question:
      "Is this email about a trip or reservation the recipient booked, such as a flight, hotel, rental car, or restaurant confirmation, itinerary change, or check-in reminder?",
    mailbox: "archive",
    emoji: "✈️",
  },
  capital_one: {
    question:
      "Is this a Capital One alert about a purchase or transaction on the recipient's card or account?",
    mailbox: "purgatory",
    emoji: "💳",
  },
  security: {
    question:
      "Is this an automated security or account alert, such as a new sign-in, new device, password change, or change to account settings? One-time verification codes don't count.",
    mailbox: "purgatory",
    emoji: "🔐",
  },
  terms: {
    question:
      "Is this a company announcing changes to its terms of service, privacy policy, or user agreement?",
    mailbox: "purgatory",
    emoji: "📜",
  },
  // Before promo, which also matches newsletters.
  newspaper: {
    question:
      "Is this email a newsletter or an article that is meant to be read for its writing, such as news, analysis, an essay, or commentary from a publication or writer? Ads, sales, product announcements, and account or order emails don't count.",
    mailbox: "archive",
    emoji: "🗞️",
    newspaper: true,
  },
  promo: {
    question: "Is this email an ad, sale, offer, or other marketing message, or a newsletter?",
    mailbox: "purgatory",
    emoji: "📰",
  },
  capmetro: {
    question:
      "Is this a CapMetro (Austin transit) service alert about MetroRail, such as delays, disruptions, or schedule changes?",
    mailbox: "purgatory",
    emoji: "🚆",
    shouldNotify: isWednesdayOrThursday,
  },
} satisfies Record<string, Rule>;

function isCategory(name: string): name is Category {
  return Object.hasOwn(CATEGORIES, name);
}

// Every category name, in priority order.
export const CATEGORY_NAMES = Object.keys(CATEGORIES).filter(isCategory);

export type Category = keyof typeof CATEGORIES;

export type Action = {
  category: Category;
  mailbox: Mailbox;
  emoji: string;
  notify: boolean;
  newspaper: boolean;
};

// Returns what to do with an email given the categories it matched, or null to leave it in the inbox.
export function decide(matches: Set<Category>): Action | null {
  for (const category of CATEGORY_NAMES) {
    if (!matches.has(category)) {
      continue;
    }
    const rule: Rule = CATEGORIES[category];
    const { mailbox, emoji, shouldNotify, newspaper = false } = rule;
    // An email that goes to the newspaper is read on the Kindle, so it gets no notification.
    const notify = !newspaper && (shouldNotify?.() ?? true);
    return { category, mailbox, emoji, notify, newspaper };
  }
  return null;
}

function isWednesdayOrThursday(): boolean {
  // Days of the week are numbered from Monday (1), so Wednesday is 3 and Thursday is 4.
  const { dayOfWeek } = Temporal.Now.plainDateISO("America/Chicago");
  return dayOfWeek === 3 || dayOfWeek === 4;
}
