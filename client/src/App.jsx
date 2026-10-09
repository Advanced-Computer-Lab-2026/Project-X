import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowDownUp, ArrowLeft, ArrowRight, Bell, BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, Command, GraduationCap, LayoutGrid, Mail, Moon, MoreHorizontal, Plus, Search, ShieldCheck, SlidersHorizontal, Sun, UserRound, Users, X } from 'lucide-react';
import { getAcademicTerms, request } from './api.js';
import { readTargetAcademicTermId, saveTargetAcademicTermId } from './academicTermSelection.js';
import AdvisingStudents from './advising/AdvisingStudents.jsx';
import CourseOfferings from './offerings/CourseOfferings.jsx';
import AdvisingDetails from './advising/AdvisingDetails.jsx';
const initials = (name = '') => name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';
const dateLabel = (value) => value ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(value)) : '—';
const timeLabel = (value) => value ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : '';
const roleLabel = (role) => ({ ADMINISTRATOR: 'Administrator', COORDINATOR: 'Coordinator', ADVISOR: 'Advisor', ADVISING_STUDENT: 'Advising Student', NORMAL_STUDENT: 'Normal Student' })[role] || role;
const workflowTone = (status) => status === 'Processed' || status === 'Schedule Assigned' ? 'green' : status === 'Not Started' ? 'gray' : 'gold';
const isDirectoryRole = (role) => ['COORDINATOR', 'ADMINISTRATOR'].includes(role);

function BrandMark() { return <div className="brand-mark" aria-label="GUC, Germany flag colors"><span>G</span><i className="flag black"/><i className="flag red"/><i className="flag gold"/></div>; }

function LoginScreen({ onLogin }) {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const submit = async (event) => { event.preventDefault(); setBusy(true); setError(''); try { await onLogin(email, password); } catch (e) { setError(`${e.message} ${e.hint}`.trim()); } finally { setBusy(false); } };
  return <main className="login-screen"><div className="login-art"><div className="hero-orbit orbit-one"/><div className="hero-orbit orbit-two"/><div className="hero-facet"/><div className="login-art-copy"><span>GERMAN UNIVERSITY IN CAIRO</span><h1>Make room for<br/><em>every student.</em></h1><p>A considered workspace for the people guiding each student’s next step.</p></div><div className="login-art-footer">PROJECT-X <i>·</i> CAMPUS REGISTRY</div></div><form className="login-card" onSubmit={submit}><a className="brand login-brand" href="#home"><BrandMark/><span className="brand-copy"><strong>PROJECT-X</strong><small>STUDENT &amp; ADVISOR SERVICES</small></span></a><div className="eyebrow">WELCOME BACK</div><h2>Sign in to continue<span className="title-period">.</span></h2><p>Use the GUC account already assigned to you.</p><label className="field-label" htmlFor="login-email">GUC email</label><input id="login-email" className="login-field" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@guc.edu.eg"/><label className="field-label" htmlFor="login-password">Password</label><input id="login-password" className="login-field" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password"/>{error && <div className="form-error" role="alert">{error}</div>}<button className="btn-primary login-submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={16}/></button><div className="login-note"><ShieldCheck size={15}/>Only active GUC accounts can sign in. There is no self-registration.</div></form></main>;
}

function App() {
  return <ProtectedRoute><AuthenticatedWorkspace/></ProtectedRoute>;
}

function AuthenticatedWorkspace() {
  const { user } = useAuth();
  
  // Staff Portal
  if (['ADMINISTRATOR', 'COORDINATOR', 'ADVISOR'].includes(user.role)) {
      return <RegistryApp key={user.id} user={user}/>;
  }
  
  // Student Portal
  if (user.role === 'ADVISING_STUDENT') {
      return <StudentApp key={user.id} user={user}/>;
  }

  return <SignedInPage/>;
}

