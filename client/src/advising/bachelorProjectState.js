// FR60 Bachelor Project panel: the SAVED state (last successful save, from the server) and the EDITED state
// (what the Advisor/Coordinator is selecting now). Pure functions so the rules can be tested without a browser.

const sorted = (ids = []) => [...ids].map(String).sort();

/** The saved snapshot from a server view: season, project term, additional offering ids, graduating flag. */
export function savedSnapshot(view) {
  const project = view?.project || null;
  const ownSeason = view?.academicTerm?.season;
  const fallbackSeason = ownSeason && view?.seasons?.[ownSeason]?.academicTerm ? ownSeason : '';
  return {
    exists: Boolean(project),
    season: project?.season || fallbackSeason,
    academicTerm: project?.academicTerm || null,
    offeringIds: sorted((project?.additionalCourses || []).map((course) => course.offeringId)),
    graduatingWithinOneYear: Boolean(project?.graduatingWithinOneYear),
  };
}

export const editedFrom = (saved) => ({
  season: saved.season,
  offeringIds: [...saved.offeringIds],
  graduatingWithinOneYear: saved.graduatingWithinOneYear,
});

/**
 * Unsaved changes: anything the user changed since the last successful save.
 * A project that was never saved counts as unsaved as soon as a season is chosen.
 */
export function hasUnsavedChanges(saved, edited) {
  if (!saved || !edited) return false;
  if (!saved.exists) return Boolean(edited.season);
  return saved.season !== edited.season
    || saved.graduatingWithinOneYear !== Boolean(edited.graduatingWithinOneYear)
    || sorted(saved.offeringIds).join('|') !== sorted(edited.offeringIds).join('|');
}

export const initialPanelState = { view: null, saved: null, edited: null, error: null, notice: '', check: null };

/**
 * Panel reducer.
 * - loaded:        a server view arrived (first load or reload): saved = edited = server state.
 * - season / toggle / graduating: edit the selection only; the saved state never changes here.
 * - prune:         drop ticked offerings that the chosen season's term does not list.
 * - reset:         "Reset to saved": edited = saved (season, project term, courses, graduating flag).
 * - saveFailed:    the server rejected the save: keep the user's edits, keep the saved state AND the saved request
 *                  status exactly as they were, and show the server's error.
 * - saveSucceeded: the server stored it: the new view becomes the saved snapshot; nothing is unsaved any more.
 * - checked / checkFailed: result of "Check selection" (validation only, nothing saved). Any edit clears it.
 */
export function panelReducer(state, action) {
  switch (action.type) {
    case 'loaded': {
      const saved = savedSnapshot(action.view);
      return { view: action.view, saved, edited: editedFrom(saved), error: null, notice: '', check: null };
    }
    case 'season':
      return { ...state, edited: { ...state.edited, season: action.season }, notice: '', check: null };
    case 'toggle': {
      const ids = state.edited.offeringIds.includes(action.offeringId)
        ? state.edited.offeringIds.filter((id) => id !== action.offeringId)
        : [...state.edited.offeringIds, action.offeringId];
      return { ...state, edited: { ...state.edited, offeringIds: ids }, notice: '', check: null };
    }
    case 'prune': {
      const allowed = new Set(action.offeringIds);
      const ids = state.edited.offeringIds.filter((id) => allowed.has(id));
      return ids.length === state.edited.offeringIds.length ? state : { ...state, edited: { ...state.edited, offeringIds: ids } };
    }
    case 'graduating':
      return { ...state, edited: { ...state.edited, graduatingWithinOneYear: Boolean(action.value) }, notice: '', check: null };
    case 'reset':
      return { ...state, edited: editedFrom(state.saved), error: null, notice: 'Selection reset to the saved Bachelor Project.', check: null };
    case 'saveFailed':
      return { ...state, error: action.error, notice: '' };
    case 'saveSucceeded': {
      const saved = savedSnapshot(action.view);
      return { view: action.view, saved, edited: editedFrom(saved), error: null, notice: action.notice || 'Bachelor Project saved.', check: null };
    }
    case 'checkStarted':
      return { ...state, check: null, notice: '' };
    case 'checked':
      return { ...state, check: { ok: true, result: action.result }, error: null, notice: '' };
    case 'checkFailed':
      return { ...state, check: { ok: false, error: action.error }, notice: '' };
    case 'dismissError':
      return { ...state, error: null };
    default:
      return state;
  }
}

const hasOfficialCredits = (course) => Number(course?.creditHours) > 0;

/**
 * Counters for a list of course rows. Extra hours add up OFFICIAL credit hours only; courses without them are listed
 * separately when neither the credit-hours field nor curriculum Total Hours is available.
 */
export function selectionTotals(courses = []) {
  const missing = courses.filter((course) => !hasOfficialCredits(course));
  return {
    core: courses.filter((course) => course.category === 'Core').length,
    humanities: courses.filter((course) => course.category === 'Humanities').length,
    total: courses.length,
    extraHours: courses.filter(hasOfficialCredits).reduce((sum, course) => sum + Number(course.creditHours), 0),
    missingCreditHours: missing.map((course) => course.courseCode),
    missingContactHours: missing.reduce((sum, course) => sum + (Number(course.contactHours) || 0), 0),
  };
}

/**
 * Courses without credit hours or curriculum Total Hours CAN be ticked (to preview the selection and check the 2/2/4 limits), but such a
 * selection is not financially validated: while it differs from the saved one it cannot be submitted, because that
 * would create or change an extra-hours request.
 */
export const notFinanciallyValidated = (totals) => totals.missingCreditHours.length > 0;
export const submissionBlocked = (totals, unsaved) => Boolean(unsaved) && notFinanciallyValidated(totals);

/**
 * Whether the Add/Save Bachelor Project button may be pressed, and why not. The first matching reason wins, so the
 * missing-credit-hours block is reported before any other.
 */
export function saveButtonState({ editable, unsaved, requestMissing, resubmit, eligible, season, hasProjectTerm, overLimit, probationWithCourses, busy, totals }) {
  const reasons = [
    [!editable, 'The draft is not editable.'],
    [submissionBlocked(totals, unsaved || resubmit), 'Blocked: selected courses have no credit hours or curriculum Total Hours. Use Check selection to test the selection.'],
    [!eligible, 'The student is not eligible for the Bachelor Project.'],
    [!season || !hasProjectTerm, 'Choose a season that has a project term.'],
    [overLimit, 'Too many courses are selected.'],
    [probationWithCourses, 'Students on probation cannot take additional courses as extra hours.'],
    [!unsaved && !requestMissing && !resubmit, 'Nothing to save: the selection matches the saved project.'],
    [busy, 'Please wait for the current action to finish.'],
  ];
  const blocked = reasons.find(([condition]) => condition);
  return { disabled: Boolean(blocked), reason: blocked ? blocked[1] : null };
}
