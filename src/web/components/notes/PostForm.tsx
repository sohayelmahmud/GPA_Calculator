import { useEffect, useRef, useState } from 'react';
import {
  MATERIAL_KINDS, formatMaterialSize, validateMaterialInput,
  type Material, type MaterialKind,
} from '@shared/materials';
import { Icon } from '../shared';
import {
  createMaterial, createMaterialPost, fetchTeachers, type TeacherChoice,
} from './materialStore';
import type { NotesCourse } from './NotesPage';

interface Attachment {
  key: number;
  title: string;
  file: File | null;
  linkUrl: string;
}

let nextKey = 1;
const titleFromFile = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();

// Full-page post form (Jim, 27 Dec 2026): like Facebook's New
// post, not a popup. Course + type small dropdowns side by side,
// Add teacher button, full-width caption, many documents/links
// each with its own title, fit-content bottom bar.
export default function PostForm({
  courses, initialCourse, initialKind, uploaderName, onClose, onPosted,
}: {
  courses: NotesCourse[];
  initialCourse: string | null;
  initialKind: MaterialKind;
  uploaderName: string | null;
  onClose: () => void;
  onPosted: (materials: Material[]) => void;
}) {
  const [course, setCourse] = useState(initialCourse ?? courses[0]?.code ?? '');
  const [kind, setKind] = useState<MaterialKind>(initialKind);
  const [caption, setCaption] = useState('');
  const [teacher, setTeacher] = useState<TeacherChoice | null>(null);
  const [newTeacher, setNewTeacher] = useState('');
  const [teacherOpen, setTeacherOpen] = useState(false);
  const [teacherQuery, setTeacherQuery] = useState('');
  const [teachers, setTeachers] = useState<TeacherChoice[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [error, setError] = useState('');
  const [posting, setPosting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Phone back closes the form, like a page.
  useEffect(() => {
    window.history.pushState({ postForm: true }, '');
    const onPop = () => onClose();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!teacherOpen) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetchTeachers(course, teacherQuery).then((list) => {
        if (!cancelled) setTeachers(list);
      });
    }, 200);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [teacherOpen, course, teacherQuery]);

  const addFiles = (files: FileList | null) => {
    if (!files) return;
    setAttachments((prev) => [
      ...prev,
      ...[...files].map((file) => ({
        key: nextKey++, title: titleFromFile(file.name), file, linkUrl: '',
      })),
    ]);
  };
  const addLink = () => setAttachments((prev) => [
    ...prev, { key: nextKey++, title: '', file: null, linkUrl: '' },
  ]);

  const post = async () => {
    if (!course) { setError('Choose a course.'); return; }
    if (attachments.length === 0) { setError('Add at least one document or link.'); return; }
    for (const attachment of attachments) {
      const errors = validateMaterialInput({
        kind, title: attachment.title,
        linkUrl: attachment.linkUrl, file: attachment.file,
      });
      const first = errors.title ?? errors.file ?? errors.linkUrl;
      if (first) { setError(first); return; }
      if (attachment.linkUrl.trim() && !attachment.linkUrl.trim().startsWith('https://')) {
        setError('Links must start with https://.'); return;
      }
    }
    if (!navigator.onLine) { setError('You are offline. Nothing was posted.'); return; }
    setPosting(true); setError('');
    const posted: Material[] = [];
    try {
      const postId = await createMaterialPost({
        courseId: course, kind, caption,
        teacherId: teacher?.id ?? null,
        teacherName: teacher ? '' : newTeacher.trim(),
      });
      for (const attachment of attachments) {
        posted.push(await createMaterial({
          postId, courseId: course, kind, title: attachment.title,
          details: '', label: '',
          linkUrl: attachment.file ? '' : attachment.linkUrl, file: attachment.file,
        }));
      }
      onPosted(posted);
    } catch (err) {
      if (posted.length) onPosted(posted);
      setError(err instanceof Error ? err.message : 'Could not post. Try again.');
      setPosting(false);
    }
  };

  const pill = 'rounded-full border border-[#dce4f2] bg-white px-3 py-1.5 text-xs font-semibold text-[#16336d] outline-none';
  return (
    <main className="fixed inset-0 z-40 overflow-y-auto bg-[#f7f9fc] px-4 pb-28 pt-4">
      <div className="mx-auto max-w-[560px]">
        <div className="flex items-center gap-3">
          <button type="button" aria-label="Close" onClick={() => window.history.back()}
            className="flex h-9 w-9 items-center justify-center text-[#172235]" style={{ minHeight: 36, minWidth: 36 }}>
            <Icon name="x" className="h-5 w-5" />
          </button>
          <h1 className="flex-1 text-center text-[17px] font-bold text-[#172235]">New post</h1>
          <button type="button" disabled={posting} onClick={() => void post()}
            className="rounded-full bg-[#16336d] px-4 py-2 text-xs font-bold text-white disabled:opacity-50" style={{ minHeight: 0 }}>
            {posting ? 'Posting…' : 'Post'}
          </button>
        </div>

        <div className="mt-5 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#16336d] text-sm font-bold text-white">
            {(uploaderName ?? 'S').slice(0, 1).toUpperCase()}
          </span>
          <span className="text-[15px] font-bold text-[#172235]">{uploaderName ?? 'You'}</span>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <select aria-label="Course" value={course} onChange={(e) => setCourse(e.target.value)} className={`${pill} max-w-[52%] truncate`}>
            {courses.map((entry) => (
              <option key={entry.code} value={entry.code}>{entry.code} · {entry.name}</option>
            ))}
          </select>
          <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as MaterialKind)} className={pill}>
            {MATERIAL_KINDS.map((entry) => (
              <option key={entry.kind} value={entry.kind}>{entry.label}</option>
            ))}
          </select>
          <button type="button" onClick={() => setTeacherOpen((open) => !open)} className={pill} style={{ minHeight: 0 }}>
            {teacher ? teacher.name : newTeacher.trim() ? newTeacher.trim() : 'Add teacher'}
          </button>
        </div>

        {teacherOpen && (
          <div className="mt-3 rounded-2xl border border-[#e7e8e3] bg-white p-3">
            <input value={teacherQuery} onChange={(e) => setTeacherQuery(e.target.value)}
              placeholder="Search teacher" aria-label="Search teacher"
              className="w-full rounded-xl border border-[#dce4f2] px-3 py-2 text-sm outline-none focus:border-[#16336d]" />
            <div className="mt-2 max-h-52 overflow-y-auto">
              {teachers.map((entry) => (
                <button key={entry.id} type="button"
                  onClick={() => { setTeacher(entry); setNewTeacher(''); setTeacherOpen(false); }}
                  className="flex w-full items-center justify-between px-2 py-2 text-left text-sm font-semibold text-[#172235]">
                  <span>{entry.name}{entry.designation ? <span className="font-normal text-[#667085]"> · {entry.designation}</span> : null}</span>
                  {entry.linked && <span className="text-xs font-bold text-[#16336d]">This course</span>}
                </button>
              ))}
              {teachers.length === 0 && (
                <p className="px-2 py-2 text-sm text-[#667085]">No teacher found. Write the full name below.</p>
              )}
            </div>
            <input value={newTeacher}
              onChange={(e) => { setNewTeacher(e.target.value); setTeacher(null); }}
              placeholder="New teacher, full name only" aria-label="New teacher full name"
              className="mt-2 w-full rounded-xl border border-[#dce4f2] px-3 py-2 text-sm outline-none focus:border-[#16336d]" />
          </div>
        )}

        <textarea value={caption} onChange={(e) => setCaption(e.target.value)}
          placeholder="Write a caption…" aria-label="Caption" rows={5}
          className="mt-5 w-full resize-none bg-transparent text-[17px] text-[#172235] outline-none placeholder:text-[#98a2b3]" />

        {error && <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}

        <div className="space-y-2">
          {attachments.map((attachment) => (
            <div key={attachment.key} className="flex items-center gap-2 rounded-2xl border border-[#e7e8e3] bg-white px-3 py-2.5">
              <Icon name={attachment.file ? 'pdf' : 'link'} className="h-5 w-5 shrink-0 text-[#16336d]" />
              <span className="min-w-0 flex-1">
                <input value={attachment.title} aria-label="Attachment title"
                  onChange={(e) => setAttachments((prev) => prev.map((a) =>
                    a.key === attachment.key ? { ...a, title: e.target.value } : a))}
                  placeholder="Title"
                  className="w-full bg-transparent text-sm font-semibold text-[#172235] outline-none" />
                {attachment.file
                  ? <span className="block text-xs text-[#667085]">{attachment.file.name} · {formatMaterialSize(attachment.file.size)}</span>
                  : (
                    <input value={attachment.linkUrl} aria-label="Link"
                      onChange={(e) => setAttachments((prev) => prev.map((a) =>
                        a.key === attachment.key ? { ...a, linkUrl: e.target.value } : a))}
                      placeholder="https://…"
                      className="w-full bg-transparent text-xs text-[#667085] outline-none" />
                  )}
              </span>
              <button type="button" aria-label="Remove attachment"
                onClick={() => setAttachments((prev) => prev.filter((a) => a.key !== attachment.key))}
                className="flex h-8 w-8 shrink-0 items-center justify-center text-[#667085]" style={{ minHeight: 32, minWidth: 32 }}>
                <Icon name="x" className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      </div>

      <input ref={fileRef} type="file" multiple className="sr-only" aria-label="Choose documents"
        accept={kind === 'slides'
          ? 'application/pdf,.pdf,.ppt,.pptx'
          : 'application/pdf,.pdf'}
        onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+16px)] left-1/2 flex -translate-x-1/2 items-center rounded-full border border-[#e7e8e3] bg-white shadow-[0_8px_30px_rgba(31,41,55,0.16)]">
        <button type="button" onClick={() => fileRef.current?.click()}
          className="flex items-center gap-2 px-4 py-3 text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
          <Icon name="upload" className="h-5 w-5" /> Documents
        </button>
        <span aria-hidden className="h-6 w-px bg-[#e7e8e3]" />
        <button type="button" onClick={addLink}
          className="flex items-center gap-2 px-4 py-3 text-sm font-bold text-[#16336d]" style={{ minHeight: 0 }}>
          <Icon name="link" className="h-5 w-5" /> Link
        </button>
      </div>
    </main>
  );
}
