#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const expectedCsvColumns = [
  'semester',
  'course_code',
  'course_title',
  'credit_hours',
  'section_short',
  'program',
  'semester_no',
  'theory_instructor',
  'lab_instructor',
  'weekly_slot_count',
  'day',
  'from_time',
  'to_time',
  'slot_type',
  'room',
];
const programCodePattern = /^[A-Z][A-Z0-9_-]{1,9}$/;
const allowedDays = new Set(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);

function usage() {
  console.log('Usage: node scripts/import-routine-data.mjs [--local|--remote] [--dry-run] [--activate-term <label>] <file.json|file.csv>');
}

function sqlString(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function stableId(prefix, value) {
  return `${prefix}_${createHash('sha256').update(value).digest('hex').slice(0, 32)}`;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"' && cell.length === 0) {
      quoted = true;
    } else if (character === ',') {
      row.push(cell);
      cell = '';
    } else if (character === '\n' || character === '\r') {
      row.push(cell);
      cell = '';
      if (row.some((value) => value.length)) rows.push(row);
      row = [];
      if (character === '\r' && text[index + 1] === '\n') index += 1;
    } else {
      cell += character;
    }
  }

  if (quoted) throw new Error('CSV contains an unterminated quoted field.');
  row.push(cell);
  if (row.some((value) => value.length)) rows.push(row);
  return rows;
}

function requiredString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  return value.trim();
}

function parseTime(value, label) {
  const time = requiredString(value, label);
  const match = time.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) throw new Error(`${label} must use 24-hour HH:MM format.`);
  return Number(match[1]) * 60 + Number(match[2]);
}

function normalizeSlot(slot, label) {
  if (!slot || typeof slot !== 'object') throw new Error(`${label} must be an object.`);
  const day = requiredString(slot.day, `${label}.day`);
  if (!allowedDays.has(day)) throw new Error(`${label}.day must be a weekday from Monday through Saturday.`);
  const from = requiredString(slot.from, `${label}.from`);
  const to = requiredString(slot.to, `${label}.to`);
  if (parseTime(from, `${label}.from`) >= parseTime(to, `${label}.to`)) {
    throw new Error(`${label} must end after it starts.`);
  }
  return {
    day,
    from,
    to,
    type: requiredString(slot.type, `${label}.type`),
    room: typeof slot.room === 'string' ? slot.room.trim() : '',
  };
}

function normalizeOption(option, semester, index, validateSlotCount = true) {
  if (!option || typeof option !== 'object') throw new Error(`options[${index}] must be an object.`);
  const program = requiredString(option.program, `options[${index}].program`).toUpperCase();
  if (!programCodePattern.test(program)) {
    throw new Error(`options[${index}].program must be a valid uppercase program code.`);
  }
  const semesterNo = Number(option.semesterNo);
  if (!Number.isInteger(semesterNo) || semesterNo < 1 || semesterNo > 8) {
    throw new Error(`options[${index}].semesterNo must be between 1 and 8.`);
  }
  const courseCode = requiredString(option.courseCode, `options[${index}].courseCode`).toUpperCase();
  const sectionShort = requiredString(option.sectionShort, `options[${index}].sectionShort`).toUpperCase();
  const sectionMatch = sectionShort.match(/^([A-Z][A-Z0-9_-]{1,9})-(\d{1,2})([A-Z0-9_-]*)$/);
  if (
    !sectionMatch ||
    sectionMatch[1] !== program ||
    Number(sectionMatch[2]) !== semesterNo
  ) {
    throw new Error(`options[${index}].sectionShort must match ${program}-${semesterNo} with an optional section code.`);
  }
  const slots = Array.isArray(option.slots)
    ? option.slots.map((slot, slotIndex) => normalizeSlot(slot, `options[${index}].slots[${slotIndex}]`))
    : [];
  const weeklySlotCount = Number(option.weeklySlotCount);
  if (
    !Number.isInteger(weeklySlotCount) ||
    weeklySlotCount < 1 ||
    (validateSlotCount && weeklySlotCount !== slots.length)
  ) {
    throw new Error(`options[${index}].weeklySlotCount must match its slot count.`);
  }

  return {
    term: requiredString(semester, 'semester'),
    courseCode,
    courseTitle: requiredString(option.courseTitle, `options[${index}].courseTitle`),
    creditHours: requiredString(option.creditHours, `options[${index}].creditHours`),
    sectionShort,
    program,
    semesterNo,
    theoryInstructor: typeof option.theoryInstructor === 'string' ? option.theoryInstructor.trim() : '',
    labInstructor: typeof option.labInstructor === 'string' ? option.labInstructor.trim() : '',
    weeklySlotCount,
    slots,
  };
}

