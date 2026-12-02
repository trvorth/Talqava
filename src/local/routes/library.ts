// The library: the organization's own files, by folder, with who may read each.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { HttpError } from "../refusals.ts";
import { pictureReader } from "../media.ts";
import fs from "node:fs";
import path from "node:path";
import { orgs } from "../orgs.ts";
import { EVERYONE, ensureFolders, library, libraryFolder, syncLibrary } from "../library.ts";
import { drive } from "../drive.ts";
import { execFile } from "node:child_process";
import { levelOf, policy } from "../sensitivity.ts";
import type { Asked } from "./asked.ts";

/** Kinds of file Talqava opens in this computer's own app: documents, pictures, music and video, never programs (F7). */
const LAUNCHABLE = new Set(["pdf", "txt", "md", "csv", "tsv", "rtf", "doc", "docx", "odt", "xls", "xlsx", "ods", "ppt", "pptx", "odp", "key", "pages", "numbers", "png", "jpg", "jpeg", "gif", "webp", "heic", "tif", "tiff", "bmp", "svg", "mp3", "m4a", "wav", "aac", "flac", "ogg", "mp4", "mov", "m4v", "webm", "avi", "epub"]);

export async function libraryRoutes({ req, res, url, parts, route, body, me, send, attempt }: Asked): Promise<boolean> {
  const org = orgs.active();
  // A file dropped into the library arrives as it is, not as JSON.
  if (route === "POST library" && parts[1] === "upload") {
    return send(res, 200, await attempt(async () => {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > 60_000_000) throw new Error("That file is larger than 60 MB. Put it in the library folder yourself; very large files are skipped.");
        chunks.push(chunk as Buffer);
      }
      const name = decodeURIComponent(url.searchParams.get("name") ?? "file");
      const folder = url.searchParams.get("folder") ?? EVERYONE;
      // Replacing keeps what was there as an earlier version (drive.ts); otherwise a taken name gets a number.
      if (url.searchParams.get("replace") === "1") return drive.replace(org, `${folder}/${name}`, Buffer.concat(chunks));
      return library.add(org, name, Buffer.concat(chunks), folder);
    }));
  }
  // Who may use a file or folder, as the page sends it: every agent, some departments and agents, private, or as its folder says.
  const accessFrom = (b: any) => (b.mode === "inherit" ? null : b.mode === "private" ? { private: true } : b.mode === "everyone" ? { everyone: true } : { everyone: false, departments: b.departments, agents: b.agents });
  const items = (list: unknown) => (Array.isArray(list) ? list : []).map((i: any) => ({ kind: i?.kind === "folder" ? ("folder" as const) : ("file" as const), path: String(i?.path ?? "") }));
  if (route === "GET library" && !parts[1]) {
    const changed = await syncLibrary(org).catch((err) => ({ error: (err as Error).message }));
    const departments = [...new Set(org.members.map((m) => m.department))].sort();
    return send(res, 200, { organization: org.name, folder: libraryFolder(org.id), departments, agents: org.members.map((m) => m.bot), documents: library.list(org), folders: library.folders(org), deleted: library.deleted(org), stats: library.stats(org), changed });
  }
  if (route === "GET library" && parts[2] === "raw") {
    // The file itself, to show in the app. Anything that could run code is sent as plain text or kept in a sandbox.
    const { doc, full } = (() => {
      try {
        return library.file(org, Number(parts[1]));
      } catch (err) {
        throw new HttpError(404, (err as Error).message);
      }
    })();
    const VIEW: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg" };
    const type = VIEW[doc.type] ?? (doc.readable ? "text/plain; charset=utf-8" : "application/octet-stream");
    res.writeHead(200, {
      "content-type": type,
      "content-length": String(fs.statSync(full).size),
      "content-disposition": `${type === "application/octet-stream" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": doc.type === "pdf" ? "frame-ancestors 'self'" : "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'",
    });
    fs.createReadStream(full).pipe(res);
    return true;
  }
  if (route === "POST library" && parts[1] === "download") {
    // One file as it is, or several files and folders as one zip, to save on this computer.
    const chosen = items(body.items);
    const one = chosen.length === 1 && chosen[0].kind === "file" ? library.list(org).find((d) => d.path === chosen[0].path) : undefined;
    const data = await attempt(() => (one ? fs.readFileSync(library.file(org, one.id).full) : drive.zip(org, chosen)));
    if (!Buffer.isBuffer(data)) return send(res, 400, data);
    const name = one ? one.name : `${chosen.length === 1 ? chosen[0].path.split("/").pop() : "Files"}.zip`;
    res.writeHead(200, { "content-type": one ? "application/octet-stream" : "application/zip", "content-length": String(data.length), "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, "x-file-name": encodeURIComponent(name), "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(data);
    return true;
  }
  if (route === "GET library" && parts[2] === "text") return send(res, 200, await attempt(() => library.read(org, null, Number(parts[1]), 1, 60_000)));
  if (route === "POST library" && parts[1] === "search") {
    return send(res, 200, await attempt(async () => {
      await syncLibrary(org);
      const as = typeof body.as === "string" && body.as ? body.as : null;
      return { hits: library.search(org, as, String(body.query ?? ""), 8) };
    }));
  }
  if (route === "POST library" && parts[1] === "open") {
    return send(res, 200, await attempt(() => {
      // Shows a folder (or one file, selected) in the computer's own file browser.
      const root = ensureFolders(org);
      const file = body.id !== undefined ? library.file(org, Number(body.id)).full : null;
      const folder = file ? null : path.resolve(root, ...String(body.path ?? "").split("/").filter((x) => x && x !== ".."));
      if (folder && folder !== root && !folder.startsWith(root + path.sep)) throw new Error("That is not in the library.");
      const [command, args] = process.platform === "darwin" ? ["open", file ? ["-R", file] : [folder!]] : process.platform === "win32" ? ["explorer", file ? [`/select,${file}`] : [folder!]] : ["xdg-open", [file ? path.dirname(file) : folder!]];
      execFile(command, args, () => {});
      return { folder: root };
    }));
  }
  if (route === "POST library" && parts[1] === "launch") {
    // Opens a file in the app this computer uses for it (Preview, Word, Excel…).
    // Only the owner or an administrator, and only a document, picture or recording by the name it has on disk now.
    if (me && me.role !== "owner" && me.role !== "admin") throw new HttpError(403, "Only the owner or an administrator opens files on the computer Talqava runs on.");
    return send(res, 200, await attempt(() => {
      const { full } = library.file(org, Number(body.id));
      if (!LAUNCHABLE.has(path.extname(full).slice(1).toLowerCase())) throw new Error("Talqava opens documents, pictures, music and videos this way. Open this kind of file from your computer's own file browser.");
      const [command, args] = process.platform === "darwin" ? ["open", [full]] : process.platform === "win32" ? ["explorer.exe", [full]] : ["xdg-open", [full]];
      execFile(command, args, () => {});
      return { ok: true };
    }));
  }
  if (route === "POST library" && parts[1] === "folders") return send(res, 200, await attempt(() => library.makeFolder(org, body.parent, body.name)));
  if (route === "POST library" && parts[1] === "move") return send(res, 200, await attempt(() => library.move(org, items(body.items), body.to, body.name)));
  if (route === "POST library" && parts[1] === "delete") return send(res, 200, await attempt(async () => (await library.remove(org, items(body.items)), { ok: true })));
  if (route === "POST library" && parts[1] === "restore") return send(res, 200, await attempt(() => library.restore(org, body.id)));
  if (route === "POST library" && parts[1] === "purge") return send(res, 200, await attempt(() => library.purge(org, body.all === true ? "all" : body.id)));
  if (route === "PATCH library" && parts[1] && parts[1] !== "folder" && body.level !== undefined) return send(res, 200, await attempt(() => library.setLevel(org, Number(parts[1]), body.level)));
  if (route === "PATCH library" && parts[1] === "folder") return send(res, 200, await attempt(() => library.setFolderAccess(org, body.path, accessFrom(body))));
  if (route === "PATCH library" && parts[1]) return send(res, 200, await attempt(() => library.setAccess(org, Number(parts[1]), body.mode ? accessFrom(body) : body.folderDecides === true ? null : { everyone: body.everyone === true, departments: body.departments, agents: body.agents })));
  // The words in a picture, written out by the team's AI model when the owner asks. The picture is sent to that
  // model's service, so its sensitivity level must allow that, and the model must be one that can look at pictures.
  if (route === "POST library" && parts[1] && parts[2] === "read-picture") {
    return send(res, 200, await attempt(async () => {
      const doc = library.list(org).find((d) => d.id === Number(parts[1]));
      if (!doc) throw new Error("There is no such document in the library.");
      const reader = pictureReader(levelOf(doc.level));
      const result = await library.readPicture(org, doc.id, reader.see);
      return { ...result, cost: reader.cost() };
    }));
  }
  if (route === "DELETE library" && parts[1]) return send(res, 200, await attempt(async () => (await library.remove(org, Number(parts[1])), { ok: true })));
  return false;
}
