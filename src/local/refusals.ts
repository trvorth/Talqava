// How the web server says no: a refusal with its status, and telling the owner's mistakes from Talqava's own faults.

/** A refusal to send back, with its HTTP status. */
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Turns something that went wrong into the answer to send. A refusal the stores wrote for the owner ("Give the
 * person's name.") is their mistake to fix: 400, with those words. A fault in Talqava's own code (reading a field of
 * nothing, a name that does not exist) is not: it is written to the log with where it happened, and the owner is
 * told plainly that the fault is ours, instead of being shown a line of code as if they had caused it.
 */
export function refused(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  if (err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError || err instanceof SyntaxError) {
    console.error("Talqava: a fault while answering a request:", err);
    return new HttpError(500, "Something went wrong inside Talqava, not with what you did. The details are in its log; reporting the problem helps us fix it.");
  }
  return new HttpError(400, (err as Error)?.message || "That could not be done.");
}
