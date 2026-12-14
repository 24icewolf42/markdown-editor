// Regression tests for section-by-section rendering: the chunked preview must
// render exactly what a whole-document render does.  node test-chunks.mjs
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";

const bundle = readFileSync(new URL("../markdown_editor/web/vendor/renderer.js", import.meta.url), "utf8");
const dom = new JSDOM(`<!doctype html><body><div id="content"></div>`, { runScripts: "outside-only" });
dom.window.eval(bundle);
const { GME, document } = dom.window;

function normalise(root) {
  for (const el of root.querySelectorAll("[data-line],[data-task-line],[data-ready]")) {
    for (const a of ["data-line", "data-task-line", "data-ready"]) el.removeAttribute(a);
  }
  for (const el of root.querySelectorAll(".carousel-controls")) el.remove();
  for (const sec of [...root.querySelectorAll("section.md-chunk")]) sec.replaceWith(...sec.childNodes);
  return root.innerHTML.replace(/>\s+</g, "><").trim();
}
function chunked(src) {
  GME.render(src);
  return normalise(document.getElementById("content").cloneNode(true));
}
function whole(src) {
  const d = document.createElement("div");
  d.innerHTML = GME.renderMarkdown(src).html;
  return normalise(d);
}
const ids = () => [...document.querySelectorAll("#content h1,#content h2")].map((h) => h.id).join(",");

let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed++;
}

const mathExample = String.raw`$file_id$ and $file_id\_{bytes}$ and $x_i$

$V\_{mask}[2] = (V\_{mask}[2] \\land \\mathrm{0x0F}) \\lor \\mathrm{0x40}$

$\begin{matrix}a\\land\end{matrix}$

# Other

$ab_cd$ and $a \land b$`;
GME.render(mathExample);
const formulas = [...document.querySelectorAll("#content .math.inline")];
const tex = formulas.map((f) => f.querySelector("annotation")?.textContent);
check("mixed identifier spelling keeps literal underscores", tex[0] === "file\\_id" && tex[1] === "file\\_id\\_{bytes}");
check("bit mask has inline operators and upright hex", formulas[3].querySelector(".katex-html").textContent.replace(/\s/g, "").includes("∧0x0F)∨0x40") &&
  !formulas[3].querySelector(".newline"));
check("TeX subscripts, matrix rows and normal commands preserved", tex[2] === "x_i" &&
  tex[4] === "\\begin{matrix}a\\\\land\\end{matrix}" && tex[5] === "ab_cd" && tex[6] === "a \\land b");
check("inline math matches whole document", whole(mathExample) === chunked(mathExample));

