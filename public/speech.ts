// Speech to text on this computer: the microphone button and the one-time download.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { AUDIO_TYPES, IMAGE_TYPES, KIND_COLORS, VIDEO_TYPES, accessLabel, api, attempt, fill, h, libBase, libDialog, libIcon, libParent, loadCrew, sizeWords, state, toast, ui } from "/app.js";
import { LEVEL_NAMES, inFiles } from "/workspace.js";
import { shortWhen } from "/words.js";

/** Any recording as the plain sound the speech program takes: one channel, 16,000 samples a second, 16 bits (WAV). */
export async function toPlainSound(blob) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx || !window.OfflineAudioContext) throw new Error("This computer or browser cannot prepare sound for writing out.");
  const ctx = new Ctx();
  let heard;
  try {
    heard = await ctx.decodeAudioData(await blob.arrayBuffer());
  } catch {
    throw new Error("That recording could not be read. Try recording it again.");
  } finally {
    ctx.close();
  }
  if (heard.duration > 1200) throw new Error("That recording is longer than twenty minutes. Write out a shorter one.");
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(heard.duration * 16000)), 16000);
  const source = off.createBufferSource();
  source.buffer = heard;
  source.connect(off.destination);
  source.start();
  const samples = (await off.startRendering()).getChannelData(0);
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, word) => [...word].forEach((ch, i) => out.setUint8(at + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  out.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVEfmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, 16000, true);
  out.setUint32(28, 32000, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  text(36, "data");
  out.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return new Blob([out], { type: "audio/wav" });
}

/** Sends plain sound to be written out and returns the server's answer. */
export async function writeOut(path, sound) {
  const res = await fetch(`/api/${path}`, { method: "POST", headers: { "content-type": "audio/wav" }, body: sound });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "That could not be written out.");
  return data;
}

/**
 * Whether speech can be written out now. The first time, it explains the one download and waits for it.
 * Resolves true when ready; false when the owner cancels or this copy of Talqava cannot do it.
 */
export async function speechReady() {
  let info = await api("GET", "speech");
  if (info.state === "ready") return true;
  if (info.state === "unavailable") return (toast("This copy of Talqava cannot write out speech yet: it was built without the speech program."), false);
  const pick = h("select", { id: "speech-model", "aria-label": "Speech model" }, info.models.map((m) => h("option", { value: m.id, selected: m.id === info.model }, `${m.name}, ${m.mb} MB`)));
  const about = h("span", { class: "note small" });
  const say = () => (about.textContent = info.models.find((m) => m.id === pick.value)?.about ?? "");
  pick.addEventListener("change", say);
  say();
  const body = h(
    "div",
    { class: "composeform" },
    h("p", { class: "note" }, "Talqava writes out what you say on this computer. Nothing you say is sent anywhere, and it costs nothing to use."),
    h("p", { class: "note" }, "It needs one download first: the speech model. It is kept on this computer."),
    h("label", {}, "Speech model", pick, about),
  );
  const chosen = await libDialog("Write out speech", body, [["Download", () => pick.value, true]]);
  if (!chosen) return false;
  await api("POST", "speech/model", { model: chosen });
  // The download carries on in the background; this waits for it, saying how far it is.
  const status = h("p", { class: "note", role: "status" }, "Downloading the speech model…");
  const waiting = h("dialog", { class: "needs libdialog" }, h("h2", {}, "Downloading the speech model"), status, h("p", { class: "note small" }, "You can keep using Talqava; this closes by itself when it is done."), h("div", { class: "row end" }, h("button", { class: "plain", onclick: () => waiting.close() }, "Hide")));
  document.body.append(waiting);
  waiting.showModal();
  try {
    for (;;) {
      await new Promise<any>((r) => setTimeout(r, 1000));
      info = await api("GET", "speech");
      if (info.download?.problem) throw new Error(`The speech model could not be downloaded. ${info.download.problem}`);
      if (info.state === "ready" && !info.download) return true;
      status.textContent = `Downloading the speech model… ${info.download?.percent ?? 0}%`;
    }
  } finally {
    waiting.close();
    waiting.remove();
  }
}

/**
 * A microphone button for a text box: press, speak, press again, and what was said is added to the box.
 * The words are written out on this computer.
 */