function normalizeJsonDocument(document) {
  if (!document || typeof document !== 'object' || !Array.isArray(document.options)) {
    throw new Error('JSON must contain a semester label and an options array.');
  }
  const semester = requiredString(document.semester, 'semester');
  return document.options.map((option, index) => normalizeOption(option, semester, index));
}

function normalizeCsvDocument(text) {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  if (!rows.length) throw new Error('CSV is empty.');
  const header = rows[0].map((cell) => cell.trim());
  if (header.length !== expectedCsvColumns.length || header.some((column, index) => column !== expectedCsvColumns[index])) {
    throw new Error(`CSV header must be: ${expectedCsvColumns.join(',')}`);
  }

  const grouped = new Map();
  for (const [rowIndex, cells] of rows.slice(1).entries()) {
    if (cells.length !== expectedCsvColumns.length) {
      throw new Error(`CSV row ${rowIndex + 2} has ${cells.length} columns; expected ${expectedCsvColumns.length}.`);
    }
    const row = Object.fromEntries(header.map((column, index) => [column, cells[index].trim()]));
    const weeklySlotCount = Number(row.weekly_slot_count);
    const option = normalizeOption({
      courseCode: row.course_code,
      courseTitle: row.course_title,
      creditHours: row.credit_hours,
      sectionShort: row.section_short,
      program: row.program,
      semesterNo: Number(row.semester_no),
      theoryInstructor: row.theory_instructor,
      labInstructor: row.lab_instructor,
      weeklySlotCount,
      slots: [{
        day: row.day,
        from: row.from_time,
        to: row.to_time,
        type: row.slot_type,
        room: row.room,
      }],
    }, row.semester, rowIndex, false);
    const key = `${option.term}\0${option.program}\0${option.semesterNo}\0${option.courseCode}\0${option.sectionShort}`;
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, { ...option, slots: [option.slots[0]] });
      continue;
    }

    for (const field of [
      'courseTitle',
      'creditHours',
      'theoryInstructor',
      'labInstructor',
      'weeklySlotCount',
    ]) {
      if (existing[field] !== option[field]) {
        throw new Error(`CSV row ${rowIndex + 2} has inconsistent ${field} for ${option.courseCode} ${option.sectionShort}.`);
      }
    }
    existing.slots.push(option.slots[0]);
    if (existing.slots.length > existing.weeklySlotCount) {
      throw new Error(`CSV has too many slots for ${option.courseCode} ${option.sectionShort}.`);
    }
  }

  const options = [...grouped.values()];
  for (const option of options) {
    if (option.slots.length !== option.weeklySlotCount) {
      throw new Error(`CSV is missing slots for ${option.courseCode} ${option.sectionShort}.`);
    }
  }
  return options;
}