const same = {
  "reference defined in a list item": "# A\n\n[foo]\n\n# B\n\n- [foo]: /foo\n",
  "reference indented inside a list": "# A\n\n[foo]\n\n# B\n\n1. item\n\n    [foo]: /foo\n",
  "inline footnotes across sections": "# A\n\nx^[one]\n\n# B\n\ny^[two]\n",
  "indented footnote definition": "# A\n\n- x[^1]\n\n  [^1]: note\n\n# B\n\ntext\n",
  "reference definition in another section": "# A\n\nsee [x]\n\n# B\n\n[x]: http://a.example\n",
  "reference definition inside a fence is code": "# A\n\nsee [x]\n\n# B\n\n```\n[x]: http://evil.example\n```\n",
  "paragraph continuation is not a definition": "# A\n\nsee [x]\n\n# B\n\ntext\n[x]: http://a.example\n",
  "definition with destination on next line": "# A\n\nsee [x]\n\n# B\n\n[x]:\n  http://a.example\n",
  "indented closing fence does not close": "# A\n\n```\n    ```\n# comment\n```\n\n# B\n",
  "display math with a # line": "# A\n\n$$\na\n# b\n$$\n\n# C\n",
  "raw html block with a # line": "# A\n\n<table>\n# x\n</table>\n\n# B\n",
  "details spanning a heading": "# A\n\n<details>\n<summary>s</summary>\n\n# Inside\n\ntext\n\n</details>\n\n# B\n",
  "comment spanning a heading": "# A\n\n<!--\n# hidden\n-->\n\n# B\n",
  "list then heading": "# A\n\n- one\n- two\n# B\n\n1. x\n",
  "front matter": "---\ntitle: T\n---\n# A\n\ntext\n\n# A\n",
  "definition after a comment": "# A\n\nsee [x]\n\n# B\n\n<!-- c -->\n[x]: http://a.example\n",
  "definition after a setext heading": "# A\n\nsee [x]\n\n# B\n\nTitle\n=====\n[x]: http://a.example\n",
  "definition after a thematic break": "# A\n\nsee [x]\n\n# B\n\n---\n[x]: http://a.example\n",
  "definition after indented code": "# A\n\nsee [x]\n\n# B\n\n    code\n[x]: http://a.example\n",
  "definition in a blockquote": "# A\n\nsee [x]\n\n# B\n\n> [x]: http://a.example\n",
  "definition title on the next line": "# A\n\nsee [x]\n\n# B\n\n[x]: http://a.example\n  \"T\"\n",
  "list continuation is not indented code": "# A\n\nsee [x]\n\n# B\n\n- item\n\n    more text\n[x]: http://a.example\n",
  "nested item then lazy line": "# A\n\nsee [x]\n\n# B\n\n- a\n\n    - b\n[x]: http://a.example\n",
  "line-initial autolink": "# A\n\n<https://a.example>\n# B\n\ntext\n",
};
for (const [name, src] of Object.entries(same)) {
  const a = whole(src);
  const b = chunked(src);
  check(`same output: ${name}`, a === b, a === b ? "" : `\n  whole:   ${a}\n  chunked: ${b}`);
}

for (const marker of ["---", "+++"]) {
  GME.render([marker, marker, "# Visible", "", marker, "Body"].join("\n"));
  check("empty front matter preserves heading " + marker, ids() === "visible");
}
GME.render("~~~{.mermaid}\ngraph LR\nA --> B\n~~~");
check("attribute fence renders a diagram", !!document.querySelector("#content .mermaid"));
const diagram = "graph TD\n    A --> B\n";
const pdfFence = "```{.mermaid format=pdf width=300 theme='neutral'}\n" + diagram + "```";
GME.render("# Architecture\n\n" + pdfFence + "\n\n- Example\n\n  " + pdfFence.replaceAll("\n", "\n  "));
const sources = [...document.querySelectorAll("#content .mermaid + .mermaid-source")];
check("Mermaid with PDF attributes at top level and in lists", sources.length === 2 &&
  sources.every((source) => source.textContent === diagram));
GME.render("~~~{#example .js}\nconst a = 1;\n~~~");
check("attribute fence highlights code", !!document.querySelector("#content .language-js .hljs-keyword"));
GME.render("~~~js {.mermaid}\nconst a = 1;\n~~~");
check("explicit fence language wins", !!document.querySelector("#content .language-js .hljs-keyword"));

GME.render("# Intro\n\nA\n\n# Intro\n\nB\n");
check("duplicate ids numbered", ids() === "intro,intro-1", ids());
GME.render("# Intro\n\nB\n");
check("ids renumber after deleting a section", ids() === "intro", ids());
GME.render("# Intro\n\nA\n\n# Intro\n\nB\n");
GME.render("# Intro\n\nB\n\n# Intro\n\nA\n");
check("ids follow document order after reordering", ids() === "intro,intro-1", ids());

const sections = (src) => {
  GME.render(src);
  return document.getElementById("content").children.length;
};
check("'^[' in code keeps sections", sections("# A\n\n`^[a-z]`\n\n```\n^[0-9]+\n```\n\n# B\n\nx\n") === 2);
check("real footnote renders as one section", sections("# A\n\nx[^1]\n\n# B\n\n[^1]: n\n") === 1);
check("autolink line does not block splitting", sections("# A\n\n<https://a.example>\n# B\n") === 2);

