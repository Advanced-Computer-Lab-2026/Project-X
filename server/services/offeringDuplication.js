// FR-24: helpers for duplicating course offerings from a previous term into a target term.
// Pure functions (no database access) so the business rules can be unit tested directly.

export const SEASONS = ['Winter', 'Spring', 'Summer'];

const toId = (value) => String(value?._id ?? value ?? '');
const norm = (value) => String(value ?? '').trim().toLowerCase();

/** Normalise a season name to Winter/Spring/Summer, or return null when it is not one of them. */
export function normalizeSeason(value) {
  const match = SEASONS.find((season) => season.toLowerCase() === norm(value));
  return match || null;
}

/**
 * Read the season and academic year(s) of a term from its name, e.g. "Winter 2028" or
 * "Spring 2027/2028". Terms store only a free-text name, so the start year is used as a
 * fallback when the name has no year.
 */
export function parseTermSeason(term) {
  const name = String(term?.name || '');
  // Letters/digits may touch the season or year (e.g. "Summer2027"), but a season must not be
  // part of a longer word and a year must be exactly four digits (so a typo like 20279 is ignored).
  const seasonMatch = /(?<![a-z])(winter|spring|summer)(?![a-z])/i.exec(name);
  const years = [...name.matchAll(/(?<!\d)(\d{4})(?!\d)/g)].map((m) => Number(m[1]));
  if (!years.length && term?.termStart) {
    const start = new Date(term.termStart);
    if (!Number.isNaN(start.getTime())) years.push(start.getUTCFullYear());
  }
  return { season: seasonMatch ? normalizeSeason(seasonMatch[1]) : null, years };
}

const startOf = (term) => {
  const time = term?.termStart ? new Date(term.termStart).getTime() : NaN;
  return Number.isNaN(time) ? null : time;
};

/**
 * The single year a term belongs to. Project convention (every stored term and the approved-terms
 * script): the year in a term name is the calendar year in which the term STARTS, e.g. "Winter 2026"
 * starts on 2026-09-15 and ends in January 2027. A one-year name uses that year.
 * A two-year name such as "Winter 2026/2027" does not say which year is meant, so it is resolved with
 * the same convention only when the term's start date falls in one of the two named years. Otherwise
 * the year is reported as ambiguous and the term is never matched to an arbitrary year.
 */
export function resolveTermYear(term) {
  const years = [...new Set(parseTermSeason(term).years)];
  if (years.length <= 1) return { year: years[0] ?? null, years, ambiguous: false, resolvedBy: years.length ? 'name' : null };
  const start = startOf(term);
  const startYear = start === null ? null : new Date(start).getUTCFullYear();
  if (startYear !== null && years.includes(startYear)) return { year: startYear, years, ambiguous: false, resolvedBy: 'termStart' };
  return { year: null, years, ambiguous: true, resolvedBy: null };
}

/** Terms whose name matches the requested season and (resolved) year. */
export function findTermsBySeasonAndYear(terms, season, year) {
  return (terms || []).filter((term) => parseTermSeason(term).season === season && resolveTermYear(term).year === year);
}

/** Terms of the season whose two-year name mentions the year but cannot be resolved to one year. */
export function findAmbiguousYearTerms(terms, season, year) {
  return (terms || []).filter((term) => {
    const resolved = resolveTermYear(term);
    return parseTermSeason(term).season === season && resolved.ambiguous && resolved.years.includes(year);
  });
}

/**
 * FR-24 copies from a PREVIOUS term: the source must start strictly before the target.
 * Returns null when valid, otherwise { status, code, message, hint }.
 */
export function checkPreviousTerm(sourceTerm, targetTerm) {
  if (toId(sourceTerm) === toId(targetTerm)) {
    return { status: 400, code: 'SAME_TERM', message: 'The source and target terms are the same.', hint: 'Choose a different target term to copy the offerings into.' };
  }
  const source = startOf(sourceTerm);
  const target = startOf(targetTerm);
  if (source === null || target === null) {
    const missing = [source === null && sourceTerm?.name, target === null && targetTerm?.name].filter(Boolean).join(' and ');
    return { status: 422, code: 'TERM_DATES_MISSING', message: `The start date of ${missing || 'a term'} is missing or invalid, so it cannot be confirmed that the source is a previous term.`,
      hint: 'Ask the Administrator to set the term start dates (FR-16), then retry.' };
  }
  if (source >= target) {
    return { status: 400, code: 'SOURCE_NOT_PREVIOUS', message: `${sourceTerm.name} does not start before ${targetTerm.name}. Offerings can only be duplicated from a previous term.`,
      hint: 'Choose a source term that starts before the target term, or choose a later target term.' };
  }
  return null;
}

