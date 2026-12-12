import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";

const DB_NAME = "gpa-db";
const ROUTINE_PATH = path.resolve("seeds/routine.json");
const TMP_SQL_PATH = path.resolve(".wrangler/seed-routine.sql");
const PROGRAM_CODE_PATTERN = /^[A-Z][A-Z0-9_-]{1,9}$/;

function getSectionCode(program, semesterNo, sectionShort) {
  const prefix = `${program}-${semesterNo}`;
  if (!sectionShort.startsWith(prefix)) {
    throw new Error(`Section ${sectionShort} does not match ${prefix}.`);
  }
  const sectionCode = sectionShort.slice(prefix.length);
  if (sectionCode && !/^[A-Z0-9_-]+$/.test(sectionCode)) {
    throw new Error(`Section code in ${sectionShort} is invalid.`);
  }
  return sectionCode || null;
}

function sqlVal(v) {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "boolean") return v ? "1" : "0";
  return `'${String(v).replace(/'/g, "''")}'`;
}

function makeId(parts) {
  return crypto.createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 16);
}

const raw = JSON.parse(fs.readFileSync(ROUTINE_PATH, "utf8"));
const termName = String(raw.semester ?? "Fall 2026");
const nowSec = Math.floor(Date.now() / 1000);

const statements = [];

statements.push(
  `INSERT INTO routine_terms (name, is_active, created_at) VALUES (${sqlVal(termName)}, 1, ${nowSec}) ` +
  `ON CONFLICT(name) DO UPDATE SET is_active = excluded.is_active;`
);

const sections = Array.isArray(raw.sections) ? raw.sections : [];
for (const sec of sections) {
  const program = String(sec.program ?? "").trim().toUpperCase();
  if (!PROGRAM_CODE_PATTERN.test(program)) {
    throw new Error(`Invalid program code in section data: ${program || "(empty)"}.`);
  }

  const semesterNo = Number(sec.semesterNo ?? 0);
  const sectionShort = String(sec.sectionShort ?? "").trim().toUpperCase();
  const sectionCode = getSectionCode(program, semesterNo, sectionShort);
  const isSplit = sec.hasSplit ? 1 : 0;

  statements.push(
    `INSERT INTO routine_sections (term, program, semester_no, section_short, section_code, is_split) ` +
    `VALUES (${sqlVal(termName)}, ${sqlVal(program)}, ${sqlVal(semesterNo)}, ${sqlVal(sectionShort)}, ${sqlVal(sectionCode)}, ${isSplit}) ` +
    `ON CONFLICT(term, program, semester_no, section_short) DO UPDATE SET ` +
    `section_code = excluded.section_code, is_split = excluded.is_split;`
  );
}

const options = Array.isArray(raw.options) ? raw.options : [];
options.forEach((opt, optIdx) => {
  const program = String(opt.program ?? "").trim().toUpperCase();
  if (!PROGRAM_CODE_PATTERN.test(program)) {
    throw new Error(`Invalid program code in option data: ${program || "(empty)"}.`);
  }

  const semesterNo = Number(opt.semesterNo ?? 0);
  const sectionShort = String(opt.sectionShort ?? "").trim().toUpperCase();
  const sectionCode = getSectionCode(program, semesterNo, sectionShort);
  const courseCode = String(opt.courseCode ?? "");
  const courseTitle = String(opt.courseTitle ?? courseCode);
  const creditHours = String(opt.creditHours ?? "");
  const theoryInstructor = String(opt.theoryInstructor ?? "");
  const labInstructor = String(opt.labInstructor ?? "");
  const slots = Array.isArray(opt.slots) ? opt.slots : [];
  const weeklySlotCount = Number(opt.weeklySlotCount ?? slots.length);

  const optionId = makeId([
    termName,
    program,
    semesterNo,
    sectionShort,
    courseCode,
    theoryInstructor,
    labInstructor,
    optIdx,
  ]);

  statements.push(
    `INSERT OR REPLACE INTO routine_options ` +
    `(id, term, course_code, course_title, credit_hours, section_short, program, semester_no, theory_instructor, lab_instructor, weekly_slot_count) ` +
    `VALUES (${sqlVal(optionId)}, ${sqlVal(termName)}, ${sqlVal(courseCode)}, ${sqlVal(courseTitle)}, ${sqlVal(creditHours)}, ` +
    `${sqlVal(sectionShort)}, ${sqlVal(program)}, ${sqlVal(semesterNo)}, ${sqlVal(theoryInstructor)}, ${sqlVal(labInstructor)}, ${sqlVal(weeklySlotCount)});`
  );

  slots.forEach((slot, slotIdx) => {
    const slotOrder = slotIdx + 1;
    const day = String(slot.day ?? "");
    const fromTime = String(slot.from ?? "");
    const toTime = String(slot.to ?? "");
    const slotType = String(slot.type ?? "Theory");
    const room = String(slot.room ?? "");
    const teacherName = slotType.toLowerCase().includes("lab") ? labInstructor : theoryInstructor;

    const optionSlotId = makeId([optionId, slotOrder, day, fromTime, toTime, room]);
    statements.push(
      `INSERT OR REPLACE INTO routine_option_slots ` +
      `(id, option_id, slot_order, day, from_time, to_time, slot_type, room) ` +
      `VALUES (${sqlVal(optionSlotId)}, ${sqlVal(optionId)}, ${sqlVal(slotOrder)}, ${sqlVal(day)}, ${sqlVal(fromTime)}, ${sqlVal(toTime)}, ${sqlVal(slotType)}, ${sqlVal(room)});`
    );

    const flatSlotId = makeId([termName, program, semesterNo, sectionShort, courseCode, day, fromTime, toTime, slotType, room]);
    statements.push(
      `INSERT OR REPLACE INTO routine_slots ` +
      `(id, program, semester, section, course_code, day_of_week, start_time, end_time, room, teacher_name, slot_type) ` +
      `VALUES (${sqlVal(flatSlotId)}, ${sqlVal(program)}, ${sqlVal(semesterNo)}, ${sqlVal(sectionCode)}, ${sqlVal(courseCode)}, ` +
      `${sqlVal(day)}, ${sqlVal(fromTime)}, ${sqlVal(toTime)}, ${sqlVal(room)}, ${sqlVal(teacherName)}, ${sqlVal(slotType)});`
    );
  });
});

fs.mkdirSync(path.dirname(TMP_SQL_PATH), { recursive: true });
fs.writeFileSync(TMP_SQL_PATH, statements.join("\n"), "utf8");

execFileSync(
  "npx",
  ["wrangler", "d1", "execute", DB_NAME, "--local", "--file", TMP_SQL_PATH],
  { stdio: "inherit" }
);
