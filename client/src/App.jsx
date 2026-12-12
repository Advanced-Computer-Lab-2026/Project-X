import { GpaConverterButton } from './gpa/GpaConverter.jsx';
import StaffDashboard from './components/StaffDashboard.jsx';
import FilterToolbar from './components/FilterToolbar.jsx';
import CampusBanner from './components/CampusBanner.jsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowDownUp, ArrowLeft, ArrowRight, Bell, BookOpen, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, ClipboardCheck, ClipboardList, Clock3, Command, DoorOpen, FileText, Library as LibraryIcon, GraduationCap, History, LayoutGrid, Mail, Menu, Moon, MoreHorizontal, Pin, PinOff, Plus, Search, ShieldCheck, SlidersHorizontal, Sparkles, Sun, UserRound, Users, X } from 'lucide-react';
import { getAcademicTerms, request } from './api.js';
import BrandMark from './components/BrandMark.jsx';
import WorkspacePage from './components/ui/WorkspacePage.jsx';
import StudentDashboard from './components/StudentDashboard.jsx';
import ProfileButton from './components/ProfileButton.jsx';
import NotificationsButton from './notifications/NotificationsButton.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import { useAuth } from './hooks/useAuth.js';
import { readTargetAcademicTermId, saveTargetAcademicTermId } from './academicTermSelection.js';
import AdvisingStudents from './advising/AdvisingStudents.jsx';
import CourseOfferings from './offerings/CourseOfferings.jsx';
import AcademicConfiguration from './academic/AcademicConfiguration.jsx';
import StaffList from './academic/StaffDirectory.jsx';
import './academic/advisor-directory.css';
import './workspace.css';
import './student-directory.css';
import './coordinator-student-filters.css';
import ProcessedSchedule from './scheduling/ProcessedSchedule.jsx';
import AdvisingDetails from './advising/AdvisingDetails.jsx';
import AdvisingSummaryCard from './advising/AdvisingSummaryCard.jsx';
import { defaultTermId } from './scheduling/ProcessedSchedule.jsx';
import StaffDirectory from './staff/StaffDirectory.jsx';
import ScheduleHistory from './advising/ScheduleHistory.jsx';
import PendingWorkDashboard from './advising/PendingWorkDashboard.jsx';
import { ExtraHoursPaymentReturn, hasSettlementReturn } from './advising/ExtraHoursSettlement.jsx';
import SemesterStandingHistory from './advising/SemesterStandingHistory.jsx';
import ExtraHoursFinancialHistory from './advising/ExtraHoursFinancialHistory.jsx';
import EmptyRoomFinder from './rooms/EmptyRoomFinder.jsx';
import StudentLibrary from './library/StudentLibrary.jsx';
import AdminLibrary from './library/AdminLibrary.jsx';

const initials = (name = '') => name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';
const dateLabel = (value) => value ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(value)) : '—';
const timeLabel = (value) => value ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : '';
const roleLabel = (role) => ({ ADMINISTRATOR: 'Administrator', COORDINATOR: 'Coordinator', ADVISOR: 'Advisor', ADVISING_STUDENT: 'Advising Student', NORMAL_STUDENT: 'Normal Student' })[role] || role;
const workflowTone = (status) => status === 'Processed' || status === 'Schedule Assigned' ? 'green' : status === 'Not Started' ? 'gray' : 'gold';
const workflowSummary = (status) => ({ 'Change Request Pending': 'Request pending', 'Ready for Student Review': 'Ready for review', 'Pending Approval': 'Awaiting approval', 'Awaiting Payment Choice': 'Payment choice due', 'Deferred to Next Installment': 'Deferred' }[status] || status);
const isDirectoryRole = (role) => ['COORDINATOR', 'ADMINISTRATOR'].includes(role);
const canBrowseStudents = (role) => isDirectoryRole(role) || role === 'ADVISOR';

function App() {
  return <ProtectedRoute><AuthenticatedWorkspace /></ProtectedRoute>;
}

function AuthenticatedWorkspace() {
  const { user } = useAuth();
  return <RegistryApp key={user.id + ':' + user.role} user={user} />;
}

