// Upload past papers to R2 + index them in D1.
// Name files: CODE-TERM-TYPE.pdf   e.g. CSC241-FA25-Terminal.pdf, BIO310-SP26-Mid.pdf
// Usage: node scripts/upload-papers.mjs <folder> [--local]
//   default = remote (production). --local for wrangler dev testing.
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';

const folder = process.argv[2];
const local = process.argv.includes('--local');
if (!folder) {
  console.error('Usage: node scripts/upload-papers.mjs <folder> [--local]');
  process.exit(1);
}
const pattern = /^([A-Z]{2,4}\d{3}[A-Z]?)-([A-Z]{2}\d{2})-([A-Za-z]+)\.pdf$/i;
const files = readdirSync(folder).filter((f) => f.toLowerCase().endsWith('.pdf'));
const rows = [];
for (const file of files) {
  const m = file.match(pattern);
  if (!m) {
    console.log(`SKIP (name must be CODE-TERM-TYPE.pdf): ${file}`);
    continue;
  }
  const code = m[1].toUpperCase();
  const term = m[2].toUpperCase();
  const type = m[3][0].toUpperCase() + m[3].slice(1).toLowerCase();
  const key = `${code}/${term}-${type}.pdf`;
  const size = statSync(path.join(folder, file)).size;
  console.log(`Uploading ${file} -> ${key}`);
  execSync(
    `npx wrangler r2 object put studenthub-papers/${key} --file="${path.join(folder, file)}" --content-type=application/pdf ${local ? '--local' : '--remote'}`,
    { stdio: 'inherit' },
  );
  rows.push(
    `INSERT INTO papers (course_code, term, type, r2_key, size_bytes) VALUES ('${code}', '${term}', '${type}', '${key}', ${size}) ON CONFLICT(r2_key) DO UPDATE SET size_bytes = excluded.size_bytes;`,
  );
}
if (rows.length === 0) {
  console.log('Nothing uploaded.');
  process.exit(0);
}
writeFileSync('/tmp/papers-seed.sql', rows.join('\n') + '\n');
execSync(
  `npx wrangler d1 execute gpa-db ${local ? '--local' : '--remote'} --file=/tmp/papers-seed.sql`,
  { stdio: 'inherit' },
);
console.log(`Done: ${rows.length} paper(s) indexed.`);
