import React, { useCallback, useEffect, useState } from 'react';
import {
  BookMarked,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Library,
  LoaderCircle,
  PackageX,
  Undo2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import {
  confirmReturn,
  createBook,
  cancelBooking,
  denyReturn,
  getAdminLoans,
  getLibraryBooks,
  getLibraryFilters,
  lookupStudent,
  removeBook,
  restoreCopy,
  setBookCirculation,
  updateBook,
} from './api.js';
import { dueText, errorText, formatDate, formatDateTime } from './libraryFormat.js';
import '../scheduling/schedule.css';
import '../rooms/roomFinder.css';
import './library.css';

const VIEWS = [
  { id: 'pending', label: 'To verify', alert: true },
  { id: 'overdue', label: 'Overdue', alert: true },
  { id: 'active', label: 'On loan' },
  { id: 'returned', label: 'Returned' },
];

function StatusBadge({ loan }) {
  if (loan.status === 'Returned') return <span className="room-badge free">Returned</span>;
  if (loan.status === 'ReturnRequested') return <span className="room-badge library-waiting">Student says returned</span>;
  if (loan.overdue) return <span className="room-badge library-borrowed">Overdue · {dueText(loan.daysLeft)}</span>;
  return <span className="room-badge free">{loan.daysLeft === 0 ? 'Due today' : `Due ${dueText(loan.daysLeft)}`}</span>;
}

function LoanActions({ loan, busy, onConfirm, onDeny, onCancel }) {
  if (loan.status === 'Returned') return <span className="table-muted">{loan.returnMethod === 'Admin-received' ? 'Received at the desk' : 'Confirmed'}</span>;
  return (
    <div className="room-row-actions">
      <button type="button" className="btn-primary room-reserve-btn" disabled={busy} onClick={() => onConfirm(loan)}>
        <CheckCircle2 size={14} /> {loan.status === 'ReturnRequested' ? 'Confirm received' : 'Mark received'}
      </button>
      {loan.status === 'ReturnRequested' && (
        <button type="button" className="subtle-button" disabled={busy} onClick={() => onDeny(loan)}>
          <X size={14} /> Not found
        </button>
      )}
      {loan.status === 'Active' && (
        <button type="button" className="subtle-button" disabled={busy} onClick={() => onCancel(loan)}>
          <PackageX size={14} /> Cancel booking
        </button>
      )}
    </div>
  );
}

function LoansTable({ loans, busyId, onConfirm, onDeny, onCancel, showReturned }) {
  return (
    <div className="student-table-wrap">
      <table className="student-table library-table admin-loans" aria-label="Library loans">
        <thead>
          <tr>
            <th scope="col">STUDENT</th>
            <th scope="col">BOOK</th>
            <th scope="col">BORROWED</th>
            <th scope="col">{showReturned ? 'RETURNED' : 'RETURN BY'}</th>
            <th scope="col" style={{ textAlign: 'center' }}>ACTIONS</th>
          </tr>
        </thead>
        <tbody>
          {loans.map((loan) => (
            <tr key={loan.id}>
              <td>
                <b>{loan.student.fullName}</b>
                <div className="library-author">{loan.student.studentId}</div>
                <div className="library-author">{loan.student.email}</div>
              </td>
              <td>
                <b className="library-title">{loan.bookTitle}</b>
                <div className="library-author">Copy {loan.copyNumber}</div>
              </td>
              <td>
                {formatDate(loan.borrowedOn)}
                {loan.extensionCount > 0 && <div className="library-author">extended {loan.extensionCount}×</div>}
              </td>
              <td>
                {showReturned ? (
                  formatDateTime(loan.returnedAt)
                ) : (
                  <>
                    {formatDate(loan.dueDate)}
                    <div><StatusBadge loan={loan} /></div>
                    {loan.returnDeniedCount > 0 && loan.status === 'Active' && <small className="library-note">Return was not found {loan.returnDeniedCount}×</small>}
                  </>
                )}
              </td>
              <td><LoanActions loan={loan} busy={busyId === loan.id} onConfirm={onConfirm} onDeny={onDeny} onCancel={onCancel} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const EMPTY_FORM = { title: '', author: '', field: '', courses: '', isbn: '', publisher: '', year: '', description: '', copies: 1 };

function BookDialog({ book, fields, onClose, onSaved }) {
  const editing = Boolean(book);
  const [form, setForm] = useState(
    editing
      ? { ...EMPTY_FORM, ...book, courses: (book.courses || []).join(', '), year: book.year ?? '', copies: book.ownedCopies }
      : EMPTY_FORM
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    const payload = {
      title: form.title,
      author: form.author,
      field: form.field,
      courses: form.courses.split(/[,;]/).map((code) => code.trim()).filter(Boolean),
      isbn: form.isbn,
      publisher: form.publisher,
      year: form.year === '' ? null : Number(form.year),
      description: form.description,
      copies: Number(form.copies),
    };
    try {
      if (editing) await updateBook(book.id, payload);
      else await createBook(payload);
      onSaved(editing ? `"${form.title}" updated.` : `"${form.title}" added to the library.`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="room-modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="room-modal library-modal" role="dialog" aria-modal="true" aria-labelledby="book-dialog-title" onClick={(e) => e.stopPropagation()}>
        <div className="room-modal-head">
          <div>
            <div className="eyebrow">LIBRARY · CATALOGUE</div>
            <h3 id="book-dialog-title">{editing ? 'Edit book' : 'Add a book'}</h3>
          </div>
          <button type="button" className="room-modal-close" aria-label="Close" disabled={busy} onClick={onClose}><X size={17} /></button>
        </div>
        <form onSubmit={submit}>
          <div className="room-modal-body">
            <div className="library-form-grid">
              <label className="room-modal-field wide">Title<input required maxLength={200} value={form.title} onChange={set('title')} /></label>
              <label className="room-modal-field wide">Author<input required maxLength={200} value={form.author} onChange={set('author')} /></label>
              <label className="room-modal-field">
                Field
                <select required value={form.field} onChange={set('field')}>
                  <option value="">Choose a field</option>
                  {fields.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>
              <label className="room-modal-field">Copies (1–10)<input type="number" min={1} max={10} required value={form.copies} onChange={set('copies')} /></label>
              <label className="room-modal-field wide">
                Courses (optional, separated by commas)
                <input placeholder="CSEN 701, CSEN 702" value={form.courses} onChange={set('courses')} />
              </label>
              <label className="room-modal-field">ISBN (optional)<input maxLength={30} value={form.isbn} onChange={set('isbn')} /></label>
              <label className="room-modal-field">Year (optional)<input type="number" min={1400} max={2100} value={form.year} onChange={set('year')} /></label>
              <label className="room-modal-field wide">Publisher (optional)<input maxLength={120} value={form.publisher} onChange={set('publisher')} /></label>
              <label className="room-modal-field wide">Description (optional)<textarea rows={3} maxLength={600} value={form.description} onChange={set('description')} /></label>
            </div>
            {error && <div className="form-error" role="alert">{error}</div>}
          </div>
          <div className="room-modal-footer">
            <button type="button" className="subtle-button" disabled={busy} onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add book'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ReasonDialog({ eyebrow, title, intro, label, placeholder, confirmLabel, required = false, onClose, onConfirm }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <div className="room-modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="room-modal library-modal" role="dialog" aria-modal="true" aria-labelledby="reason-dialog-title" onClick={(e) => e.stopPropagation()}>
        <div className="room-modal-head">
          <div>
            <div className="eyebrow">{eyebrow}</div>
            <h3 id="reason-dialog-title">{title}</h3>
          </div>
          <button type="button" className="room-modal-close" aria-label="Close" disabled={busy} onClick={onClose}><X size={17} /></button>
        </div>
        <form onSubmit={submit}>
          <div className="room-modal-body">
            <p className="library-dialog-sub">{intro}</p>
            <label className="room-modal-field wide">
              {label}
              <input required={required} maxLength={200} placeholder={placeholder} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
            </label>
            {error && <div className="form-error" role="alert">{error}</div>}
          </div>
          <div className="room-modal-footer">
            <button type="button" className="subtle-button" disabled={busy} onClick={onClose}>Back</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Working…' : confirmLabel}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

const COPY_STATE_LABEL = {
  Available: 'On the shelf',
  OnLoan: 'Borrowed',
  Reserved: 'Held for a student',
  Unavailable: 'Not found, see Copy found',
  Withdrawn: 'Out of circulation',
};

// Choose which copies of a book leave circulation or come back. A copy that is on loan leaves when it is returned.
function CirculationDialog({ book, onClose, onDone }) {
  const [picked, setPicked] = useState(() => new Set());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const isOut = (copy) => copy.status === 'Withdrawn' || copy.withdrawPending;
  const canPick = (copy) => copy.status !== 'Unavailable';
  const chosen = book.copyStates.filter((copy) => picked.has(copy.copyNumber));
  const toWithdraw = chosen.filter((copy) => !isOut(copy));
  const toRestore = chosen.filter(isOut);
  const toggle = (number) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(number)) next.delete(number); else next.add(number);
      return next;
    });
  const pickAllInCirculation = () =>
    setPicked(new Set(book.copyStates.filter((copy) => canPick(copy) && !isOut(copy)).map((copy) => copy.copyNumber)));

  const run = async (inCirculation, list) => {
    setBusy(true);
    setError('');
    try {
      const numbers = list.map((copy) => copy.copyNumber);
      await setBookCirculation(book.id, inCirculation, reason.trim(), numbers);
      const label = numbers.length === 1 ? `Copy ${numbers[0]}` : `Copies ${numbers.join(', ')}`;
      onDone(inCirculation ? `${label} of "${book.title}" back in circulation. Students waiting for it were notified.` : `${label} of "${book.title}" out of circulation.`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="room-modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="room-modal library-modal" role="dialog" aria-modal="true" aria-labelledby="circulation-title" onClick={(e) => e.stopPropagation()}>
        <div className="room-modal-head">
          <div>
            <div className="eyebrow">LIBRARY · CIRCULATION</div>
            <h3 id="circulation-title">{book.title}</h3>
          </div>
          <button type="button" className="room-modal-close" aria-label="Close" disabled={busy} onClick={onClose}><X size={17} /></button>
        </div>
        <div className="room-modal-body">
          <p className="library-dialog-sub">
            Choose the copies to take out of circulation, or to put back. Withdrawn copies cannot be borrowed.
          </p>
          <ul className="library-copy-list">
            {book.copyStates.map((copy) => (
              <li key={copy.copyNumber}>
                <label>
                  <input type="checkbox" disabled={!canPick(copy) || busy} checked={picked.has(copy.copyNumber)} onChange={() => toggle(copy.copyNumber)} />
                  <b>Copy {copy.copyNumber}</b>
                  <span className={isOut(copy) ? 'is-out' : ''}>
                    {copy.withdrawPending ? 'Borrowed · leaves circulation when returned' : COPY_STATE_LABEL[copy.status] || copy.status}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <button type="button" className="text-button" disabled={busy} onClick={pickAllInCirculation}>Select every copy in circulation</button>
          {toWithdraw.some((copy) => copy.status === 'OnLoan') && (
            <p className="library-dialog-sub" role="note">
              A selected copy is with a student. Their booking will be cancelled, they will be told it is not available and they move to the front of the waiting list.
            </p>
          )}
          {toWithdraw.length > 0 && (
            <label className="room-modal-field wide">
              Reason (optional, shown to students)
              <input maxLength={200} placeholder="e.g. Reserved for exam week" value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
          {error && <div className="form-error" role="alert">{error}</div>}
        </div>
        <div className="room-modal-footer">
          <button type="button" className="subtle-button" disabled={busy} onClick={onClose}>Close</button>
          <button type="button" className="subtle-button" disabled={busy || toRestore.length === 0 || toWithdraw.length > 0} onClick={() => run(true, toRestore)}>
            <Undo2 size={14} /> Put back{toRestore.length ? ` (${toRestore.length})` : ''}
          </button>
          <button type="button" className="btn-primary" disabled={busy || toWithdraw.length === 0 || toRestore.length > 0} onClick={() => run(false, toWithdraw)}>
            <PackageX size={14} /> Take out of circulation{toWithdraw.length ? ` (${toWithdraw.length})` : ''}
          </button>
        </div>
      </div>
    </div>
  );
}

function Pager({ pagination, loading, onPage, noun }) {
  if (!pagination.total) return null;
  return (
    <div className="table-footer" style={{ padding: '12px 18px', marginTop: 0 }}>
      <span>
        Showing {(pagination.page - 1) * pagination.limit + 1}–{Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total} {noun}
      </span>
      <div className="pagination">
        <button type="button" aria-label="Previous page" disabled={pagination.page <= 1 || loading} onClick={() => onPage(pagination.page - 1)}><ChevronLeft size={15} /></button>
        <span>{pagination.page} <i>/</i> {pagination.totalPages}</span>
        <button type="button" aria-label="Next page" disabled={pagination.page >= pagination.totalPages || loading} onClick={() => onPage(pagination.page + 1)}><ChevronRight size={15} /></button>
      </div>
    </div>
  );
}

export default function AdminLibrary() {
  const [tab, setTab] = useState('loans'); // 'loans' | 'receive' | 'books'
  const [feedback, setFeedback] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyId, setBusyId] = useState('');

  // Loans
  const [view, setView] = useState('pending');
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [loansData, setLoansData] = useState({ loans: [], counts: { active: 0, overdue: 0, pending: 0, returned: 0 }, pagination: { page: 1, limit: 20, total: 0, totalPages: 1 } });
  const [loansLoading, setLoansLoading] = useState(false);
  const [loansError, setLoansError] = useState('');

  // Receive by student ID
  const [studentInput, setStudentInput] = useState('');
  const [lookup, setLookup] = useState(null);
  const [lookupError, setLookupError] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);

  // Books
  const [bookSearchInput, setBookSearchInput] = useState('');
  const [bookQ, setBookQ] = useState('');
  const [bookPage, setBookPage] = useState(1);
  const [books, setBooks] = useState([]);
  const [bookPagination, setBookPagination] = useState({ page: 1, limit: 12, total: 0, totalPages: 1 });
  const [booksLoading, setBooksLoading] = useState(false);
  const [booksError, setBooksError] = useState('');
  const [fields, setFields] = useState([]);
  const [bookDialog, setBookDialog] = useState(null); // { book } | {}
  const [confirmRemove, setConfirmRemove] = useState('');
  const [reasonDialog, setReasonDialog] = useState(null); // { kind: 'cancel', loan }
  const [circulationBook, setCirculationBook] = useState(null);

  useEffect(() => {
    const timer = setTimeout(() => { setQ(searchInput.trim()); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = setTimeout(() => { setBookQ(bookSearchInput.trim()); setBookPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [bookSearchInput]);

  useEffect(() => {
    // The add/edit form offers every field the server accepts, not only fields that already have books.
    getLibraryFilters().then((data) => setFields(data.allFields || data.fields || [])).catch(() => {});
  }, []);

  const loadLoans = useCallback(async (signal) => {
    setLoansLoading(true);
    setLoansError('');
    try {
      setLoansData(await getAdminLoans({ view, q, page, limit: 20 }, signal));
    } catch (err) {
      if (err.name !== 'AbortError') setLoansError(errorText(err));
    } finally {
      if (!signal?.aborted) setLoansLoading(false);
    }
  }, [view, q, page]);

  const loadBooks = useCallback(async (signal) => {
    setBooksLoading(true);
    setBooksError('');
    try {
      const data = await getLibraryBooks({ q: bookQ, page: bookPage, limit: 12 }, signal);
      setBooks(data.books || []);
      setBookPagination(data.pagination);
    } catch (err) {
      if (err.name !== 'AbortError') setBooksError(errorText(err));
    } finally {
      if (!signal?.aborted) setBooksLoading(false);
    }
  }, [bookQ, bookPage]);

  useEffect(() => {
    const controller = new AbortController();
    loadLoans(controller.signal);
    return () => controller.abort();
  }, [loadLoans]);

  useEffect(() => {
    if (tab !== 'books') return undefined;
    const controller = new AbortController();
    loadBooks(controller.signal);
    return () => controller.abort();
  }, [loadBooks, tab]);

  const act = async (id, action, success) => {
    setBusyId(id);
    setActionError('');
    try {
      await action();
      setFeedback(success);
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setBusyId('');
      loadLoans();
      if (lookup) doLookup(lookup.student.studentId, true);
      if (tab === 'books') loadBooks();
    }
  };

  const onConfirm = (loan) =>
    act(loan.id, () => confirmReturn(loan.id), `Confirmed: ${loan.student.fullName} returned "${loan.bookTitle}". The student was notified.`);
  const onDeny = (loan) =>
    act(loan.id, () => denyReturn(loan.id), `Marked as not found. ${loan.student.fullName} was told to check and bring "${loan.bookTitle}" back.`);

  const onCancel = (loan) => setReasonDialog({ kind: 'cancel', loan });

  async function doLookup(id, quiet = false) {
    if (!quiet) {
      setLookupBusy(true);
      setLookupError('');
    }
    try {
      setLookup(await lookupStudent(id.trim()));
    } catch (err) {
      setLookup(null);
      setLookupError(errorText(err));
    } finally {
      setLookupBusy(false);
    }
  }

  const refresh = () => { loadLoans(); if (tab === 'books') loadBooks(); };
  const { counts } = loansData;

  return (
    <main className="room-finder-page library-page scheduling-workspace">
      <div className="room-finder-head">
        <div>
          <div className="eyebrow">CAMPUS · LIBRARY MANAGEMENT</div>
          <h2 style={{ margin: '4px 0 6px' }}>Library<span className="title-period">.</span></h2>
          <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>
            Confirm returned books, follow up on overdue loans and manage the catalogue.
          </p>
        </div>
        <button type="button" className="subtle-button" onClick={refresh}><RefreshCw size={15} /> Refresh</button>
      </div>

      {feedback && (
        <div className="room-success-banner" role="status">
          <CheckCircle2 size={18} style={{ flex: 'none' }} />
          <span style={{ flex: 1 }}>{feedback}</span>
          <button type="button" className="text-button" aria-label="Dismiss message" onClick={() => setFeedback('')}><X size={15} /></button>
        </div>
      )}
      {actionError && (
        <div className="api-error" role="alert" style={{ marginBottom: 16 }}>
          <b>That did not work.</b><span>{actionError}</span>
          <button type="button" className="text-button" onClick={() => setActionError('')}>Dismiss</button>
        </div>
      )}

      <div className="room-finder-tabs" role="tablist" aria-label="Library management views">
        <button type="button" role="tab" aria-selected={tab === 'loans'} className={`room-finder-tab ${tab === 'loans' ? 'active' : ''}`} onClick={() => setTab('loans')}>
          <BookMarked size={15} /> Loans &amp; returns
          {(counts.pending + counts.overdue) > 0 && <span className="tab-pill">{counts.pending + counts.overdue}</span>}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'receive'} className={`room-finder-tab ${tab === 'receive' ? 'active' : ''}`} onClick={() => setTab('receive')}>
          <UserRound size={15} /> Receive a book
        </button>
        <button type="button" role="tab" aria-selected={tab === 'books'} className={`room-finder-tab ${tab === 'books' ? 'active' : ''}`} onClick={() => setTab('books')}>
          <Library size={15} /> Books
        </button>
      </div>

      {tab === 'loans' && (
        <div className="directory-panel">
          <div className="library-stats" role="group" aria-label="Loan lists">
            {VIEWS.map((item) => (
              <button key={item.id} type="button" className={`library-stat ${view === item.id ? 'is-on' : ''} ${item.alert && counts[item.id] > 0 ? 'alert' : ''}`} aria-pressed={view === item.id} onClick={() => { setView(item.id); setPage(1); }}>
                {item.label} <b>{counts[item.id]}</b>
              </button>
            ))}
          </div>
          <div className="library-search-row">
            <label className="room-filter-field">
              Search
              <div className="room-search-input">
                <Search size={14} />
                <input type="search" placeholder="Student name, ID, email or book" aria-label="Search loans" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
              </div>
            </label>
          </div>

          {loansError && (
            <div className="api-error" role="alert">
              <b>Could not load loans.</b><span>{loansError}</span>
              <button type="button" className="text-button" onClick={() => loadLoans()}>Retry</button>
            </div>
          )}
          {loansLoading && loansData.loans.length === 0 && <div className="empty-state" role="status"><LoaderCircle size={22} /><b>Loading loans…</b></div>}
          {!loansLoading && !loansError && loansData.loans.length === 0 && (
            <div className="empty-state">
              <Library size={22} />
              <b>{view === 'pending' ? 'No returns waiting to be verified' : view === 'overdue' ? 'No overdue books' : view === 'active' ? 'No books are on loan' : 'No returned books yet'}</b>
              <span>{q ? 'Try a different search.' : 'New activity appears here automatically.'}</span>
            </div>
          )}
          {loansData.loans.length > 0 && (
            <LoansTable loans={loansData.loans} busyId={busyId} onConfirm={onConfirm} onDeny={onDeny} onCancel={onCancel} showReturned={view === 'returned'} />
          )}
          <Pager pagination={loansData.pagination} loading={loansLoading} onPage={setPage} noun="loans" />
        </div>
      )}

      {tab === 'receive' && (
        <div className="directory-panel">
          <form
            className="library-search-row"
            onSubmit={(event) => { event.preventDefault(); doLookup(studentInput); }}
          >
            <label className="room-filter-field">
              Student ID
              <div className="room-search-input">
                <UserRound size={14} />
                <input placeholder="e.g. 61-30101" aria-label="Student ID" value={studentInput} onChange={(e) => setStudentInput(e.target.value)} />
              </div>
            </label>
            <button type="submit" className="btn-primary" disabled={lookupBusy || !studentInput.trim()}>
              {lookupBusy ? 'Looking up…' : 'Find student'}
            </button>
          </form>
          {lookupError && (
            <div className="api-error" role="alert"><b>Could not find that student.</b><span>{lookupError}</span></div>
          )}
          {lookup && (
            <>
              <div className="library-student-card">
                <b>{lookup.student.fullName}</b>
                <small>{lookup.student.studentId} · {lookup.student.email}</small>
                <small>Check that this is the student in front of you before confirming.</small>
              </div>
              {lookup.loans.length === 0 ? (
                <div className="empty-state"><Library size={22} /><b>This student has no books on loan</b></div>
              ) : (
                <LoansTable loans={lookup.loans} busyId={busyId} onConfirm={onConfirm} onDeny={onDeny} onCancel={onCancel} showReturned={false} />
              )}
            </>
          )}
          {!lookup && !lookupError && (
            <div className="empty-state">
              <UserRound size={22} />
              <b>Received a book at the desk?</b>
              <span>Enter the student's ID to see what they borrowed, then confirm the book you received.</span>
            </div>
          )}
        </div>
      )}

      {tab === 'books' && (
        <div className="directory-panel">
          <div className="library-search-row">
            <label className="room-filter-field">
              Search books
              <div className="room-search-input">
                <Search size={14} />
                <input type="search" placeholder="Title, author or ISBN" aria-label="Search books" value={bookSearchInput} onChange={(e) => setBookSearchInput(e.target.value)} />
              </div>
            </label>
            <button type="button" className="btn-primary" onClick={() => setBookDialog({})}><Plus size={15} /> Add book</button>
          </div>
          {booksError && (
            <div className="api-error" role="alert"><b>Could not load books.</b><span>{booksError}</span><button type="button" className="text-button" onClick={() => loadBooks()}>Retry</button></div>
          )}
          {booksLoading && books.length === 0 && <div className="empty-state" role="status"><LoaderCircle size={22} /><b>Loading books…</b></div>}
          {!booksLoading && !booksError && books.length === 0 && <div className="empty-state"><Library size={22} /><b>No books found</b></div>}
          {books.length > 0 && (
            <div className="student-table-wrap">
              <table className="student-table library-table admin-books" aria-label="Library catalogue">
                <thead>
                  <tr>
                    <th scope="col">BOOK</th>
                    <th scope="col">COPIES</th>
                    <th scope="col">DEMAND</th>
                    <th scope="col" style={{ textAlign: 'center' }}>ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {books.map((book) => (
                    <tr key={book.id}>
                      <td>
                        <b className="library-title">{book.title}</b>
                        <div className="library-author">{book.author}</div>
                        <div className="library-chips">
                          <span className="library-chip">{book.field}</span>
                          {book.courses.map((code) => <span key={code} className="library-chip course">{code}</span>)}
                        </div>
                      </td>
                      <td>
                        <span className={`room-badge ${book.status === 'OutOfCirculation' ? 'library-waiting' : book.availableCopies > 0 ? 'free' : 'library-borrowed'}`}>
                          {book.status === 'OutOfCirculation' ? 'All out of circulation' : `${book.availableCopies} of ${book.totalCopies} on the shelf`}
                        </span>
                        {book.withdrawnCopies.length > 0 && (
                          <div className="library-author">
                            Out of circulation: {book.withdrawnCopies.map((item) => `copy ${item.copyNumber}${item.pending ? ' (when returned)' : ''}`).join(', ')}
                            {book.circulationReason ? ` · ${book.circulationReason}` : ''}
                          </div>
                        )}
                        {book.unavailableCopies.map((item) => (
                          <div key={item.copyNumber} className="library-author">
                            Copy {item.copyNumber} unavailable{item.reason ? ` · ${item.reason}` : ''}{' '}
                            <button type="button" className="text-button" disabled={busyId === book.id} onClick={() => act(book.id, () => restoreCopy(book.id, item.copyNumber), `Copy ${item.copyNumber} of "${book.title}" is back. The first student in line was notified.`)}>
                              <Undo2 size={12} /> Copy found
                            </button>
                          </div>
                        ))}
                        {book.returns.length > 0 && <div className="library-author">{book.returns.map((r) => `copy ${r.copyNumber}: ${r.pendingConfirmation ? 'being returned' : r.overdue ? 'overdue' : dueText(r.daysLeft)}`).join(' · ')}</div>}
                      </td>
                      <td>{book.queueLength > 0 ? `${book.queueLength} waiting${book.queueFull ? ' (full)' : ''}` : <span className="table-muted">No waiting list</span>}</td>
                      <td>
                        <div className="room-row-actions">
                          <button type="button" className="subtle-button" onClick={() => setBookDialog({ book })}><Pencil size={14} /> Edit</button>
                          <button type="button" className="subtle-button" onClick={() => setCirculationBook(book)}>
                            <PackageX size={14} /> Circulation
                          </button>
                          {confirmRemove === book.id ? (
                            <>
                              <button type="button" className="danger-button" disabled={busyId === book.id} onClick={() => { setConfirmRemove(''); act(book.id, () => removeBook(book.id), `"${book.title}" removed from the library.`); }}>Yes, remove</button>
                              <button type="button" className="subtle-button" onClick={() => setConfirmRemove('')}>Keep</button>
                            </>
                          ) : (
                            <button type="button" className="subtle-button" onClick={() => setConfirmRemove(book.id)}><Trash2 size={14} /> Remove</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager pagination={bookPagination} loading={booksLoading} onPage={setBookPage} noun="books" />
        </div>
      )}

      {reasonDialog?.kind === 'cancel' && (
        <ReasonDialog
          eyebrow="LIBRARY · CANCEL BOOKING"
          title={`Cancel ${reasonDialog.loan.student.fullName}'s booking?`}
          intro={`"${reasonDialog.loan.bookTitle}" (copy ${reasonDialog.loan.copyNumber}) will be marked unavailable, and the student moves to the front of the waiting list. They are notified and get the book as soon as a copy is ready.`}
          label="Reason shown to the student"
          placeholder="e.g. The copy is not on the shelf"
          confirmLabel="Cancel booking"
          onClose={() => setReasonDialog(null)}
          onConfirm={async (reason) => {
            await cancelBooking(reasonDialog.loan.id, reason);
            setFeedback(`Booking cancelled. ${reasonDialog.loan.student.fullName} is first in line for "${reasonDialog.loan.bookTitle}".`);
            setReasonDialog(null);
            refresh();
          }}
        />
      )}
      {circulationBook && (
        <CirculationDialog
          book={circulationBook}
          onClose={() => setCirculationBook(null)}
          onDone={(message) => { setCirculationBook(null); setFeedback(message); loadBooks(); }}
        />
      )}
      {bookDialog && (
        <BookDialog
          book={bookDialog.book}
          fields={fields}
          onClose={() => setBookDialog(null)}
          onSaved={(message) => { setBookDialog(null); setFeedback(message); loadBooks(); }}
        />
      )}
    </main>
  );
}
