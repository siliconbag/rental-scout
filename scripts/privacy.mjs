// Scan the exact bytes about to be committed. Never print a matching value.
import { execFileSync } from "node:child_process";
const git = (...args) => execFileSync("git", args, { maxBuffer: 16000000 });
const staged = git("ls-files", "--stage", "-z")
  .toString()
  .split("\0")
  .filter(Boolean);
const safe =
  /^(?:\.dockerignore|\.gitignore|\.env\.example|Dockerfile|compose\.yaml|(?:README(?:\.ru)?|SECURITY|CONTRIBUTING)\.md|package(?:-lock)?\.json|tsconfig\.json|next\.config\.mjs|(?:\.github\/workflows|docs)\/ci\.yml|(?:app|agents|scripts|tests|lib|integrations|docs)\/[\w./-]+\.(?:css|tsx?|md|mjs)|config\/(?:default|danang|lisbon)\.json|examples\/(?:listings|marketplace|messages|messenger|zalo)\.json)$/;
const checks = {
  privatePath: /\/(?:Users|home)\/[^/\s]+\/|[A-Z]:\\Users\\/i,
  service:
    /chatgpt\.site|docs\.google\.com\/(?:document|spreadsheets)\/d\/|drive\.google\.com\/(?:drive|file)\/|zalo\.me\/\d|facebook\.com\/messages\/t\//i,
  email: /[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i,
  secret:
    /-----BEGIN [\w ]*PRIVATE KEY|(?:gh[pousr]_|github_pat_|sk-[\w-]*|AIza|xox[baprs]-)[a-zA-Z0-9_-]{20,}|Bearer [a-z0-9_.-]{16,}|AKIA[A-Z0-9]{16}|eyJ[\w-]{15,}\.[\w-]{12,}\./i,
  phone: /(?:^|[^\w])\+\d{1,3}(?:[ ().-]*\d){8,13}\b/,
  urls: /https?:\/\/[^/\s]+:[^/\s]+@|[?&](?:access_token|api_key|signature|auth)=\w{5}/i,
  binary: /\x00|\ufffd/,
  privateMedia: /data:(?:image|video)\/\w+;base64,[A-Za-z0-9/+]{40}/,
};
let errors = 0;
for (const entry of staged) {
  const [meta, path] = entry.split("\t");
  const [mode, hash, stage] = meta.split(" ");
  if (
    !safe.test(path) ||
    !["100644", "100755"].includes(mode) ||
    stage !== "0" ||
    entry.split("\t").length !== 2
  ) {
    errors++;
    console.error("Unapproved file or mode");
    continue;
  }
  const data = git("cat-file", "blob", hash).toString();
  if (
    path === ".env.example" &&
    /^(?:GOOGLE_|SCOUT_(?:USERS|PASSWORD|AI_|BRIDGE_))\w*=.+$/m.test(data)
  ) {
    errors++;
    console.error("Populated provider setting");
  }
  for (const [name, re] of Object.entries(checks)) {
    if (re.test(data)) {
      errors++;
      console.error(path, name);
    }
  }
}
console.log(staged.length, "indexed files checked,", errors, "flags");
if (!staged.length || errors) process.exitCode = 1;
