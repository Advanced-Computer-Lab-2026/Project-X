const TARGET_TERM_STORAGE_KEY = 'projectx-target-academic-term-id';

const getTermId = (term) => String(term?.id || term?._id || '');

/** Return the chosen term only when it is present in the loaded term list. */
export function resolveTargetAcademicTermId(terms, selectedId) {
  const candidate = String(selectedId || '');
  return candidate && terms.some((term) => getTermId(term) === candidate) ? candidate : '';
}

/** Read the shared explicit selection; never infer or fall back to another term. */
export function readTargetAcademicTermId(terms) {
  return resolveTargetAcademicTermId(terms, window.localStorage.getItem(TARGET_TERM_STORAGE_KEY));
}

/** Persist an explicit valid term selection for all scheduling screens. */
export function saveTargetAcademicTermId(terms, selectedId) {
  const resolvedId = resolveTargetAcademicTermId(terms, selectedId);
  if (resolvedId) window.localStorage.setItem(TARGET_TERM_STORAGE_KEY, resolvedId);
  else window.localStorage.removeItem(TARGET_TERM_STORAGE_KEY);
  return resolvedId;
}
