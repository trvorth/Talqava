// HTTP calls with stored secrets. The model writes {{secret:NAME}}; the value
// is filled in here, outside its view, and only for the host the secret is tied to.
import { clip, defineTool } from "../tooling.ts";
import { webRules } from "./page.ts";
import { webRequest, type WebResponse } from "./net.ts";
import type { MaybePromise, Secret, Tool } from "../types.ts";

type Secrets = Record<string, Secret>;
const PLACEHOLDER = /\{\{secret:([A-Za-z0-9_]+)\}\}/g;

export function fillSecrets(text: string, host: string, secrets: Secrets): string {
  return String(text).replace(PLACEHOLDER, (_, name: string) => {
    const secret = secrets[name];
    if (!secret) throw new Error(`No secret named ${name}. The user can add it under Settings.`);
    const allowed = secret.host.toLowerCase();
    if (host !== allowed && !host.endsWith(`.${allowed}`)) {
      throw new Error(`Secret ${name} may only be sent to ${secret.host}, not ${host}.`);
    }
    return secret.value;
  });
}

/**
 * Every form a host might send a secret back in: as it is, URL- and form-encoded, JSON-escaped, HTML-escaped and in
 * base64. Matching only the exact bytes let an echoed, encoded key reach the model (F77, F42).
 */
export function secretForms(value: string): string[] {
  if (!value || value.length < 4) return [];
  const json = JSON.stringify(value).slice(1, -1);
  const html = value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const b64 = Buffer.from(value).toString("base64");
  const forms = [value, encodeURIComponent(value), encodeURIComponent(value).replace(/%20/g, "+"), value.replace(/ /g, "+"), encodeURI(value), json, json.replace(/\//g, "\\/"), html, b64, b64.replace(/=+$/, ""), Buffer.from(value).toString("base64url")];
  return [...new Set(forms)].sort((a, b) => b.length - a.length);
}
export function hideSecretForms(text: string, secrets: Secrets): string {
  let out = String(text);
  for (const secret of Object.values(secrets)) for (const form of secretForms(secret.value)) out = out.split(form).join("[secret]");
  return out;
}

interface HttpInput {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

/**
 * `allowPrivate` lets the tool reach this computer and the local network. It is off everywhere in the app: Talqava's
 * own server answers on this computer, and a request from an agent would be treated as the owner's (finding F1).
 */
export function httpTool(getSecrets: () => MaybePromise<Secrets>, options: { allowPrivate?: boolean } = {}): Tool {
  return defineTool<HttpInput>({
    name: "http_request",
    description:
      "Call an HTTP API. To use a stored API key, write {{secret:NAME}} in the URL, a header value or the body; it is filled in outside your view and only for the host that secret is tied to. You never see secret values.",
    properties: {
      method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] },
      url: { type: "string" },
      headers: { type: "object", description: "Header names to values." },
      body: { type: "string", description: "Request body as text (JSON should be a JSON string)." },
    },
    required: ["method", "url"],
    // A secret put in the address is where hosts echo it back (in links and errors), so that call asks first (F77).
    needsApproval: (input) => !["GET", "HEAD"].includes(input.method) || inAddress(input),
    effect: (input) => (["GET", "HEAD"].includes(input.method) && !inAddress(input) ? "read" : "send"),
    async run(input, context) {
      const secrets = await getSecrets();
      try {
        return await call(input, context.signal, secrets);
      } catch (err) {
        // An error can quote the filled address or header (with the key in it): it is cleaned like a reply (F42).
        throw new Error(hideSecretForms((err as Error).message, secrets));
      }
    },
  });

  async function call(input: HttpInput, signal: AbortSignal, secrets: Secrets): Promise<string> {
    {
      // The host is fixed before any secret is filled in, so a secret cannot change where it is sent.
      const shape = new URL(input.url.replace(PLACEHOLDER, "x"));
      const host = shape.hostname.toLowerCase();
      if (shape.username || shape.password) throw new Error("Put a key in a header, not in the address before the host.");
      const url = new URL(fillSecrets(input.url, host, secrets));
      if (url.hostname.toLowerCase() !== host) throw new Error("A secret may not change the host of the URL.");
      if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only http and https URLs are supported.");
      // A key is sent only over https, and never as a user name or password in the address (F75, F42).
      const usesSecret = [input.url, input.body ?? "", ...Object.values(input.headers ?? {})].some((t) => new RegExp(PLACEHOLDER.source).test(String(t)));
      // Plain http only to this computer, and only where the tool may reach it at all (never in the app; tests).
      const plainOk = (at: URL) => at.protocol === "https:" || (Boolean(options.allowPrivate) && ["127.0.0.1", "localhost", "[::1]"].includes(at.hostname));
      if (usesSecret && !plainOk(url)) throw new Error("A stored secret is only sent over https. Use the https:// address.");

      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(input.headers ?? {})) headers[key] = fillSecrets(value, host, secrets);
      const body = input.body === undefined ? undefined : fillSecrets(input.body, host, secrets);

      // Redirects are followed by hand, one hop at a time, so that a key bound to one host is never carried to
      // another, and so that an organization's approved sites hold for every hop, not only the first address.
      let target = url;
      let method = input.method;
      let sendHeaders: Record<string, string> = headers;
      let sendBody = ["GET", "HEAD"].includes(method) ? undefined : body;
      let response: WebResponse;
      for (let hop = 0; ; hop++) {
        const at = target.hostname.toLowerCase();
        if (webRules.allowed && !webRules.allowed(at)) throw new Error(`${at} is not one of the sites this organization approves, so the request was not sent${hop ? " (the first address redirected there)" : ""}.`);
        // Refuses this computer, the local network and cloud metadata after the name is looked up, at every hop.
        response = await webRequest(target, { method, headers: sendHeaders, body: sendBody, signal: AbortSignal.any([AbortSignal.timeout(60_000), signal]), allowPrivate: options.allowPrivate });
        const location = response.headers.get("location");
        if (!(response.status >= 300 && response.status < 400 && location)) break;
        if (hop >= 5) throw new Error("Too many redirects.");
        const next = new URL(location, target);
        if (!["http:", "https:"].includes(next.protocol)) throw new Error("Only http and https URLs are supported.");
        if (usesSecret && !plainOk(next)) throw new Error("The address redirected to plain http, so the stored secret was not sent there.");
        if (next.origin !== target.origin) {
          // Another site: nothing that was meant for the first one goes along.
          sendHeaders = {};
          sendBody = undefined;
          method = "GET";
        } else if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
          method = "GET";
          sendBody = undefined;
        }
        target = next;
      }
      const text = hideSecretForms(await response.text(), secrets);
      return `HTTP ${response.status} ${response.statusText}\ncontent-type: ${response.headers.get("content-type") || "unknown"}\n\n${clip(text, 20_000)}`;
    }
  }
}

const inAddress = (input: HttpInput) => new RegExp(PLACEHOLDER.source).test(String(input.url ?? ""));
