// Connections: the services Talqava can sign in to, and the ones it has.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { saveConfig } from "../store.ts";
import { orgs } from "../orgs.ts";
import { mcpIntegration, setClaudeDesktop } from "../mcpintegration.ts";
import { connect, disconnect } from "../gateway.ts";
import { PUBLISH_RULES, PUBLISH_WORDS, connectSite, dailyPostPrompt, listContent, listSites, removeSite, updateSite } from "../wordpress.ts";
import { projects } from "../projects.ts";
import { addWatch, changeRules, checkConnections, pollWatches, removeWatch, setWatch, startBrowserSignIn, connectService, listServices, removeConnection, updateConnection, recentUse } from "../connector-kit.ts";
import { openrouterIntegration, openrouterModels, removeOpenRouter, saveOpenRouterKey, startOpenRouterSignIn, useOpenRouterModel } from "../openrouter.ts";
import { autoSetupGit, cloneRepository, disconnectRepository, gitIntegration, githubAccounts, githubRepos, installGit, listIntegrations, pollGithubSignIn, removeGitIntegration, startGithubSignIn, testGithub } from "../integrations.ts";
import { connectTelegram, disconnectTelegram, renewTelegramCode, telegramStatus } from "../telegram-chat.ts";
import { getConfig } from "../store.ts";
// Still in server.ts, where the engine and the schedule book live.
import { jobOwner, jobs, startFromEvent } from "../server.ts";
import { HttpError } from "../refusals.ts";
import { audit } from "../audit.ts";
import type { Asked } from "./asked.ts";

