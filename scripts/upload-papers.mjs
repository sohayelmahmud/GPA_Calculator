// Upload past papers to Workers KV + index them in D1.
// Name files: CODE-TERM-TYPE.pdf   e.g. CSC241-FA25-Terminal.pdf, BIO310-SP26-Mid.pdf
// Optional suffix becomes the title: CSC102-FA26-Quiz1.pdf, CSC102-FA25-Mid-Solution.pdf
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
const pattern = /^([A-Z]{2,4}\d{3}[A-Z]?)-([A-Z]{2}\d{2})-([A-Za-z]+\d?)(?:-([A-Za-z]+\d?))?\.pdf$/i;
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
  let type = m[3][0].toUpperCase() + m[3].slice(1).toLowerCase();
  let title = m[4] ? m[4][0].toUpperCase() + m[4].slice(1).toLowerCase() : null;
  const quizMatch = type.match(/^Quiz(\d)$/);
  if (quizMatch) { title = `Q${quizMatch[1]}`; type = 'Quiz'; }
  const key = `${code}/${term}-${type}${title ? '-' + title.replace(/\s+/g, '') : ''}`;
  const size = statSync(path.join(folder, file)).size;
  console.log(`Uploading ${file} -> ${key}`);
  execSync(
    `npx wrangler kv key put "${key}" --path="${path.join(folder, file)}" --binding=PAPERS ${local ? '--local' : '--remote'}`,
    { stdio: 'inherit' },
  );
  rows.push(
    `INSERT INTO papers (course_code, term, type, title, file_key, size_bytes) VALUES ('${code}', '${term}', '${type}', ${title ? `'${title}'` : 'NULL'}, '${key}', ${size}) ON CONFLICT(file_key) DO UPDATE SET size_bytes = excluded.size_bytes, title = excluded.title;`,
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
