import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const indexPath = join(root, '.nearshore-index/source.jsonl');
const linesPerChunk = 100;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function buildIndex() {
  const files = execFileSync('git', ['ls-files', '-z', '--cached'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  const records = [{ type: 'format', version: 1, algorithm: 'sha256', linesPerChunk }];
  let chunks = 0;

  for (const path of new Set(files)) {
    const sensitive = path.split('/').some((name) => (/^(?:\.env|\.dev\.vars)(?:\.|$)/.test(name) && !name.endsWith('.example')));
    if (sensitive || /^(?:\.aws|\.codex)\//.test(path)) continue;
    let bytes;
    try {
      const filename = join(root, path);
      if (!lstatSync(filename).isFile()) continue;
      bytes = readFileSync(filename);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const source = bytes.toString('utf8');
    const text = !bytes.includes(0) && Buffer.from(source).equals(bytes);
    records.push({ type: 'file', path, sha256: sha256(bytes), bytes: bytes.length, text });
    if (!text || !source) continue;

    const lines = source.match(/[^\n]*\n|[^\n]+$/g);
    for (let offset = 0; offset < lines.length; offset += linesPerChunk) {
      const slice = lines.slice(offset, offset + linesPerChunk);
      const content = slice.join('');
      records.push({ type: 'chunk', path, start: offset + 1, end: offset + slice.length, sha256: sha256(content), content });
      chunks++;
    }
  }

  mkdirSync(dirname(indexPath), { recursive: true });
  const temporary = `${indexPath}.${process.pid}.tmp`;
  writeFileSync(temporary, records.map((entry) => JSON.stringify(entry)).join('\n') + '\n', { mode: 0o600 });
  renameSync(temporary, indexPath);
  console.log(`Indexed ${records.length - chunks - 1} files and ${chunks} source chunks in ${indexPath}`);
}

function readIndex(selector) {
  const hash = /^[a-f0-9]{8,64}$/.test(selector);
  const records = readFileSync(indexPath, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line));
  const files = new Set(records.filter((entry) => entry.type === 'file' &&
    (entry.path === selector || (hash && entry.sha256.startsWith(selector)))).map((entry) => entry.path));
  const matches = records.filter((entry) => files.has(entry.path) ||
    (hash && entry.type === 'chunk' && entry.sha256.startsWith(selector)));

  if (matches.length === 0) throw new Error(`No entries match ${selector}`);
  for (const entry of matches) {
    if (entry.type === 'file') console.log(`${entry.path} · ${entry.bytes} bytes · ${entry.sha256}`);
    else {
      console.log(`\n--- ${entry.path}:${entry.start}-${entry.end} · ${entry.sha256} ---`);
      console.log(entry.content.trimEnd());
    }
  }
}

try {
  const [command = 'build', selector, ...extra] = process.argv.slice(2);
  if (command === 'build' && selector === undefined) buildIndex();
  else if (command === 'read' && selector && extra.length === 0) readIndex(selector);
  else throw new Error('Usage: node tools/repo-index/index.mjs build | read <path-or-sha256>');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