function StudentApp({ user }) {
  const [dark, setDark] = useState(() => localStorage.getItem('projectx-theme') === 'dark');
  const [scrolled, setScrolled] = useState(0);
  const [activeTab, setActiveTab] = useState('overview'); // <-- Tab state lifted to App

  useEffect(() => { 
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'; 
      localStorage.setItem('projectx-theme', dark ? 'dark' : 'light'); 
  }, [dark]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className={`app ${dark ? 'dark' : ''}`}>
      <header className="topbar">
        <a className="brand" href="#home" aria-label="Project-X campus registry home">
            <BrandMark/>
            <span className="brand-copy"><strong>PROJECT-X</strong><small>GERMAN UNIVERSITY IN CAIRO</small></span>
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          {/* Tabs moved to the top bar using native visual consistency */}
          <button className={activeTab === 'overview' ? 'nav-item current' : 'nav-item'} onClick={() => setActiveTab('overview')}><LayoutGrid size={16}/>Overview</button>
          <button className={activeTab === 'history' ? 'nav-item current' : 'nav-item'} onClick={() => setActiveTab('history')}><BookOpen size={16}/>History</button>
          <button className={activeTab === 'transcript' ? 'nav-item current' : 'nav-item'} onClick={() => setActiveTab('transcript')}><GraduationCap size={16}/>Transcript</button>
          <button className={activeTab === 'preferences' ? 'nav-item current' : 'nav-item'} onClick={() => setActiveTab('preferences')}><SlidersHorizontal size={16}/>Preferences</button>
        </nav>
        <div className="header-actions">
          <span className="term-chip"><span className="online-dot"/>Winter 2026</span>
          <button className="icon-button" aria-label="Toggle dark mode" onClick={() => setDark(!dark)}>
              {dark ? <Sun size={17}/> : <Moon size={17}/>}
          </button>
          <button className="icon-button" aria-label="Notifications">
              <Bell size={17}/><i className="notification-dot"/>
          </button>
          <div className="user-menu">
              <span className="user-avatar">{initials(user.fullName)}</span>
              <span className="user-name">{user.fullName}</span>
              <ChevronDown size={14}/>
          </div>
        </div>
      </header>

      <main id="home">
        <section className={`hero ${scrolled > 180 ? 'hero-scrolled' : ''}`} style={{'--parallax':`${Math.min(scrolled*.16,70)}px`}}>
          <div className="hero-grain"/><div className="hero-orbit orbit-one"/><div className="hero-orbit orbit-two"/><div className="hero-facet"/>
          <div className="hero-inner">
            <div className="breadcrumb"><span>STUDENT SERVICES</span><i>/</i><span>MY RECORD</span></div>
            <div className="hero-copy">
              <div className="hero-kicker"><span className="kicker-line"/>A campus in motion · Fall 2026</div>
              <h1>Your university.<br/><em>Your next step.</em></h1>
              <p>Review your academic history, transcript, and manage your scheduling preferences.</p>
            </div>
          </div>
          <div className="hero-bottom"><span>STUDENT PORTAL</span><span>31° 26′ N · 30° 01′ E</span></div>
        </section>

        <div className="portal-content" style={{ marginTop: '30px' }}>
          {/* Pass the activeTab down, and tell the component to hide its internal pill tabs */}
          <AdvisingDetails studentId={user.id} onBack={null} activeTab={activeTab} hideInternalTabs={true} />
        </div>
      </main>
    </div>
  );
}

