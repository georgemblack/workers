// A problem with what was asked for, like withdrawing more than a kid has.
// The API turns these into a 400 response with the message shown to you.
export class UserError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

// D1 reports a failed CHECK constraint (a balance going below zero) like this.
export function isCheckFailure(error: unknown): boolean {
  return error instanceof Error && error.message.includes("CHECK constraint failed");
}

export function isUniqueFailure(error: unknown): boolean {
  return error instanceof Error && error.message.includes("UNIQUE constraint failed");
}
