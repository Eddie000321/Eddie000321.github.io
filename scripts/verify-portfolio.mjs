import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const indexPath = path.join(projectRoot, "index.html");
const siteScriptPath = path.join(projectRoot, "assets", "js", "site.js");
const readmePath = path.join(projectRoot, "README.md");

const [html, siteScript, readme] = await Promise.all([
  readFile(indexPath, "utf8"),
  readFile(siteScriptPath, "utf8"),
  readFile(readmePath, "utf8"),
]);

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function extractAttributes(source, attribute) {
  const pattern = new RegExp(`${attribute}="([^"]+)"`, "g");
  return [...source.matchAll(pattern)].map((match) => match[1]);
}

const ids = new Set(extractAttributes(html, "id"));
const localReferences = [
  ...extractAttributes(html, "href"),
  ...extractAttributes(html, "src"),
].filter(
  (reference) =>
    !reference.startsWith("#") &&
    !reference.startsWith("https://") &&
    !reference.startsWith("mailto:"),
);

for (const reference of localReferences) {
  const relativePath = reference.split(/[?#]/, 1)[0];
  const target = path.resolve(projectRoot, decodeURIComponent(relativePath));
  assert(
    target === projectRoot || target.startsWith(`${projectRoot}${path.sep}`),
    `Local reference escapes the public root: ${reference}`,
  );
  const details = await stat(target);
  assert(details.isFile(), `Local reference is not a file: ${reference}`);
  assert(details.size > 0, `Local reference is empty: ${reference}`);
}

const dataPrefix = siteScript.slice(0, siteScript.indexOf("const skills ="));
assert(dataPrefix.length < siteScript.length, "Could not isolate portfolio data");
const executableData = dataPrefix
  .replace(
    "const featuredCaseStudies =",
    "globalThis.featuredCaseStudies =",
  )
  .replace("const projects =", "globalThis.projects =")
  .replace("const projectGroups =", "globalThis.projectGroups =");
const context = {};
vm.createContext(context);
vm.runInContext(executableData, context, { filename: siteScriptPath });

const projectTitles = context.projects.map((project) => project.title);
const uniqueTitles = new Set(projectTitles);
assert(projectTitles.length === 27, `Expected 27 projects, got ${projectTitles.length}`);
assert(uniqueTitles.size === 27, "Project titles must be unique");
assert(
  context.featuredCaseStudies.length === 4,
  `Expected 4 featured cases, got ${context.featuredCaseStudies.length}`,
);

const slugify = (value) =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const validAnchors = new Set([
  ...ids,
  ...context.featuredCaseStudies.map((item) => `case-${item.id}`),
  ...projectTitles.map((title) => `project-${slugify(title)}`),
]);
for (const anchor of extractAttributes(html, "href").filter((value) =>
  value.startsWith("#"),
)) {
  const id = decodeURIComponent(anchor.slice(1));
  assert(validAnchors.has(id), `Broken internal anchor: ${anchor}`);
}

const missingGroupReferences = context.projectGroups
  .flatMap((group) => group.projects)
  .filter((title) => !uniqueTitles.has(title));
assert(
  missingGroupReferences.length === 0,
  `Missing group references: ${[...new Set(missingGroupReferences)].join(", ")}`,
);

const forbiddenPublicTitles = [
  "DocSearch",
  "ServiceNow Offboarding",
  "Guarded Application Preparation CLI",
  "JobApply Browser Automation Platform",
  "EPUB Translation Pipeline",
];
for (const title of forbiddenPublicTitles) {
  assert(!uniqueTitles.has(title), `Excluded project returned to archive: ${title}`);
}

const dataLinks = [
  ...context.featuredCaseStudies.flatMap((item) => item.links || []),
  ...context.projects.flatMap((item) => item.links || []),
];
for (const link of dataLinks) {
  const url = new URL(link.href);
  assert(url.protocol === "https:", `Public project link must use HTTPS: ${link.href}`);
}

const publicSource = [html, siteScript, readme].join("\n");
assert(
  !publicSource.includes("/Users/eddie"),
  "Public source contains a machine-specific home path",
);
assert(
  !/(?:api[_-]?key|client[_-]?secret)\s*[:=]\s*["'][^"'{}$<]{8,}/i.test(
    publicSource,
  ),
  "Public source contains a credential-shaped literal",
);
assert(
  /target="_blank"\s+rel="noreferrer"/.test(html),
  "External document links must isolate the opener",
);
assert(
  /target="_blank" rel="noreferrer"/.test(siteScript),
  "Generated project links must isolate the opener",
);

console.log(
  JSON.stringify({
    featuredCases: context.featuredCaseStudies.length,
    projects: projectTitles.length,
    uniqueProjects: uniqueTitles.size,
    projectGroups: context.projectGroups.length,
    localReferences: localReferences.length,
    internalAnchors: extractAttributes(html, "href").filter((value) =>
      value.startsWith("#"),
    ).length,
    externalProjectLinks: dataLinks.length,
    missingGroupReferences: missingGroupReferences.length,
  }),
);