function RegistryApp({ user }) {
  const [students, setStudents] = useState(() => {
    try { return JSON.parse(localStorage.getItem('projectx-students')) || seedStudents; } catch { return seedStudents; }
  });
  const [advisors, setAdvisors] = useState(() => {
    try { return JSON.parse(localStorage.getItem('projectx-advisors')) || seedAdvisors; } catch { return seedAdvisors; }
  });
  const [academicTerms, setAcademicTerms] = useState([]);
  const [courses, setCourses] = useState([]);
  const [dark, setDark] = useState(() => localStorage.getItem('projectx-theme') === 'dark');
  const [section, setSection] = useState('Students'), [studentView, setStudentView] = useState('directory'), [students, setStudents] = useState([]), [facets, setFacets] = useState({ types: [], advisors: [], majors: [], semesters: [], standings: [], workflowStatuses: [], blockingSteps: [], accountStatuses: [] });
  const [advisors, setAdvisors] = useState([]), [myAdvisor, setMyAdvisor] = useState(null), [query, setQuery] = useState('');
  const [advisorError, setAdvisorError] = useState(''), [filtersExpanded, setFiltersExpanded] = useState(false), [extraFiltersExpanded, setExtraFiltersExpanded] = useState(false);
  const dialogReturnFocus = useRef(null);
  const [filters, setFilters] = useState({ type: '', advisorId: '', major: '', semester: '', standing: '', workflowStatus: '', blockingStep: '', accountStatus: '' });
  const [page, setPage] = useState(1), [total, setTotal] = useState(0), pageSize = 25;
  const [loading, setLoading] = useState(false), [detailLoading, setDetailLoading] = useState(false), [advisorLoading, setAdvisorLoading] = useState(false), [error, setError] = useState('');
  const [selected, setSelected] = useState(null), [history, setHistory] = useState([]), [advisorDialog, setAdvisorDialog] = useState(false), [advisorEmail, setAdvisorEmail] = useState(''), [matchedAdvisor, setMatchedAdvisor] = useState(null), [lookupError, setLookupError] = useState(''), [lookupLoading, setLookupLoading] = useState(false), [removeDialog, setRemoveDialog] = useState(false), [removeEmail, setRemoveEmail] = useState(''), [removeError, setRemoveError] = useState(''), [toast, setToast] = useState('');
  const [scrolled, setScrolled] = useState(0), [cursor, setCursor] = useState({ x: -40, y: -40, visible: false, active: false }), [pulseOpen, setPulseOpen] = useState(false);

  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; localStorage.setItem('projectx-theme', dark ? 'dark' : 'light'); }, [dark]);
  useEffect(() => { const onScroll = () => setScrolled(window.scrollY); const onMove = (e) => setCursor({ x: e.clientX, y: e.clientY, visible: true, active: Boolean(e.target.closest('button,a,input,select,[role="button"]')) }); window.addEventListener('scroll', onScroll, { passive: true }); window.addEventListener('pointermove', onMove, { passive: true }); return () => { window.removeEventListener('scroll', onScroll); window.removeEventListener('pointermove', onMove); }; }, []);
  useEffect(() => { if (!toast) return undefined; const timer = setTimeout(() => setToast(''), 4500); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => { request('/auth/me').then((data) => { setUser(data.user); if (data.user.role === 'ADVISOR') { setSection('Students'); setStudentView('advising'); } }).catch(() => setUser(null)).finally(() => setAuthLoading(false)); }, []);

  useEffect(() => {
    if (!user || !isDirectoryRole(user.role)) return undefined;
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
    if (!targetTermId) { setStudents([]); setTotal(0); setError(''); return; }
    setLoading(true); setError('');
    try { const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), academicTermId: targetTermId }); if (query.trim()) params.set('q', query.trim()); Object.entries(filters).forEach(([key, value]) => { if (value) params.set(key, value); }); const data = await request(`/admin/students?${params}`); setStudents(data.students); setFacets(data.facets); setTotal(data.total); }
    catch (e) { setError(`${e.message} ${e.hint}`.trim()); setStudents([]); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (!user || !isDirectoryRole(user.role) || !targetTermId) return undefined; const timer = setTimeout(loadStudents, query ? 250 : 0); return () => clearTimeout(timer); }, [user?.id, user?.role, query, filters, page, targetTermId]);
  const loadAdvisors = async () => { setAdvisorLoading(true); setAdvisorError(''); try { const data = await request('/coordinator/advisors'); setAdvisors(data.advisors); } catch (e) { const message = `${e.message} ${e.hint}`.trim(); setAdvisorError(message); setToast(message); } finally { setAdvisorLoading(false); } };
  useEffect(() => { if (user?.role === 'COORDINATOR' && section === 'Advisors') loadAdvisors(); }, [user?.id, user?.role, section]);
  useEffect(() => { if (user?.role === 'ADVISING_STUDENT') request('/students/me/advisor').then((data) => setMyAdvisor(data.advisor)).catch((e) => setToast(`${e.message} ${e.hint}`.trim())); }, [user?.id, user?.role]);
  useEffect(() => {
    if (!advisorDialog || !advisorEmail.trim()) { setMatchedAdvisor(null); setLookupError(''); return undefined; }
    let cancelled = false; const timer = setTimeout(async () => { setLookupLoading(true); setLookupError(''); try { const data = await request(`/coordinator/advisors/lookup?email=${encodeURIComponent(advisorEmail.trim())}`); if (!cancelled) setMatchedAdvisor(data.advisor); } catch (e) { if (!cancelled) { setMatchedAdvisor(null); setLookupError(e.message); } } finally { if (!cancelled) setLookupLoading(false); } }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [advisorDialog, advisorEmail]);

  const activeCount = useMemo(() => students.filter((s) => s.accountStatus === 'ACTIVE').length, [students]);
  const advisingCount = useMemo(() => students.filter((s) => s.type === 'Advising').length, [students]);
  const openWorkflows = useMemo(() => students.filter((s) => s.type === 'Advising' && !['Processed', 'Not Started'].includes(s.workflowStatus)).length, [students]);
  const setFilter = (key, value) => { setPage(1); setFilters((current) => ({ ...current, [key]: value })); };
  const selectTargetTerm = (nextId) => { const resolvedId = saveTargetAcademicTermId(academicTerms, nextId); setTargetTermId(resolvedId); setPage(1); setSelected(null); };
  const clearFilters = () => { setQuery(''); setPage(1); setFilters({ type: '', advisorId: '', major: '', semester: '', standing: '', workflowStatus: '', blockingStep: '', accountStatus: '' }); };
  const signIn = async (email, password) => { const data = await request('/auth/login', { method: 'POST', body: { email, password } }); localStorage.setItem('token', data.token); setUser(data.user); setSection(data.user.role === 'ADVISING_STUDENT' ? 'My advisor' : 'Students'); setStudentView(data.user.role === 'ADVISOR' ? 'advising' : 'directory'); };
  const signOut = async () => { try { localStorage.removeItem('token'); } finally { setUser(null); setStudents([]); setAdvisors([]); setSelected(null); } };
  const selectStudent = async (student) => { dialogReturnFocus.current = document.activeElement; setSelected(student); setHistory([]); setDetailLoading(true); if (user.role === 'COORDINATOR') void loadAdvisors(); try { const data = await request(`/admin/students/${encodeURIComponent(student.id)}?academicTermId=${encodeURIComponent(targetTermId)}`); setSelected(data.student); setHistory(data.history); } catch (e) { setToast(`${e.message} ${e.hint}`.trim()); } finally { setDetailLoading(false); } };
  const changeAccount = async () => { if (!selected) return; const accountStatus = selected.accountStatus === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'; try { await request(`/admin/students/${encodeURIComponent(selected.id)}/account-status`, { method: 'PATCH', body: { accountStatus } }); setToast(`Account ${accountStatus === 'ACTIVE' ? 'activated' : 'deactivated'}. Academic and scheduling history was retained.`); await loadStudents(); await selectStudent({ ...selected, accountStatus, active: accountStatus === 'ACTIVE' }); } catch (e) { setToast(`${e.message} ${e.hint}`.trim()); } };
  const setAssignment = async (advisorId) => { if (!selected) return; try { const data = await request(`/coordinator/advisors/students/${encodeURIComponent(selected.id)}/advisor`, { method: 'PATCH', body: { advisorId: advisorId || null } }); setToast(data.unchanged ? 'That advisor is already assigned.' : 'Advisor assignment saved; schedule and request records were not altered.'); await Promise.all([loadStudents(), loadAdvisors()]); await selectStudent({ ...selected, advisor: data.advisor, advisorId: data.advisor?.id || '' }); } catch (e) { setToast(`${e.message} ${e.hint}`.trim()); } };
  const submitAdvisor = async (event) => { event.preventDefault(); if (!matchedAdvisor || matchedAdvisor.advisingStatus === 'ACTIVE') return; try { const data = await request('/coordinator/advisors', { method: 'POST', body: { email: advisorEmail.trim() } }); setAdvisorDialog(false); setAdvisorEmail(''); setMatchedAdvisor(null); await loadAdvisors(); setToast(data.notification?.sent ? 'Advisor added and notified by email.' : `Advisor added. ${data.notification?.message || 'Email notification needs SMTP configuration.'}`); } catch (e) { setLookupError(`${e.message} ${e.hint}`.trim()); } };
  const openAddAdvisor = () => { dialogReturnFocus.current = document.activeElement; setAdvisorDialog(true); setAdvisorEmail(''); setMatchedAdvisor(null); };
  const openRemoveAdvisor = (email = '') => { dialogReturnFocus.current = document.activeElement; setRemoveDialog(true); setRemoveEmail(email); setRemoveError(''); };
  useEffect(() => {
    const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
    if (!dialog) { if (dialogReturnFocus.current?.isConnected) dialogReturnFocus.current.focus(); dialogReturnFocus.current = null; return undefined; }
    const focusable = [...dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')];
    const initialFocus = dialog.querySelector('[autofocus]') || focusable[0];
    initialFocus?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); if (removeDialog) setRemoveDialog(false); else if (advisorDialog) setAdvisorDialog(false); else setSelected(null); return; }
      if (event.key !== 'Tab' || focusable.length === 0) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [selected, advisorDialog, removeDialog]);
  const removeAdvisor = async (event) => { event.preventDefault(); const email = removeEmail.trim().toLowerCase(); if (!email) { setRemoveError('Enter the advisor’s GUC email.'); return; } try { const data = await request(`/coordinator/advisors?email=${encodeURIComponent(email)}`, { method: 'DELETE' }); setRemoveDialog(false); setRemoveEmail(''); setRemoveError(''); await loadAdvisors(); setToast(data.notification?.sent ? 'Advisor removed and notified by email. Past activity remains.' : `Advisor removed. ${data.notification?.message || 'Email notification needs SMTP configuration.'}`); } catch (e) { setRemoveError(`${e.message} ${e.hint}`.trim()); } };
  if (authLoading) return <main className="auth-loading"><BrandMark/><p>Checking your GUC session…</p></main>;
  if (!user) return <LoginScreen onLogin={signIn}/>;
  const filtersConfig = [
    ['type', 'All types', facets.types || []], ['advisorId', 'All advisors', facets.advisors || [], 'advisor'],
    ['major', 'All majors', facets.majors || []], ['semester', 'All semesters', facets.semesters || []],
    ['workflowStatus', 'All statuses', facets.workflowStatuses || []], ['accountStatus', 'All accounts', facets.accountStatuses || []],
    ['standing', 'All standings', facets.standings || []], ['blockingStep', 'All steps', facets.blockingSteps || []],
  ];
  const drawFilter = ([key, label, options, kind]) => <label className="filter-select-wrap" key={key}><span className="sr-only">Filter by {key}</span><select className="filter-select" value={filters[key]} onChange={(e) => setFilter(key, e.target.value)}><option value="">{label}</option>{options.map((option) => kind === 'advisor' ? <option key={option.id} value={option.id}>{option.fullName}</option> : <option key={String(option)} value={option}>{key === 'accountStatus' ? (option === 'ACTIVE' ? 'Active' : 'Inactive') : option}</option>)}</select><ChevronDown size={12}/></label>;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return <div className={`app ${dark ? 'dark' : ''}`}>
    <div className={`cursor-glow ${cursor.visible ? 'visible' : ''} ${cursor.active ? 'active' : ''}`} style={{ transform: `translate3d(${cursor.x}px,${cursor.y}px,0)` }} aria-hidden="true"><span/></div>
    <header className="topbar"><a className="brand" href="#home" aria-label="Project-X home"><BrandMark/><span className="brand-copy"><strong>PROJECT-X</strong><small>GERMAN UNIVERSITY IN CAIRO</small></span></a>
      <nav className="main-nav" aria-label="Main navigation">{(isDirectoryRole(user.role) || user.role === 'ADVISOR') && <button className={section === 'Students' ? 'nav-item current' : 'nav-item'} onClick={() => { setSection('Students'); setStudentView(user.role === 'ADVISOR' ? 'advising' : 'directory'); setSelected(null); }}><Users size={16}/>Students</button>}{['COORDINATOR','ADMINISTRATOR'].includes(user.role) && <button className={section === 'Offerings' ? 'nav-item current' : 'nav-item'} onClick={() => { setSection('Offerings'); setSelected(null); }}><BookOpen size={16}/>Offerings</button>}{user.role === 'COORDINATOR' && <button className={section === 'Advisors' ? 'nav-item current' : 'nav-item'} onClick={() => { setSection('Advisors'); setSelected(null); }}><UserRound size={16}/>Advisors</button>}{user.role === 'ADVISING_STUDENT' && <button className="nav-item current"><UserRound size={16}/>My advisor</button>}</nav>
      <div className="header-actions"><span className="term-chip"><span className="online-dot"/>Live database</span><button className="icon-button" aria-label="Toggle dark mode" onClick={() => setDark(!dark)}>{dark ? <Sun size={17}/> : <Moon size={17}/>}</button><div className="user-menu"><span className="user-avatar">{initials(user.fullName)}</span><span className="user-name">{user.fullName}</span><span className="user-role-label">{roleLabel(user.role)}</span></div><button className="subtle-button signout-button" onClick={signOut}>Sign out</button></div>
    </header>

    {(isDirectoryRole(user.role) || user.role === 'ADVISOR') && <main id="home"><section className={`hero ${scrolled > 180 ? 'hero-scrolled' : ''}`} style={{ '--parallax': `${Math.min(scrolled * .16, 70)}px` }}><div className="hero-grain"/><div className="hero-orbit orbit-one"/><div className="hero-orbit orbit-two"/><div className="hero-facet"/>
      <div className="hero-inner"><div className="breadcrumb"><span>ACADEMIC SERVICES</span><i>/</i><span>{section.toUpperCase()}</span></div><div className="hero-copy"><div className="hero-kicker"><span className="kicker-line"/>A campus in motion · Fall 2026</div><h1>{section === 'Students' ? <>Make room for<br/><em>every student.</em></> : <>People who help<br/><em>students thrive.</em></>}</h1><p>A thoughtful workspace for the people guiding every student’s next step.</p><div className="hero-meta"><span><Users size={14}/>{total} students in view</span><span className="meta-divider"/><span><Activity size={14}/>{openWorkflows} advising workflows active</span></div></div><button className="hero-seal" onClick={() => setPulseOpen(!pulseOpen)} aria-label="Open campus pulse detail"><span className="seal-ring"><span className="seal-guc">GUC</span><span className="seal-text">LEARN · LEAD · CREATE</span><GraduationCap size={21}/></span><span className="seal-tip">{pulseOpen ? 'Live student records' : 'CAMPUS PULSE · 01'}</span></button></div><div className="hero-bottom"><span>REGISTRAR’S OFFICE</span><span>31° 26′ N · 30° 01′ E</span></div></section>
      <div className="portal-content"><section className="overview-strip" aria-label="Student directory summary"><div className="overview-label"><span className="section-index">01</span><span>THE REGISTRY<br/><b>At a glance</b></span></div><div className="stat"><span className="stat-value">{total.toString().padStart(2, '0')}</span><span className="stat-label">STUDENT RECORDS</span></div><div className="stat"><span className="stat-value">{activeCount.toString().padStart(2, '0')}</span><span className="stat-label">ACTIVE ON THIS PAGE</span></div><div className="stat"><span className="stat-value">{advisingCount.toString().padStart(2, '0')}</span><span className="stat-label">ADVISING ON THIS PAGE</span></div><div className="strip-note">One record.<br/><em>A complete picture.</em></div></section>

      {section === 'Students' && (studentView === 'advising' ? <section className="directory-section advising-module-section"><AdvisingStudents onBack={isDirectoryRole(user.role) ? () => setStudentView('directory') : undefined}/></section> : <section className="directory-section" aria-labelledby="directory-title"><div className="section-heading"><div><div className="eyebrow">STUDENT SERVICES <span className="eyebrow-dot">·</span> FR-6—10</div><h2 id="directory-title">Student directory<span className="title-period">.</span></h2><p>Search live student records, review workflow progress, and open a student’s file.</p></div><div className="heading-actions"><label className="filter-select-wrap"><span className="sr-only">Target academic term</span><select className="filter-select" aria-label="Target academic term" value={targetTermId} onChange={(event) => selectTargetTerm(event.target.value)} disabled={termsLoading || Boolean(termsError)}><option value="">Select target term</option>{academicTerms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}</select><ChevronDown size={12}/></label><span className="role-picker"><ShieldCheck size={14}/><span>{roleLabel(user.role)}</span></span>{isDirectoryRole(user.role) && <button className="subtle-button" onClick={() => setStudentView('advising')}><GraduationCap size={15}/>Advising workflows</button>}</div></div>
        {termsError && <div className="api-error" role="alert"><b>Could not load academic terms.</b><span>{termsError}</span><button className="text-button" onClick={() => getAcademicTerms().then((terms) => { setAcademicTerms(terms); setTargetTermId(readTargetAcademicTermId(terms)); setTermsError(''); }).catch((failure) => setTermsError(`${failure.message} ${failure.hint || ''}`.trim()))}>Retry</button></div>}
        {!termsLoading && !termsError && academicTerms.length === 0 && <div className="directory-panel"><div className="empty-state"><b>No academic terms are available.</b><span>Create an academic term before viewing term-specific schedule assignments.</span></div></div>}
        {!termsLoading && !termsError && academicTerms.length > 0 && !targetTermId && <div className="directory-panel"><div className="empty-state"><b>Select a target academic term.</b><span>Student schedule status is checked against the term you select. No term is chosen automatically.</span></div></div>}
        {targetTermId && <>
        <div className="directory-panel"><div className="directory-toolbar"><label className="search-input"><Search size={16}/><input value={query} onChange={(e) => { setPage(1); setQuery(e.target.value); }} placeholder="Search name, student ID, or GUC email" aria-label="Search students"/><kbd><Command size={11}/> K</kbd></label><div className="toolbar-side"><span className="results-count">{total} <span>results</span></span><button className="filter-toggle" aria-expanded={filtersExpanded} aria-controls="filters" onClick={() => setFiltersExpanded((expanded) => !expanded)}><SlidersHorizontal size={15}/>Filters <ChevronDown size={13}/></button></div></div>
          <div className={`filterbar ${filtersExpanded ? 'expanded' : ''}`} id="filters"><div className="filterbar-label">REFINE BY</div>{filtersConfig.slice(0, 5).map(drawFilter)}<button className="more-filters" aria-expanded={extraFiltersExpanded} aria-controls="extra-filters" onClick={() => setExtraFiltersExpanded((expanded) => !expanded)}>More <MoreHorizontal size={15}/></button><button className="clear-filters" onClick={clearFilters}>Clear</button></div><div id="extra-filters" className={`extra-filters ${extraFiltersExpanded ? 'visible' : ''}`}>{filtersConfig.slice(5).map(drawFilter)}</div>
          {error && <div className="api-error" role="alert"><b>Could not load students.</b><span>{error}</span><button className="text-button" onClick={loadStudents}>Retry</button></div>}
          <div className="student-table-wrap"><table className="student-table"><thead><tr><th>STUDENT</th><th>STUDENT ID</th><th>TYPE</th><th>MAJOR · SEM.</th><th>ASSIGNED ADVISOR</th><th>WORKFLOW STATUS</th><th>ACCOUNT</th><th>LAST UPDATE</th><th><span className="sr-only">Open student</span></th></tr></thead><tbody>{students.map((student) => <tr key={student.id} onClick={() => selectStudent(student)} tabIndex="0" onKeyDown={(e) => e.key === 'Enter' && selectStudent(student)} className={selected?.id === student.id ? 'row-selected' : ''}><td><div className="person-cell"><span className={`student-avatar avatar-${String(student.major || '').toLowerCase()}`}>{initials(student.fullName)}</span><span><b>{student.fullName}</b><small>{student.email}</small></span></div></td><td>{student.studentId}</td><td><span className={`type-label ${String(student.type).toLowerCase()}`}>{student.type}</span></td><td>{student.major} <span className="table-muted">·</span> {student.semester}</td><td>{student.advisor?.fullName || <span className="table-muted">Unassigned</span>}</td><td><span className={`workflow-label ${workflowTone(student.workflowStatus)}`}><i/>{student.workflowStatus}</span>{student.blockingStep && <small className="blocker-label">{student.blockingStep}</small>}</td><td><span className={`account-label ${student.accountStatus === 'ACTIVE' ? 'active' : 'inactive'}`}><i/>{student.accountStatus === 'ACTIVE' ? 'Active' : 'Inactive'}</span></td><td><span className="date-label">{dateLabel(student.lastUpdated)}</span><small className="blocker-label">{timeLabel(student.lastUpdated)}</small></td><td><button className="row-open" aria-label={`Open ${student.fullName}`} onClick={(e) => { e.stopPropagation(); selectStudent(student); }}><ArrowRight size={15}/></button></td></tr>)}</tbody></table>
          {loading && <div className="empty-state"><Activity size={22}/><b>Loading live records…</b><span>Reading student data from MongoDB.</span></div>}{!loading && !error && students.length === 0 && <div className="empty-state"><Search size={22}/><b>No students match these filters</b><span>Try another search or clear the filters.</span><button className="text-button" onClick={clearFilters}>Clear filters</button></div>}</div>
          <div className="table-footer"><span>Showing {students.length} of {total} records from MongoDB</span><div className="pagination"><button aria-label="Previous page" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}><ChevronLeft size={15}/></button><span>{page} <i>/</i> {totalPages}</span><button aria-label="Next page" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}><ChevronRight size={15}/></button></div></div>
         </div><p className="status-disclaimer"><ShieldCheck size={14}/> Schedule assignment status is read for the selected academic term; the scheduling module owns workflow transitions.</p></>}
         </section>)}
      {section === 'Offerings' && <section className="directory-section"><CourseOfferings/></section>}{section === 'Advisors' && <section className="directory-section" aria-labelledby="advisor-title"><div className="section-heading"><div><div className="eyebrow">PEOPLE &amp; ADVISING <span className="eyebrow-dot">·</span> FR-11—14</div><h2 id="advisor-title">Advisor directory<span className="title-period">.</span></h2><p>Manage advising membership and review assignments.</p></div><div className="heading-actions"><button className="btn-primary" onClick={openAddAdvisor}><Plus size={16}/>Add advisor</button><button className="subtle-button" onClick={() => openRemoveAdvisor()}><X size={15}/>Remove advisor</button></div></div>
        <div className="advisor-panel"><div className="advisor-panel-head"><div><h3>Advising system members</h3><p>Removing a member requires their GUC email and retains previous student activity.</p></div><span className="member-count">{advisors.length} ACTIVE ADVISORS</span></div>{advisorLoading ? <div className="empty-state">Loading advisors…</div> : <div className="advisor-list">{advisors.map((advisor) => <article className="advisor-row" key={advisor.id}><div className="advisor-identity"><span className="advisor-avatar">{initials(advisor.fullName)}</span><span><b>{advisor.fullName}</b><small>{advisor.email}</small></span></div><div className="advisor-assigned"><span className="assigned-number">{advisor.assignedStudents.toString().padStart(2, '0')}</span><span>ASSIGNED<br/>STUDENTS</span></div><button className="remove-button" onClick={() => openRemoveAdvisor(advisor.email)}><X size={14}/>Remove</button></article>)}</div>}</div>
        <p className="status-disclaimer"><Mail size={14}/> Email delivery requires SMTP settings in the local server environment; the API reports whether each notice was sent.</p></section>}
      <footer className="portal-footer"><span>PROJECT-X <i>·</i> GERMAN UNIVERSITY IN CAIRO</span><span>Student journeys, thoughtfully managed.</span><button onClick={() => setToast('Help desk · Academic Services')}><CircleHelp size={14}/>Help desk</button></footer></div></main>}

    {user.role === 'ADVISING_STUDENT' && <main className="portal-content self-service"><section className="directory-section"><div className="eyebrow">ADVISING STUDENT · FR-15</div><h2>Your assigned advisor<span className="title-period">.</span></h2><p>This information is private to your signed-in account.</p><div className="advisor-self-card">{myAdvisor ? <><span className="advisor-avatar">{initials(myAdvisor.fullName)}</span><div><b>{myAdvisor.fullName}</b><a href={`mailto:${myAdvisor.email}`}>{myAdvisor.email}</a></div></> : <p>No advisor is currently assigned. Contact the Coordinator if this is incorrect.</p>}</div></section></main>}
    {!isDirectoryRole(user.role) && user.role !== 'ADVISING_STUDENT' && user.role !== 'ADVISOR' && <main className="portal-content self-service"><section className="directory-section"><div className="eyebrow">{roleLabel(user.role).toUpperCase()}</div><h2>This workspace is for student and advisor administration.</h2><p>Sign in with a Coordinator or Administrator account to open the directory.</p></section></main>}

    {selected && <div className="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setSelected(null)}><aside className="student-drawer" role="dialog" aria-modal="true" aria-labelledby="student-drawer-title">
      <div className="drawer-top"><button className="back-button" onClick={() => setSelected(null)}><ArrowLeft size={15}/>Directory</button><button className="icon-button" aria-label="Close student record" onClick={() => setSelected(null)}><X size={17}/></button></div>
      <div className="drawer-profile"><div className="profile-cover"><span className="profile-coordinate">GUC · STUDENT FILE</span><div className="profile-watermark">{selected.major}</div></div><div className="profile-main"><span className="profile-avatar">{initials(selected.fullName)}</span><div className="profile-heading"><div className="eyebrow">{String(selected.type).toUpperCase()} STUDENT</div><h2 id="student-drawer-title">{selected.fullName}</h2><a href={`mailto:${selected.email}`}>{selected.email}</a></div></div><div className="profile-id-row"><span>STUDENT ID <b>{selected.studentId}</b></span><span className={`account-label ${selected.accountStatus === 'ACTIVE' ? 'active' : 'inactive'}`}><i/>{selected.accountStatus === 'ACTIVE' ? 'Active account' : 'Inactive account'}</span></div></div>
      <div className="drawer-body"><div className="drawer-section-title">ACADEMIC PROFILE <span>01</span></div><div className="detail-grid"><div><small>FACULTY</small><b>{selected.faculty || '—'}</b></div><div><small>MAJOR</small><b>{selected.major || '—'}</b></div><div><small>CURRENT SEMESTER</small><b>{selected.semester ?? '—'}</b></div><div><small>ACADEMIC STANDING</small><b>{selected.standing || '—'}</b></div><div><small>GPA</small><b>{selected.gpa ?? '—'}</b></div><div><small>ADVISING REASON</small><b>{selected.advisingReason || '—'}</b></div></div>
        <div className="drawer-section-title spaced">SCHEDULING WORKFLOW <span>02</span></div><div className="workflow-card"><div className="workflow-card-head"><span className={`workflow-label ${workflowTone(selected.workflowStatus)}`}><i/>{selected.workflowStatus}</span><span className="table-muted"><Clock3 size={13}/>{dateLabel(selected.lastUpdated)}</span></div><div className="workflow-detail"><span>Current blocking step</span><b>{selected.blockingStep || '—'}</b></div></div>
        <div className="drawer-section-title spaced">ADVISOR ASSIGNMENT <span>03</span></div><div className="assignment-control"><div className="assignment-current"><span className="advisor-avatar small">{selected.advisor ? initials(selected.advisor.fullName) : '?'}</span><span><small>ASSIGNED ADVISOR</small><b>{selected.advisor?.fullName || 'No advisor assigned'}</b>{selected.advisor?.email && <small>{selected.advisor.email}</small>}</span></div>{user.role === 'COORDINATOR' && selected.type === 'Advising' && <label className="assignment-select"><span className="sr-only">Assign or reassign advisor</span><select value={selected.advisorId || ''} onChange={(e) => setAssignment(e.target.value)} disabled={advisorLoading || Boolean(advisorError)}><option value="">{advisorLoading ? 'Loading advisors…' : advisorError ? 'Advisor list unavailable' : 'Unassigned'}</option>{advisors.map((advisor) => <option key={advisor.id} value={advisor.id}>{advisor.fullName}</option>)}</select><ChevronDown size={13}/></label>}{advisorError && user.role === 'COORDINATOR' && selected.type === 'Advising' && <button type="button" className="text-button" onClick={loadAdvisors}>Retry loading advisors</button>}<p>Reassignment changes the advisor reference and records the action; schedules and requests are not altered.</p></div>
        <div className="drawer-section-title spaced">RECENT ACTIVITY <span>04</span></div>{detailLoading ? <p className="table-muted">Loading student history…</p> : <div className="timeline">{history.length ? history.slice(0, 8).map((item) => <div className="timeline-item" key={item.id}><span className="timeline-dot current"/><span>{item.action.replaceAll('_', ' ').toLowerCase()} · {dateLabel(item.createdAt)} {timeLabel(item.createdAt)}</span></div>) : <p className="table-muted">No administration activity recorded yet.</p>}</div>}</div>
      <div className="drawer-actions">{user.role === 'ADMINISTRATOR' ? <button className={selected.accountStatus === 'ACTIVE' ? 'deactivate-action' : 'activate-action'} onClick={changeAccount}><span>{selected.accountStatus === 'ACTIVE' ? 'Deactivate account' : 'Activate account'}</span><ArrowRight size={15}/></button> : <p className="permission-note"><ShieldCheck size={14}/>Only Administrators can change account access.</p>}</div>
    </aside></div>}

    {advisorDialog && <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setAdvisorDialog(false)}><form className="modal" role="dialog" aria-modal="true" aria-labelledby="add-advisor-title" onSubmit={submitAdvisor}><button type="button" className="modal-close" aria-label="Close" onClick={() => setAdvisorDialog(false)}><X size={17}/></button><div className="modal-icon"><UserRound size={18}/></div><div className="eyebrow">ADVISOR MANAGEMENT · FR-11</div><h2 id="add-advisor-title">Add an advisor</h2><p>Enter an existing advisor’s GUC email. Their database profile must already exist.</p><label className="field-label" htmlFor="advisor-email">GUC email address</label><div className="email-input"><Mail size={16}/><input id="advisor-email" type="email" placeholder="name@guc.edu.eg" value={advisorEmail} onChange={(e) => setAdvisorEmail(e.target.value)} autoFocus required/><button type="button" aria-label="Clear advisor email" onClick={() => { setAdvisorEmail(''); setMatchedAdvisor(null); }}><X size={14}/></button></div>{lookupLoading && <div className="field-hint">Looking up GUC account…</div>}{matchedAdvisor && <div className="match-card"><span className="advisor-avatar small">{initials(matchedAdvisor.fullName)}</span><span><b>{matchedAdvisor.fullName}</b><small>{matchedAdvisor.email}</small></span><Check size={16}/></div>}{lookupError && <div className="field-hint">{lookupError}</div>}{matchedAdvisor?.advisingStatus === 'ACTIVE' && <div className="field-hint">This advisor is already an active member.</div>}<div className="modal-note"><ShieldCheck size={14}/><span>Membership changes do not delete the account or past activity.</span></div><button className="btn-primary modal-submit" disabled={!matchedAdvisor || matchedAdvisor.advisingStatus === 'ACTIVE' || lookupLoading} type="submit">Add to advising system <ArrowRight size={15}/></button></form></div>}
    {removeDialog && <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setRemoveDialog(false)}><form className="modal confirm-modal" role="dialog" aria-modal="true" aria-labelledby="remove-advisor-title" onSubmit={removeAdvisor}><button type="button" className="modal-close" aria-label="Close" onClick={() => setRemoveDialog(false)}><X size={17}/></button><div className="modal-icon warning"><X size={18}/></div><div className="eyebrow">ADVISOR MANAGEMENT · FR-12</div><h2 id="remove-advisor-title">Remove advisor by email</h2><p>Enter the advisor’s GUC email to remove them from the active advising roster. Their account, student references, and prior actions remain.</p><label className="field-label" htmlFor="remove-advisor-email">GUC email address</label><div className="email-input"><Mail size={16}/><input id="remove-advisor-email" type="email" placeholder="name@guc.edu.eg" value={removeEmail} onChange={(e) => { setRemoveEmail(e.target.value); setRemoveError(''); }} autoFocus required/><button type="button" aria-label="Clear advisor email" onClick={() => { setRemoveEmail(''); setRemoveError(''); }}><X size={14}/></button></div>{removeError && <div className="field-hint">{removeError}</div>}<div className="modal-note"><Mail size={14}/><span>The API will report whether the removal email was sent.</span></div><div className="modal-buttons"><button type="button" className="subtle-button" onClick={() => setRemoveDialog(false)}>Keep advisor</button><button className="danger-button" type="submit">Remove advisor</button></div></form></div>}
    {toast && <div className="toast" role="status"><Check size={16}/><span>{toast}</span><button aria-label="Dismiss notification" onClick={() => setToast('')}><X size={15}/></button></div>}
  </div>;
}

export default App;
