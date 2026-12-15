import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'n0nam3-bot';
const REPOSITORY = 'Unflatten';
const BRANCH = 'main';
const START = '<!-- RAW_FILE_URL_INDEX:START -->';
const END = '<!-- RAW_FILE_URL_INDEX:END -->';

function walk(directory, relative = '') {
  const output = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (['.git', '_site', 'node_modules', 'temp'].includes(entry.name)) continue;
    const next = relative ? `${relative}/${entry.name}` : entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...walk(absolute, next));
    else if (entry.isFile() && !(next.startsWith('uploads/') && entry.name.endsWith('.zip'))) output.push(next);
  }
  return output;
}

const files = walk(ROOT).sort((a, b) => a.localeCompare(b));
const indexPath = path.join(ROOT, 'FILE_INDEX.md');
const current = fs.readFileSync(indexPath, 'utf8');
const start = current.indexOf(START);
const end = current.indexOf(END);
if (start < 0 || end < 0 || end <= start) {
  throw new Error('FILE_INDEX.md is missing valid raw URL index markers.');
}
const entries = files.map((file) =>
  `- \`${file}\` — https://raw.githubusercontent.com/${OWNER}/${REPOSITORY}/${BRANCH}/${file}`
).join('\n');
const next = `${current.slice(0, start)}${START}\n${entries}\n${END}${current.slice(end + END.length)}`;
fs.writeFileSync(indexPath, next);
console.log(`✓ FILE_INDEX.md regenerated independently (${files.length} tracked project files).`);
