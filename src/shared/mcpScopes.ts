// AI access (MCP) scopes. A token only ever sees/does what its
// scopes allow; write scopes are separate opt-ins, never implied
// by a read scope. Display preferences (theme, navbar) are
// deliberately not here — an assistant gains nothing from them.
export const MCP_SCOPES = [
    { id: 'profile:read', label: 'Profile', detail: 'Name, roll, program, semester, section', group: 'read' },
    { id: 'schedule:read', label: 'Schedule', detail: 'Weekly classes and makeup classes', group: 'read' },
    { id: 'deadlines:read', label: 'Deadlines', detail: 'Section deadlines and submitted state', group: 'read' },
    { id: 'tasks:read', label: 'My tasks', detail: 'Study and Personal tasks', group: 'read' },
    { id: 'exams:read', label: 'Exams', detail: 'Exam datesheet for your section', group: 'read' },
    { id: 'gpa:read', label: 'GPA & courses', detail: 'Semesters, courses, marks, grade scale, attendance, target GPA', group: 'read' },
    { id: 'papers:read', label: 'Past papers', detail: 'Paper list and your saved papers', group: 'read' },
    { id: 'notes:read', label: 'Notes & materials', detail: 'Slides, notes and resources list (read-only)', group: 'read' },
    { id: 'plans:read', label: 'Study plans', detail: 'Plans, topics, today and progress', group: 'read' },
    { id: 'tasks:write', label: 'Manage my tasks', detail: 'Create, edit, delete and mark tasks done', group: 'write' },
    { id: 'gpa:write', label: 'Manage GPA & courses', detail: 'Create, edit and delete semesters, courses and marks; attendance and target GPA', group: 'write' },
    { id: 'plans:write', label: 'Manage study plans', detail: 'Create, edit, tick topics, rebalance, archive and delete plans', group: 'write' },
    { id: 'cr:deadlines:write', label: 'CR: section deadlines', detail: 'Create, edit and delete deadlines for your section', group: 'cr' },
    { id: 'cr:makeup:write', label: 'CR: makeup classes', detail: 'Create, edit and delete makeup classes', group: 'cr' },
    { id: 'cr:timetable:write', label: 'CR: timetable', detail: 'Create, edit and delete timetable slots', group: 'cr' },
    { id: 'cr:exams:write', label: 'CR: exams', detail: 'Create, edit and delete exam entries', group: 'cr' },
] as const;

export type McpScope = (typeof MCP_SCOPES)[number]['id'];
export const MCP_SCOPE_IDS = MCP_SCOPES.map((s) => s.id) as McpScope[];

/** Validate a scopes payload: array of known ids, deduped. Null = invalid. */
export function parseMcpScopes(value: unknown): McpScope[] | null {
    if (!Array.isArray(value)) return null;
    const seen = new Set<string>();
    for (const item of value) {
        if (typeof item !== 'string' || !(MCP_SCOPE_IDS as string[]).includes(item)) return null;
        seen.add(item);
    }
    return MCP_SCOPE_IDS.filter((id) => seen.has(id));
}

export function parseStoredScopes(raw: unknown): McpScope[] {
    try {
        const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return parseMcpScopes(parsed) ?? [];
    } catch {
        return [];
    }
}
