// The page editor (public/vendor/editor.js) as a plain script for an app's page, which runs no modules.
//
// Office loads the editor with import(). An app's page is sealed: its scripts are put inline and allowed by their
// SHA-256, so a module cannot be loaded. This wraps the same code in a function and hands what it exported to the
// page as window.TalqavaEditor. One regular expression in it is written so that the page's own HTML parser cannot
// read it as the start of an HTML comment ("<!--" becomes "<\!--", which a regular expression reads the same way).
export function editorForApps(source: string): string {
  const exported = /export\s*\{([^}]*)\};?\s*$/.exec(source);
  if (!exported) throw new Error("public/vendor/editor.js no longer ends by exporting its parts.");
  const parts = exported[1].split(",").map((p) => p.trim().split(/\s+as\s+/)).map(([local, name]) => `${name ?? local}:${local}`);
  const body = source.slice(0, exported.index).replaceAll("/<!--(", "/<\\!--(");
  const out = `(()=>{${body}\nwindow.TalqavaEditor=Object.freeze({${parts.join(",")}});})();\n`;
  if (/<\/script|<!--/i.test(out)) throw new Error("The editor holds text that would end its script early in an app's page.");
  return out;
}

/**
 * The sheet engine (public/sheet-engine.js, a module) as a plain script for an app's page: the same code, with what
 * it exports handed over as window.SheetEngine.
 */
export function engineForApps(source: string): string {
  const names = [...source.matchAll(/^export (?:const|function|class) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  const body = source.replace(/^export (const|function|class) /gm, "$1 ");
  if (/<\/script|<!--/i.test(body)) throw new Error("The sheet engine has text that cannot go in a page.");
  return `// Built by scripts/build-apps.ts from public/sheet-engine.js. Do not change it here.\n(() => {\n"use strict";\n${body}\nwindow.SheetEngine = Object.freeze({ ${names.join(", ")} });\n})();\n`;
}
