// FR-24: selection state of the "Select Course Offerings to Duplicate" checklist.
// Pure functions so the rules can be tested without a browser.
// Nothing is selected by default: the Administrator ticks the offerings to copy (or uses Select All).

export const emptySelection = () => ({ sourceTermId: '', ids: new Set() });

/** Offerings that may be ticked: Cancelled (or course-less) source offerings never are. */
export const selectableOfferings = (offerings = []) => offerings.filter((o) => o.selectable);

/**
 * Reducer for the selected offering ids.
 * - loaded:     the source offerings arrived. A different source term starts EMPTY; a refresh of the same
 *               source (for example after choosing another target term) keeps the ticks that are still selectable.
 * - toggle:     tick or untick one selectable offering.
 * - selectAll:  tick every selectable offering (never a Cancelled one).
 * - clearAll:   untick everything.
 * - reset:      the source year or season changed: start again with nothing selected.
 */
export function selectionReducer(state, action) {
  switch (action.type) {
    case 'loaded': {
      const allowed = new Set(selectableOfferings(action.offerings).map((o) => o._id));
      if (state.sourceTermId !== action.sourceTermId) return { sourceTermId: action.sourceTermId, ids: new Set() };
      return { ...state, ids: new Set([...state.ids].filter((id) => allowed.has(id))) };
    }
    case 'toggle': {
      if (!selectableOfferings(action.offerings).some((o) => o._id === action.id)) return state;
      const ids = new Set(state.ids);
      if (ids.has(action.id)) ids.delete(action.id); else ids.add(action.id);
      return { ...state, ids };
    }
    case 'selectAll':
      return { ...state, ids: new Set(selectableOfferings(action.offerings).map((o) => o._id)) };
    case 'clearAll':
      return { ...state, ids: new Set() };
    case 'reset':
      return emptySelection();
    default:
      return state;
  }
}

/** The Duplicate Offerings button is enabled only with a valid source and target and at least one ticked offering. */
export function canDuplicate({ hasSource, hasTarget, sameTerm, targetInvalid, loaded, selectedCount, busy }) {
  return Boolean(hasSource && hasTarget && !sameTerm && !targetInvalid && loaded && selectedCount > 0 && !busy);
}

/** Counts shown above the checklist: selected out of the selectable ones, and selected ones already in the target. */
export function selectionCounts(offerings = [], ids = new Set()) {
  const selectable = selectableOfferings(offerings);
  const selected = selectable.filter((o) => ids.has(o._id));
  return {
    selectableCount: selectable.length,
    selectedCount: selected.length,
    willSkip: selected.filter((o) => o.existsInTarget).length,
    selectedIds: selected.map((o) => o._id),
  };
}