function RegistryApp({ user }) {
  const advisingTabStorageKey = `projectx-advising-tab:${user.id}:${user.role}`;
  const [academicTerms, setAcademicTerms] = useState([]), [targetTermId, setTargetTermId] = useState(''), [summaryTermChoice, setSummaryTermChoice] = useState(''), [drawerLive, setDrawerLive] = useState(null), [termsLoading, setTermsLoading] = useState(false), [termsError, setTermsError] = useState('');
  const [dark, setDark] = useState(() => localStorage.getItem('projectx-theme') === 'dark');
  const [section, setActiveSection] = useState('Overview'), [studentView, setStudentView] = useState('directory'), [recordStudentId, setRecordStudentId] = useState(null), [students, setStudents] = useState([]), [facets, setFacets] = useState({ types: [], advisors: [], majors: [], semesters: [], standings: [], workflowStatuses: [], blockingSteps: [], accountStatuses: [] });
  const [navigationVersion, setNavigationVersion] = useState(0);
  const setSection = useCallback((destination) => {
    setActiveSection(destination);
    // Count navigation intent even when the user reselects the page behind an overlay.
    setNavigationVersion(value => value + 1);
  }, []);
  const [offeringRequestContext, setOfferingRequestContext] = useState(null);
  const [notificationTarget, setNotificationTarget] = useState(null);
  const [advisors, setAdvisors] = useState([]), [myAdvisor, setMyAdvisor] = useState(null), [query, setQuery] = useState('');
  const [advisorError, setAdvisorError] = useState('');

  const dialogReturnFocus = useRef(null);
  const assignmentRequestKeys = useRef(new Map());
  const [filters, setFilters] = useState({ type: '', advisorId: '', major: '', semester: '', standing: '', workflowStatus: '', blockingStep: '', accountStatus: '' });
  const [page, setPage] = useState(1), [total, setTotal] = useState(0), pageSize = 25;
  const [loading, setLoading] = useState(false), [detailLoading, setDetailLoading] = useState(false), [advisorLoading, setAdvisorLoading] = useState(false), [error, setError] = useState('');
  const [selected, setSelectedRecord] = useState(null), [history, setHistory] = useState([]), [advisorDialog, setAdvisorDialog] = useState(false), [advisorEmail, setAdvisorEmail] = useState(''), [matchedAdvisor, setMatchedAdvisor] = useState(null), [lookupError, setLookupError] = useState(''), [lookupLoading, setLookupLoading] = useState(false), [removeDialog, setRemoveDialog] = useState(false), [removeEmail, setRemoveEmail] = useState(''), [removeError, setRemoveError] = useState(''), [toast, setToast] = useState('');
  const studentDetailsRequest = useRef(null);
  const setSelected = useCallback(value => {
    if (value === null) {
      studentDetailsRequest.current?.abort();
      studentDetailsRequest.current = null;
      setDetailLoading(false);
    }
    setSelectedRecord(value);
  }, []);
  useEffect(() => () => studentDetailsRequest.current?.abort(), []);
  const [scrolled, setScrolled] = useState(0), [pulseOpen, setPulseOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [studentMenuOpen, setStudentMenuOpen] = useState(false);
  const [advisingTab, setAdvisingTab] = useState(() => {
    const saved = localStorage.getItem(advisingTabStorageKey);
    return saved || 'students';
  });
  useEffect(() => { localStorage.setItem(advisingTabStorageKey, advisingTab); }, [advisingTabStorageKey, advisingTab]);
  const [recordFromDashboard, setRecordFromDashboard] = useState(false);
  const [wideNavigation, setWideNavigation] = useState(() => window.matchMedia('(min-width:1100px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(min-width:1100px)');
    const update = () => setWideNavigation(media.matches);
    media.addEventListener('change', update); return () => media.removeEventListener('change', update);
  }, []);
  const [navPinned, setNavPinned] = useState(() => localStorage.getItem('projectx-nav-pinned') === 'true');
  useEffect(() => { localStorage.setItem('projectx-nav-pinned', String(navPinned)); document.body.classList.toggle('navigation-pinned', navPinned); return () => document.body.classList.remove('navigation-pinned'); }, [navPinned]);
  const navVisible = navOpen || (navPinned && wideNavigation);
  const [paymentReturn, setPaymentReturn] = useState(() => user.role === 'ADVISING_STUDENT' && hasSettlementReturn()); // Paymob redirect: ?settleRequest=…&attempt=…

  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; localStorage.setItem('projectx-theme', dark ? 'dark' : 'light'); }, [dark]);
  useEffect(() => { const onScroll = () => setScrolled(window.scrollY); window.addEventListener('scroll', onScroll, { passive: true }); return () => window.removeEventListener('scroll', onScroll); }, []);
  useEffect(() => { if (!toast) return undefined; const timer = setTimeout(() => setToast(''), 4500); return () => clearTimeout(timer); }, [toast]);

  useEffect(() => {
    if (!user || !canBrowseStudents(user.role)) return undefined;
    let cancelled = false;
    setTermsLoading(true); setTermsError('');
    getAcademicTerms().then((terms) => {
      if (cancelled) return;
      setAcademicTerms(terms);
      setTargetTermId(readTargetAcademicTermId(terms));
    }).catch((failure) => {
      if (!cancelled) setTermsError(`${failure.message} ${failure.hint || ''}`.trim());
    }).finally(() => { if (!cancelled) setTermsLoading(false); });
    return () => { cancelled = true; };
  }, [user?.id, user?.role]);

  const loadStudents = async () => {
    setLoading(true); setError('');
    try { const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) }); if (targetTermId) params.set('academicTermId', targetTermId); if (query.trim()) params.set('q', query.trim()); Object.entries(filters).forEach(([key, value]) => { if (value) params.set(key, value); }); const data = await request(`/admin/students?${params}`); setStudents(data.students); setFacets(data.facets); setTotal(data.total); }
    catch (e) { setError(`${e.message} ${e.hint}`.trim()); setStudents([]); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (!user || !canBrowseStudents(user.role)) return undefined; const timer = setTimeout(loadStudents, query ? 250 : 0); return () => clearTimeout(timer); }, [user?.id, user?.role, query, filters, page, targetTermId]);
  const loadAdvisors = async () => { setAdvisorLoading(true); setAdvisorError(''); try { const data = await request('/coordinator/advisors'); setAdvisors(data.advisors); } catch (e) { const message = `${e.message} ${e.hint}`.trim(); setAdvisorError(message); setToast(message); } finally { setAdvisorLoading(false); } };
  useEffect(() => { if (['COORDINATOR', 'ADMINISTRATOR'].includes(user?.role) && section === 'Advisors') loadAdvisors(); }, [user?.id, user?.role, section]);
  useEffect(() => { if (user?.role === 'ADVISING_STUDENT') request('/students/me/advisor').then((data) => setMyAdvisor(data.advisor)).catch((e) => setToast(`${e.message} ${e.hint}`.trim())); }, [user?.id, user?.role]);
  useEffect(() => {
    if (!advisorDialog || !advisorEmail.trim()) { setMatchedAdvisor(null); setLookupError(''); return undefined; }
    let cancelled = false; const timer = setTimeout(async () => { setLookupLoading(true); setLookupError(''); try { const data = await request(`/coordinator/advisors/lookup?email=${encodeURIComponent(advisorEmail.trim())}`); if (!cancelled) setMatchedAdvisor(data.advisor); } catch (e) { if (!cancelled) { setMatchedAdvisor(null); setLookupError(e.message); } } finally { if (!cancelled) setLookupLoading(false); } }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [advisorDialog, advisorEmail]);

  const activeCount = useMemo(() => students.filter((s) => s.accountStatus === 'ACTIVE').length, [students]);
  const advisingCount = useMemo(() => students.filter((s) => s.type === 'Advising').length, [students]);
  const openWorkflows = useMemo(() => students.filter((s) => s.type === 'Advising' && s.workflowStatus && !['Processed', 'Not Started'].includes(s.workflowStatus)).length, [students]);
  const setFilter = (key, value) => { setPage(1); setFilters((current) => ({ ...current, [key]: value })); };
  const openStudentDirectory = (type = '', closeMenu = true) => {
    setSection('Students'); setStudentView('directory'); setRecordStudentId(null); setSelected(null);
    setQuery(''); setPage(1);
    setFilters({ type, advisorId: '', major: '', semester: '', standing: '', workflowStatus: '', blockingStep: '', accountStatus: '' });
    if (closeMenu) setNavOpen(false);
  };
  const openAdvisingStudents = () => {
    if (['ADVISOR', 'ADMINISTRATOR'].includes(user.role)) {
      setAdvisingTab('students'); setSection('Advising'); setSelected(null); setNavOpen(false);
    } else openStudentDirectory('Advising');
  };
  // Advising summary in the student file: the chosen term, else the directory's term, else the same default the details page uses.
  const summaryTermId = [summaryTermChoice, targetTermId].find((id) => id && academicTerms.some((term) => term.id === id)) || defaultTermId(academicTerms);
  // The status in the student file follows the advising summary (calculated from the schedule) once it has loaded.
  const liveFor = (student) => (drawerLive?.id === student.id && student.type === 'Advising'
    ? { workflowStatus: drawerLive.workflowStatus, blockingStep: drawerLive.blockingStep, lastUpdated: drawerLive.updatedAt || student.lastUpdated }
    : student);
  const selectTargetTerm = (nextId) => { const resolvedId = saveTargetAcademicTermId(academicTerms, nextId); setTargetTermId(resolvedId); setPage(1); setSelected(null); };
  const openOfferingRequest = (requestData) => {
    if (user.role !== 'ADMINISTRATOR' || !requestData?.id) return;
    setOfferingRequestContext(requestData);
    setSection('Offerings'); setSelected(null); setNavOpen(false);
    window.scrollTo(0, 0);
  };
  const openNotificationDestination = async (destination, notification) => {
    if (destination.section === 'course-offering') {
      const data = await request(`/course-offering-requests/${encodeURIComponent(destination.recordId)}`);
      if (!data?.request?.id) throw new Error('This request is no longer available. Return to your inbox to review the notification.');
      openOfferingRequest(data.request); return;
    }
    if (destination.section === 'exit-exam-record') {
      const data = await request(`/exit-exams/${encodeURIComponent(destination.recordId)}`);
      const studentId = data?.request?.student;
      if (!studentId) throw new Error('This request is no longer available. Return to your inbox to review the notification.');
      setNotificationTarget({ tab: 'exit-exams', studentId, recordId: destination.recordId });
      setRecordStudentId(studentId); setRecordFromDashboard(false); setSelected(null); setSection('Students'); setNavOpen(false); return;
    }
    const context = await request(`/notifications/${encodeURIComponent(notification._id)}/context`);
    const target = { ...destination, recordId: Object.hasOwn(context || {}, 'recordId') ? context.recordId : destination.recordId, academicTermId: context?.academicTermId || null };
    setNotificationTarget(target);
    if (destination.section === 'Advising') { setAdvisingTab(destination.tab); setSelected(null); }
    setSection(destination.section); setNavOpen(false); window.scrollTo(0, 0);
  };
  const clearFilters = () => { setQuery(''); setPage(1); setFilters({ type: '', advisorId: '', major: '', semester: '', standing: '', workflowStatus: '', blockingStep: '', accountStatus: '' }); };
  const selectStudent = async (student, fromDashboard = false) => {
    studentDetailsRequest.current?.abort();
    const controller = new AbortController();
    studentDetailsRequest.current = controller;
    setRecordFromDashboard(fromDashboard); setSelected(student); setHistory([]); setDetailLoading(true);
    if (user.role === 'COORDINATOR') void loadAdvisors();
    try {
      const queryString = targetTermId ? `?academicTermId=${encodeURIComponent(targetTermId)}` : '';
      const data = await request(`/admin/students/${encodeURIComponent(student.id)}${queryString}`, { signal: controller.signal });
      if (!controller.signal.aborted && studentDetailsRequest.current === controller) { setSelected(data.student); setHistory(data.history); }
    } catch (e) {
      if (e.name !== 'AbortError' && studentDetailsRequest.current === controller) setToast(`${e.message} ${e.hint}`.trim());
    } finally {
      if (studentDetailsRequest.current === controller) { studentDetailsRequest.current = null; setDetailLoading(false); }
    }
  };
  const changeAccount = async () => { if (!selected) return; const accountStatus = selected.accountStatus === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'; try { await request(`/admin/students/${encodeURIComponent(selected.id)}/account-status`, { method: 'PATCH', body: { accountStatus } }); setToast(`Account ${accountStatus === 'ACTIVE' ? 'activated' : 'deactivated'}. Academic and scheduling history was retained.`); await loadStudents(); await selectStudent({ ...selected, accountStatus, active: accountStatus === 'ACTIVE' }); } catch (e) { setToast(`${e.message} ${e.hint}`.trim()); } };

  const setAssignment = async (advisorId) => {
    if (!selected) return;
    const expectedAdvisorId = selected.advisorId || null;
    const requestedAdvisorId = advisorId || null;
    const intent = `${selected.id}:${expectedAdvisorId || ''}:${requestedAdvisorId || ''}`;
    let idempotencyKey = assignmentRequestKeys.current.get(intent);
    if (!idempotencyKey) {
      idempotencyKey = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      assignmentRequestKeys.current.set(intent, idempotencyKey);
    }
    try {
      const data = await request(`/coordinator/advisors/students/${encodeURIComponent(selected.id)}/advisor`, {
        method: 'PATCH',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: { advisorId: requestedAdvisorId, expectedAdvisorId },
      });
      assignmentRequestKeys.current.delete(intent);
      setToast(data.unchanged ? 'That advisor is already assigned.' : 'Advisor assignment saved; schedule and request records were not altered.');
      await Promise.all([loadStudents(), loadAdvisors()]);
      await selectStudent({ ...selected, advisor: data.advisor, advisorId: data.advisor?.id || '' });
    } catch (e) { setToast(`${e.message} ${e.hint}`.trim()); }
  };
  const submitAdvisor = async (event) => { event.preventDefault(); if (!matchedAdvisor || matchedAdvisor.advisingStatus === 'ACTIVE') return; try { const data = await request('/coordinator/advisors', { method: 'POST', body: { email: advisorEmail.trim() } }); setAdvisorDialog(false); setAdvisorEmail(''); setMatchedAdvisor(null); await loadAdvisors(); setToast(data.notification?.sent ? 'Advisor added and notified by email.' : `Advisor added. ${data.notification?.message || 'Email notification needs SMTP configuration.'}`); } catch (e) { setLookupError(`${e.message} ${e.hint}`.trim()); } };
  const openAddAdvisor = () => { dialogReturnFocus.current = document.activeElement; setAdvisorDialog(true); setAdvisorEmail(''); setMatchedAdvisor(null); };
  const openRemoveAdvisor = (email = '') => { dialogReturnFocus.current = document.activeElement; setRemoveDialog(true); setRemoveEmail(email); setRemoveError(''); };
  useEffect(() => {
    const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
    if (!dialog) { if (!selected && dialogReturnFocus.current?.isConnected) dialogReturnFocus.current.focus(); dialogReturnFocus.current = null; return undefined; }
    const focusable = [...dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')];
    const initialFocus = dialog.querySelector('[autofocus]') || focusable[0];
    initialFocus?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); if (navOpen) setNavOpen(false); else if (removeDialog) setRemoveDialog(false); else if (advisorDialog) setAdvisorDialog(false); else setSelected(null); return; }
      if (event.key !== 'Tab' || focusable.length === 0) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [selected, advisorDialog, removeDialog, navOpen]);
  const removeAdvisor = async (event) => { event.preventDefault(); const email = removeEmail.trim().toLowerCase(); if (!email) { setRemoveError('Enter the advisor’s GUC email.'); return; } try { const data = await request(`/coordinator/advisors?email=${encodeURIComponent(email)}`, { method: 'DELETE' }); setRemoveDialog(false); setRemoveEmail(''); setRemoveError(''); await loadAdvisors(); setToast(data.notification?.sent ? 'Advisor removed and notified by email. Past activity remains.' : `Advisor removed. ${data.notification?.message || 'Email notification needs SMTP configuration.'}`); } catch (e) { setRemoveError(`${e.message} ${e.hint}`.trim()); } };
  const filtersConfig = [
    ['type', 'All types', facets.types || []], ['advisorId', 'All advisors', facets.advisors || [], 'advisor'],
    ['major', 'All majors', facets.majors || []], ['semester', 'All semesters', facets.semesters || []],
    ['workflowStatus', 'All statuses', facets.workflowStatuses || []], ['accountStatus', 'All accounts', facets.accountStatuses || []],
    ['standing', 'All standings', facets.standings || []], ['blockingStep', 'All steps', facets.blockingSteps || []],
  ];
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return <div className={`app ${dark ? 'dark' : ''} ${selected ? 'student-page-open' : ''} ${navPinned ? 'navigation-pinned' : ''}`}>
    <header className="topbar workspace-header">
      <div className="brand-group">
        <button type="button" className="icon-button burger-button" aria-label="Toggle navigation menu" aria-expanded={navVisible} onClick={() => setNavOpen((open) => !open)}>
          {navOpen ? <X size={18} /> : <Menu size={18} />}
        </button>
        <a className="brand" href="#home" onClick={() => { setSection('Overview'); setSelected(null); }} aria-label="Project-X home"><BrandMark/><span className="brand-copy"><strong>PROJECT-X</strong><small>GERMAN UNIVERSITY IN CAIRO</small></span></a>
      </div>
      <div className="header-actions"><GpaConverterButton general/><button className="icon-button" aria-label="Toggle dark mode" onClick={() => setDark(!dark)}>{dark ? <Sun size={17}/> : <Moon size={17}/>}</button><NotificationsButton navigationKey={navigationVersion} role={user.role} onNavigate={openNotificationDestination} onOpenOfferingRequest={openOfferingRequest}/><ProfileButton user={user} onOpenWallet={() => { setSection('wallet'); setSelected(null); setNavOpen(false); window.scrollTo(0, 0); }}/></div>
    </header>

    <div className={`nav-drawer-backdrop ${navOpen ? 'visible' : ''}`} onClick={() => setNavOpen(false)} aria-hidden="true"/>
    <aside className={`nav-drawer ${navOpen ? 'open' : ''} ${navPinned ? 'pinned' : ''}`} aria-label="Side navigation" aria-hidden={!navVisible} inert={navVisible ? undefined : ''}>
      <div className="nav-drawer-head">
        <div className="nav-drawer-brand"><BrandMark/><span className="brand-copy"><strong>PROJECT-X</strong><small>GERMAN UNIVERSITY IN CAIRO</small></span></div>
        <button type="button" className="icon-button nav-pin" aria-label={navPinned ? 'Unpin navigation' : 'Keep navigation visible'} title={navPinned ? 'Unpin navigation' : 'Keep navigation visible'} aria-pressed={navPinned} onClick={() => { setNavPinned(value => !value); setNavOpen(false); }}>{navPinned ? <PinOff size={17}/> : <Pin size={17}/>}</button>
        <button type="button" className="icon-button" aria-label="Close navigation menu" onClick={() => setNavOpen(false)}><X size={17}/></button>
      </div>
      <div className="nav-drawer-label">CAMPUS WORKSPACES</div>
      <nav className="side-nav" aria-label="Main navigation">
        {(isDirectoryRole(user.role) || user.role === 'ADVISOR') && <button className={section === 'Overview' ? 'side-nav-item current' : 'side-nav-item'} onClick={() => { setSection('Overview'); setSelected(null); setNavOpen(false); }}><LayoutGrid size={17}/><span>Overview</span></button>}
        {isDirectoryRole(user.role) && <button className={section === 'Pending work' ? 'side-nav-item current' : 'side-nav-item'} onClick={() => { setSection('Pending work'); setSelected(null); setNavOpen(false); }}><ClipboardList size={17}/><span>Pending work</span></button>}
        {isDirectoryRole(user.role) && <button className={section === 'Academic' ? 'side-nav-item current' : 'side-nav-item'} onClick={() => { setSection('Academic'); setSelected(null); setNavOpen(false); }}><BookOpen size={17}/><span>Academic</span></button>}
        {(isDirectoryRole(user.role) || user.role === 'ADVISOR') && <div className="student-nav-group">
          <div className="student-nav-heading">
            <button type="button" className={`side-nav-item student-nav-link ${['Students', 'Advising'].includes(section) ? 'current' : ''}`} onClick={() => openStudentDirectory('')}>
              <Users size={17}/><span>Students</span>
            </button>
            <button type="button" className="side-nav-item student-nav-toggle" aria-label="Toggle student options" aria-expanded={studentMenuOpen} aria-controls="student-subnav" onClick={() => setStudentMenuOpen(open => !open)}>
              <ChevronDown size={15} className="student-nav-chevron"/>
            </button>
          </div>
          {studentMenuOpen && <div className="student-subnav" id="student-subnav">
            <button type="button" className={`side-nav-item ${section === 'Advising' || (section === 'Students' && (filters.type === 'Advising' || studentView === 'advising')) ? 'current' : ''}`} onClick={openAdvisingStudents}><GraduationCap size={16}/><span>Advising students</span></button>
            <button type="button" className={`side-nav-item ${section === 'Students' && filters.type === 'Normal' ? 'current' : ''}`} onClick={() => openStudentDirectory('Normal')}><UserRound size={16}/><span>Normal students</span></button>
          </div>}
        </div>}
        {user.role === 'ADMINISTRATOR' && <button className={section === 'Offerings' ? 'side-nav-item current' : 'side-nav-item'} onClick={() => { setSection('Offerings'); setSelected(null); setNavOpen(false); }}><BookOpen size={17}/><span>Offerings</span></button>}
        {user.role === 'ADMINISTRATOR' && <button className={section === 'Library' ? 'side-nav-item current' : 'side-nav-item'} onClick={() => { setSection('Library'); setSelected(null); setNavOpen(false); }}><LibraryIcon size={17}/><span>Library</span></button>}
        {user.role === 'COORDINATOR' && <button className={section === 'Advisors' ? 'side-nav-item current' : 'side-nav-item'} onClick={() => { setSection('Advisors'); setSelected(null); setNavOpen(false); }}><UserRound size={17}/><span>Advisors</span></button>}
        {user.role === 'ADVISING_STUDENT' && <button className={section === 'My advisor' ? 'side-nav-item current' : 'side-nav-item'} onClick={() => { setSection('My advisor'); setNavOpen(false); }}><UserRound size={17}/><span>My advisor</span></button>}
        {isDirectoryRole(user.role) && <button className={section === 'Staff' ? 'side-nav-item current' : 'side-nav-item'} onClick={() => { setSection('Staff'); setNavOpen(false); }}><Users size={17}/><span>Staff</span></button>}
        {['COORDINATOR', 'ADMINISTRATOR', 'ADVISOR'].includes(user.role) && <button className={section === 'Scheduling' ? 'side-nav-item current' : 'side-nav-item'} onClick={() => { setSection('Scheduling'); setNavOpen(false); }}><BookOpen size={17}/><span>Scheduling</span></button>}
        {isDirectoryRole(user.role) && <button className={section === 'Schedule history' ? 'side-nav-item current' : 'side-nav-item'} onClick={() => { setSection('Schedule history'); setSelected(null); setNavOpen(false); }}><History size={17}/><span>Schedule history</span></button>}
        {['NORMAL_STUDENT', 'ADVISING_STUDENT'].includes(user.role) && <>
          {[['Overview','Dashboard', LayoutGrid], ['history','Academic history', History], ['transcript','Transcript', FileText], ['Scheduling','My schedule', CalendarDays], ['rooms','Empty room finder', DoorOpen], ['library','Library', LibraryIcon], ...(user.role === 'ADVISING_STUDENT' ? [['preferences','Scheduling preferences', SlidersHorizontal], ['recovery-planner','Recovery planner', Sparkles], ['my-exit-exams','Exit-exam requests', ClipboardCheck]] : [])].map(([id, label, Icon]) =>
            <button key={id} className={section === id ? 'side-nav-item current' : 'side-nav-item'} onClick={() => { setSection(id); setNavOpen(false); }}><Icon size={17}/><span>{label}</span></button>)}
        </>}
      </nav>
      <div className="nav-drawer-foot">
        <div className="user-menu"><span className="user-avatar">{initials(user.fullName)}</span><div><b style={{ display: 'block', fontSize: 12 }}>{user.fullName}</b><small style={{ color: 'var(--muted)', fontSize: 10 }}>{roleLabel(user.role)}</small></div></div>
      </div>
    </aside>

    {section !== 'Overview' && !selected && <nav className={`workspace-breadcrumb${['Staff', 'Scheduling', 'Academic', 'Advisors'].includes(section) ? ' staff-directory-navigation' : ''}`} aria-label="Page navigation">
      <button className="back-button subtle-button dashboard-back-button" type="button" onClick={() => { setSection('Overview'); setRecordStudentId(null); window.scrollTo(0, 0); }}><ArrowLeft size={17}/>Back to dashboard</button>
      {!['Staff', 'Scheduling', 'Academic', 'Advisors', 'Offerings', 'Students', 'wallet'].includes(section) && <span aria-current="page">{({history:'Academic history', transcript:'Transcript', preferences:'Scheduling preferences', 'recovery-planner':'Recovery planner', 'my-exit-exams':'Exit-exam requests', wallet:'Wallet', Scheduling:'My schedule', rooms:'Empty room finder', library:'Library'})[section] || section}</span>}
    </nav>}
    {(isDirectoryRole(user.role) || user.role === 'ADVISOR') && <main id="home" className={section === 'Overview' ? 'staff-dashboard-page' : section === 'Staff' ? 'staff-directory-page' : section === 'Academic' ? 'academic-configuration-page' : section === 'Offerings' ? 'offerings-page' : undefined}>{['Overview','Students'].includes(section) && <CampusBanner section={section}>
      {section === 'Students' ? <><span><Users size={14}/>{total} students in view</span><span className="meta-divider"/><span><Activity size={14}/>{openWorkflows} advising workflows active</span></> : <span><ShieldCheck size={14}/>{roleLabel(user.role)} workspace</span>}
    </CampusBanner>}

      <div className="portal-content">
      {section === 'Overview' && <StaffDashboard user={user} terms={academicTerms} termsLoading={termsLoading} termsError={termsError}
        onNavigate={(destination, tab) => { setAdvisingTab(tab || 'students'); setSection(destination); }}
        onOpenStudent={student => { setSection('Students'); if (student.type === 'Advising') { setRecordFromDashboard(true); setRecordStudentId(student.id); } else { selectStudent(student, true); } }}/>}
      {section === 'Advising' && <section className="directory-section advising-module-section"><AdvisingStudents key={`${advisingTab}:${notificationTarget?.recordId || ''}:${notificationTarget?.studentId || ''}`} initialWorkspaceTab={advisingTab} initialStudentId={notificationTarget?.studentId} initialRecordId={notificationTarget?.recordId}/></section>}
      {section === 'Pending work' && isDirectoryRole(user.role) && <PendingWorkDashboard terms={academicTerms} termId={targetTermId} onTermChange={selectTargetTerm} onOpenStudent={selectStudent}/>}
      {section === 'Schedule history' && isDirectoryRole(user.role) && <section className="directory-section advising-module-section"><ScheduleHistory/></section>}
      {section === 'Academic' && isDirectoryRole(user.role) && <AcademicConfiguration user={user} onTermsChanged={() => getAcademicTerms().then((terms) => { setAcademicTerms(terms); setTargetTermId(readTargetAcademicTermId(terms)); }).catch((failure) => setToast(failure.message))}/>}
      {section === 'Students' && (recordStudentId ? <section className="directory-section advising-module-section"><AdvisingDetails key={`${recordStudentId}:${notificationTarget?.recordId || ''}`} studentId={recordStudentId} initialTab={notificationTarget?.studentId === recordStudentId ? notificationTarget.tab : ''} initialRecordId={notificationTarget?.studentId === recordStudentId ? notificationTarget.recordId : null} backLabel={recordFromDashboard ? 'Dashboard' : 'Advising students'} onBack={() => { setRecordStudentId(null); setNotificationTarget(null); if (recordFromDashboard) setSection('Overview'); setRecordFromDashboard(false); }}/></section> : studentView === 'advising' ? <section className="directory-section advising-module-section"><AdvisingStudents onBack={isDirectoryRole(user.role) ? () => setStudentView('directory') : undefined}/></section> : <section className={user.role === 'COORDINATOR' ? 'directory-section coordinator-student-directory' : 'directory-section'} aria-labelledby="directory-title"><div className="section-heading"><div><h2 id="directory-title">Student directory<span className="title-period">.</span></h2><p>Search live student records, review workflow progress, and open a student’s file.</p></div><div className="heading-actions"><label className="filter-select-wrap"><span className="sr-only">Target academic term</span><select className="filter-select" aria-label="Target academic term" value={targetTermId} onChange={(event) => selectTargetTerm(event.target.value)} disabled={termsLoading || Boolean(termsError)}><option value="">Select target term</option>{academicTerms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}</select><ChevronDown size={12}/></label><span className="role-picker"><ShieldCheck size={14}/><span>{roleLabel(user.role)}</span></span>{isDirectoryRole(user.role) && <button className="subtle-button" onClick={() => setStudentView('advising')}><GraduationCap size={15}/>Advising workflows</button>}</div></div>
        {termsError && <div className="api-error" role="alert"><b>Could not load academic terms.</b><span>{termsError}</span><button className="text-button" onClick={() => getAcademicTerms().then((terms) => { setAcademicTerms(terms); setTargetTermId(readTargetAcademicTermId(terms)); setTermsError(''); }).catch((failure) => setTermsError(`${failure.message} ${failure.hint || ''}`.trim()))}>Retry</button></div>}
        {!termsLoading && !termsError && academicTerms.length === 0 && <div className="directory-panel"><div className="empty-state"><b>No academic terms are available.</b><span>Create an academic term before viewing term-specific schedule assignments.</span></div></div>}
        <>
<div className="directory-panel"><FilterToolbar
            search={{ value: query, onChange: value => { setPage(1); setQuery(value); }, label: 'Search students', placeholder: 'Search name, student ID, or GUC email' }}
            definitions={filtersConfig} filters={filters} onChange={setFilter} onClear={clearFilters} termId={targetTermId} count={total}/>
          {error && <div className="api-error" role="alert"><b>Could not load students.</b><span>{error}</span><button className="text-button" onClick={loadStudents}>Retry</button></div>}
          {loading && students.length === 0 && <div className="empty-state" role="status"><Activity size={22}/><b>Loading live records…</b><span>Reading student data from MongoDB.</span></div>}
          {!loading && !error && students.length === 0 && <div className="empty-state"><Search size={22}/><b>No students match these filters</b><span>Try another search or clear the filters.</span><button className="text-button" onClick={clearFilters}>Clear filters</button></div>}
          {students.length > 0 && <div className="student-table-wrap"><table className="student-table student-directory-table" aria-label="Student directory" aria-busy={loading}>
            <thead><tr><th scope="col">STUDENT</th><th scope="col">STUDENT ID</th><th scope="col">TYPE</th><th scope="col">MAJOR · SEM.</th><th scope="col">ASSIGNED ADVISOR</th><th scope="col">WORKFLOW STATUS</th><th scope="col">ACCOUNT</th><th scope="col">LAST UPDATE</th><th scope="col"><span className="sr-only">Open student record</span></th></tr></thead>
            <tbody>{students.map((student) => <tr key={student.id} onClick={() => selectStudent(student)} tabIndex="0" onKeyDown={(event) => event.target === event.currentTarget && event.key === 'Enter' && selectStudent(student)} className={selected?.id === student.id ? 'row-selected' : ''}>
              <td><div className="person-cell"><span className={`student-avatar avatar-${String(student.major || '').toLowerCase()}`} aria-hidden="true">{initials(student.fullName)}</span><span><b>{student.fullName}</b><small>{student.email}</small></span></div></td>
              <td><span className="date-label">{student.studentId}</span></td>
              <td><span className={`type-label ${String(student.type || '').toLowerCase()}`}>{student.type}</span></td>
              <td>{student.major || '—'} <span className="table-muted">·</span> {student.semester ?? '—'}</td>
              <td>{student.advisor?.fullName || <span className="table-muted">Unassigned</span>}</td>
              <td>{student.workflowStatus ? <span className={`workflow-label ${workflowTone(student.workflowStatus)}`} title={student.blockingStep ? `${student.workflowStatus} · ${student.blockingStep}` : student.workflowStatus}><i/>{workflowSummary(student.workflowStatus)}</span> : <span className="table-muted">Select a term</span>}</td>
              <td><span className={`account-label ${student.accountStatus === 'ACTIVE' ? 'active' : 'inactive'}`}><i/>{student.accountStatus === 'ACTIVE' ? 'Active' : 'Inactive'}</span></td>
              <td>{student.lastUpdated ? <><span className="date-label">{dateLabel(student.lastUpdated)}</span><small className="blocker-label">{timeLabel(student.lastUpdated)}</small></> : <span className="table-muted">—</span>}</td>
              <td><button type="button" className="row-open" aria-label={`Open ${student.fullName}`} onClick={(event) => { event.stopPropagation(); selectStudent(student); }}><ArrowRight size={15}/></button></td>
            </tr>)}</tbody>
          </table></div>}</div>
          <div className="table-footer"><span>Showing {students.length} of {total} records from MongoDB</span><div className="pagination"><button aria-label="Previous page" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}><ChevronLeft size={15}/></button><span>{page} <i>/</i> {totalPages}</span><button aria-label="Next page" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}><ChevronRight size={15}/></button></div></div>
         <p className="status-disclaimer"><ShieldCheck size={14}/> Student records load from MongoDB immediately. Select a target academic term only when you need term-specific schedule assignment status.</p></>
         </section>)}
      {section === 'Staff' && isDirectoryRole(user.role) && (user.role === 'ADMINISTRATOR' ? <StaffDirectory setToast={setToast}/> : <StaffList/>)}{section === 'Scheduling' && <ProcessedSchedule/>}{section === 'Library' && user.role === 'ADMINISTRATOR' && <AdminLibrary />}
      {section === 'Offerings' && user.role === 'ADMINISTRATOR' && <section className="directory-section"><CourseOfferings setToast={setToast} offeringRequest={offeringRequestContext} onOfferingRequestHandled={() => setOfferingRequestContext(null)}/></section>}{section === 'Advisors' && <section className="directory-section advisor-directory" aria-labelledby="advisor-title"><div className="section-heading"><div><h2 id="advisor-title">Advisor directory<span className="title-period">.</span></h2><p>Manage advising membership and review assignments.</p></div><div className="heading-actions"><button className="btn-primary" onClick={openAddAdvisor}><Plus size={16}/>Add advisor</button><button className="subtle-button advisor-remove-button" onClick={() => openRemoveAdvisor()}><X size={15}/>Remove advisor</button></div></div>
        <div className="advisor-panel"><div className="advisor-panel-head"><div><h3>Advising system members</h3><p>Removing a member requires their GUC email and retains previous student activity.</p></div><span className="member-count">{advisors.length} ACTIVE ADVISORS</span></div>{advisorLoading ? <div className="empty-state">Loading advisors…</div> : <div className="advisor-list">{advisors.map((advisor) => <article className="advisor-row" key={advisor.id}><div className="advisor-identity"><span className="advisor-avatar">{initials(advisor.fullName)}</span><span><b>{advisor.fullName}</b><small>{advisor.email}</small></span></div><div className="advisor-assigned"><span className="assigned-number">{advisor.assignedStudents.toString().padStart(2, '0')}</span><span>ASSIGNED<br/>STUDENTS</span></div><button className="remove-button advisor-remove-button" onClick={() => openRemoveAdvisor(advisor.email)}><X size={14}/>Remove</button></article>)}</div>}</div>
        <p className="status-disclaimer"><Mail size={14}/> Email delivery requires SMTP settings in the local server environment; the API reports whether each notice was sent.</p></section>}
      <footer className="portal-footer"><span>PROJECT-X <i>·</i> GERMAN UNIVERSITY IN CAIRO</span><span>Student journeys, thoughtfully managed.</span><button onClick={() => setToast('Help desk · Academic Services')}><CircleHelp size={14}/>Help desk</button></footer></div></main>}

    {['NORMAL_STUDENT', 'ADVISING_STUDENT'].includes(user.role) && section === 'Overview' && <StudentDashboard user={user} onNavigate={setSection}/>}
    {['NORMAL_STUDENT', 'ADVISING_STUDENT'].includes(user.role) && ['history', 'transcript', 'preferences', 'wallet', ...(user.role === 'ADVISING_STUDENT' ? ['recovery-planner', 'my-exit-exams', 'accepted-plans'] : [])].includes(section) && <main className="portal-content"><AdvisingDetails key={`${user.id}:${section}:${notificationTarget?.recordId || ''}`} self hideTabs activeTab={section} initialRecordId={notificationTarget?.recordId}/></main>}
    {user.role === 'ADVISING_STUDENT' && section === 'financial-history' && <main className="portal-content"><ExtraHoursFinancialHistory initialRequestId={notificationTarget?.recordId} onBack={() => setSection('history')}/></main>}
    {user.role === 'ADVISING_STUDENT' && section === 'My advisor' && <main className="portal-content self-service"><section className="directory-section"><h2>Your assigned advisor<span className="title-period">.</span></h2><p>This information is private to your signed-in account.</p><div className="advisor-self-card">{myAdvisor ? <><span className="advisor-avatar">{initials(myAdvisor.fullName)}</span><div><b>{myAdvisor.fullName}</b><a href={`mailto:${myAdvisor.email}`}>{myAdvisor.email}</a></div></> : <p>No advisor is currently assigned. Contact the Coordinator if this is incorrect.</p>}</div></section></main>}
    {['NORMAL_STUDENT', 'ADVISING_STUDENT'].includes(user.role) && section === 'Scheduling' && <ProcessedSchedule key={`${user.id}:${notificationTarget?.view || ''}:${notificationTarget?.recordId || ''}`} initialView={notificationTarget?.view} initialTermId={notificationTarget?.academicTermId} initialRecordId={notificationTarget?.recordId}/>}
    {['NORMAL_STUDENT', 'ADVISING_STUDENT'].includes(user.role) && section === 'rooms' && <EmptyRoomFinder />}
    {['NORMAL_STUDENT', 'ADVISING_STUDENT'].includes(user.role) && section === 'library' && <StudentLibrary />}
    {!isDirectoryRole(user.role) && !['ADVISING_STUDENT', 'ADVISOR', 'NORMAL_STUDENT'].includes(user.role) && <main className="portal-content self-service"><section className="directory-section"><div className="eyebrow">{roleLabel(user.role).toUpperCase()}</div><h2>This workspace is for student and advisor administration.</h2><p>Sign in with a Coordinator or Administrator account to open the directory.</p></section></main>}


    {selected && <main className="student-record-page"><article className="student-record" aria-labelledby="student-record-title">
      <div className="student-record-toolbar"><button type="button" className="back-button subtle-button dashboard-back-button" onClick={() => { setSelected(null); if (recordFromDashboard) setSection('Overview'); setRecordFromDashboard(false); }}><ArrowLeft size={17} />{recordFromDashboard ? 'Dashboard' : 'Student directory'}</button><div><div className="eyebrow">STUDENT SERVICES <span className="eyebrow-dot">·</span> RECORD</div><p>Student profile and current academic workflow</p></div></div>
      <header className="student-record-identity"><span className="student-record-avatar" aria-hidden="true">{initials(selected.fullName)}</span><div className="student-record-name"><div className="student-record-badges"><span className={`type-label ${String(selected.type).toLowerCase()}`}>{selected.type} student</span><span className={`account-label ${selected.accountStatus === 'ACTIVE' ? 'active' : 'inactive'}`}><i />{selected.accountStatus === 'ACTIVE' ? 'Active account' : 'Inactive account'}</span></div><h1 id="student-record-title">{selected.fullName}</h1><a href={`mailto:${selected.email}`}>{selected.email}</a></div><div className="student-record-id"><span>STUDENT ID</span><b>{selected.studentId}</b></div></header>
      <div className="student-record-layout"><div className="student-record-primary">
        <section className="record-section" aria-labelledby="student-academic-title"><div className="record-section-heading"><div><span className="eyebrow">ACADEMIC PROFILE</span><h2 id="student-academic-title">At a glance</h2></div><span className="record-section-index">01</span></div><dl className="student-facts"><div><dt>Faculty</dt><dd>{selected.faculty || '—'}</dd></div><div><dt>Major</dt><dd>{selected.major || '—'}</dd></div><div><dt>Current semester</dt><dd>{selected.semester ?? '—'}</dd></div><div><dt>Academic standing</dt><dd>{selected.standing || '—'}</dd></div><div><dt>GPA</dt><dd>{selected.gpa ?? '—'}<GpaConverterButton gpa={selected.gpa} studentName={selected.name || selected.fullName}/></dd></div><div><dt>Advising reason</dt><dd>{selected.type === 'Advising' ? selected.advisingReason || 'No reason on record' : 'Not applicable'}</dd></div></dl></section>
        {user.role === 'ADMINISTRATOR' && selected.type === 'Advising' && <section className="record-section" aria-labelledby="semester-standing-history-title"><SemesterStandingHistory studentId={selected.id} /></section>}
        <section className="record-section" aria-labelledby="student-workflow-title"><div className="record-section-heading"><div><span className="eyebrow">SCHEDULING WORKFLOW</span><h2 id="student-workflow-title">Current progress</h2></div><span className="record-section-index">02</span></div><div className="workflow-card record-workflow-card"><div className="workflow-card-head"><span className={`workflow-label ${workflowTone(liveFor(selected).workflowStatus)}`}><i />{liveFor(selected).workflowStatus}</span><span className="table-muted"><Clock3 size={14} />{dateLabel(liveFor(selected).lastUpdated)}</span></div><div className="workflow-detail"><span>Next step</span><b>{liveFor(selected).blockingStep || 'No action needed'}</b></div></div></section>
        {selected.type === 'Advising' && <section className="record-section record-advising-summary" aria-labelledby="student-summary-title"><div className="record-section-heading"><h2 id="student-summary-title">Schedule summary</h2><label className="record-term-select"><span>Term</span><select value={summaryTermId} onChange={(event) => setSummaryTermChoice(event.target.value)} disabled={!academicTerms.length}>{!academicTerms.length && <option value="">No academic terms</option>}{academicTerms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}</select><ChevronDown size={14}/></label></div><AdvisingSummaryCard studentId={selected.id} termId={summaryTermId} compactHeader onStatus={(status) => setDrawerLive(status ? { id: selected.id, ...status } : null)}/></section>}
      </div><aside className="student-record-sidebar">
        {selected.type === 'Advising' && <section className="record-section record-advisor-section" aria-labelledby="student-advisor-title"><h2 id="student-advisor-title">Assigned advisor</h2><div className="assignment-control record-assignment"><div className="assignment-current"><span className="advisor-avatar small">{selected.advisor ? initials(selected.advisor.fullName) : '?'}</span><span><b>{selected.advisor?.fullName || 'No advisor assigned'}</b>{selected.advisor?.email && <small>{selected.advisor.email}</small>}</span></div>{user.role === 'COORDINATOR' && <label className="assignment-select"><span className="sr-only">Assign or reassign advisor</span><select value={selected.advisorId || ''} onChange={(e) => setAssignment(e.target.value)} disabled={advisorLoading || Boolean(advisorError)}><option value="">{advisorLoading ? 'Loading advisors…' : advisorError ? 'Advisor list unavailable' : 'Unassigned'}</option>{advisors.map((advisor) => <option key={advisor.id} value={advisor.id}>{advisor.fullName}</option>)}</select><ChevronDown size={13} /></label>}{advisorError && user.role === 'COORDINATOR' && <button type="button" className="text-button" onClick={loadAdvisors}>Retry loading advisors</button>}{user.role === 'COORDINATOR' && <p>Reassignment is recorded and does not change schedules or requests.</p>}</div></section>}
        <section className="record-section" aria-labelledby="student-activity-title"><div className="record-section-heading"><div><span className="eyebrow">RECORD HISTORY</span><h2 id="student-activity-title">Recent activity</h2></div><span className="record-section-index">04</span></div>{detailLoading ? <p className="table-muted">Loading student history…</p> : <div className="timeline record-timeline">{history.length ? history.slice(0, 8).map((item) => <div className="timeline-item" key={item.id}><span className="timeline-dot current" /><span>{item.action.replaceAll('_', ' ').toLowerCase()} · {dateLabel(item.createdAt)} {timeLabel(item.createdAt)}</span></div>) : <p className="table-muted">No administration activity recorded yet.</p>}</div>}</section>
        <section className="record-actions">{['COORDINATOR', 'ADMINISTRATOR'].includes(user.role) && selected.type === 'Advising' && <button className="btn-primary" onClick={() => { setSection('Students'); setRecordStudentId(selected.id); setSelected(null); }}><GraduationCap size={16}/>Open academic record<ArrowRight size={15}/></button>}{user.role === 'ADMINISTRATOR' ? <button className={selected.accountStatus === 'ACTIVE' ? 'deactivate-action' : 'activate-action'} onClick={changeAccount}><span>{selected.accountStatus === 'ACTIVE' ? 'Deactivate account' : 'Activate account'}</span><ArrowRight size={15} /></button> : <p className="permission-note"><ShieldCheck size={14} />Only Administrators can change account access.</p>}</section>
      </aside></div>
    </article></main>}

    {advisorDialog && <WorkspacePage title="Add advisor" onBack={() => setAdvisorDialog(false)}><form className="modal"  aria-labelledby="add-advisor-title" onSubmit={submitAdvisor}><button type="button" className="modal-close" aria-label="Close" onClick={() => setAdvisorDialog(false)}><X size={17} /></button><div className="modal-icon"><UserRound size={18} /></div><div className="eyebrow">ADVISOR MANAGEMENT · FR-11</div><h2 id="add-advisor-title">Add an advisor</h2><p>Enter an existing advisor’s GUC email. Their database profile must already exist.</p><label className="field-label" htmlFor="advisor-email">GUC email address</label><div className="email-input"><Mail size={16} /><input id="advisor-email" type="email" placeholder="name@guc.edu.eg or name@student.guc.edu.eg" value={advisorEmail} onChange={(e) => setAdvisorEmail(e.target.value)} autoFocus required /><button type="button" aria-label="Clear advisor email" onClick={() => { setAdvisorEmail(''); setMatchedAdvisor(null); }}><X size={14} /></button></div>{lookupLoading && <div className="field-hint">Looking up GUC account…</div>}{matchedAdvisor && <div className="match-card"><span className="advisor-avatar small">{initials(matchedAdvisor.fullName)}</span><span><b>{matchedAdvisor.fullName}</b><small>{matchedAdvisor.email}</small></span><Check size={16} /></div>}{lookupError && <div className="field-hint">{lookupError}</div>}{matchedAdvisor?.advisingStatus === 'ACTIVE' && <div className="field-hint">This advisor is already an active member.</div>}<div className="modal-note"><ShieldCheck size={14} /><span>Membership changes do not delete the account or past activity.</span></div><button className="btn-primary modal-submit" disabled={!matchedAdvisor || matchedAdvisor.advisingStatus === 'ACTIVE' || lookupLoading} type="submit">Add to advising system <ArrowRight size={15} /></button></form></WorkspacePage>}
    {removeDialog && <WorkspacePage title="Remove advisor" onBack={() => setRemoveDialog(false)}><form className="modal confirm-modal"  aria-labelledby="remove-advisor-title" onSubmit={removeAdvisor}><button type="button" className="modal-close" aria-label="Close" onClick={() => setRemoveDialog(false)}><X size={17} /></button><div className="modal-icon warning"><X size={18} /></div><div className="eyebrow">ADVISOR MANAGEMENT · FR-12</div><h2 id="remove-advisor-title">Remove advisor by email</h2><p>Enter the advisor’s GUC email to remove them from the active advising roster. Their account, student references, and prior actions remain.</p><label className="field-label" htmlFor="remove-advisor-email">GUC email address</label><div className="email-input"><Mail size={16} /><input id="remove-advisor-email" type="email" placeholder="name@guc.edu.eg or name@student.guc.edu.eg" value={removeEmail} onChange={(e) => { setRemoveEmail(e.target.value); setRemoveError(''); }} autoFocus required /><button type="button" aria-label="Clear advisor email" onClick={() => { setRemoveEmail(''); setRemoveError(''); }}><X size={14} /></button></div>{removeError && <div className="field-hint">{removeError}</div>}<div className="modal-note"><Mail size={14} /><span>The API will report whether the removal email was sent.</span></div><div className="modal-buttons"><button type="button" className="subtle-button" onClick={() => setRemoveDialog(false)}>Keep advisor</button><button className="danger-button" type="submit">Remove advisor</button></div></form></WorkspacePage>}
    {paymentReturn && <ExtraHoursPaymentReturn onClose={() => { setPaymentReturn(false); setSection('Scheduling'); }}/>}
    {toast && <div className="toast" role="status"><Check size={16} /><span>{toast}</span><button aria-label="Dismiss notification" onClick={() => setToast('')}><X size={15} /></button></div>}
  </div>;
}

export default App;