// Connections: the outside tools agents work with. Git is the first.
export async function integrationsRoutes({ req, res, url, parts, route, body, me, send, attempt }: Asked): Promise<boolean> {
  if (route === "GET integrations" && !parts[1]) return send(res, 200, await listIntegrations());
  // A service the owner would like and Talqava does not offer: noted on this computer, so it can be counted.
  if (route === "POST integrations" && parts[1] === "wanted") {
    const name = typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim().slice(0, 80) : "";
    if (!name) throw new HttpError(400, "Say which service you would like.");
    const wanted = [...(getConfig().wantedServices ?? []).filter((w) => w.name.toLowerCase() !== name.toLowerCase()), { name, at: new Date().toISOString() }].slice(-50);
    saveConfig({ wantedServices: wanted });
    audit({ actor: "owner", actorName: "You", kind: "integration", action: `Asked for a connection to ${name}` });
    return send(res, 200, { ok: true, wanted: wanted.map((w) => w.name) });
  }
  if (route === "GET integrations" && parts[1] === "git") return send(res, 200, await gitIntegration());
  if (route === "GET integrations" && parts[1] === "mcp") return send(res, 200, mcpIntegration());
  // Services built on the connector kit: one set of routes for all of them.
  if (parts[1] === "services") {
    // The address a service sends the browser back to. On this computer it is always written with "localhost",
    // which both Google and Microsoft accept for an app on the owner's own machine (Microsoft ignores its port).
    const redirect = `${req.headers["x-forwarded-proto"] === "https" ? "https" : "http"}://${String(req.headers.host).replace(/^127\.0\.0\.1(?=:|$)/, "localhost")}/api/oauth/callback`;
    if (route === "GET integrations" && !parts[2]) return send(res, 200, { services: listServices(), rules: changeRules(), redirect });
    // Recent use comes from the activity log, which members may not read (F91).
    if (route === "GET integrations" && parts[2] && parts[3] === "recent") return send(res, 200, await attempt(() => ({ recent: me?.role === "member" ? [] : recentUse(parts[2]) })));
    if (route === "POST integrations" && parts[2] && parts[3] === "sign-in") return send(res, 200, await attempt(async () => startBrowserSignIn(parts[2], body, redirect)));
    if (route === "POST integrations" && parts[2] && parts[3] === "connect") return send(res, 200, await attempt(() => connectService(parts[2], body)));
    if (route === "POST integrations" && parts[2] === "check") return send(res, 200, await checkConnections());
    // Events that start a task: set one up, pause it, remove it, or look now.
    if (route === "POST integrations" && parts[2] === "watches" && parts[3] === "look") return send(res, 200, { started: await pollWatches(startFromEvent) });
    if (route === "POST integrations" && parts[2] === "watches" && !parts[3]) return send(res, 200, await attempt(() => addWatch({ ...body, bot: jobOwner(body.bot) ?? "", org: orgs.active().id })));
    if (route === "PATCH integrations" && parts[2] === "watches" && parts[3]) return send(res, 200, await attempt(async () => setWatch(parts[3], body)));
    if (route === "DELETE integrations" && parts[2] === "watches" && parts[3]) return send(res, 200, await attempt(async () => removeWatch(parts[3])));
    if (route === "PATCH integrations" && parts[2] === "connections" && parts[3]) return send(res, 200, await attempt(async () => updateConnection(parts[3], body)));
    if (route === "DELETE integrations" && parts[2] === "connections" && parts[3]) return send(res, 200, await attempt(async () => removeConnection(parts[3])));
  }
  // WordPress: connect a site, choose what agents may do on it, see its recent posts, and set up a daily post.
  if (parts[1] === "wordpress") {
    if (route === "GET integrations" && !parts[2]) return send(res, 200, { sites: listSites(), rules: PUBLISH_RULES.map((id) => ({ id, words: PUBLISH_WORDS[id] })) });
    if (route === "POST integrations" && parts[2] === "connect") return send(res, 200, await attempt(() => connectSite(body)));
    if (route === "GET integrations" && parts[2] && parts[3] === "posts") return send(res, 200, await attempt(() => listContent(parts[2], url.searchParams.get("kind") === "page" ? "page" : "post", "", 8)));
    if (route === "PATCH integrations" && parts[2]) return send(res, 200, await attempt(() => updateSite(parts[2], body)));
    if (route === "DELETE integrations" && parts[2]) return send(res, 200, await attempt(() => removeSite(parts[2])));
    if (route === "POST integrations" && parts[2] && parts[3] === "daily") {
      return send(res, 200, await attempt(async () => {
        const site = listSites().find((x) => x.id === parts[2]);
        if (!site) throw new Error("There is no such site.");
        const hour = Math.min(23, Math.max(0, Math.floor(Number(body.hour ?? 9))));
        const days = body.days === "weekdays" ? "1-5" : "*";
        return jobs.create({ name: `Blog post for ${site.name}`, prompt: dailyPostPrompt(site, body.about), schedule: `0 ${hour} * * ${days}`, owner: jobOwner(body.owner), org: body.owner ? orgs.active().id : null });
      }));
    }
  }
  // Talking to the assistant from Telegram: a bot's token, a code to pair the owner's chat, and switching it off.
  if (route === "GET integrations" && parts[1] === "telegram") return send(res, 200, telegramStatus());
  if (route === "POST integrations" && parts[1] === "telegram" && parts[2] === "connect") return send(res, 200, await attempt(() => connectTelegram(body.token)));
  if (route === "POST integrations" && parts[1] === "telegram" && parts[2] === "code") return send(res, 200, await attempt(async () => renewTelegramCode()));
  if (route === "POST integrations" && parts[1] === "telegram" && parts[2] === "remove") return send(res, 200, await attempt(async () => disconnectTelegram()));
  if (route === "GET integrations" && parts[1] === "openrouter") return send(res, 200, await openrouterIntegration());
  if (route === "POST integrations" && parts[1] === "openrouter") {
    // Sign-in starts from the address the app is open on, so OpenRouter can send the person back to it.
    if (parts[2] === "start") return send(res, 200, await attempt(async () => startOpenRouterSignIn(`${req.headers["x-forwarded-proto"] === "https" ? "https" : "http"}://${req.headers.host}`)));
    if (parts[2] === "key") return send(res, 200, await attempt(async () => (await saveOpenRouterKey(body.key), { ok: true })));
    if (parts[2] === "use") return send(res, 200, await attempt(() => useOpenRouterModel(body.model)));
    if (parts[2] === "refresh") return send(res, 200, await attempt(async () => ({ models: (await openrouterModels(true)).length })));
    if (parts[2] === "remove") return send(res, 200, await attempt(async () => removeOpenRouter()));
  }
  if (route === "POST integrations" && parts[1] === "mcp" && parts[2] === "claude-desktop") return send(res, 200, await attempt(() => setClaudeDesktop(body.remove !== true)));
  if (route === "POST integrations" && parts[1] === "git" && parts[2] === "clone") {
    return send(res, 200, await attempt(async () => {
      const folder = await cloneRepository(body.url);
      saveConfig({ projects: [...new Set([...getConfig().projects, folder])] });
      return { path: folder };
    }));
  }
  if (route === "POST integrations" && parts[1] === "git" && parts[2] === "github-start") return send(res, 200, await attempt(() => startGithubSignIn()));
  if (route === "POST integrations" && parts[1] === "git" && parts[2] === "github-poll") return send(res, 200, await attempt(() => pollGithubSignIn()));
  if (route === "POST integrations" && parts[1] === "git" && parts[2] === "github-client") {
    return send(res, 200, await attempt(() => {
      const id = String(body.clientId ?? "").trim();
      if (id && !/^[A-Za-z0-9._-]{10,60}$/.test(id)) throw new Error("That does not look like a GitHub Client ID. It is a short code such as Ov23li… shown on the app's page on GitHub.");
      saveConfig({ githubClientId: id });
      return { ok: true };
    }));
  }
  if (route === "POST integrations" && parts[1] === "git" && parts[2] === "github-accounts") return send(res, 200, await attempt(() => githubAccounts()));
  if (route === "POST integrations" && parts[1] === "git" && parts[2] === "github-repos") return send(res, 200, await attempt(() => githubRepos(body.account)));
  if (route === "POST integrations" && parts[1] === "git" && parts[2] === "remove") return send(res, 200, await attempt(() => removeGitIntegration(body.deleteCopies === true)));
  if (route === "POST integrations" && parts[1] === "git" && parts[2] === "disconnect") return send(res, 200, await attempt(() => disconnectRepository(body.path, body.deleteCopy === true)));
  if (route === "POST integrations" && parts[1] === "git" && parts[2] === "auto") return send(res, 200, await attempt(() => autoSetupGit(body.scan === true)));
  if (route === "POST integrations" && parts[1] === "git" && parts[2] === "install") return send(res, 200, await attempt(() => installGit()));
  if (route === "POST integrations" && parts[1] === "git" && parts[2] === "test-github") return send(res, 200, await attempt(() => testGithub()));
  return false;
}
