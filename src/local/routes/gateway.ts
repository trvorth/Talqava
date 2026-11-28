// The gateway to AI models: every service Talqava can connect, and the ones that are.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { addKey, connect, disconnect, refreshHealth, serviceProblems, findLocal, gatewayState, setBackups } from "../gateway.ts";
import { telegramStatus } from "../telegram-chat.ts";
import { connectionProblems } from "../connector-kit.ts";
import type { Asked } from "./asked.ts";

// The gateway to AI models: every service Talqava can connect, and the ones that are.
export async function gatewayRoutes({ req, res, url, parts, route, body, send, attempt }: Asked): Promise<boolean> {
  if (req.method === "GET" && !parts[1]) return send(res, 200, await gatewayState());
  // What has stopped working: AI services, and connections to other services whose key is no longer accepted.
  if (req.method === "GET" && parts[1] === "problems") {
    // A Telegram bot that has stopped answering is a problem like any other broken connection.
    const tg = telegramStatus();
    return send(res, 200, [...serviceProblems(), ...connectionProblems(), ...(tg.state !== "off" && tg.problem ? [{ id: "telegram", name: "Telegram", problem: tg.problem, integration: "telegram" }] : [])]);
  }
  if (req.method === "POST" && parts[1] === "check") return send(res, 200, await attempt(async () => (await refreshHealth(true), serviceProblems())));
  if (req.method === "POST" && parts[1] === "find-local") return send(res, 200, await attempt(() => findLocal()));
  if (req.method === "PUT" && parts[1] === "backups") return send(res, 200, await attempt(() => setBackups(body.backups)));
  if (req.method === "POST" && parts[1] && parts[2] === "connect") return send(res, 200, await attempt(() => connect(parts[1], body)));
  if (req.method === "POST" && parts[1] && parts[2] === "keys") return send(res, 200, await attempt(() => addKey(parts[1], body.key)));
  if (req.method === "DELETE" && parts[1]) return send(res, 200, await attempt(() => disconnect(parts[1])));
  return false;
}