/** Offerings that can produce timetable clashes: everything except Cancelled offerings. */
export const isActiveOffering = (offering) => offering?.status !== 'Cancelled';

/**
 * Build the new draft offering documents. Only the teaching structure is copied:
 * course, teaching staff, eligibility and slot structures with their capacities.
 * Student data (enrolment counts, schedules, requests), publication status, notes and
 * history are never copied, and every copy starts as an unpublished Draft.
 */
export function buildDuplicatePlan(sourceOfferings, existingTargetOfferings, targetTermId) {
  const existingCourses = new Set((existingTargetOfferings || []).map((o) => toId(o.course)));
  const toCreate = [];
  const skipped = [];
  const seen = new Set();

  for (const source of sourceOfferings || []) {
    const courseId = toId(source.course);
    const courseCode = source.course?.code || 'Unknown course';
    const courseName = source.course?.name || '';
    if (!courseId) {
      skipped.push({ sourceOfferingId: toId(source), courseCode, courseName, reason: 'The source offering has no course.' });
      continue;
    }
    if (source.status === 'Cancelled') {
      skipped.push({ sourceOfferingId: toId(source), courseCode, courseName, reason: 'The source offering was cancelled, so it was not copied.' });
      continue;
    }
    if (existingCourses.has(courseId)) {
      skipped.push({ sourceOfferingId: toId(source), courseCode, courseName, reason: 'An offering for this course already exists in the target term. It was left unchanged.' });
      continue;
    }
    if (seen.has(courseId)) {
      skipped.push({ sourceOfferingId: toId(source), courseCode, courseName, reason: 'This course appears more than once in the source term. Only the first offering was copied.' });
      continue;
    }
    seen.add(courseId);

    toCreate.push({
      sourceOfferingId: toId(source),
      courseCode,
      courseName,
      // Populated staff records (name/email) used to recognise slot instructors in conflict checks.
      instructorRefs: (source.instructors || []).map((i) => (i && typeof i === 'object' && i.fullName !== undefined
        ? { _id: toId(i), fullName: i.fullName, email: i.email } : { _id: toId(i) })),
      coordinatorRef: source.coordinator && typeof source.coordinator === 'object' && source.coordinator.fullName !== undefined
        ? { _id: toId(source.coordinator), fullName: source.coordinator.fullName, email: source.coordinator.email } : null,
      doc: {
        course: courseId,
        academicTerm: toId(targetTermId),
        status: 'Draft',
        capacity: source.capacity,
        enrolledCount: 0,
        coordinator: source.coordinator ? toId(source.coordinator) : null,
        instructors: (source.instructors || []).map(toId).filter(Boolean),
        // Free-text instructor names entered in Offering Details (staff without an account).
        instructorNames: [...(source.instructorNames || [])],
        teachingAssistants: [...(source.teachingAssistants || [])],
        eligibleMajors: [...(source.eligibleMajors || [])],
        eligibleSemesters: [...(source.eligibleSemesters || [])],
        eligibleCohorts: (source.eligibleCohorts || []).map((c) => ({ major: c.major, semester: c.semester })),
        scheduleSlots: (source.scheduleSlots || []).map((slot) => {
          const copy = {
            type: slot.type,
            day: slot.day,
            period: slot.period,
            location: slot.location,
            group: slot.group,
            instructor: slot.instructor,
            capacity: slot.capacity,
            enrolledCount: 0,
            startTime: slot.startTime,
            endTime: slot.endTime,
          };
          if (slot.meetingNumber != null) copy.meetingNumber = slot.meetingNumber;
          if (slot.optionNumber != null) copy.optionNumber = slot.optionNumber;
          return copy;
        }),
      },
    });
  }
  return { toCreate, skipped };
}

const minutes = (value) => {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value || '')) return null;
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
};

/** Two slots clash when they are on the same day and share a period or overlapping times. */
export function slotsOverlap(a, b) {
  if (!a?.day || a.day !== b?.day) return false;
  if (a.period != null && a.period === b.period) return true;
  const [as, ae, bs, be] = [minutes(a.startTime), minutes(a.endTime), minutes(b.startTime), minutes(b.endTime)];
  if ([as, ae, bs, be].some((v) => v === null)) return false;
  return as < be && bs < ae;
}

const describeSlot = (entry) => {
  const { slot } = entry;
  const time = slot.startTime && slot.endTime ? `${slot.startTime}-${slot.endTime}` : `Period ${slot.period}`;
  return {
    offeringId: entry.offeringId,
    courseCode: entry.courseCode,
    isNew: entry.isNew,
    slotType: slot.type,
    group: slot.group || 'All',
    day: slot.day,
    period: slot.period,
    startTime: slot.startTime || null,
    endTime: slot.endTime || null,
    room: slot.location,
    instructor: slot.instructor || '',
    label: `${entry.courseCode} ${slot.type} (Group ${slot.group || 'All'}) on ${slot.day} ${time}`,
  };
};

