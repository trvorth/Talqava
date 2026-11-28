// The workspace: pages, documents, notes, sheets and slides the owner and the agents share.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { HttpError, refused } from "../refusals.ts";
import { conversations } from "../store.ts";
import { orgs } from "../orgs.ts";
import { library } from "../library.ts";
import { COLUMN_TYPES, peopleOf, tables } from "../tables.ts";
import { sheets } from "../sheets.ts";
import { fromDocx, fromXlsx, toDocx, toPptx, fromPptx, toXlsx } from "../officefiles.ts";
import { listOfficeTemplates, useOfficeTemplate } from "../office-templates.ts";
import { pageTool } from "../../core/tools/page.ts";
import { changes } from "../twoadmins.ts";
import { higherLevel, policy } from "../sensitivity.ts";
import { people } from "../people.ts";
import { parseDeck, workspace, writeDeck } from "../workspace.ts";
import { transcribe } from "../speech.ts";
import { questStore } from "../quests.ts";
import { pictureReader, soundOf } from "../media.ts";
import type { Asked } from "./asked.ts";

// ---------- the workspace: pages the owner and the agents share ----------
export async function workspaceRoutes({ req, res, url, parts, route, body, send, attempt }: Asked): Promise<boolean> {
  const org = orgs.active();
  const [, area, id, sub, extra] = parts;
  // Office: documents and notes. They are pages of another kind, so every pages route works on them too.
  // Sheets: a new one (from a CSV file, or empty) and one sheet out as CSV. Everything else is the pages routes.
  if (route === "POST workspace" && area === "sheets" && !id) return send(res, 200, await attempt(() => sheets.create(org, null, { title: body.title, folder: body.folder, csv: body.csv })));
  if (route === "GET workspace" && area === "sheets" && id && sub === "csv") return send(res, 200, await attempt(() => sheets.csv(org, id, url.searchParams.get("sheet") ?? undefined)));
  // Word and Excel files, out and in. They are written and read here, with no outside library.
  if (route === "GET workspace" && area === "pages" && id && (sub === "docx" || sub === "xlsx" || sub === "pptx")) {
    let page: ReturnType<typeof workspace.get>;
    let data: Buffer;
    try {
      page = workspace.get(org, id);
      if (sub === "xlsx" && page.kind !== "sheet") throw new Error("Only a sheet can be saved as an Excel file.");
      if (sub === "docx" && page.kind === "sheet") throw new Error("A sheet is saved as an Excel file, not a Word file.");
      if (sub === "pptx" && page.kind !== "deck") throw new Error("Only slides can be saved as a PowerPoint file.");
      data = sub === "pptx" ? toPptx(page.title, parseDeck(page.markdown)) : sub === "docx" ? toDocx(page.title, page.markdown) : toXlsx(page.markdown);
    } catch (err) {
      throw refused(err);
    }
    const name = `${page.title.replace(/[^\w .-]+/g, " ").trim().slice(0, 80) || "file"}.${sub}`;
    res.writeHead(200, { "content-type": sub === "pptx" ? "application/vnd.openxmlformats-officedocument.presentationml.presentation" : sub === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" });
    return res.end(data), true;
  }
  if (route === "POST workspace" && area === "import-file") {
    return send(res, 200, await attempt(async () => {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > 30_000_000) throw new Error("That file is larger than 30 MB.");
        chunks.push(chunk as Buffer);
      }
      const name = decodeURIComponent(url.searchParams.get("name") ?? "file");
      const title = name.replace(/\.[a-z0-9]+$/i, "").slice(0, 100) || "Imported file";
      const data = Buffer.concat(chunks);
      if (/\.docx$/i.test(name)) {
        const doc = fromDocx(data);
        return workspace.create(org, null, { kind: "doc", title: doc.title || title, markdown: doc.markdown });
      }
      if (/\.xlsx$/i.test(name)) return workspace.create(org, null, { kind: "sheet", title, markdown: fromXlsx(data) });
      if (/\.pptx$/i.test(name)) {
        const deck = fromPptx(data);
        return workspace.create(org, null, { kind: "deck", title: deck.title || title, markdown: writeDeck(deck.slides) });
      }
      throw new Error("Choose a Word file (.docx), an Excel file (.xlsx) or a PowerPoint file (.pptx). Older .doc, .xls and .ppt files need saving in the newer format first.");
    }));
  }
  // Office templates, reminders that are due, and saving a web page as a note.
  if (route === "GET workspace" && area === "office-templates") return send(res, 200, listOfficeTemplates());
  if (route === "POST workspace" && area === "office-templates" && id) return send(res, 200, await attempt(() => useOfficeTemplate(org, id)));
  if (route === "GET workspace" && area === "reminders") return send(res, 200, await attempt(() => workspace.reminders(org)));
  if (route === "POST workspace" && area === "clip") {
    return send(res, 200, await attempt(async () => {
      let address: URL;
      try {
        address = new URL(String(body.url ?? "").trim());
      } catch {
        throw new Error("Give the page's full address, starting with https://.");
      }
      const text = String(await pageTool().run({ url: address.href }, { signal: AbortSignal.timeout(30_000) } as never));
      const title = (/^#\s+(.+)$/m.exec(text)?.[1] ?? /^(.{3,80})$/m.exec(text)?.[1] ?? address.hostname).trim().slice(0, 100);
      return workspace.create(org, null, { kind: "note", title, folder: "Saved from the web", markdown: `Saved from [${address.hostname}](${address.href}) on ${new Date().toISOString().slice(0, 10)}.\n\n${text.slice(0, 200_000)}` });
    }));
  }
  if (route === "GET workspace" && area === "office") return send(res, 200, { ...workspace.office(org), tree: workspace.tree(org), deleted: workspace.deleted(org), suggestions: workspace.suggestions(org) });
  if (route === "GET workspace" && !area) return send(res, 200, { tree: workspace.tree(org).filter((p) => p.kind === "page"), templates: workspace.templates(), deleted: workspace.deleted(org), suggestions: workspace.suggestions(org) });
  if (route === "GET workspace" && area === "search") return send(res, 200, workspace.search(org, null, url.searchParams.get("q") ?? "", 20));
  if (route === "POST workspace" && area === "templates" && id) return send(res, 200, await attempt(() => workspace.addTemplate(org, id)));
  if (area === "suggestions") {
    if (route === "GET workspace") return send(res, 200, workspace.suggestions(org, url.searchParams.get("page") ?? undefined, url.searchParams.get("all") ? "all" : "open"));
    if (route === "POST workspace" && id) return send(res, 200, await attempt(() => workspace.decide(org, id, body.decision, body.replace === true)));
  }
  // Tables on pages: typed columns, rows, changes agents asked for, CSV in and out.
  if (area === "tables") {
    if (route === "GET workspace" && id === "waiting") return send(res, 200, await attempt(() => tables.waiting(org)));
    if (route === "GET workspace" && !id) return send(res, 200, await attempt(() => ({ tables: tables.onPage(org, url.searchParams.get("page") ?? "").map((t) => tables.get(org, t.id)), people: peopleOf(org), types: COLUMN_TYPES })));
    if (route === "POST workspace" && !id) return send(res, 200, await attempt(() => tables.create(org, String(body.page ?? ""), body)));
    if (route === "POST workspace" && id === "import") return send(res, 200, await attempt(() => tables.importCsv(org, body)));
    if (route === "GET workspace" && id && sub === "csv") return send(res, 200, await attempt(() => tables.exportCsv(org, id)));
    if (route === "GET workspace" && id && !sub) return send(res, 200, await attempt(() => tables.get(org, id)));
    if (route === "PATCH workspace" && id && !sub) return send(res, 200, await attempt(() => tables.update(org, id, body)));
    if (route === "DELETE workspace" && id && !sub) return send(res, 200, await attempt(() => tables.remove(org, id)));
    if (route === "POST workspace" && id && sub === "rows") return send(res, 200, await attempt(() => (tables.setRow(org, null, id, { row: extra, values: body.values }), tables.get(org, id))));
    if (route === "DELETE workspace" && id && sub === "rows" && extra) return send(res, 200, await attempt(() => (tables.deleteRow(org, id, extra), tables.get(org, id))));
    if (route === "POST workspace" && id && sub === "changes" && extra) return send(res, 200, await attempt(() => tables.decide(org, id, extra, body.decision)));
  }
  if (area === "pages") {
    if (route === "POST workspace" && !id) return send(res, 200, await attempt(() => workspace.create(org, null, { parent: body.parent, title: body.title, markdown: body.markdown, icon: body.icon, kind: body.kind, folder: body.folder, tags: body.tags, level: body.level, project: body.project })));
    // With the file goes a hint when its text looks more sensitive than its level says (worked out here, from patterns).
    if (route === "GET workspace" && id && !sub) return send(res, 200, await attempt(() => ((page) => ({ ...page, levelHint: higherLevel(page.markdown, page.level) }))(workspace.get(org, id))));
    if (route === "PUT workspace" && id && !sub) return send(res, 200, await attempt(() => workspace.save(org, id, body.markdown, body.baseRev)));
    if (route === "PATCH workspace" && id && !sub) return send(res, 200, await attempt(() => workspace.update(org, id, body)));
    if (route === "DELETE workspace" && id && id !== "deleted" && !sub) return send(res, 200, await attempt(() => workspace.archive(org, id)));
    if (route === "POST workspace" && id && sub === "restore") return send(res, 200, await attempt(() => workspace.restore(org, id)));
    // Empty deleted: every deleted page is removed for good.
    if (route === "DELETE workspace" && id === "deleted" && !sub) return send(res, 200, await attempt(() => workspace.purge(org)));
    if (route === "GET workspace" && id && sub === "revisions" && !extra) return send(res, 200, await attempt(() => workspace.revisions(org, id)));
    if (route === "GET workspace" && id && sub === "revisions" && extra) return send(res, 200, await attempt(() => workspace.revision(org, id, Number(extra))));
    if (route === "POST workspace" && id && sub === "revisions" && extra) return send(res, 200, await attempt(() => workspace.restoreRevision(org, id, Number(extra))));
    if (route === "GET workspace" && id && sub === "comments") return send(res, 200, await attempt(() => workspace.comments(org, id, url.searchParams.get("all") === "1")));
    if (route === "POST workspace" && id && sub === "comments" && !extra) return send(res, 200, await attempt(() => workspace.comment(org, null, id, body.text)));
    if (route === "POST workspace" && id && sub === "comments" && extra) return send(res, 200, await attempt(() => workspace.resolveComment(org, extra)));
    if (route === "GET workspace" && id && sub === "backlinks") return send(res, 200, await attempt(() => workspace.backlinks(org, id)));
    // Photos and files attached to a note or document. They arrive as they are, and are shown the way Library files are.
    if (route === "POST workspace" && id && sub === "attachments" && !extra) {
      return send(res, 200, await attempt(async () => {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += (chunk as Buffer).length;
          if (size > 15_000_000) throw new Error("That file is larger than 15 MB. Put it in the Library instead, and mention it in the note.");
          chunks.push(chunk as Buffer);
        }
        return workspace.attach(org, id, decodeURIComponent(url.searchParams.get("name") ?? "file"), Buffer.concat(chunks));
      }));
    }
    if (route === "GET workspace" && id && sub === "attachments" && extra && !parts[5]) {
      const { file, data } = (() => {
        try {
          return workspace.attachment(org, id, extra);
        } catch (err) {
          throw new HttpError(404, (err as Error).message);
        }
      })();
      const VIEW: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", csv: "text/plain; charset=utf-8", webm: "audio/webm", m4a: "audio/mp4", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg" };
      const type = VIEW[file.type] ?? "application/octet-stream";
      // Anything that could run code is downloaded, never shown; what is shown is kept in a sandbox.
      res.writeHead(200, {
        "content-type": type,
        "content-length": String(data.length),
        "content-disposition": `${type === "application/octet-stream" || url.searchParams.get("download") === "1" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": file.type === "pdf" ? "frame-ancestors 'self'" : "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'",
        "accept-ranges": "none",
      });
      return res.end(data), true;
    }
    if (route === "GET workspace" && id && sub === "attachments" && extra && parts[5] === "words") return send(res, 200, await attempt(() => ({ words: workspace.attachmentWords(org, id, extra) })));
    if (route === "DELETE workspace" && id && sub === "attachments" && extra) return send(res, 200, await attempt(() => workspace.detach(org, id, extra)));
    // The words in an attached picture, written out by the team's AI model when the owner asks.
    if (route === "POST workspace" && id && sub === "attachments" && extra && parts[5] === "read-words") {
      return send(res, 200, await attempt(async () => {
        const reader = pictureReader(workspace.attachment(org, id, extra).level);
        const result = await workspace.readAttachment(org, id, extra, reader.see);
        return { ...result, cost: reader.cost() };
      }));
    }
    // The words said in an attached recording, written out on this computer. The page turns the recording into
    // plain sound first, so nothing here has to understand its format.
    if (route === "POST workspace" && id && sub === "attachments" && extra && parts[5] === "write-out") {
      return send(res, 200, await attempt(async () => {
        workspace.attachment(org, id, extra);
        const heard = await transcribe(await soundOf(req));
        return { ...workspace.heardAttachment(org, id, extra, heard.text), seconds: heard.seconds };
      }));
    }
    if (route === "GET workspace" && id && sub === "tasks") {
      return send(res, 200, await attempt(() => {
        workspace.get(org, id);
        return workspace.tasksOf(org, id).map((u) => ({ ...u, title: questStore.get(u.task)?.title ?? conversations.get(u.task)?.title ?? "A task", agent: questStore.get(u.task)?.bot.name ?? null }));
      }));
    }
  }
  throw new HttpError(404, "Not found.");
  return false;
}