export function micButton(box, cls = "") {
  const MIC = "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7";
  let recorder: any = null;
  const button = h("button", { type: "button", class: `plain micbutton ${cls}`, "aria-label": "Speak instead of typing", title: "Speak instead of typing. Your words are written out on this computer." });
  button.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${MIC}"/></svg>`;
  const idle = () => ((recorder = null), button.classList.remove("recording", "working"), (button.disabled = false), button.setAttribute("aria-label", "Speak instead of typing"));
  const start = async () => {
    if (!(await speechReady())) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error("This computer or browser cannot record sound here.");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {
      throw new Error("The microphone could not be used. Allow Talqava to use the microphone (on a Mac: System Settings › Privacy & Security › Microphone), then try again.");
    });
    const parts: any[] = [];
    recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64000 });
    const limit = setTimeout(() => recorder?.stop(), 300_000);
    recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
    recorder.onstop = async () => {
      clearTimeout(limit);
      stream.getTracks().forEach((t) => t.stop());
      const type = (recorder?.mimeType || "audio/webm").split(";")[0];
      button.classList.remove("recording");
      button.classList.add("working");
      button.disabled = true;
      try {
        if (!parts.length) return;
        const heard = await writeOut("speech/write-out", await toPlainSound(new Blob(parts, { type })));
        if (!heard.text) return toast("No words were heard. Try again, a little closer to the microphone.");
        const at = box.selectionStart ?? box.value.length;
        const before = box.value.slice(0, at);
        box.value = `${before}${before && !/\s$/.test(before) ? " " : ""}${heard.text}${box.value.slice(box.selectionEnd ?? at)}`;
        box.dispatchEvent(new Event("input", { bubbles: true }));
        box.focus();
      } catch (err) {
        toast((err as Error).message);
      } finally {
        idle();
      }
    };
    recorder.start(1000);
    button.classList.add("recording");
    button.setAttribute("aria-label", "Stop and write out what you said");
  };
  button.addEventListener("click", () => (recorder ? recorder.state === "recording" && recorder.stop() : start().catch((err) => (idle(), toast(err.message)))));
  return button;
}

/** Asks who may use one or more files or folders. Resolves with a body for the server, or null. */
async function askAccess(lib, bots, targets) {
  const first = targets[0].item;
  const current = targets.length === 1 ? (first.accessSet ? (first.access.private ? "private" : first.access.everyone ? "everyone" : "some") : "inherit") : "everyone";
  const choice = (value, title, text) => h("label", { class: `accesschoice ${value}` }, h("input", { type: "radio", name: "libaccess", value, checked: value === current }), h("span", {}, h("b", {}, title), h("span", { class: "note small" }, text)));
  const depts = lib.departments.map((d) => [d, h("input", { type: "checkbox", checked: first.access.departments.includes(d) && !first.access.private })]);
  const agents = lib.agents.filter((a) => bots.has(a)).map((a) => [a, h("input", { type: "checkbox", checked: first.access.agents.includes(a) })]);
  const pick = h("div", { class: "accessgrid" }, h("div", {}, h("div", { class: "label" }, "Departments"), depts.map(([d, box]) => h("label", { class: "power" }, box, d))), h("div", {}, h("div", { class: "label" }, "Individual agents"), h("div", { class: "agentpick" }, agents.map(([a, box]) => h("label", { class: "power" }, box, bots.get(a).name)))));
  const body = h(
    "div",
    { class: "accesschoices" },
    h("p", { class: "note" }, targets.length === 1 ? `For “${first.name}”${targets[0].kind === "folder" ? " and everything inside it, unless something inside has its own setting" : ""}.` : `For the ${targets.length} items you selected.`),
    choice("everyone", "All agents can use it", "Every agent may search and read it."),
    choice("some", "Only some departments or agents", "Choose who below."),
    pick,
    choice("private", "Private: locked from AI", "No agent ever sees it, finds it or reads it. Only you, in this app."),
    targets.some((t) => t.item.path.includes("/") || t.kind === "file") ? choice("inherit", "Same as its folder", "Follows the folder it is in.") : null,
  );
  for (const [, box] of [...depts, ...agents]) box.addEventListener("change", () => (body.querySelector('input[value="some"]').checked = true));
  return libDialog("Who can use this?", body, [["Save", () => ({ mode: body.querySelector('input[name="libaccess"]:checked')?.value ?? "everyone", departments: depts.filter(([, b]) => b.checked).map(([d]) => d), agents: agents.filter(([, b]) => b.checked).map(([a]) => a) }), true]]);
}

/** Asks which folder to move things to. Resolves with its path ("" for the top of the library), or null. */
function askFolder(lib, moving) {
  const blocked = (p) => moving.some((m) => m.kind === "folder" && (p === m.path || p.startsWith(`${m.path}/`)));
  let chosen: any = null;
  const list = h("div", { class: "folderpick", role: "listbox", "aria-label": "Folders" });
  const rows = [{ path: "", name: "Library (top)" }, ...lib.folders].filter((f) => !blocked(f.path));
  const draw = () =>
    fill(list, rows.map((f) => h("button", { class: `folderopt ${chosen === f.path ? "on" : ""}`, role: "option", "aria-selected": String(chosen === f.path), style: `padding-left: ${12 + (f.path ? f.path.split("/").length : 0) * 16}px`, onclick: () => ((chosen = f.path), draw()) }, libIcon("folder"), f.path ? libBase(f.path) : f.name)));
  draw();
  return libDialog(`Move ${moving.length === 1 ? `“${libBase(moving[0].path)}”` : `${moving.length} items`} to…`, list, [["Move here", () => chosen, true]]);
}