export const INSTRUCTOR_NOT_SET = 'Instructor not set — conflicts not checked';

/**
 * Work out who teaches each slot, as a stable identity key.
 * Only the instructor explicitly entered on the slot counts (the same rule FR25 uses); this
 * applies equally to lectures, tutorials and labs. The slot's name or email is matched to a
 * staff account assigned to any offering involved (instructor or course coordinator), so the
 * same person is recognised across offerings. Offering-level instructors are never assumed to
 * teach a slot that does not name them. A slot with no name has no instructor to check.
 */
function buildInstructorResolver(offerings) {
  const byAlias = new Map();
  const display = new Map();
  for (const offering of offerings) {
    for (const ref of [...(offering.instructors || []), offering.coordinator].filter(Boolean)) {
      const key = toId(ref);
      if (!key || typeof ref !== 'object') continue;
      if (!display.has(key) && (ref.fullName || ref.email)) display.set(key, ref.fullName || ref.email);
      for (const alias of [ref.fullName, ref.email]) if (norm(alias)) byAlias.set(norm(alias), key);
    }
  }
  return (slot) => {
    const named = norm(slot.instructor);
    if (!named) return null;
    const key = byAlias.has(named) ? `user:${byAlias.get(named)}` : `name:${named}`;
    const name = byAlias.has(named) ? display.get(byAlias.get(named)) : String(slot.instructor).trim();
    return { key, name };
  };
}

/** Duplicated slots with no instructor entered; instructor conflicts cannot be checked for them. */
export function findSlotsWithoutInstructor(newOfferings) {
  const result = [];
  for (const offering of newOfferings || []) {
    for (const slot of offering.scheduleSlots || []) {
      if (norm(slot.instructor)) continue;
      const entry = describeSlot({ offeringId: toId(offering._id ?? offering.offeringId), courseCode: offering.courseCode || offering.course?.code || 'Course', isNew: true, slot });
      result.push({ ...entry, message: `${entry.label}: ${INSTRUCTOR_NOT_SET}` });
    }
  }
  return result;
}

/**
 * Report room and instructor clashes that involve at least one newly duplicated offering,
 * either among the copies themselves or against ACTIVE offerings already in the target term
 * (Cancelled target offerings never hold a room or an instructor, so they are ignored).
 * The schedules are never changed; the Administrator resolves the warnings during review.
 */
export function findDuplicationConflicts(newOfferings, allExistingOfferings) {
  const existingOfferings = (allExistingOfferings || []).filter(isActiveOffering);
  const resolveInstructors = buildInstructorResolver([...(newOfferings || []), ...existingOfferings]);
  const entries = [];
  const add = (offering, isNew) => {
    for (const slot of offering.scheduleSlots || []) {
      entries.push({ offeringId: toId(offering._id ?? offering.offeringId), courseCode: offering.courseCode || offering.course?.code || 'Course',
        isNew, slot, instructor: resolveInstructors(slot) });
    }
  };
  (newOfferings || []).forEach((o) => add(o, true));
  (existingOfferings || []).forEach((o) => add(o, false));

  const conflicts = [];
  const seen = new Set();
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      const a = entries[i];
      const b = entries[j];
      if (!a.isNew && !b.isNew) continue;
      if (!slotsOverlap(a.slot, b.slot)) continue;

      const checks = [];
      if (norm(a.slot.location) && norm(a.slot.location) === norm(b.slot.location)) {
        checks.push({ type: 'room', key: norm(a.slot.location), resource: a.slot.location });
      }
      if (a.instructor && b.instructor && a.instructor.key === b.instructor.key) {
        checks.push({ type: 'instructor', key: a.instructor.key, resource: a.instructor.name });
      }
      for (const check of checks) {
        const first = describeSlot(a);
        const second = describeSlot(b);
        const key = [check.type, check.key, first.label, second.label].join('|');
        if (seen.has(key)) continue;
        seen.add(key);
        const where = b.isNew ? 'another duplicated offering' : 'an offering already in the target term';
        conflicts.push({
          type: check.type,
          resource: check.resource,
          slot: first,
          conflictsWith: second,
          message: check.type === 'room'
            ? `Room ${check.resource} is double-booked: ${first.label} overlaps ${second.label} (${where}).`
            : `Instructor ${check.resource} is double-booked: ${first.label} overlaps ${second.label} (${where}).`,
        });
      }
    }
  }
  return conflicts;
}
