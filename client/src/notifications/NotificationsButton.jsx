import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import { ArrowLeft, ArrowRight, Bell, ChevronLeft, ChevronRight, Inbox, LoaderCircle, Mail, MailOpen, RefreshCw, Search, Star, X } from 'lucide-react';
import { request } from '../api.js';
import { activateNotificationTarget, notificationActionLabel, notificationDestination, openNotificationMessage } from './notificationDestinations.js';
import { notificationDateTime, notificationDateTimeValue, notificationShortDate } from './notificationDates.js';
import './notifications.css';

const describeError = (error) => `${error.message} ${error.hint || ''}`.trim();
const NOTIFICATION_REFRESH_MS = 5000;
const isReadableNotification = item => Boolean(item && typeof item._id === 'string' && item._id && typeof item.title === 'string' && typeof item.message === 'string');

function NotificationsFeed({ onClose, onOpenOfferingRequest, onNavigate, role, preview = false, onViewAll, onRead, id }) {
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [readStatus, setReadStatus] = useState('all');
  const [selected, setSelected] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(null);
  const [readError, setReadError] = useState('');
  const [openingRequest, setOpeningRequest] = useState('');
  const [actionError, setActionError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const resultRef = useRef(null);
  const selectedRef = useRef(null);
  const scopeRef = useRef('');
  const dialog = useRef(null);
  const readerHeading = useRef(null);
  const markController = useRef(null);
  resultRef.current = result;
  const selectedNotification = isReadableNotification(selected) ? selected : null;
  selectedRef.current = selectedNotification;

  useEffect(() => {
    const previousFocus = document.activeElement;
    if (preview) dialog.current?.focus();
    function closeOnEscape(event) {
      if (!preview && event.target.closest?.('.notifications-preview')) return;
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (!preview && selectedRef.current) setSelected(null);
      else onClose();
    }
    document.addEventListener('keydown', closeOnEscape, true);
    return () => {
      document.removeEventListener('keydown', closeOnEscape, true);
      markController.current?.abort();
      previousFocus?.focus();
    };
  }, [onClose, preview]);

  useEffect(() => {
    if (searchInput.trim() === search) return undefined;
    const timer = window.setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput, search]);

  useEffect(() => {
    const controller = new AbortController();
    const scope = `${page}|${search}|${readStatus}`;
    setLoading(!resultRef.current || scope !== scopeRef.current);
    scopeRef.current = scope;
    setError('');
    const params = new URLSearchParams({ page: String(page), readStatus: readStatus === 'starred' ? 'all' : readStatus });
    if (readStatus === 'starred') params.set('starred', 'true');
    if (search) params.set('q', search);
    request(`/notifications?${params}`, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setResult(data);
        if (data.total !== undefined && page > 1 && data.notifications.length === 0) setPage(Math.max(1, Math.ceil(data.total / (data.pageSize || 20))));
      })
      .catch(failure => { if (!controller.signal.aborted) setError(describeError(failure)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, search, readStatus, attempt]);

  useEffect(() => {
    const timer = window.setInterval(() => setAttempt(value => value + 1), NOTIFICATION_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => { if (selectedNotification) readerHeading.current?.focus(); }, [selectedNotification?._id]);

  async function updateNotification(item, action, value) {
    if (markController.current) return false;
    const controller = new AbortController();
    markController.current = controller;
    setSaving(item._id); setReadError('');
    try {
      const { notification } = await request(`/notifications/${item._id}/${action}`, {
        method: 'PATCH', signal: controller.signal, ...(action === 'star' ? { body: { starred: value } } : {})
      });
      if (!controller.signal.aborted) {
        setResult(current => {
          if (!current) return current;
          const excluded = (readStatus === 'unread' && notification.readAt) || (readStatus === 'starred' && !notification.starred);
          const wasListed = current.notifications.some(row => row._id === item._id);
          const rows = current.notifications.map(row => row._id === item._id ? notification : row);
          const unreadDelta = Number(!notification.readAt) - Number(!item.readAt);
          return { ...current, unreadCount: Math.max(0, (current.unreadCount || 0) + unreadDelta),
            total: excluded && wasListed && current.total !== undefined ? Math.max(0, current.total - 1) : current.total,
            notifications: excluded ? rows.filter(row => row._id !== item._id) : rows };
        });
        setSelected(current => current?._id === notification._id ? notification : current);
        onRead?.();
        setAttempt(value => value + 1);
        return notification;
      }
    } catch (failure) {
      if (!controller.signal.aborted) setReadError(describeError(failure));
      return false;
    } finally {
      markController.current = null;
      if (!controller.signal.aborted) setSaving(null);
    }
  }

  const markRead = item => updateNotification(item, 'read');
  function readAction(item, compact = false) {
    const label = item.readAt ? 'Mark as unread' : 'Mark as read';
    return <button className="notification-read-action" type="button" title={label} aria-label={compact ? label : `${label}: ${item.title}`}
      disabled={saving !== null} onClick={() => updateNotification(item, item.readAt ? 'unread' : 'read')}>
      {saving === item._id ? <LoaderCircle size={16} className="spin"/> : item.readAt ? <Mail size={16}/> : <MailOpen size={16}/>}
    </button>;
  }
  function starAction(item, compact = false) {
    const label = item.starred ? 'Unstar' : 'Star';
    return <button className={`notification-read-action notification-star-action${item.starred ? ' is-starred' : ''}`} type="button"
      title={label} aria-label={compact ? label : `${label} notification: ${item.title}`} aria-pressed={Boolean(item.starred)}
      disabled={saving !== null} onClick={() => updateNotification(item, 'star', !item.starred)}>
      <Star size={16} fill={item.starred ? 'currentColor' : 'none'}/>
    </button>;
  }

  async function openMessage(item) {
    if (!isReadableNotification(item)) return;
    setActionError(''); setReadError('');
    try {
      await openNotificationMessage(item, { markRead, select: setSelected });
    } catch (failure) {
      setReadError(describeError(failure));
      setSelected(item);
    }
  }

  async function openOfferingRequest(notification) {
    if (!notification.relatedEntityId || openingRequest) return;
    setOpeningRequest(notification._id); setActionError('');
    try {
      const data = await request(`/course-offering-requests/${encodeURIComponent(notification.relatedEntityId)}`);
      onOpenOfferingRequest?.(data.request);
      onClose();
    } catch (failure) {
      setActionError(describeError(failure));
    } finally { setOpeningRequest(''); }
  }

  async function navigateToContext(item) {
    if (openingRequest || saving !== null || !notificationDestination(item, role)) return;
    if (item.type === 'COURSE_OFFERING_REQUEST') { await openOfferingRequest(item); return; }
    setOpeningRequest(item._id); setActionError('');
    try {
      await activateNotificationTarget(item, role, {
        markRead,
        navigate: (destination, current) => onNavigate ? onNavigate(destination, current) : Promise.reject(new Error('This page is unavailable. Return to the inbox and try again.')),
      });
      onClose();
    } catch (failure) {
      setActionError(describeError(failure));
    } finally { setOpeningRequest(''); }
  }

  const contextualLabel = selectedNotification ? notificationActionLabel(selectedNotification, role) : null;
  const reader = selectedNotification && <article className="notification-reader" aria-labelledby={`${id}-message-title`}>
    <header>
      {preview && <button className="text-button" type="button" onClick={() => { setSelected(null); setActionError(''); setReadError(''); }}><ArrowLeft size={17}/>Back to notifications</button>}
      <div className="notification-reader-heading"><h2 id={`${id}-message-title`} ref={readerHeading} tabIndex={-1}>{selectedNotification.title}</h2><time dateTime={notificationDateTimeValue(selectedNotification.createdAt)}>{notificationDateTime(selectedNotification.createdAt)}</time></div>
    </header>
    <p className="notification-message-body">{selectedNotification.message}</p>
    {actionError && <p className="notification-feedback" role="alert">{actionError}</p>}
    <div className="notification-reader-actions">
      <button className="subtle-button" type="button" disabled={saving !== null} onClick={() => updateNotification(selectedNotification, 'star', !selectedNotification.starred)}><Star size={16} fill={selectedNotification.starred ? 'currentColor' : 'none'}/>{selectedNotification.starred ? 'Unstar' : 'Star'}</button>
      <button className="subtle-button" type="button" disabled={saving !== null} onClick={() => updateNotification(selectedNotification, selectedNotification.readAt ? 'unread' : 'read')}>{saving ? 'Saving…' : selectedNotification.readAt ? 'Mark as unread' : 'Mark as read'}</button>
      {contextualLabel && <button className="btn-primary" type="button" disabled={Boolean(openingRequest)} onClick={() => navigateToContext(selectedNotification)}>{openingRequest === selectedNotification._id ? <LoaderCircle size={16} className="spin"/> : <ArrowRight size={16}/>} {openingRequest === selectedNotification._id ? 'Opening…' : contextualLabel}</button>}
    </div>
  </article>;

  const items = result?.notifications || [];
  const retry = <div className="notification-feedback" role="alert"><p>{error}</p><button className="text-button" type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button></div>;
  const empty = <div className="notification-empty"><Bell size={24}/><b>{search || readStatus !== 'all' ? 'No matching notifications' : 'No notifications yet'}</b><span>{search ? 'Try another search or clear the search field.' : 'New updates will appear here.'}</span></div>;

  if (preview) return <section id={id} className="notifications-preview" ref={dialog} role="dialog" tabIndex={-1} aria-labelledby={`${id}-title`}>
    <div className="notifications-feed-heading"><h2 id={`${id}-title`}>Notifications</h2><button className="icon-button" type="button" aria-label="Close notifications" onClick={onClose}><X size={16}/></button></div>
    {selectedNotification ? reader : loading ? <p className="notification-feedback" role="status">Loading notifications…</p> : error ? retry : items.length === 0 ? empty :
      <ul className="notification-preview-list">{items.slice(0, 3).map(item => <li key={item._id} className={item.readAt ? 'is-read' : 'is-unread'}>
        <span className="notification-unread-dot" aria-hidden="true"/>
        <button className="notification-preview-copy notification-open" type="button" aria-label={`Open notification: ${item.title}`} onClick={() => openMessage(item)}><h3 title={item.title}>{item.title}</h3><p>{item.message}</p><time dateTime={notificationDateTimeValue(item.createdAt)} title={notificationDateTime(item.createdAt)}>{notificationShortDate(item.createdAt)}</time></button>
        <div className="notification-preview-actions">{readAction(item, true)}</div>
      </li>)}</ul>}
    {readError && <p className="notification-feedback" role="alert">{readError} Retry using the notification actions.</p>}
    {!selectedNotification && <div className="notifications-preview-footer"><button className="text-button" type="button" onClick={() => onViewAll()}>View all</button></div>}
  </section>;

  const pageSize = result?.pageSize || 20;
  const total = result?.total ?? items.length + (page - 1) * pageSize;
  return <WorkspacePage title="Notifications" pageClassName="notifications-workspace" onBack={onClose}>
    <header className="notification-inbox-title"><div><h1>Notifications</h1><p>Your campus updates and requests, in one inbox.</p></div><span className="notification-unread-summary">{result?.unreadCount || 0} unread</span></header>
    <div className="notification-inbox-shell">
      <nav className="notification-inbox-nav" aria-label="Notification folders">
        <button type="button" aria-current={readStatus === 'all' ? 'page' : undefined} onClick={() => { setReadStatus('all'); setPage(1); setSelected(null); }}><Inbox size={18}/>Inbox</button>
        <button type="button" aria-current={readStatus === 'starred' ? 'page' : undefined} onClick={() => { setReadStatus('starred'); setPage(1); setSelected(null); }}><Star size={18}/>Starred</button>
        <button type="button" aria-current={readStatus === 'unread' ? 'page' : undefined} onClick={() => { setReadStatus('unread'); setPage(1); setSelected(null); }}><Mail size={18}/>Unread<span>{result?.unreadCount || 0}</span></button>
      </nav>
      <div className="notification-inbox-main">
        <div className="notification-inbox-toolbar">
          {selectedNotification ? <button className="text-button" type="button" onClick={() => { setSelected(null); setActionError(''); setReadError(''); }}><ArrowLeft size={17}/>Back to inbox</button> :
            <label className="notification-inbox-search"><Search size={17}/><input type="search" aria-label="Search notifications" placeholder="Search notifications" maxLength={100} value={searchInput} onChange={event => setSearchInput(event.target.value)}/></label>}
          <div className="notification-inbox-tools">
            <button className="icon-button" type="button" aria-label="Refresh notifications" title="Refresh" onClick={() => setAttempt(value => value + 1)}><RefreshCw size={16}/></button>
            {!selectedNotification && <><span className="notification-range" role="status">{loading ? 'Loading…' : total ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}` : '0 notifications'}</span>
              <button className="icon-button" type="button" aria-label="Previous" title="Previous page" disabled={page === 1 || loading} onClick={() => setPage(value => value - 1)}><ChevronLeft size={18}/></button>
              <button className="icon-button" type="button" aria-label="Next" title="Next page" disabled={!result?.hasMore || loading} onClick={() => setPage(value => value + 1)}><ChevronRight size={18}/></button></>}
          </div>
        </div>
        {readError && <p className="notification-feedback" role="alert">{readError} Retry using the notification actions.</p>}
        {selectedNotification ? reader : loading ? <p className="notification-feedback" role="status">Loading notifications…</p> : error ? retry : items.length === 0 ? empty :
          <ul className="notification-mail-list" aria-label="Notification messages">{items.map(item => <li key={item._id} className={item.readAt ? 'is-read' : 'is-unread'}>
            {starAction(item)}
            <button className="notification-mail-row" type="button" aria-label={`Open notification: ${item.title}`} onClick={() => openMessage(item)}>
              <span className="notification-unread-dot" aria-hidden="true"/>
              <span className="notification-mail-subject">{item.title}</span>
              <span className="notification-mail-snippet">{item.message}</span>
              <time dateTime={notificationDateTimeValue(item.createdAt)} title={notificationDateTime(item.createdAt)}>{notificationShortDate(item.createdAt)}</time>
            </button>
            {readAction(item)}
          </li>)}</ul>}
      </div>
    </div>
  </WorkspacePage>;
}

export default function NotificationsButton({ onOpenOfferingRequest, navigationKey, onNavigate, role }) {
  const [open, setOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const anchor = useRef(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  const closePreview = useCallback(() => setPreviewOpen(false), []);
  const refreshUnread = useCallback(() => setRefresh(value => value + 1), []);
  useEffect(() => {
    setOpen(false);
    setPreviewOpen(false);
  }, [navigationKey]);
  useEffect(() => {
    if (!previewOpen) return undefined;
    const closeOutside = event => { if (!anchor.current?.contains(event.target)) setPreviewOpen(false); };
    const closeOnTabOut = event => { if (!anchor.current?.contains(event.target)) setPreviewOpen(false); };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOnTabOut);
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('focusin', closeOnTabOut); };
  }, [previewOpen]);
  useEffect(() => {
    const controller = new AbortController();
    request('/notifications?page=1', { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setUnreadCount(data.unreadCount || 0); })
      .catch(() => {});
    return () => controller.abort();
  }, [refresh, open, previewOpen]);
  useEffect(() => {
    const timer = window.setInterval(refreshUnread, NOTIFICATION_REFRESH_MS);
    const refreshWhenVisible = () => { if (!document.hidden) refreshUnread(); };
    window.addEventListener('focus', refreshUnread);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshUnread);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [refreshUnread]);
  return <div className="notifications-menu" ref={anchor}>
    <button type="button" className="icon-button notification-trigger" aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'} title={unreadCount ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}` : 'Notifications'}
      aria-expanded={previewOpen} aria-haspopup="dialog" aria-controls={previewOpen ? `${id}-preview` : undefined} onClick={() => setPreviewOpen(value => !value)}><Bell size={17}/>{unreadCount > 0 && <span className="notification-count-badge" aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>}</button>
    {previewOpen && <NotificationsFeed id={`${id}-preview`} preview role={role} onNavigate={onNavigate} onClose={closePreview} onRead={refreshUnread} onOpenOfferingRequest={onOpenOfferingRequest} onViewAll={() => { setPreviewOpen(false); setOpen(true); }}/>}
    {open && <NotificationsFeed id={`${id}-page`} role={role} onNavigate={onNavigate} onClose={close} onRead={refreshUnread} onOpenOfferingRequest={onOpenOfferingRequest}/>}
  </div>;
}