function createImportSql(options, activeTerm) {
  const terms = [...new Set(options.map((option) => option.term))];
  if (!terms.length) throw new Error('No routine options were found to import.');
  if (activeTerm && !terms.includes(activeTerm)) {
    throw new Error(`Active term "${activeTerm}" is not present in the input file.`);
  }
  const selectedActiveTerm = activeTerm || terms[terms.length - 1];
  const statements = ['PRAGMA foreign_keys = ON;'];
  const createdAt = Date.now();

  for (const term of terms) {
    statements.push(
      `INSERT INTO routine_terms (name, is_active, created_at) VALUES (${sqlString(term)}, 0, ${createdAt}) ` +
      `ON CONFLICT(name) DO UPDATE SET created_at = excluded.created_at;`,
    );
  }
  statements.push('UPDATE routine_terms SET is_active = 0;');
  statements.push(
    `UPDATE routine_terms SET is_active = 1 WHERE name = ${sqlString(selectedActiveTerm)};`,
  );

  for (const option of options) {
    const sectionCode = option.sectionShort.slice(`${option.program}-${option.semesterNo}`.length) || null;
    const sectionSql = sectionCode === null ? 'NULL' : sqlString(sectionCode);
    const optionId = stableId('ro', [
      option.term,
      option.program,
      option.semesterNo,
      option.courseCode,
      option.sectionShort,
    ].join('|'));
    statements.push(
      `INSERT INTO routine_sections (term, program, semester_no, section_short, section_code, is_split) ` +
      `VALUES (${sqlString(option.term)}, ${sqlString(option.program)}, ${option.semesterNo}, ${sqlString(option.sectionShort)}, ${sectionSql}, ${sectionCode === null ? 0 : 1}) ` +
      `ON CONFLICT(term, program, semester_no, section_short) DO UPDATE SET section_code = excluded.section_code, is_split = excluded.is_split;`,
    );
    statements.push(
      `INSERT INTO routine_options (id, term, course_code, course_title, credit_hours, section_short, program, semester_no, theory_instructor, lab_instructor, weekly_slot_count) ` +
      `VALUES (${sqlString(optionId)}, ${sqlString(option.term)}, ${sqlString(option.courseCode)}, ${sqlString(option.courseTitle)}, ${sqlString(option.creditHours)}, ${sqlString(option.sectionShort)}, ${sqlString(option.program)}, ${option.semesterNo}, ${sqlString(option.theoryInstructor)}, ${sqlString(option.labInstructor)}, ${option.weeklySlotCount}) ` +
      `ON CONFLICT(term, program, semester_no, course_code, section_short) DO UPDATE SET course_title = excluded.course_title, credit_hours = excluded.credit_hours, theory_instructor = excluded.theory_instructor, lab_instructor = excluded.lab_instructor, weekly_slot_count = excluded.weekly_slot_count;`,
    );
    const optionIdQuery =
      `(SELECT id FROM routine_options WHERE term = ${sqlString(option.term)} AND program = ${sqlString(option.program)} ` +
      `AND semester_no = ${option.semesterNo} AND course_code = ${sqlString(option.courseCode)} ` +
      `AND section_short = ${sqlString(option.sectionShort)})`;
    statements.push(`DELETE FROM routine_option_slots WHERE option_id = ${optionIdQuery};`);
    option.slots.forEach((slot, slotIndex) => {
      const slotId = stableId('rs', `${optionId}|${slotIndex}|${slot.day}|${slot.from}|${slot.to}|${slot.type}`);
      statements.push(
        `INSERT INTO routine_option_slots (id, option_id, slot_order, day, from_time, to_time, slot_type, room) ` +
        `VALUES (${sqlString(slotId)}, ${optionIdQuery}, ${slotIndex}, ${sqlString(slot.day)}, ${sqlString(slot.from)}, ${sqlString(slot.to)}, ${sqlString(slot.type)}, ${sqlString(slot.room)});`,
      );
    });
  }
  return { sql: statements.join('\n'), optionCount: options.length, terms, activeTerm: selectedActiveTerm };
}

async function main() {
  const args = process.argv.slice(2);
  let mode = '--local';
  let dryRun = false;
  let activeTerm;
  const positional = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--local' || args[index] === '--remote') {
      mode = args[index];
    } else if (args[index] === '--dry-run') {
      dryRun = true;
    } else if (args[index] === '--activate-term') {
      activeTerm = args[index + 1];
      index += 1;
      if (!activeTerm) throw new Error('--activate-term requires a term label.');
    } else if (args[index].startsWith('-')) {
      throw new Error(`Unknown option: ${args[index]}`);
    } else {
      positional.push(args[index]);
    }
  }
  if (positional.length !== 1) {
    usage();
    process.exitCode = 2;
    return;
  }

  const inputPath = resolve(positional[0]);
  const input = await readFile(inputPath, 'utf8');
  const normalized = inputPath.toLowerCase().endsWith('.json')
    ? normalizeJsonDocument(JSON.parse(input))
    : inputPath.toLowerCase().endsWith('.csv')
      ? normalizeCsvDocument(input)
      : (() => { throw new Error('Input file must have a .json or .csv extension.'); })();
  const result = createImportSql(normalized, activeTerm);

  if (dryRun) {
    console.log(`Validated ${result.optionCount} option groups across ${result.terms.length} term(s). Active term: ${result.activeTerm}.`);
    console.log(result.sql);
    return;
  }

  const sqlPath = join(tmpdir(), `routine-import-${process.pid}-${randomUUID()}.sql`);
  const projectRoot = fileURLToPath(new URL('../', import.meta.url));
  try {
    await writeFile(sqlPath, result.sql, { encoding: 'utf8', mode: 0o600 });
    const command = spawnSync(
      'npx',
      ['wrangler', 'd1', 'execute', 'gpa-db', mode, '--file', sqlPath, '--yes'],
      { cwd: projectRoot, stdio: 'inherit' },
    );
    if (command.error) throw command.error;
    if (command.status !== 0) throw new Error(`Wrangler import exited with status ${command.status}.`);
    console.log(`Imported ${result.optionCount} option groups. Active term: ${result.activeTerm}.`);
  } finally {
    await rm(sqlPath, { force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Routine import failed.');
  process.exitCode = 1;
});
