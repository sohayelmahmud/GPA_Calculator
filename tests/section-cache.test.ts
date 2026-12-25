// Per-program section list KV cache: payload validation is pure;
// the availability wiring is pinned by source guards, house style.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
    parseProgramSectionsCache,
    sectionCacheKey,
} from '../src/shared/sectionCache.ts';

const payload = {
    term: 'Spring 2026',
    semesters: [1, 2],
    sections: {
        '1': [{ section_short: 'BCS-1', section_code: '1' }],
        '2': [
            { section_short: 'BCS-2A', section_code: '2A' },
            { section_short: 'BCS-2B', section_code: '2B' },
        ],
    },
};

test('cache key is per program, normalised', () => {
    assert.equal(sectionCacheKey('bcs'), 'sections:v1:BCS');
    assert.equal(sectionCacheKey(' BSE '), 'sections:v1:BSE');
});

test('valid payload for the active term parses', () => {
    assert.deepEqual(parseProgramSectionsCache(payload, 'Spring 2026'), payload);
    assert.deepEqual(
        parseProgramSectionsCache({ term: 'legacy', semesters: [], sections: {} }, 'legacy'),
        { term: 'legacy', semesters: [], sections: {} },
    );
});

test('stale term and malformed payloads never serve', () => {
    assert.equal(parseProgramSectionsCache(payload, 'Fall 2026'), null);
    for (const junk of [
        null, 'x', {},
        { term: 'Spring 2026', semesters: '2', sections: {} },
        { term: 'Spring 2026', semesters: [0], sections: {} },
        { term: 'Spring 2026', semesters: [2], sections: { '2': '2A' } },
        { term: 'Spring 2026', semesters: [2], sections: { '2': [{ section_short: 2, section_code: '2A' }] } },
        { term: 'Spring 2026', semesters: [2], sections: { '2': [{ section_short: 'BCS-2A', section_code: 2 }] } },
    ]) {
        assert.equal(parseProgramSectionsCache(junk, 'Spring 2026'), null, JSON.stringify(junk));
    }
});

test('availability serves sections through the KV cache with D1 fallback', () => {
    const src = readFileSync(new URL('../src/worker/routes/routines.ts', import.meta.url), 'utf8');
    assert.match(src, /kv\.get\(sectionCacheKey\(program\), 'json'\)/);
    assert.match(src, /getSectionChoices\(c\.env\.gpa_db, term, program, semester\)/);
    assert.match(src, /expirationTtl: SECTION_CACHE_TTL_SECONDS/);
    assert.match(src, /getProgramSections\(c, term, requestedProgram\)/);
});