/** Reads a dropped folder (and its sub-folders) into files with their paths. */
async function droppedFiles(dataTransfer) {
  const entries = [...(dataTransfer.items ?? [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...dataTransfer.files].map((file) => ({ file, rel: file.name }));
  const out: any[] = [];
  const visit = async (entry) => {
    if (entry.isFile) return new Promise<void>((resolve) => entry.file((file) => (out.push({ file, rel: entry.fullPath.replace(/^\//, "") }), resolve()), () => resolve()));
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise<any>((resolve) => reader.readEntries(resolve, () => resolve([])));
      if (!batch.length) break;
      for (const e of batch) await visit(e);
    }
  };
  for (const e of entries) await visit(e);
  return out.filter((x) => !libBase(x.rel).startsWith("."));
}

export async function libraryView() {
  if (inFiles("library")) return;
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "library files" });
  fill(ui.body, h("main", { class: "center wide" }, col));
  const again = () => libraryView();
  let lib;
  try {
    [lib] = await Promise.all([api("GET", "library"), loadCrew()]);
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "library") return;
  const bots = new Map<any, any>((state.crew?.bots ?? []).map((b) => [b.id, b]));
  const act = (fn, note) => attempt(async () => (await fn(), note && (ui.libraryNote = note), again()), col);
  ui.libPath ??= "";
  if (ui.libPath && !lib.folders.some((f) => f.path === ui.libPath)) ui.libPath = "";
  ui.libSel ??= new Set<any>();
  const cur = ui.libPath;
  const docById = new Map<any, any>(lib.documents.map((d) => [d.id, d]));
  const folderByPath = new Map<any, any>(lib.folders.map((f) => [f.path, f]));
  const keyOf = (kind, p) => `${kind}:${p}`;
  const selected = () => [...ui.libSel].map((k) => ({ kind: k.slice(0, k.indexOf(":")), path: k.slice(k.indexOf(":") + 1) })).filter((t) => (t.kind === "folder" ? folderByPath.has(t.path) : lib.documents.some((d) => d.path === t.path)));
  const itemOf = (t) => (t.kind === "folder" ? folderByPath.get(t.path) : lib.documents.find((d) => d.path === t.path));

  // ----- uploading: buttons, or dropping files and folders from the computer anywhere on the list -----
  const status = h("span", { class: "note small" });
  const upload = async (list, into = cur) => {
    list = list.filter((x) => x.file.size > 0);
    if (!list.length) return;
    const failed: any[] = [];
    let n = 0;
    for (const { file, rel } of list) {
      status.textContent = `Uploading ${++n} of ${list.length}: ${rel}…`;
      const res = await fetch(`/api/library/upload?name=${encodeURIComponent(rel)}&folder=${encodeURIComponent(into)}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file }).catch(() => null);
      if (!res?.ok) failed.push(`${rel}: ${(await res?.json().catch(() => ({})))?.error ?? "could not be added"}`);
    }
    ui.libraryNote = failed.length ? `Not added: ${failed.join(", ")}` : `Uploaded ${list.length} file${list.length === 1 ? "" : "s"}.`;
    again();
  };
  const filePick = h("input", { type: "file", multiple: true, hidden: true });
  filePick.addEventListener("change", () => upload([...filePick.files].map((file) => ({ file, rel: file.name }))));
  const folderPick = h("input", { type: "file", multiple: true, hidden: true, webkitdirectory: "" });
  folderPick.addEventListener("change", () => upload([...folderPick.files].map((file) => ({ file, rel: file.webkitRelativePath || file.name }))));

  // ----- moving by drag and drop: a row onto a folder, or onto a folder in the path at the top -----
  const dropTarget = (node, folderPath) => {
    node.addEventListener("dragover", (e) => {
      if (!ui.libDrag && !e.dataTransfer.types.includes("Files")) return;
      if (ui.libDrag?.some((t) => t.kind === "folder" && (folderPath === t.path || folderPath.startsWith(`${t.path}/`)))) return;
      e.preventDefault();
      e.stopPropagation();
      node.classList.add("dropover");
    });
    node.addEventListener("dragleave", () => node.classList.remove("dropover"));
    node.addEventListener("drop", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      node.classList.remove("dropover");
      if (ui.libDrag) {
        const moving = ui.libDrag;
        ui.libDrag = null;
        if (moving.every((t) => libParent(t.path) === folderPath)) return;
        ui.libSel.clear();
        return act(() => api("POST", "library/move", { items: moving, to: folderPath }), `Moved ${moving.length === 1 ? `“${libBase(moving[0].path)}”` : `${moving.length} items`} to ${folderPath ? libBase(folderPath) : "the top of the library"}.`);
      }
      upload(await droppedFiles(e.dataTransfer), folderPath);
    });
    return node;
  };
  const draggable = (node, target) => {
    node.draggable = true;
    node.addEventListener("dragstart", (e) => {
      const key = keyOf(target.kind, target.path);
      ui.libDrag = ui.libSel.has(key) ? selected() : [target];
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", target.path);
      node.classList.add("dragging");
    });
    node.addEventListener("dragend", () => ((ui.libDrag = null), node.classList.remove("dragging")));
    return node;
  };

  // ----- the actions -----
  const rename = (t) => ((ui.libRename = keyOf(t.kind, t.path)), again());
  const moveTo = async (targets) => {
    const to = await askFolder(lib, targets);
    if (to === null) return;
    ui.libSel.clear();
    act(() => api("POST", "library/move", { items: targets, to }), `Moved to ${to ? libBase(to) : "the top of the library"}.`);
  };
  const remove = (targets) => {
    const words = targets.length === 1 ? `“${libBase(targets[0].path)}”${targets[0].kind === "folder" ? " and everything in it" : ""}` : `these ${targets.length} items`;
    if (!confirm(`Delete ${words}?\n\nThey go to Deleted, where you can put them back for 30 days. Agents can no longer use them.`)) return;
    ui.libSel.clear();
    if (targets.some((t) => t.kind === "file" && docById.get(ui.libPreview)?.path === t.path)) ui.libPreview = null;
    act(() => api("POST", "library/delete", { items: targets }), `Deleted ${words}. Find it under Deleted to put it back.`);
  };
  const setAccess = async (targets) => {
    const withItems = targets.map((t) => ({ ...t, item: itemOf(t) })).filter((t) => t.item);
    const chosen = await askAccess(lib, bots, withItems);
    if (!chosen) return;
    act(async () => {
      for (const t of withItems) {
        if (t.kind === "folder") await api("PATCH", "library/folder", { path: t.path, ...chosen });
        else await api("PATCH", `library/${t.item.id}`, chosen);
      }
    }, chosen.mode === "private" ? "Locked as private: no agent can see it." : "Saved who can use it.");
  };

  // ----- the path at the top: Library › Finance › Contracts, each a place to drop things -----
  const crumbs = [["", "Library"], ...cur.split("/").filter(Boolean).map((_, i, all) => [all.slice(0, i + 1).join("/"), all[i]])];
  const breadcrumb = h(
    "nav",
    { class: "crumbs", "aria-label": "Folder path" },
    crumbs.map(([p, name], i) => [i ? h("span", { class: "sep", "aria-hidden": "true" }, "›") : null, dropTarget(h("button", { class: `crumb ${i === crumbs.length - 1 ? "here" : ""}`, onclick: () => ((ui.libPath = p), ui.libSel.clear(), (ui.libView = "files"), again()), "aria-current": i === crumbs.length - 1 ? "page" : null }, name), p)]),
  );

  // ----- what is shown: this folder, or everything that matches a search by name -----
  const find = (ui.libFind ?? "").trim().toLowerCase();
  const sortBy = ui.libSort ?? "name";
  const order = (a, b) => (sortBy === "size" ? (b.size ?? 0) - (a.size ?? 0) : sortBy === "modified" ? (b.modified ?? 0) - (a.modified ?? 0) : a.name.localeCompare(b.name, undefined, { numeric: true }));
  const folders = (find ? lib.folders.filter((f) => f.name.toLowerCase().includes(find)) : lib.folders.filter((f) => libParent(f.path) === cur)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const files = (find ? lib.documents.filter((d) => d.name.toLowerCase().includes(find)) : lib.documents.filter((d) => libParent(d.path) === cur)).sort(order);

  const accessChip = (item, target) =>
    h(
      "button",
      { class: `accesschip ${item.access.private ? "private" : item.access.everyone ? "all" : "some"}`, title: `${item.access.private ? "Locked from AI" : "Who can use this"}${item.accessSet ? "" : item.accessFrom !== null && item.accessFrom !== undefined ? `, follows the folder “${item.accessFrom ? libBase(item.accessFrom) : "Library"}”` : ""}. Click to change.`, onclick: (e) => (e.stopPropagation(), setAccess([target])) },
      libIcon(item.access.private ? "lock" : "ai"),
      accessLabel(item, bots),
    );
  const checkbox = (target) => {
    const key = keyOf(target.kind, target.path);
    return h("input", { type: "checkbox", class: "pick", "aria-label": `Select ${libBase(target.path)}`, checked: ui.libSel.has(key), onclick: (e) => e.stopPropagation(), onchange: (e) => (e.target.checked ? ui.libSel.add(key) : ui.libSel.delete(key), again()) });
  };
  const nameCell = (target, label, sub) => {
    if (ui.libRename === keyOf(target.kind, target.path)) {
      const input = h("input", { class: "renamebox", value: label, "aria-label": "New name" });
      const save = () => {
        ui.libRename = null;
        const name = input.value.trim();
        if (!name || name === label) return again();
        act(() => api("POST", "library/move", { items: [target], to: libParent(target.path), name }), `Renamed to “${name}”.`);
      };
      input.addEventListener("keydown", (e) => (e.key === "Enter" ? save() : e.key === "Escape" ? ((ui.libRename = null), again()) : null));
      input.addEventListener("blur", save);
      setTimeout(() => (input.focus(), input.setSelectionRange(0, label.lastIndexOf(".") > 0 && target.kind === "file" ? label.lastIndexOf(".") : label.length)), 0);
      return h("span", { class: "fname" }, input);
    }
    return h("span", { class: "fname" }, h("b", {}, label), sub ? h("span", { class: "fsub" }, sub) : null);
  };
  const menu = (target, extra: any[] = []) =>
    h(
      "span",
      { class: "rowacts" },
      [...extra, ["Rename", () => rename(target)], ["Move", () => moveTo([target])], ["Delete", () => remove([target])]].map(([label, fn]) => h("button", { class: `plain small ${label === "Delete" ? "danger" : ""}`, onclick: (e) => (e.stopPropagation(), fn()) }, label)),
    );
  const thumb = (d) => {
    if (IMAGE_TYPES.has(d.type)) return h("img", { class: "fthumb", src: `/api/library/${d.id}/raw`, alt: "", loading: "lazy" });
    return h("span", { class: "fkind", style: `--kind: ${KIND_COLORS[d.type] ?? "#8c8c8c"}` }, (d.type || "file").slice(0, 4).toUpperCase());
  };
  const folderRow = (f) => {
    const target = { kind: "folder", path: f.path };
    const row = h(
      "div",
      { class: `frow folder ${ui.libSel.has(keyOf("folder", f.path)) ? "sel" : ""}`, role: "row", tabindex: "0", onclick: () => ((ui.libPath = f.path), (ui.libFind = ""), ui.libSel.clear(), again()), onkeydown: (e) => e.key === "Enter" && e.target === row && ((ui.libPath = f.path), again()) },
      checkbox(target),
      libIcon("folder", "ficon"),
      nameCell(target, f.name, `${f.files} file${f.files === 1 ? "" : "s"}${f.folders ? `, ${f.folders} folder${f.folders === 1 ? "" : "s"}` : ""}${find && libParent(f.path) ? `, in ${libParent(f.path)}` : ""}`),
      accessChip(f, target),
      h("span", { class: "fsize" }, "—"),
      h("span", { class: "fdate" }, ""),
      menu(target),
    );
    return dropTarget(draggable(row, target), f.path);
  };
  const fileRow = (d) => {
    const target = { kind: "file", path: d.path };
    const row = h(
      "div",
      { class: `frow ${ui.libPreview === d.id ? "open" : ""} ${ui.libSel.has(keyOf("file", d.path)) ? "sel" : ""}`, role: "row", tabindex: "0", onclick: () => ((ui.libPreview = ui.libPreview === d.id ? null : d.id), again()), onkeydown: (e) => e.key === "Enter" && e.target === row && ((ui.libPreview = d.id), again()) },
      checkbox(target),
      thumb(d),
      nameCell(target, d.name, find && libParent(d.path) ? `in ${libParent(d.path)}` : d.readable ? null : d.problem ? "Kept, found by name only" : null),
      accessChip(d, target),
      h("span", { class: "fsize" }, sizeWords(d.size)),
      h("span", { class: "fdate" }, d.modified ? shortWhen(new Date(d.modified).toISOString()) : ""),
      menu(target, [["Open", () => attempt(() => api("POST", "library/launch", { id: d.id }), col)]]),
    );
    return draggable(row, target);
  };

  // ----- the preview of one file -----
  const previewOf = (d) => {
    const raw = `/api/library/${d.id}/raw`;
    const text = h("pre", { class: "ptext" }, "Loading…");
    const viewer = IMAGE_TYPES.has(d.type)
      ? h("img", { class: "pimage", src: raw, alt: d.name })
      : VIDEO_TYPES.has(d.type)
        ? h("video", { class: "pmedia", src: raw, controls: true })
        : AUDIO_TYPES.has(d.type)
          ? h("audio", { class: "pmedia", src: raw, controls: true })
          : d.type === "pdf"
            ? h("iframe", { class: "ppdf", src: raw, title: d.name })
            : d.readable
              ? text
              : h("div", { class: "pnone" }, h("b", {}, "No preview for this kind of file."), h("span", { class: "note small" }, "Open it on this computer to see it."));
    if (d.readable && viewer === text) api("GET", `library/${d.id}/text`).then((r) => (text.textContent = r.text + (r.to < r.parts ? "\n\n…" : ""))).catch((err) => (text.textContent = err.message));
    const target = { kind: "file", path: d.path };
    const fact = (label, value) => h("div", { class: "pfact" }, h("span", {}, label), h("b", {}, value));
    return h(
      "aside",
      { class: "preview", "aria-label": `Preview of ${d.name}` },
      h("div", { class: "phead" }, h("b", { class: "grow" }, d.name), h("button", { class: "plain small", "aria-label": "Close preview", onclick: () => ((ui.libPreview = null), again()) }, "✕")),
      h("div", { class: "pview" }, viewer),
      h("div", { class: "row wrap" }, h("button", { class: "primary small", onclick: () => attempt(() => api("POST", "library/launch", { id: d.id }), col) }, "Open"), h("button", { class: "small", onclick: () => attempt(() => api("POST", "library/open", { id: d.id }), col) }, "Show in Finder"), h("a", { class: "button small", href: raw, download: d.name }, "Download")),
      h(
        "div",
        { class: "pai" },
        h("div", { class: "label" }, "AI access"),
        h(
          "div",
          { class: "segmented", role: "group", "aria-label": "Who can use this file" },
          [["everyone", "All agents"], ["some", "Some"], ["private", "Private"]].map(([mode, label]) => {
            const on = mode === (d.access.private ? "private" : d.access.everyone ? "everyone" : "some");
            return h("button", { class: on ? "on" : "", "aria-pressed": String(on), onclick: () => (mode === "some" ? setAccess([target]) : act(() => api("PATCH", `library/${d.id}`, { mode }), mode === "private" ? "Locked as private: no agent can see it." : "Every agent can use it now.")) }, mode === "private" ? [libIcon("lock"), label] : label);
          }),
        ),
        h("p", { class: "note small" }, d.access.private ? "Locked. No agent can find, list or read this file." : `${accessLabel(d, bots)} can search and read it.${d.accessSet ? "" : d.accessFrom ? ` Follows the folder “${libBase(d.accessFrom)}”.` : " Follows its folder."}`),
        d.accessSet && d.path.includes("/") ? h("button", { class: "plain small", onclick: () => act(() => api("PATCH", `library/${d.id}`, { mode: "inherit" }), "It follows its folder again.") }, "Use its folder's setting") : null,
        h("label", { class: "liblevel" }, "Sensitivity", h("select", { "aria-label": "Sensitivity", onchange: (e) => act(() => api("PATCH", `library/${d.id}`, { level: e.target.value }), `Marked ${LEVEL_NAMES[e.target.value]}.`) }, Object.entries(LEVEL_NAMES).map(([v, t]) => h("option", { value: v, selected: (d.level ?? "internal") === v }, t)))),
        h("p", { class: "note small" }, "Decides which AI services may receive it (set under Security). A Restricted document is hidden from every agent not named on it."),
      ),
      h("div", { class: "pfacts" }, fact("Where", d.path.includes("/") ? libParent(d.path) : "Library"), fact("Size", sizeWords(d.size)), fact("Changed", d.modified ? new Date(d.modified).toLocaleString() : "—"), fact("Read for agents", d.readable ? `${d.passages} part${d.passages === 1 ? "" : "s"}` : "Name only"), d.problem ? h("p", { class: "note small" }, d.problem) : null),
      /^(png|jpe?g|webp|gif)$/i.test(d.type)
        ? h("div", {}, h("button", { class: "small", onclick: () => confirm(`Read the words in “${d.name}”?\n\nThe picture is sent to your team's AI model, which writes out the words it sees. They are then kept with the picture, so you and your agents can find it by them. It costs about as much as a short question.`) && act(() => api("POST", `library/${d.id}/read-picture`), (r) => (r.words ? `Done: ${r.words} words were found and can now be searched.` : "No words were found in this picture.")) }, d.readable ? "Read the words again" : "Read the words in this picture"))
        : null,
      h("div", { class: "row wrap" }, h("button", { class: "plain small", onclick: () => rename(target) }, "Rename"), h("button", { class: "plain small", onclick: () => moveTo([target]) }, "Move"), h("button", { class: "plain small danger", onclick: () => remove([target]) }, "Delete")),
    );
  };

  // ----- Deleted: put things back, or remove them for good -----
  if (ui.libView === "deleted") {
    fill(
      col,
      h("div", { class: "row" }, h("button", { class: "plain back", onclick: () => ((ui.libView = "files"), again()) }, "← Back to the library"), h("span", { class: "grow" }), lib.deleted.length ? h("button", { class: "danger", onclick: () => confirm(`Delete all ${lib.deleted.length} items for good?\n\nThis cannot be undone.`) && act(() => api("POST", "library/purge", { all: true }), "Deleted emptied.") }, "Empty Deleted") : null),
      h("div", {}, h("h1", {}, "Deleted"), h("p", { class: "lead" }, "Files and folders you deleted stay here for 30 days, then go for good. Agents cannot use anything in here.")),
      ui.libraryNote ? h("div", { class: "banner" }, ui.libraryNote) : null,
      lib.deleted.length
        ? h("div", { class: "flist" }, lib.deleted.map((t) => h("div", { class: "frow" }, h("span", {}), t.kind === "folder" ? libIcon("folder", "ficon") : h("span", { class: "fkind" }, (t.name.split(".").pop() || "file").slice(0, 4).toUpperCase()), h("span", { class: "fname" }, h("b", {}, t.name), h("span", { class: "fsub" }, `Was in ${libParent(t.from) || "Library"}, deleted ${shortWhen(t.at)}`)), h("span", {}), h("span", { class: "fsize" }, sizeWords(t.size)), h("span", {}), h("span", { class: "rowacts show" }, h("button", { class: "small", onclick: () => act(() => api("POST", "library/restore", { id: t.id }), `Put “${t.name}” back.`) }, "Restore"), h("button", { class: "plain small danger", onclick: () => confirm(`Delete “${t.name}” for good?\n\nThis cannot be undone.`) && act(() => api("POST", "library/purge", { id: t.id }), `Deleted “${t.name}” for good.`) }, "Delete forever")))))
        : h("div", { class: "card quiet" }, h("b", {}, "Nothing deleted."), h("span", { class: "note" }, " Anything you delete from the library waits here for 30 days.")),
    );
    ui.libraryNote = null;
    return;
  }

  // ----- the page -----
  const findBox = h("input", { type: "search", class: "findbox", placeholder: "Find a file or folder by name", value: ui.libFind ?? "", "aria-label": "Find by name" });
  findBox.addEventListener("input", () => {
    ui.libFind = findBox.value;
    clearTimeout(ui.libFindTimer);
    ui.libFindTimer = setTimeout(() => (again(), setTimeout(() => document.querySelector<HTMLElement>(".findbox")?.focus(), 0)), 250);
  });
  const sortPick = h("select", { "aria-label": "Sort by", onchange: (e) => ((ui.libSort = e.target.value), again()) }, [["name", "Name"], ["modified", "Last changed"], ["size", "Size"]].map(([v, t]) => h("option", { value: v, selected: v === sortBy }, `Sort: ${t}`)));
  const newFolder = () => {
    const input = h("input", { class: "renamebox", placeholder: "Folder name", "aria-label": "New folder name" });
    const save = () => {
      const name = input.value.trim();
      ui.libNewFolder = false;
      if (!name) return again();
      act(() => api("POST", "library/folders", { parent: cur, name }), `Made the folder “${name}”.`);
    };
    input.addEventListener("keydown", (e) => (e.key === "Enter" ? save() : e.key === "Escape" ? ((ui.libNewFolder = false), again()) : null));
    input.addEventListener("blur", save);
    setTimeout(() => input.focus(), 0);
    return h("div", { class: "frow folder newfolder" }, h("span", {}), libIcon("folder", "ficon"), h("span", { class: "fname" }, input), h("span", {}), h("span", {}), h("span", {}), h("span", {}));
  };
  const sel = selected();
  const here = folderByPath.get(cur);
  const allKeys = [...folders.map((f) => keyOf("folder", f.path)), ...files.map((d) => keyOf("file", d.path))];
  const allOn = allKeys.length > 0 && allKeys.every((k) => ui.libSel.has(k));
  const list = h(
    "div",
    { class: "flist", role: "table", "aria-label": "Files" },
    h("div", { class: "frow fheadrow", role: "row" }, h("input", { type: "checkbox", class: "pick", "aria-label": "Select all", checked: allOn, onchange: () => (allOn ? allKeys.forEach((k) => ui.libSel.delete(k)) : allKeys.forEach((k) => ui.libSel.add(k)), again()) }), h("span", {}), h("span", {}, "Name"), h("span", {}, "AI access"), h("span", { class: "fsize" }, "Size"), h("span", { class: "fdate" }, "Changed"), h("span", {})),
    cur && !find ? dropTarget(h("div", { class: "frow uprow", role: "row", tabindex: "0", onclick: () => ((ui.libPath = libParent(cur)), again()) }, h("span", {}), libIcon("up", "ficon"), h("span", { class: "fname" }, h("b", {}, "Up a folder")), h("span", {}), h("span", {}), h("span", {}), h("span", {})), libParent(cur)) : null,
    ui.libNewFolder ? newFolder() : null,
    folders.map(folderRow),
    files.map(fileRow),
    !folders.length && !files.length && !ui.libNewFolder ? h("div", { class: "fempty" }, h("b", {}, find ? "Nothing matches that name." : "This folder is empty."), find ? null : h("span", { class: "note" }, "Drop files or folders here from your computer, or press Upload.")) : null,
  );
  // Dropping files from the computer anywhere on the list puts them in the folder being shown.
  const listArea = dropTarget(h("div", { class: "flistwrap" }, list), cur);
  const preview = ui.libPreview && docById.get(ui.libPreview);

  // ----- trying a search, as the person or as one agent -----
  const query = h("input", { type: "search", placeholder: "Try a question, e.g. what is our refund policy?", value: ui.libraryQuery ?? "", "aria-label": "Search inside documents" });
  const as = h("select", { "aria-label": "Search as" }, h("option", { value: "" }, "As you (everything, private too)"), lib.agents.filter((a) => bots.has(a)).map((a) => h("option", { value: a, selected: a === ui.libraryAs }, `As the ${bots.get(a).name}`)));
  const results = h("div", { class: "hits" });
  const search = async () => {
    ui.libraryQuery = query.value;
    ui.libraryAs = as.value;
    if (!query.value.trim()) return fill(results);
    try {
      const { hits } = await api("POST", "library/search", { query: query.value, as: as.value });
      fill(results, hits.length ? hits.map((x) => h("div", { class: "hit" }, h("div", { class: "label" }, `${x.path}, part ${x.part}`), h("p", {}, x.text.slice(0, 420)))) : h("p", { class: "note" }, as.value ? "Nothing this agent may use matches that." : "Nothing in the library matches that."));
    } catch (err) {
      fill(results, h("div", { class: "banner error" }, (err as Error).message));
    }
  };

  fill(
    col,
    ui.libFull ? h("button", { class: "plain small", onclick: () => ((ui.libFull = false), (ui.libPreview = null), libraryView()) }, "‹ Back to the Library in Files") : null,
    h("div", { class: "row" }, h("div", { class: "grow" }, h("h1", {}, "Library"), h("p", { class: "lead" }, `${lib.organization}'s files, kept on this computer. Organize them in folders, and choose for each file or folder whether your agents may use it or it stays private.`))),
    h(
      "div",
      { class: "ftoolbar" },
      breadcrumb,
      h("span", { class: "grow" }),
      findBox,
      sortPick,
      h("button", { onclick: () => ((ui.libNewFolder = true), again()) }, "New folder"),
      h("button", { class: "primary", onclick: () => filePick.click() }, "Upload files"),
      h("button", { onclick: () => folderPick.click(), title: "Upload a whole folder, with the folders inside it" }, "Upload a folder"),
      filePick,
      folderPick,
    ),
    h(
      "div",
      { class: "fstatus" },
      cur && here ? [h("span", { class: "note small" }, "This folder:"), accessChip(here, { kind: "folder", path: cur })] : h("span", { class: "note small" }, `${lib.stats.documents} file${lib.stats.documents === 1 ? "" : "s"}${lib.stats.private ? `, ${lib.stats.private} private` : ""}`),
      status,
      h("span", { class: "grow" }),
      h("button", { class: "plain small", onclick: () => attempt(() => api("POST", "library/open", { path: cur }), col) }, "Show in Finder"),
      h("button", { class: "plain small", onclick: () => ((ui.libView = "deleted"), again()) }, `Deleted${lib.deleted.length ? ` (${lib.deleted.length})` : ""}`),
    ),
    ui.libraryNote ? h("div", { class: "banner" }, ui.libraryNote) : null,
    sel.length
      ? h("div", { class: "selbar" }, h("b", {}, `${sel.length} selected`), h("button", { class: "small", onclick: () => moveTo(sel) }, "Move"), h("button", { class: "small", onclick: () => setAccess(sel) }, "AI access"), h("button", { class: "small danger", onclick: () => remove(sel) }, "Delete"), h("button", { class: "plain small", onclick: () => (ui.libSel.clear(), again()) }, "Clear"))
      : null,
    h("div", { class: `fmain ${preview ? "withpreview" : ""}` }, listArea, preview ? previewOf(preview) : null),
    h("p", { class: "note small" }, "Drag files onto a folder, or onto a folder in the path above, to move them. Drop files or folders from your computer to upload."),
    h("details", { class: "card trysearch" }, h("summary", {}, h("b", {}, "Check what your agents will find")), h("form", { class: "row", onsubmit: (e) => (e.preventDefault(), search()) }, query, as, h("button", {}, "Search")), results),
    h("p", { class: "note small" }, `Kept on this computer in ${lib.folder}. Private files are never sent to any AI model. For the rest, only the passages that match what an agent is working on are sent.`),
  );
  ui.libraryNote = null;
  if (ui.libraryQuery) search();
}
