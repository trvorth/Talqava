// What a section of the web server's answers is handed for each request.
import type { IncomingMessage, ServerResponse } from "node:http";

export interface Asked {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  /** The address after "/api", split at each slash. */
  parts: string[];
  /** The method and the first part, e.g. "GET contacts". */
  route: string;
  /** What was sent, already read: an object, empty for requests that send nothing. */
  body: any;
  /** Sends the answer, and says the request was answered. */
  send(res: ServerResponse, status: number, body: unknown, headers?: Record<string, string>): true;
  /** Runs a piece of work, turning what goes wrong into the right refusal. */
  attempt<T>(fn: () => T | Promise<T>): Promise<NonNullable<T> | { ok: boolean }>;
}
