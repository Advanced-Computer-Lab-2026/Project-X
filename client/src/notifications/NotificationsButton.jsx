import React, { useCallback, useEffect, useRef, useState } from 'react';
import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import { ArrowRight, Bell, LoaderCircle, X } from 'lucide-react';
import { request } from '../api.js';
import './notifications.css';

const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const describeError = (error) => `${error.message} ${error.hint || ''}`.trim();

function NotificationsDialog({ onClose, onOpenOfferingRequest }) {
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(null);
  const [readError, setReadError] = useState('');
  const [openingRequest, setOpeningRequest] = useState('');
  const [actionError, setActionError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const resultRef = useRef(null);
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const markController = useRef(null);
  resultRef.current = result;

  useEffect(() => {
    const previousFocus = document.activeElement;
    closeButton.current?.focus();
    function closeOnEscape(event) {
      if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    }
    document.addEventListener('keydown', closeOnEscape, true);
    return () => {
      document.removeEventListener('keydown', closeOnEscape, true);
      markController.current?.abort(); previousFocus?.focus();
    };
  }, [onClose]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(!resultRef.current); setError(''); setReadError('');
    request(`/notifications?page=${page}`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult(data); })
      .catch((failure) => { if (!controller.signal.aborted) setError(describeError(failure)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, attempt]);

  // Refresh quietly while the inbox stays open, so new Administrator requests
  // appear without replacing the current list with a loading screen.
  useEffect(() => {
    const timer = window.setInterval(() => setAttempt((value) => value + 1), 12000);
    return () => window.clearInterval(timer);
  }, []);

  async function markRead(id) {
    if (markController.current) return;
    const controller = new AbortController();
    markController.current = controller;
    setSaving(id); setReadError('');
    try {
      const { notification } = await request(`/notifications/${id}/read`, { method: 'PATCH', signal: controller.signal });
      if (!controller.signal.aborted) setResult((current) => ({ ...current,
        notifications: current.notifications.map((item) => item._id === id ? notification : item) }));
    } catch (failure) {
      if (!controller.signal.aborted) setReadError(describeError(failure));
    } finally {
      markController.current = null;
      if (!controller.signal.aborted) setSaving(null);
    }
  }

  async function openOfferingRequest(notification) {
    if (!notification.relatedEntityId || openingRequest) return;
    setOpeningRequest(notification._id);
    setActionError('');
    try {
      const data = await request(`/course-offering-requests/${encodeURIComponent(notification.relatedEntityId)}`);
      onOpenOfferingRequest?.(data.request);
      onClose();
    } catch (failure) {
      setActionError(describeError(failure));
    } finally {
      setOpeningRequest('');
    }
  }

  function handleKey(event) {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); return; }
    if (event.key !== 'Tab') return;
    const controls = dialog.current.querySelectorAll('button:not(:disabled), [href], [tabindex="0"]');
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  return <WorkspacePage title="Notifications" onBack={onClose}><div>
    <section className="page-form notifications-page" ref={dialog}  aria-labelledby="notifications-title" >
      <button ref={closeButton} className="modal-close" type="button" aria-label="Close notifications" onClick={onClose}><X size={17}/></button>
      <h2 id="notifications-title">Notifications</h2>
      <p>Your latest updates and requests.</p>
      {loading ? <p role="status">Loading notifications…</p> : error ? <div className="api-error" role="alert"><span>{error}</span><button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></div> : <>
        {readError && <p className="identity-error" role="alert">{readError} Use “Mark as read” to retry.</p>}
        {actionError && <p className="identity-error" role="alert">{actionError}</p>}
        {result?.notifications.length === 0 ? <div className="empty-state"><Bell size={22}/><b>No notifications</b><span>You’re all caught up.</span></div> : <ul className="notifications-list">
          {result?.notifications.map((item) => <li key={item._id} className={item.readAt ? 'notification-read' : 'notification-unread'}>
            <div className="notification-heading"><h3>{item.title}</h3><span>{item.readAt ? 'Read' : 'Unread'}</span></div>
            <p>{item.message}</p>
            <time dateTime={item.createdAt}>{dateFormat.format(new Date(item.createdAt))}</time>
            {item.type === 'COURSE_OFFERING_REQUEST' && item.relatedEntityId && <button className="btn-primary notification-action" type="button" disabled={openingRequest !== ''} onClick={() => openOfferingRequest(item)}>
              {openingRequest === item._id ? <LoaderCircle size={14} className="spin"/> : <ArrowRight size={14}/>} {openingRequest === item._id ? 'Opening course setup…' : 'Create this course offering'}
            </button>}
            {!item.readAt && <button className="text-button" disabled={saving !== null} onClick={() => markRead(item._id)}>{saving === item._id ? 'Saving…' : 'Mark as read'}</button>}
          </li>)}
        </ul>}
        <div className="notification-pagination"><button className="subtle-button" disabled={page === 1 || saving !== null} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page}</span><button className="subtle-button" disabled={!result?.hasMore || saving !== null} onClick={() => setPage((value) => value + 1)}>Next</button><button className="text-button" disabled={saving !== null} onClick={() => setAttempt((value) => value + 1)}>Refresh</button></div>
      </>}
    </section>
  </div></WorkspacePage>;
}

export default function NotificationsButton({ onOpenOfferingRequest }) {
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    const controller = new AbortController();
    request('/notifications?page=1', { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setUnreadCount(data.unreadCount || 0); })
      .catch(() => {});
    return () => controller.abort();
  }, [refresh, open]);
  useEffect(() => {
    const timer = window.setInterval(() => setRefresh((value) => value + 1), 12000);
    return () => window.clearInterval(timer);
  }, []);
  return <><button type="button" className="icon-button notification-trigger" aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'} title={unreadCount ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}` : 'Notifications'} onClick={() => setOpen(true)}><Bell size={17}/>{unreadCount > 0 && <span className="notification-count-badge" aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>}</button>{open && <NotificationsDialog onClose={close} onOpenOfferingRequest={onOpenOfferingRequest}/>}</>;
}