const fold = (src) => {
  GME.render(src);
  return document.querySelectorAll("#content details.changelog").length;
};
check("changelog folds", fold("## Changelog\n\n- one\n- two\n") === 1);
check("revision history table folds", fold("## 17. Revision History\n\n| Version | Date |\n| - | - |\n| 0.1 | 2026-01-01 |\n") === 1);
check("dated 'Changes' list folds", fold("## Changes\n\n- **v1.2** fix\n- **v1.1** feature\n") === 1);
check("plain 'Changes' list does not fold", fold("## Changes\n\n- rename x\n- remove y\n") === 0);
check("'Supported Versions' table does not fold", fold("## Supported Versions\n\n| Version | Supported |\n| - | - |\n| 5.1.x | yes |\n| 5.0.x | no |\n") === 0);
check("prose after changelog stays outside", (GME.render("## Changelog\n\n- a\n\nProse.\n"), document.querySelector("details.changelog").textContent.includes("Prose")) === false);

// Marp decks (the deck bundle is loaded the way the preview loads it).
dom.window.eval(readFileSync(new URL("../markdown_editor/web/vendor/marp.js", import.meta.url), "utf8"));
const deckSrc = "---\nmarp: true\ntheme: gaia\npaginate: true\n---\n\n# One\n\n$x^2$ and `code`\n\n---\n\n<!-- _class: lead -->\n## Two\n\n```js\nconst a = 1;\n```\n\n<script>alert(1)</script>\n<img src=x onerror=alert(1)>\n\n---\n\n### Three [first](#1)\n";
GME.render(deckSrc);
const deckEl = document.querySelector("#content > .marp-deck");
const shadow = deckEl && deckEl.shadowRoot;
const slides = shadow ? [...shadow.querySelectorAll("svg[data-marpit-svg]")] : [];
check("marp deck renders in a shadow root", slides.length === 3, `${slides.length} slides`);
check("marp slides carry source lines", slides.map((s) => s.getAttribute("data-line")).join(",") === "0,10,22", slides.map((s) => s.getAttribute("data-line")).join(","));
check("marp slide content inside foreignObject", !!shadow && !!shadow.querySelector("svg > foreignObject > section h1"));
check("marp theme css is scoped", !!shadow && /div\.marpit\s*>\s*svg\s*>\s*foreignObject\s*>\s*section/.test(shadow.querySelector(".deck-theme").textContent));
check("marp lead class applied", !!shadow && !!shadow.querySelector("section.lead"));
check("marp math via katex", !!shadow && !!shadow.querySelector(".katex"));
check("marp code highlighted", !!shadow && !!shadow.querySelector("pre code .hljs-keyword"));
check("marp output sanitised", !!shadow && !shadow.querySelector("script") && ![...shadow.querySelectorAll("img")].some((i) => i.hasAttribute("onerror")));
const firstSlide = slides[0];
GME.render(deckSrc.replace("### Three", "### Three!"));
const slides2 = [...shadow.querySelectorAll("svg[data-marpit-svg]")];
check("unchanged marp slides keep their DOM", slides2[0] === firstSlide && slides2.length === 3);
check("marp export keeps a declarative shadow root", /<template shadowrootmode="open">[\s\S]*data-marpit-svg/.test(GME.exportHtml({})));
GME.setMarpThemes(["/* @theme custom */\n@import 'default';\nsection { background: rgb(1, 2, 3); }"]);
GME.render(deckSrc.replace("theme: gaia", "theme: custom"));
check("custom marp theme from the host", /rgb\(1, 2, 3\)/.test(shadow.querySelector(".deck-theme").textContent));
GME.setMarpThemes([]);
GME.render(deckSrc.replace("theme: gaia", "math: mathjax"));
GME.render(deckSrc.replace("theme: gaia", "math: mathjax") + "\n```yaml\nmath: mathjax\n```\n");
check("code keeps 'math: mathjax'", shadow.querySelector(".deck-body").textContent.includes("math: mathjax"));
check("math: mathjax decks render with KaTeX", !shadow.querySelector(".render-error") && !!shadow.querySelector(".katex"));
GME.render("---\nmarp: false\n---\n\n# Plain\n\n---\n\ntext\n");
check("marp: false renders as Markdown", !document.querySelector("#content > .marp-deck") && !!document.querySelector("#content h1"));
GME.render(deckSrc);
check("switching back renders the deck", !!document.querySelector("#content > .marp-deck"));

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
