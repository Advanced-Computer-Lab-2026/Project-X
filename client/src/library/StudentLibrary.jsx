import React, { useCallback, useEffect, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Bell,
  BellOff,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Hourglass,
  Library,
  LoaderCircle,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  borrowBook,
  claimOffer,
  extendLoan,
  getLibraryBooks,
  getLibraryFilters,
  getMyLoans,
  joinWaitingList,
  leaveWaitingList,
  reportReturned,
} from './api.js';
import { addDaysKey, dayWord, dueDateFromToday, dueText, errorText, formatDate, formatDateTime, minutesLeft } from './libraryFormat.js';
import TypeaheadFilter from './TypeaheadFilter.jsx';
import '../scheduling/schedule.css';
import '../rooms/roomFinder.css';
import './library.css';

const PAGE_SIZE = 12;

function BorrowDialog({ title, subtitle, legend, options = [1, 2, 3], defaultValue, hint, confirmLabel, onClose, onConfirm }) {
  const [days, setDays] = useState(defaultValue ?? options[options.length - 1]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onConfirm(days);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="room-modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="room-modal library-modal" role="dialog" aria-modal="true" aria-labelledby="library-dialog-title" onClick={(e) => e.stopPropagation()}>
        <div className="room-modal-head">
          <div>
            <div className="eyebrow">LIBRARY</div>
            <h3 id="library-dialog-title">{title}</h3>
          </div>
          <button type="button" className="room-modal-close" aria-label="Close" disabled={busy} onClick={onClose}>
            <X size={17} />
          </button>
        </div>
        <form onSubmit={submit}>
          <div className="room-modal-body">
            {subtitle && <p className="library-dialog-sub">{subtitle}</p>}
            <fieldset className="room-radio-group">
              <legend>{legend}</legend>
              {options.map((n) => (
                <label key={n} className={`room-radio-card ${days === n ? 'selected' : ''}`}>
                  <input type="radio" name="loanDays" value={n} checked={days === n} onChange={() => setDays(n)} />
                  <div>
                    <b>{dayWord(n)}</b>
                    <span>{hint(n)}</span>
                  </div>
                </label>
              ))}
            </fieldset>
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
          </div>
          <div className="room-modal-footer">
            <button type="button" className="subtle-button" disabled={busy} onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? 'Working…' : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AvailabilityCell({ book, now }) {
  const { availableCopies, totalCopies, returns, heldCopies, queueLength, queueFull, myQueueEntry } = book;
  return (
    <div className="library-availability">
      {book.status === 'Available' ? (
        <span className="room-badge free">
          Available · {availableCopies} of {totalCopies} cop{totalCopies === 1 ? 'y' : 'ies'}
        </span>
      ) : book.status === 'OutOfCirculation' ? (
        <span className="room-badge library-waiting">Out of circulation</span>
      ) : book.status === 'Unavailable' ? (
        <span className="room-badge library-waiting">Temporarily unavailable</span>
      ) : (
        <span className="room-badge library-borrowed">Borrowed · all {totalCopies} cop{totalCopies === 1 ? 'y' : 'ies'} out</span>
      )}
      {returns.length > 0 && (
        <ul className="library-returns">
          {returns.map((item) => (
            <li key={item.copyNumber} className={item.overdue ? 'is-overdue' : ''}>
              Copy {item.copyNumber}:{' '}
              {item.pendingConfirmation
                ? 'being returned'
                : item.overdue
                  ? 'overdue, not back yet'
                  : `back ${dueText(item.daysLeft)}`}
            </li>
          ))}
        </ul>
      )}
      {book.status === 'OutOfCirculation' && (
        <small className="library-note">
          {book.circulationReason ? `${book.circulationReason}. ` : ''}Join the list to be told when it is back.
        </small>
      )}
      {book.status === 'Unavailable' && (
        <small className="library-note">The library is looking for the copy. Join the list to be told when it is ready.</small>
      )}
      {heldCopies > 0 && <small className="library-note">{heldCopies} cop{heldCopies === 1 ? 'y is' : 'ies are'} held for students on the waiting list</small>}
      {queueLength > 0 && (
        <small className="library-note">
          <Hourglass size={11} /> {queueLength} student{queueLength === 1 ? '' : 's'} waiting{queueFull ? ' · high demand' : ''}
        </small>
      )}
      {myQueueEntry?.status === 'Offered' && (
        <small className="library-note library-offer">
          <Bell size={11} /> Your copy is ready: {minutesLeft(myQueueEntry.offerExpiresAt, now)} min left to borrow it
        </small>
      )}
    </div>
  );
}

export default function StudentLibrary() {
  const [tab, setTab] = useState('browse'); // 'browse' | 'mine'
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [field, setField] = useState('');
  const [course, setCourse] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [options, setOptions] = useState({ fields: [], courses: [] });

  const [books, setBooks] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 });
  const [myCourses, setMyCourses] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [loanView, setLoanView] = useState('current'); // 'current' | 'history'
  const [loans, setLoans] = useState({ loans: [], waiting: [], limits: { maxLoans: 3, maxDays: 3 } });
  const [loansLoading, setLoansLoading] = useState(false);
  const [loansError, setLoansError] = useState('');
  const [currentCount, setCurrentCount] = useState(0);

  const [dialog, setDialog] = useState(null); // { kind: 'borrow' | 'claim', book, entryId }
  const [extendFor, setExtendFor] = useState(null); // loan being extended
  const [confirmReturnFor, setConfirmReturnFor] = useState('');
  const [busyId, setBusyId] = useState('');
  const [feedback, setFeedback] = useState('');
  const [actionError, setActionError] = useState('');
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    getLibraryFilters().then(setOptions).catch(() => {});
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadBooks = useCallback(async (signal) => {
    setLoading(true);
    setError('');
    try {
      const data = await getLibraryBooks({ q, field, course, mine: mineOnly, page, limit: PAGE_SIZE }, signal);
      setBooks(data.books || []);
      setPagination(data.pagination || { page, limit: PAGE_SIZE, total: 0, totalPages: 1 });
      setMyCourses(data.myCourses ?? null);
    } catch (err) {
      if (err.name !== 'AbortError') setError(errorText(err));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [q, field, course, mineOnly, page]);

  const loadLoans = useCallback(async (view, signal) => {
    setLoansLoading(true);
    setLoansError('');
    try {
      const data = await getMyLoans(view, signal);
      setLoans(data);
      if (view === 'current') setCurrentCount(data.loans.length + data.waiting.length);
    } catch (err) {
      if (err.name !== 'AbortError') setLoansError(errorText(err));
    } finally {
      if (!signal?.aborted) setLoansLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadBooks(controller.signal);
    return () => controller.abort();
  }, [loadBooks]);

  useEffect(() => {
    const controller = new AbortController();
    loadLoans(loanView, controller.signal);
    return () => controller.abort();
  }, [loadLoans, loanView]);

  const refreshAll = () => {
    loadBooks();
    loadLoans(loanView);
    if (loanView !== 'current') getMyLoans('current').then((d) => setCurrentCount(d.loans.length + d.waiting.length)).catch(() => {});
  };

  const run = async (id, action, success) => {
    setBusyId(id);
    setActionError('');
    try {
      await action();
      if (success) setFeedback(success);
      refreshAll();
    } catch (err) {
      setActionError(errorText(err));
      refreshAll();
    } finally {
      setBusyId('');
    }
  };

  const hasFilters = Boolean(searchInput || field || course || mineOnly);
  const clearFilters = () => {
    setSearchInput('');
    setQ('');
    setField('');
    setCourse('');
    setMineOnly(false);
    setPage(1);
  };

  const confirmBorrow = async (days) => {
    if (dialog.kind === 'claim') await claimOffer(dialog.entryId, days);
    else await borrowBook(dialog.book.id, days);
    setFeedback(`"${dialog.book.title}" is yours for ${dayWord(days)}. Return it by the end of ${formatDate(dueDateFromToday(days))}.`);
    setDialog(null);
    setActionError('');
    refreshAll();
  };

  const confirmExtend = async (extraDays) => {
    await extendLoan(extendFor.id, extraDays);
    setFeedback(`"${extendFor.bookTitle}" extended by ${dayWord(extraDays)}.`);
    setExtendFor(null);
    refreshAll();
  };

  const renderAction = (book) => {
    const busy = busyId === book.id;
    if (book.myLoan) {
      return (
        <span className="room-badge study" title="You already have a copy">
          <BookMarked size={12} /> You have it · due {dueText(book.myLoan.daysLeft)}
        </span>
      );
    }
    const entry = book.myQueueEntry;
    if (entry?.status === 'Offered') {
      return (
        <button type="button" className="btn-primary room-reserve-btn" disabled={busy} onClick={() => setDialog({ kind: 'claim', book, entryId: entry.id })}>
          <BookOpen size={14} /> Borrow now
        </button>
      );
    }
    if (entry?.status === 'Waiting') {
      return (
        <div className="room-row-actions">
          <span className="room-badge library-waiting">On the waiting list · #{entry.position}</span>
          <button type="button" className="subtle-button" disabled={busy} onClick={() => run(book.id, () => leaveWaitingList(book.id), `You left the waiting list for "${book.title}".`)}>
            <BellOff size={14} /> Leave list
          </button>
        </div>
      );
    }
    if (book.status === 'Available') {
      return (
        <button type="button" className="btn-primary room-reserve-btn" disabled={busy} onClick={() => setDialog({ kind: 'borrow', book })}>
          <BookOpen size={14} /> Borrow
        </button>
      );
    }
    if (book.queueFull) {
      return (
        <span className="room-badge library-borrowed" title="Only 5 students can wait for a book at once">
          High demand · waiting list full
        </span>
      );
    }
    return (
      <button type="button" className="subtle-button" disabled={busy} onClick={() => run(book.id, () => joinWaitingList(book.id), `We will notify you when "${book.title}" is ready. You then have 30 minutes to borrow it.`)}>
        <Bell size={14} /> {book.status === 'OutOfCirculation' ? 'Notify me when it is back' : 'Notify me when available'}
      </button>
    );
  };

  const overdueCount = loans.loans.filter((loan) => loan.overdue).length;

  return (
    <main className="room-finder-page library-page scheduling-workspace">
      <div className="room-finder-head">
        <div>
          <div className="eyebrow">CAMPUS · LIBRARY</div>
          <h2 style={{ margin: '4px 0 6px' }}>
            Library<span className="title-period">.</span>
          </h2>
          <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>
            Find a book by title, author, field or course. Borrow up to {loans.limits.maxLoans} books for up to {loans.limits.maxDays} days each, free of charge.
          </p>
        </div>
        <button type="button" className="subtle-button" aria-label="Refresh library" onClick={refreshAll}>
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      {feedback && (
        <div className="room-success-banner" role="status">
          <CheckCircle2 size={18} style={{ flex: 'none' }} />
          <span style={{ flex: 1 }}>{feedback}</span>
          <button type="button" className="text-button" aria-label="Dismiss message" onClick={() => setFeedback('')}>
            <X size={15} />
          </button>
        </div>
      )}
      {actionError && (
        <div className="api-error" role="alert" style={{ marginBottom: 16 }}>
          <b>That did not work.</b>
          <span>{actionError}</span>
          <button type="button" className="text-button" onClick={() => setActionError('')}>Dismiss</button>
        </div>
      )}

      <div className="room-finder-tabs" role="tablist" aria-label="Library views">
        <button type="button" role="tab" aria-selected={tab === 'browse'} className={`room-finder-tab ${tab === 'browse' ? 'active' : ''}`} onClick={() => setTab('browse')}>
          <Library size={15} /> Browse books
          <span className="tab-pill">{pagination.total}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'mine'} className={`room-finder-tab ${tab === 'mine' ? 'active' : ''}`} onClick={() => setTab('mine')}>
          <BookMarked size={15} /> My books
          <span className="tab-pill">{currentCount}</span>
        </button>
      </div>

      {tab === 'browse' && (
        <div className="directory-panel">
          <div className="room-filters-bar library-filters">
            <label className="room-filter-field">
              Search
              <div className="room-search-input">
                <Search size={14} />
                <input type="search" placeholder="Title, author, field or course" aria-label="Search books" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
              </div>
            </label>
            <TypeaheadFilter
              label="Field"
              placeholder="Type or pick a field"
              value={field}
              options={options.fields.map((name) => ({ value: name, label: name }))}
              onChange={(next) => { setField(next); setPage(1); }}
              emptyText="No field matches"
            />
            <TypeaheadFilter
              label="Course"
              placeholder="Type a course code or name"
              value={course}
              options={options.courses.map((c) => ({ value: c.code, label: c.code, detail: c.name }))}
              onChange={(next) => { setCourse(next); setPage(1); }}
              emptyText="No course matches"
            />
            <div className="library-filter-actions">
              <button
                type="button"
                className={`subtle-button library-toggle ${mineOnly ? 'is-on' : ''}`}
                aria-pressed={mineOnly}
                onClick={() => { setMineOnly((on) => !on); setPage(1); }}
              >
                <BookMarked size={14} /> My course books
              </button>
              {hasFilters && <button type="button" className="subtle-button" onClick={clearFilters}>Clear</button>}
            </div>
          </div>

          {error && (
            <div className="api-error" role="alert">
              <b>Could not load the library.</b>
              <span>{error}</span>
              <button type="button" className="text-button" onClick={() => loadBooks()}>Retry</button>
            </div>
          )}

          {loading && books.length === 0 && (
            <div className="empty-state" role="status">
              <LoaderCircle size={22} />
              <b>Loading books…</b>
            </div>
          )}

          {!loading && !error && books.length === 0 && (
            <div className="empty-state">
              <Library size={22} />
              <b>{mineOnly && myCourses && myCourses.length === 0 ? 'No courses found in your schedule yet' : 'No books match these filters'}</b>
              <span>
                {mineOnly && myCourses && myCourses.length === 0
                  ? 'Books for your courses appear here once your schedule has courses.'
                  : mineOnly
                    ? `No books are listed for your courses (${(myCourses || []).join(', ')}).`
                    : 'Try a different search, field or course.'}
              </span>
              {hasFilters && <button type="button" className="text-button" onClick={clearFilters}>Clear filters</button>}
            </div>
          )}

          {books.length > 0 && (
            <div className="student-table-wrap">
              <table className="student-table library-table catalogue" aria-label="Library books">
                <thead>
                  <tr>
                    <th scope="col">BOOK</th>
                    <th scope="col" style={{ textAlign: 'center' }}>AVAILABILITY</th>
                    <th scope="col" style={{ textAlign: 'center' }}>ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {books.map((book) => (
                    <tr key={book.id}>
                      <td>
                        <b className="library-title">{book.title}</b>
                        <div className="library-author">{book.author}{book.year ? ` · ${book.year}` : ''}</div>
                        <div className="library-chips">
                          <span className="library-chip">{book.field}</span>
                          {book.courses.map((code) => <span key={code} className="library-chip course">{code}</span>)}
                        </div>
                      </td>
                      <td><AvailabilityCell book={book} now={now} /></td>
                      <td><div className="room-row-actions">{renderAction(book)}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {pagination.total > 0 && (
            <div className="table-footer" style={{ padding: '12px 18px', marginTop: 0 }}>
              <span>
                Showing {(pagination.page - 1) * pagination.limit + 1}–{Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total} books
              </span>
              <div className="pagination">
                <button type="button" aria-label="Previous page" disabled={pagination.page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  <ChevronLeft size={15} />
                </button>
                <span>{pagination.page} <i>/</i> {pagination.totalPages}</span>
                <button type="button" aria-label="Next page" disabled={pagination.page >= pagination.totalPages || loading} onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}>
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'mine' && (
        <div className="directory-panel">
          <div className="library-subtabs" role="group" aria-label="Which books">
            <button type="button" className={`subtle-button ${loanView === 'current' ? 'is-on' : ''}`} aria-pressed={loanView === 'current'} onClick={() => setLoanView('current')}>
              <BookMarked size={14} /> Currently borrowed
            </button>
            <button type="button" className={`subtle-button ${loanView === 'history' ? 'is-on' : ''}`} aria-pressed={loanView === 'history'} onClick={() => setLoanView('history')}>
              <Clock size={14} /> Previously borrowed
            </button>
          </div>

          {loansError && (
            <div className="api-error" role="alert">
              <b>Could not load your books.</b>
              <span>{loansError}</span>
              <button type="button" className="text-button" onClick={() => loadLoans(loanView)}>Retry</button>
            </div>
          )}

          {loanView === 'current' && overdueCount > 0 && (
            <div className="api-error" role="alert">
              <b>You have {overdueCount} overdue book{overdueCount > 1 ? 's' : ''}.</b>
              <span>Return it to the library. You cannot borrow anything else until then.</span>
            </div>
          )}

          {loansLoading && loans.loans.length === 0 && (
            <div className="empty-state" role="status"><LoaderCircle size={22} /><b>Loading your books…</b></div>
          )}

          {!loansLoading && !loansError && loans.loans.length === 0 && (loanView === 'history' || loans.waiting.length === 0) && (
            <div className="empty-state">
              <Library size={22} />
              <b>{loanView === 'current' ? 'You have no borrowed books' : 'You have not returned any books yet'}</b>
              <span>{loanView === 'current' ? 'Browse the library and borrow a book for up to 3 days.' : 'Books you return will be listed here.'}</span>
              {loanView === 'current' && <button type="button" className="text-button" onClick={() => setTab('browse')}>Browse books</button>}
            </div>
          )}

          {loans.loans.length > 0 && (
            <div className="student-table-wrap">
              <table className="student-table library-table my-books" aria-label={loanView === 'current' ? 'Books you are borrowing' : 'Books you returned'}>
                <thead>
                  <tr>
                    <th scope="col">BOOK</th>
                    <th scope="col">BORROWED</th>
                    <th scope="col">{loanView === 'current' ? 'RETURN BY' : 'RETURNED'}</th>
                    {loanView === 'current' && <th scope="col" style={{ textAlign: 'center' }}>ACTIONS</th>}
                  </tr>
                </thead>
                <tbody>
                  {loans.loans.map((loan) => (
                    <tr key={loan.id}>
                      <td>
                        <b className="library-title">{loan.bookTitle}</b>
                        <div className="library-author">{loan.author} · copy {loan.copyNumber}</div>
                      </td>
                      <td>{formatDate(loan.borrowedOn)} <span className="table-muted">· {dayWord(loan.days)}</span></td>
                      {loanView === 'history' ? (
                        <td>
                          {loan.status === 'Cancelled' ? (
                            <>
                              <span className="room-badge library-waiting">Cancelled by the library</span>
                              <div className="library-author">{loan.cancelReason || formatDateTime(loan.cancelledAt)}</div>
                            </>
                          ) : (
                            formatDateTime(loan.returnedAt)
                          )}
                        </td>
                      ) : (
                        <>
                          <td>
                            {formatDate(loan.dueDate)}
                            <div>
                              {loan.status === 'ReturnRequested' ? (
                                <span className="room-badge library-waiting">Return waiting for confirmation</span>
                              ) : loan.overdue ? (
                                <span className="room-badge library-borrowed">{dueText(loan.daysLeft)}</span>
                              ) : (
                                <span className="room-badge free">{loan.daysLeft === 0 ? 'Due today' : `Due ${dueText(loan.daysLeft)}`}</span>
                              )}
                            </div>
                            {loan.returnDeniedAt && loan.status === 'Active' && (
                              <small className="library-note">The library could not find it among returned books.</small>
                            )}
                          </td>
                          <td>
                            <div className="room-row-actions">
                              {loan.canExtend && (
                                <button type="button" className="subtle-button" disabled={busyId === loan.id} onClick={() => setExtendFor(loan)}>
                                  <Clock size={14} /> Extend
                                </button>
                              )}
                              {loan.status === 'Active' && (
                                confirmReturnFor === loan.id ? (
                                  <>
                                    <button type="button" className="btn-primary room-reserve-btn" disabled={busyId === loan.id} onClick={() => { setConfirmReturnFor(''); run(loan.id, () => reportReturned(loan.id), 'Thanks! The library will confirm your return and let you know.'); }}>
                                      Yes, I returned it
                                    </button>
                                    <button type="button" className="subtle-button" onClick={() => setConfirmReturnFor('')}>Not yet</button>
                                  </>
                                ) : (
                                  <button type="button" className="subtle-button" onClick={() => setConfirmReturnFor(loan.id)}>
                                    <CheckCircle2 size={14} /> I returned it
                                  </button>
                                )
                              )}
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {loanView === 'current' && loans.waiting.length > 0 && (
            <div className="library-waiting-block">
              <h4>Waiting list</h4>
              <ul>
                {loans.waiting.map((entry) => {
                  const offered = entry.status === 'Offered';
                  return (
                    <li key={entry.id}>
                      <span>
                        <b>{entry.bookTitle}</b>
                        {offered
                          ? <small className="library-note library-offer"> · ready for you, {minutesLeft(entry.offerExpiresAt, now)} min left</small>
                          : <small className="library-note"> · you will be notified when a copy is ready</small>}
                      </span>
                      <span className="room-row-actions">
                        {offered && (
                          <button type="button" className="btn-primary room-reserve-btn" onClick={() => setDialog({ kind: 'claim', book: { id: entry.bookId, title: entry.bookTitle }, entryId: entry.id })}>
                            <BookOpen size={14} /> Borrow now
                          </button>
                        )}
                        <button type="button" className="subtle-button" disabled={busyId === entry.bookId} onClick={() => run(entry.bookId, () => leaveWaitingList(entry.bookId), `You left the waiting list for "${entry.bookTitle}".`)}>
                          <BellOff size={14} /> Leave list
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      {dialog && (
        <BorrowDialog
          title={`Borrow "${dialog.book.title}"`}
          subtitle={dialog.kind === 'claim' ? 'This copy was held for you from the waiting list.' : dialog.book.author || ''}
          legend="How many days do you need it?"
          hint={(n) => `Return it by the end of ${formatDate(dueDateFromToday(n))}.`}
          confirmLabel="Borrow this book"
          onClose={() => setDialog(null)}
          onConfirm={confirmBorrow}
        />
      )}
      {extendFor && (
        <BorrowDialog
          title={`Extend "${extendFor.bookTitle}"`}
          subtitle={`Now due ${formatDate(extendFor.dueDate)}. A loan can last 3 days in total, so you can add up to ${dayWord(extendFor.maxExtraDays)}.`}
          legend="How many extra days?"
          options={Array.from({ length: extendFor.maxExtraDays }, (_, i) => i + 1)}
          defaultValue={1}
          hint={(n) => `New return date: ${formatDate(addDaysKey(extendFor.dueDate, n))}.`}
          confirmLabel="Extend loan"
          onClose={() => setExtendFor(null)}
          onConfirm={confirmExtend}
        />
      )}
    </main>
  );
}
