import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity, ArrowDownUp, ArrowLeft, ArrowRight, Bell, BookOpen, Check, ChevronDown,
  ChevronLeft, ChevronRight, CircleHelp, Clock3, Command, GraduationCap, LayoutGrid,
  Mail, Moon, MoreHorizontal, Plus, Search, ShieldCheck, SlidersHorizontal, Sun,
  UserRound, Users, X, Calendar,
} from 'lucide-react';
import { createAcademicTerm as createAcademicTermRequest, createCourse as createCourseRequest, deleteCourse as deleteCourseRequest, getAcademicTerms, getCourses, importCourses as importCoursesRequest, updateAcademicTerm as updateAcademicTermRequest, updateCourse as updateCourseRequest } from './api.js';
import BrandMark from './components/BrandMark.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import SignedInPage from './pages/SignedInPage.jsx';
import { useAuth } from './hooks/useAuth.js';
import AdvisingStudents from './advising/AdvisingStudents.jsx';
import CourseOfferings from './offerings/CourseOfferings.jsx';
import AdvisingDetails from './advising/AdvisingDetails.jsx';

const seedStudents = [
  { id:'s1', studentId:'64-12345', name:'Mira Salim', email:'mira.salim@student.guc.edu.eg', type:'Advising', major:'MET', semester:6, standing:'Good Academic Standing', advisor:'Dr. Noura Hassan', workflow:'Draft', blocker:'Advisor review', updated:'2026-10-02T10:42:00', active:true, reason:'Probation', gpa:'2.81', courses:28, history:['Draft updated · 2 Oct, 10:42','Advisor assigned · 28 Sep, 14:06'] },
  { id:'s2', studentId:'63-08712', name:'Youssef Karim', email:'y.karim@student.guc.edu.eg', type:'Normal', major:'MET', semester:7, standing:'Good Academic Standing', advisor:'—', workflow:'Schedule Assigned', blocker:'—', updated:'2026-10-01T16:08:00', active:true, reason:'—', gpa:'3.24', courses:18, history:['Schedule assigned · 1 Oct, 16:08'] },
  { id:'s3', studentId:'62-04291', name:'Laila Nabil', email:'l.nabil@student.guc.edu.eg', type:'Advising', major:'DMET', semester:5, standing:'Probation', advisor:'Dr. Salma Adel', workflow:'Not Started', blocker:'Student preferences', updated:'2026-09-30T09:15:00', active:false, reason:'Probation', gpa:'1.61', courses:24, history:['Account deactivated · 30 Sep, 09:15','Advisor assigned · 12 Sep, 11:20'] },
  { id:'s4', studentId:'65-09034', name:'Omar Tarek', email:'omar.tarek@student.guc.edu.eg', type:'Advising', major:'MET', semester:4, standing:'Good Academic Standing', advisor:'Dr. Noura Hassan', workflow:'Ready for Student Review', blocker:'Student review', updated:'2026-10-02T09:20:00', active:true, reason:'Unattended courses', gpa:'2.94', courses:30, history:['Marked ready for review · 2 Oct, 09:20'] },
  { id:'s5', studentId:'61-01857', name:'Nadine Fawzy', email:'nadine.fawzy@student.guc.edu.eg', type:'Normal', major:'MET', semester:8, standing:'Good Academic Standing', advisor:'—', workflow:'Swap Request Open', blocker:'Swap completion', updated:'2026-10-01T14:32:00', active:true, reason:'—', gpa:'3.51', courses:16, history:['Swap request opened · 1 Oct, 14:32'] },
  { id:'s6', studentId:'64-06741', name:'Karim Samir', email:'k.samirt@student.guc.edu.eg', type:'Advising', major:'DMET', semester:6, standing:'Good Academic Standing', advisor:'Dr. Salma Adel', workflow:'Pending Approval', blocker:'Coordinator approval', updated:'2026-09-29T12:02:00', active:true, reason:'Transfer student', gpa:'2.47', courses:26, history:['Approval requested · 29 Sep, 12:02'] },
  { id:'s7', studentId:'63-02398', name:'Lina Ashraf', email:'lina.ashraf@student.guc.edu.eg', type:'Normal', major:'MET', semester:7, standing:'Good Academic Standing', advisor:'—', workflow:'Schedule Assigned', blocker:'—', updated:'2026-09-29T10:14:00', active:true, reason:'—', gpa:'3.07', courses:19, history:['Schedule assigned · 29 Sep, 10:14'] },
  { id:'s8', studentId:'62-03177', name:'Adam Hany', email:'adam.hany@student.guc.edu.eg', type:'Advising', major:'DMET', semester:5, standing:'Probation', advisor:'Dr. Noura Hassan', workflow:'Change Request Pending', blocker:'Advisor response', updated:'2026-09-28T16:39:00', active:true, reason:'More than two failed courses', gpa:'1.92', courses:22, history:['Change request submitted · 28 Sep, 16:39'] },
  { id:'s9', studentId:'65-11062', name:'Farah Magdy', email:'farah.magdy@student.guc.edu.eg', type:'Normal', major:'MET', semester:3, standing:'Good Academic Standing', advisor:'—', workflow:'Schedule Assigned', blocker:'—', updated:'2026-09-27T13:03:00', active:true, reason:'—', gpa:'3.62', courses:21, history:['Schedule assigned · 27 Sep, 13:03'] },
  // { id:'s10', studentId:'61-07420', name:'Tarek Emad', email:'t.emad@student.guc.edu.eg', type:'Advising', major:'MET', semester:8, standing:'Good Academic Standing', advisor:'Dr. Salma Adel', workflow:'Processed', blocker:'—', updated:'2026-09-26T08:30:00', active:true, reason:'Unattended courses', gpa:'2.33', courses:17, history:['Schedule processed · 26 Sep, 08:30'] },
];

const seedAdvisors = [
  { id:'a1', name:'Dr. Noura Hassan', email:'noura.hassan@guc.edu.eg', active:true, assigned:3 },
  { id:'a2', name:'Dr. Salma Adel', email:'salma.adel@guc.edu.eg', active:true, assigned:3 },
  { id:'a3', name:'Dr. Karim Mansour', email:'karim.mansour@guc.edu.eg', active:true, assigned:0 },
  { id:'a4', name:'Dr. Mariam Zaki', email:'mariam.zaki@guc.edu.eg', active:true, assigned:0 },
  { id:'a5', name:'Dr. Ahmed El-Sayed', email:'ahmed.elsayed@guc.edu.eg', active:true, assigned:0 },
];
const advisorDirectory = [...seedAdvisors, {id:'a6',name:'Dr. Hadeer Sameh',email:'hadeer.sameh@guc.edu.eg',active:false,assigned:0}];
const initials = (name) => name.split(' ').filter(Boolean).slice(0,2).map((part) => part[0]).join('').toUpperCase();
const dateLabel = (value) => new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short'}).format(new Date(value));
const fullDateLabel = (value) => new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric'}).format(new Date(`${value}T12:00:00`));
const timeLabel = (value) => new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit'}).format(new Date(value));
const workflowTone = (status) => status === 'Processed' || status === 'Schedule Assigned' ? 'green' : status === 'Not Started' ? 'gray' : 'gold';
const emptyTermDraft = { name:'', termStart:'', termEnd:'', teachingStart:'', teachingEnd:'', advisingDeadline:'', swapDeadline:'' };
const emptyCourseDraft = { code:'', name:'', creditHours:'', type:'', major:'', recommendedSemester:'', offeringSeason:'', prerequisitesText:'' };
const csvCourseColumns = ['code','name','creditHours','type','major','recommendedSemester','offeringSeason','prerequisites'];
const parseCsv = (text) => {
  const rows = []; let row = []; let value = ''; let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') { value += '"'; index += 1; }
      else if (character === '"') quoted = false;
      else value += character;
    } else if (character === '"') quoted = true;
    else if (character === ',') { row.push(value); value = ''; }
    else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      row.push(value); rows.push(row); row = []; value = '';
    } else value += character;
  }
  if (quoted) throw new Error('The CSV contains an unclosed quoted value.');
  if (value || row.length) { row.push(value); rows.push(row); }
  return rows.filter((items) => items.some((item) => item.trim()));
};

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
  const role = user.role === 'ADMINISTRATOR' ? 'Administrator' : 'Coordinator';
  const [section, setSection] = useState('Students');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({type:'All types',advisor:'All advisors',major:'All majors',semester:'All semesters',workflow:'All statuses',account:'All accounts',standing:'All standings',blocker:'All steps'});
  const [selectedId, setSelectedId] = useState(null);
  const [advisorDialog, setAdvisorDialog] = useState(false);
  const [advisorEmail, setAdvisorEmail] = useState('');
  const [matchedAdvisor, setMatchedAdvisor] = useState(null);
  const [confirmRemove, setConfirmRemove] = useState(null);
  const [toast, setToast] = useState('');
  const [scrolled, setScrolled] = useState(0);
  const [cursor, setCursor] = useState({x:-40,y:-40,visible:false,active:false});
  const [pulseOpen, setPulseOpen] = useState(false);
  const [termDialog, setTermDialog] = useState(false);
  const [editingTermId, setEditingTermId] = useState(null);
  const [termDraft, setTermDraft] = useState(emptyTermDraft);
  const [termErrors, setTermErrors] = useState({});
  const [academicView, setAcademicView] = useState('Terms');
  const [courseQuery, setCourseQuery] = useState('');
  const [selectedCourseId, setSelectedCourseId] = useState(null);
  const [courseDialog, setCourseDialog] = useState(false);
  const [editingCourseId, setEditingCourseId] = useState(null);
  const [courseDraft, setCourseDraft] = useState(emptyCourseDraft);
  const [courseErrors, setCourseErrors] = useState({});
  const [confirmCourseDelete, setConfirmCourseDelete] = useState(null);
  const [termsLoading, setTermsLoading] = useState(true);
  const [coursesLoading, setCoursesLoading] = useState(true);
  const [termsLoadError, setTermsLoadError] = useState('');
  const [coursesLoadError, setCoursesLoadError] = useState('');
  const [importDialog, setImportDialog] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importErrors, setImportErrors] = useState([]);
  const [importPreview, setImportPreview] = useState(null);
  const [importCounts, setImportCounts] = useState(null);

  useEffect(() => localStorage.setItem('projectx-students', JSON.stringify(students)), [students]);
  useEffect(() => localStorage.setItem('projectx-advisors', JSON.stringify(advisors)), [advisors]);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; localStorage.setItem('projectx-theme', dark ? 'dark' : 'light'); }, [dark]);
  useEffect(() => {
    let active = true;
    getAcademicTerms().then((terms) => { if (active) { setAcademicTerms(terms); setTermsLoadError(''); } }).catch((error) => { if (active) { setTermsLoadError(error.message); setToast(error.message); } }).finally(() => { if (active) setTermsLoading(false); });
    return () => { active = false; };
  },[]);
  useEffect(() => {
    let active = true;
    getCourses().then((catalogue) => { if (active) { setCourses(catalogue); setCoursesLoadError(''); } }).catch((error) => { if (active) { setCoursesLoadError(error.message); setToast(error.message); } }).finally(() => { if (active) setCoursesLoading(false); });
    return () => { active = false; };
  },[]);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY);
    const onMove = (event) => setCursor({x:event.clientX,y:event.clientY,visible:true,active:Boolean(event.target.closest('button,a,input,select,[role="button"]'))});
    window.addEventListener('scroll',onScroll,{passive:true});
    window.addEventListener('pointermove',onMove,{passive:true});
    return () => { window.removeEventListener('scroll',onScroll); window.removeEventListener('pointermove',onMove); };
  },[]);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(''),3200);
    return () => window.clearTimeout(timer);
  },[toast]);

  const selected = students.find((student) => student.id === selectedId);
  const selectedCourse = courses.find((course) => course.id === selectedCourseId);
  const filteredStudents = useMemo(() => students.filter((student) => {
    const terms = query.trim().toLowerCase();
    const matchesQuery = !terms || [student.studentId,student.name,student.email].some((value) => value.toLowerCase().includes(terms));
    return matchesQuery
      && (filters.type === 'All types' || student.type === filters.type)
      && (filters.advisor === 'All advisors' || student.advisor === filters.advisor)
      && (filters.major === 'All majors' || student.major === filters.major)
      && (filters.semester === 'All semesters' || String(student.semester) === filters.semester)
      && (filters.workflow === 'All statuses' || student.workflow === filters.workflow)
      && (filters.account === 'All accounts' || (student.active ? 'Active' : 'Inactive') === filters.account)
      && (filters.standing === 'All standings' || student.standing === filters.standing)
      && (filters.blocker === 'All steps' || student.blocker === filters.blocker);
  }),[students,query,filters]);
  const activeAdvisors = advisors.filter((advisor) => advisor.active);
  const activeCount = students.filter((student) => student.active).length;
  const advisingCount = students.filter((student) => student.type === 'Advising').length;
  const openWorkflows = students.filter((student) => student.type === 'Advising' && !['Processed','Not Started'].includes(student.workflow)).length;

  const setFilter = (key,value) => setFilters((current) => ({...current,[key]:value}));
  const changeAccount = (student) => {
    if (role !== 'Administrator') { setToast('Only administrators can change account access.'); return; }
    const active = !student.active;
    setStudents((all) => all.map((item) => item.id === student.id ? {...item,active,updated:new Date().toISOString(),history:[`${active ? 'Account activated' : 'Account deactivated'} · just now`,...item.history]} : item));
    setToast(`Account ${active ? 'activated' : 'deactivated'} in this demo. Academic and scheduling history stays attached.`);
  };
  const setAssignment = (studentId,advisorName) => {
    const student = students.find((item) => item.id === studentId);
    setStudents((all) => all.map((item) => item.id === studentId ? {...item,advisor:advisorName,updated:new Date().toISOString(),history:[`${advisorName === '—' ? 'Advisor unassigned' : 'Advisor changed to '+advisorName} · just now`,...item.history]} : item));
    setToast(`Advisor assignment updated. Previous schedule and advisor activity are retained.`);
  };
  const submitAdvisor = (event) => {
    event.preventDefault();
    if (!matchedAdvisor) return;
    if (advisors.some((advisor) => advisor.email.toLowerCase() === matchedAdvisor.email.toLowerCase() && advisor.active)) { setToast('This advisor is already in the advising system.'); return; }
    setAdvisors((all) => all.some((advisor) => advisor.id === matchedAdvisor.id) ? all.map((advisor) => advisor.id === matchedAdvisor.id ? {...advisor,active:true} : advisor) : [...all,{...matchedAdvisor,active:true,assigned:0}]);
    setAdvisorDialog(false); setAdvisorEmail(''); setMatchedAdvisor(null); setToast('Advisor added. Email delivery requires the backend mail integration.');
  };
  const removeAdvisor = (advisor) => {
    setAdvisors((all) => all.map((item) => item.id === advisor.id ? {...item,active:false} : item));
    setConfirmRemove(null); setToast('Advisor removed from the system. Past assignments remain in student history. Email delivery requires the backend.');
  };
  const searchAdvisor = (value) => {
    setAdvisorEmail(value);
    const entry = advisorDirectory.find((candidate) => candidate.email.toLowerCase() === value.trim().toLowerCase());
    setMatchedAdvisor(entry || null);
  };
  const clearFilters = () => { setQuery(''); setFilters({type:'All types',advisor:'All advisors',major:'All majors',semester:'All semesters',workflow:'All statuses',account:'All accounts',standing:'All standings',blocker:'All steps'}); };
  const openTermDialog = (term) => {
    setEditingTermId(term?.id || null);
    setTermDraft(term ? {name:term.name,termStart:term.termStart,termEnd:term.termEnd,teachingStart:term.teachingStart,teachingEnd:term.teachingEnd,advisingDeadline:term.advisingDeadline,swapDeadline:term.swapDeadline} : emptyTermDraft);
    setTermErrors({});
    setTermDialog(true);
  };
  const validateTerm = (term) => {
    const errors = {};
    Object.entries(term).forEach(([key,value]) => { if (!value.trim()) errors[key] = 'This field is required.'; });
    if (term.termStart && term.termEnd && term.termEnd < term.termStart) errors.termEnd = 'Term end must be on or after term start.';
    if (term.teachingStart && term.teachingEnd && term.teachingEnd < term.teachingStart) errors.teachingEnd = 'Teaching end must be on or after teaching start.';
    if (term.termStart && term.teachingStart && term.teachingStart < term.termStart) errors.teachingStart = 'Teaching must fall within the term dates.';
    if (term.termEnd && term.teachingEnd && term.teachingEnd > term.termEnd) errors.teachingEnd = 'Teaching must fall within the term dates.';
    return errors;
  };
  const saveTerm = async (event) => {
    event.preventDefault();
    if (role !== 'Administrator') { setTermDialog(false); setToast('Only administrators can update academic terms.'); return; }
    const errors = validateTerm(termDraft);
    setTermErrors(errors);
    if (Object.keys(errors).length) return;
    try {
      const saved = editingTermId ? await updateAcademicTermRequest(editingTermId,termDraft) : await createAcademicTermRequest(termDraft);
      setAcademicTerms((all) => editingTermId ? all.map((term) => term.id === editingTermId ? saved : term) : [...all,saved]);
      setToast(editingTermId ? 'Academic term updated.' : 'Academic term created.');
      setTermDialog(false);
    } catch (error) { setTermErrors({form:error.message}); setToast(error.message); }
  };
  const openCourseDialog = (course) => {
    setEditingCourseId(course?.id || null);
    setCourseDraft(course ? {code:course.code,name:course.name,creditHours:String(course.creditHours),type:course.type,major:course.major,recommendedSemester:String(course.recommendedSemester),offeringSeason:course.offeringSeason,prerequisitesText:course.prerequisites.join(', ')} : emptyCourseDraft);
    setCourseErrors({});
    setCourseDialog(true);
  };
  const validateCourse = (draft) => {
    const errors = {};
    ['code','name','creditHours','type','major','recommendedSemester','offeringSeason'].forEach((key) => { if (!draft[key].trim()) errors[key] = 'This field is required.'; });
    const code = draft.code.trim().toUpperCase();
    if (code && courses.some((course) => course.id !== editingCourseId && course.code.toUpperCase() === code)) errors.code = 'Course code must be unique.';
    if (draft.creditHours && (!Number.isFinite(Number(draft.creditHours)) || Number(draft.creditHours) <= 0)) errors.creditHours = 'Enter a positive numeric value.';
    if (draft.type && !['core','elective','huma'].includes(draft.type)) errors.type = 'Choose core, elective, or huma.';
    if (draft.recommendedSemester && (!Number.isInteger(Number(draft.recommendedSemester)) || Number(draft.recommendedSemester) <= 0)) errors.recommendedSemester = 'Enter a positive whole semester number.';
    const prerequisites = draft.prerequisitesText.split(',').map((code) => code.trim().toUpperCase()).filter(Boolean);
    if (prerequisites.includes(code)) errors.prerequisitesText = 'A course cannot list itself as a prerequisite.';
    else if (prerequisites.some((prerequisite) => !courses.some((course) => course.code.toUpperCase() === prerequisite))) errors.prerequisitesText = 'Prerequisites must be existing catalogue course codes.';
    return errors;
  };
  const saveCourse = async (event) => {
    event.preventDefault();
    if (role !== 'Administrator') { setCourseDialog(false); setToast('Only administrators can update the course catalogue.'); return; }
    const errors = validateCourse(courseDraft);
    setCourseErrors(errors);
    if (Object.keys(errors).length) return;
    const record = { code:courseDraft.code.trim().toUpperCase(), name:courseDraft.name.trim(), creditHours:Number(courseDraft.creditHours), type:courseDraft.type, major:courseDraft.major.trim(), recommendedSemester:Number(courseDraft.recommendedSemester), offeringSeason:courseDraft.offeringSeason.trim(), prerequisites:[...new Set(courseDraft.prerequisitesText.split(',').map((code) => code.trim().toUpperCase()).filter(Boolean))] };
    try {
      const saved = editingCourseId ? await updateCourseRequest(editingCourseId,record) : await createCourseRequest(record);
      setCourses((all) => editingCourseId ? all.map((course) => course.id === editingCourseId ? saved : course) : [...all,saved]);
      setToast(editingCourseId ? 'Course updated.' : 'Course added to the catalogue.');
      setCourseDialog(false);
    } catch (error) { setCourseErrors({form:error.message}); setToast(error.message); }
  };
  const deleteCourse = async (course) => {
    try {
      await deleteCourseRequest(course.id);
      setCourses((all) => all.filter((item) => item.id !== course.id));
      setConfirmCourseDelete(null);
      setSelectedCourseId(null);
      setToast('Course removed from the catalogue.');
    } catch (error) { setToast(error.message); }
  };
  const resetCourseImport = () => { setImportFileName(''); setImportErrors([]); setImportPreview(null); setImportCounts(null); };
  const openImportDialog = () => { resetCourseImport(); setImportDialog(true); };
  const validateCourseImport = (text) => {
    let rows;
    try { rows = parseCsv(text); } catch (error) { return {errors:[{row:'File',messages:[error.message]}]}; }
    if (!rows.length) return {errors:[{row:'File',messages:['The CSV file is empty.']}]};
    const headers = rows[0].map((header) => header.trim());
    const missing = csvCourseColumns.filter((column) => !headers.includes(column));
    if (missing.length) return {errors:[{row:'Header',messages:[`Missing required column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`]}]};
    const columnIndex = Object.fromEntries(headers.map((header,index) => [header,index]));
    const records = rows.slice(1).map((row,index) => ({ row:index + 2,code:(row[columnIndex.code] || '').trim().toUpperCase(),name:(row[columnIndex.name] || '').trim(),creditHours:(row[columnIndex.creditHours] || '').trim(),type:(row[columnIndex.type] || '').trim().toLowerCase(),major:(row[columnIndex.major] || '').trim(),recommendedSemester:(row[columnIndex.recommendedSemester] || '').trim(),offeringSeason:(row[columnIndex.offeringSeason] || '').trim(),prerequisites:(row[columnIndex.prerequisites] || '').split(';').map((code) => code.trim().toUpperCase()).filter(Boolean) }));
    if (!records.length) return {errors:[{row:'File',messages:['The CSV has a header but no course rows.']}]};
    const codesInFile = new Map();
    records.forEach((record) => codesInFile.set(record.code,(codesInFile.get(record.code) || 0) + 1));
    const knownCodes = new Set([...courses.map((course) => course.code.toUpperCase()),...records.map((record) => record.code).filter(Boolean)]);
    const errors = [];
    records.forEach((record) => {
      const messages = [];
      if (!record.code) messages.push('Course code is required.'); else if (codesInFile.get(record.code) > 1) messages.push(`Duplicate course code ${record.code} appears in this CSV.`);
      if (!record.name) messages.push('Course name is required.');
      if (!record.creditHours) messages.push('Credit hours are required.'); else if (!Number.isFinite(Number(record.creditHours)) || Number(record.creditHours) <= 0) messages.push('Credit hours must be a positive numeric value.');
      if (!record.type) messages.push('Course type is required.'); else if (!['core','elective','huma'].includes(record.type)) messages.push('Course type must be core, elective, or huma.');
      if (!record.major) messages.push('Faculty / major is required.');
      if (!record.recommendedSemester) messages.push('Recommended semester is required.'); else if (!Number.isInteger(Number(record.recommendedSemester)) || Number(record.recommendedSemester) <= 0) messages.push('Recommended semester must be a positive whole number.');
      if (!record.offeringSeason) messages.push('Offering season is required.');
      if (record.prerequisites.includes(record.code)) messages.push('A course cannot list itself as a prerequisite.');
      const unknown = record.prerequisites.filter((code) => !knownCodes.has(code));
      if (unknown.length) messages.push(`Unknown prerequisite${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}.`);
      if (messages.length) errors.push({row:record.row,messages});
    });
    if (errors.length) return {errors};
    const normalized = records.map((record) => ({...record,creditHours:Number(record.creditHours),recommendedSemester:Number(record.recommendedSemester),prerequisites:[...new Set(record.prerequisites)]}));
    const existingCodes = new Set(courses.map((course) => course.code.toUpperCase()));
    return {records:normalized,counts:{created:normalized.filter((record) => !existingCodes.has(record.code)).length,updated:normalized.filter((record) => existingCodes.has(record.code)).length}};
  };
  const readCourseImport = async (file) => {
    resetCourseImport();
    if (!file) return;
    setImportFileName(file.name);
    if (!file.name.toLowerCase().endsWith('.csv')) { setImportErrors([{row:'File',messages:['Choose a .csv file.']}]); return; }
    const result = validateCourseImport(await file.text());
    if (result.errors) { setImportErrors(result.errors); return; }
    setImportPreview(result.records);
    setImportCounts(result.counts);
  };
  const applyCourseImport = async () => {
    if (!importPreview || role !== 'Administrator') return;
    try {
      const result = await importCoursesRequest(importPreview);
      setCourses(result.courses);
      setImportDialog(false);
      setToast(`Catalogue import complete: ${result.created} created, ${result.updated} updated.`);
    } catch (error) {
      if (error.rows?.length) setImportErrors(error.rows);
      else setToast(error.message);
    }
  };
  const filteredCourses = useMemo(() => {
    const terms = courseQuery.trim().toLowerCase();
    return courses.filter((course) => !terms || [course.code,course.name].some((value) => value.toLowerCase().includes(terms)));
  },[courses,courseQuery]);
  const allFilterOptions = [
    ['type','All types',['Normal','Advising']],
    ['advisor','All advisors',activeAdvisors.map((advisor) => advisor.name)],
    ['major','All majors',['MET','DMET']],
    ['semester','All semesters',['3','4','5','6','7','8']],
    ['workflow','All statuses',[...new Set(students.map((student) => student.workflow))]],
    ['account','All accounts',['Active','Inactive']],
    ['standing','All standings',['Good Academic Standing','Probation']],
    ['blocker','All steps',[...new Set(students.map((student) => student.blocker).filter((value) => value !== '—'))]],
  ];

  return <div className={`app ${dark ? 'dark' : ''}`}>
    <div className={`cursor-glow ${cursor.visible ? 'visible' : ''} ${cursor.active ? 'active' : ''}`} style={{transform:`translate3d(${cursor.x}px,${cursor.y}px,0)`}} aria-hidden="true"><span/></div>
    <header className="topbar">
      <a className="brand" href="#home" aria-label="Project-X campus registry home"><BrandMark/><span className="brand-copy"><strong>PROJECT-X</strong><small>GERMAN UNIVERSITY IN CAIRO</small></span></a>
      <nav className="main-nav" aria-label="Main navigation">
        <button className={section === 'Overview' ? 'nav-item current' : 'nav-item'} onClick={() => setSection('Overview')}><LayoutGrid size={16}/>Overview</button>
        <button className={section === 'Students' ? 'nav-item current' : 'nav-item'} onClick={() => {setSection('Students');setSelectedId(null);}}><Users size={16}/>Students</button>
        <button className={section === 'Advisors' ? 'nav-item current' : 'nav-item'} onClick={() => {setSection('Advisors');setSelectedId(null);}}><UserRound size={16}/>Advisors</button>
        <button className={section === 'Advising' ? 'nav-item current' : 'nav-item'} onClick={() => {setSection('Advising');setSelectedId(null);}}><GraduationCap size={16}/>Advising</button>
        <button className={section === 'Offerings' ? 'nav-item current' : 'nav-item'} onClick={() => {setSection('Offerings');setSelectedId(null);}}><Calendar size={16}/>Offerings</button>
        <button className={section === 'Academic' ? 'nav-item current' : 'nav-item'} onClick={() => {setSection('Academic');setAcademicView('Terms');setSelectedId(null);}}><BookOpen size={16}/>Academic</button>
      </nav>
      <div className="header-actions"><span className="term-chip"><span className="online-dot"/>Winter 2026</span><button className="icon-button" aria-label="Toggle dark mode" onClick={() => setDark(!dark)}>{dark ? <Sun size={17}/> : <Moon size={17}/>}</button><button className="icon-button" aria-label="Notifications"><Bell size={17}/><i className="notification-dot"/></button><div className="user-menu"><span className="user-avatar">{initials(user.fullName)}</span><span className="user-name">{user.fullName}</span><ChevronDown size={14}/></div></div>
    </header>

    <main id="home">
      <section className={`hero ${scrolled > 180 ? 'hero-scrolled' : ''}`} style={{'--parallax':`${Math.min(scrolled*.16,70)}px`}}>
        <div className="hero-grain"/><div className="hero-orbit orbit-one"/><div className="hero-orbit orbit-two"/><div className="hero-facet"/>
        <div className="hero-inner"><div className="breadcrumb"><span>ACADEMIC SERVICES</span><i>/</i><span>{section.toUpperCase()}</span></div>
          <div className="hero-copy"><div className="hero-kicker"><span className="kicker-line"/>A campus in motion · Fall 2026</div><h1>{section === 'Students' ? <>Make room for<br/><em>every student.</em></> : section === 'Advisors' ? <>People who help<br/><em>students thrive.</em></> : section === 'Academic' ? <>Set the rhythm<br/><em>of the term.</em></> : <>See the whole<br/><em>campus picture.</em></>}</h1><p>{section === 'Academic' ? 'Keep the dates guiding registration and advising clear for every term.' : "A thoughtful workspace for the people guiding every student's next step."}</p><div className="hero-meta"><span><Users size={14}/>{students.length} students in view</span><span className="meta-divider"/><span><Activity size={14}/>{openWorkflows} advising workflows active</span></div></div>
          <button className="hero-seal" onClick={() => setPulseOpen(!pulseOpen)} aria-label="Open campus pulse detail" title="Campus pulse"><span className="seal-ring"><span className="seal-guc">GUC</span><span className="seal-text">LEARN · LEAD · CREATE</span><GraduationCap size={21}/></span><span className="seal-tip">{pulseOpen ? 'Winter term is underway' : 'CAMPUS PULSE · 01'}</span></button>
        </div>
        <div className="hero-bottom"><span>REGISTRAR'S OFFICE</span><span>31° 26′ N · 30° 01′ E</span></div>
      </section>

      <div className="portal-content">
        <section className="overview-strip" aria-label="Student directory summary">
          <div className="overview-label"><span className="section-index">01</span><span>THE REGISTRY<br/><b>At a glance</b></span></div>
          <div className="stat"><span className="stat-value">{students.length.toString().padStart(2,'0')}</span><span className="stat-label">STUDENT RECORDS</span></div>
          <div className="stat"><span className="stat-value">{activeCount.toString().padStart(2,'0')}</span><span className="stat-label">ACTIVE ACCOUNTS</span></div>
          <div className="stat"><span className="stat-value">{advisingCount.toString().padStart(2,'0')}</span><span className="stat-label">ADVISING STUDENTS</span></div>
          <div className="strip-note">One record.<br/><em>A complete picture.</em></div>
        </section>

        {section === 'Overview' && <section className="overview-welcome"><div><div className="eyebrow">WELCOME TO THE REGISTRY</div><h2>Welcome, {user.fullName}.</h2><p>Choose Students or Advisors to manage the records in your module.</p></div><button className="btn-primary" onClick={() => setSection('Students')}>Open student directory <ArrowRight size={15}/></button></section>}

        {(section === 'Students' || section === 'Overview') && <section className="directory-section" aria-labelledby="directory-title">
          <div className="section-heading"><div><div className="eyebrow">STUDENT SERVICES <span className="eyebrow-dot">·</span> FR-6—10</div><h2 id="directory-title">Student directory<span className="title-period">.</span></h2><p>Search the register, review the current workflow, and open a student's file.</p></div><div className="heading-actions"><span className="role-picker"><ShieldCheck size={14}/><span>{role}</span></span><button className="subtle-button" onClick={() => setToast('Export will be available when the student API is connected.')}><ArrowDownUp size={15}/>Export</button></div></div>
          <div className="directory-panel">
            <div className="directory-toolbar"><label className="search-input"><Search size={16}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, student ID, or GUC email" aria-label="Search students"/><kbd><Command size={11}/> K</kbd></label><div className="toolbar-side"><span className="results-count">{filteredStudents.length} <span>results</span></span><button className="filter-toggle" onClick={() => document.getElementById('filters')?.classList.toggle('expanded')}><SlidersHorizontal size={15}/>Filters <ChevronDown size={13}/></button></div></div>
            <div className="filterbar" id="filters"><div className="filterbar-label">REFINE BY <span>{Object.values(filters).filter((value) => !value.startsWith('All ')).length || ''}</span></div>{allFilterOptions.slice(0,5).map(([key,label,options]) => <label className="filter-select-wrap" key={key}><span className="sr-only">Filter by {key}</span><select className="filter-select" value={filters[key]} onChange={(event) => setFilter(key,event.target.value)}><option>{label}</option>{options.map((option) => <option key={option}>{option}</option>)}</select><ChevronDown size={12}/></label>)}<button className="more-filters" onClick={() => document.getElementById('extra-filters')?.classList.toggle('visible')}>More <MoreHorizontal size={15}/></button><button className="clear-filters" onClick={clearFilters}>Clear</button></div>
            <div id="extra-filters" className="extra-filters">{allFilterOptions.slice(5).map(([key,label,options]) => <label className="filter-select-wrap" key={key}><span className="sr-only">Filter by {key}</span><select className="filter-select" value={filters[key]} onChange={(event) => setFilter(key,event.target.value)}><option>{label}</option>{options.map((option) => <option key={option}>{option}</option>)}</select><ChevronDown size={12}/></label>)}</div>
            <div className="student-table-wrap"><table className="student-table"><thead><tr><th>STUDENT</th><th>TYPE</th><th>MAJOR · SEM.</th><th>ASSIGNED ADVISOR</th><th>WORKFLOW STATUS</th><th>ACCOUNT</th><th>LAST UPDATE</th><th><span className="sr-only">Open student</span></th></tr></thead><tbody>{filteredStudents.map((student) => <tr key={student.id} onClick={() => setSelectedId(student.id)} tabIndex="0" onKeyDown={(event) => event.key === 'Enter' && setSelectedId(student.id)} className={selectedId === student.id ? 'row-selected' : ''}>
              <td><div className="person-cell"><span className={`student-avatar avatar-${student.major.toLowerCase()}`}>{initials(student.name)}</span><span><b>{student.name}</b><small>{student.email}</small></span></div></td><td><span className={`type-label ${student.type.toLowerCase()}`}>{student.type}</span></td><td>{student.major} <span className="table-muted">·</span> {student.semester}</td><td>{student.advisor === '—' ? <span className="table-muted">Unassigned</span> : student.advisor}</td><td><span className={`workflow-label ${workflowTone(student.workflow)}`}><i/>{student.workflow}</span>{student.blocker !== '—' && <small className="blocker-label">{student.blocker}</small>}</td><td><span className={`account-label ${student.active ? 'active' : 'inactive'}`}><i/>{student.active ? 'Active' : 'Inactive'}</span></td><td><span className="date-label">{dateLabel(student.updated)}</span><small className="blocker-label">{timeLabel(student.updated)}</small></td><td><button className="row-open" aria-label={`Open ${student.name}`} onClick={(event) => {event.stopPropagation();setSelectedId(student.id);}}><ArrowRight size={15}/></button></td>
            </tr>)}</tbody></table>{filteredStudents.length === 0 && <div className="empty-state"><Search size={22}/><b>No students match these filters</b><span>Try another search or clear the filters.</span><button className="text-button" onClick={clearFilters}>Clear filters</button></div>}</div>
            <div className="table-footer"><span>Showing {filteredStudents.length} of {students.length} fictional sample records</span><div className="pagination"><button aria-label="Previous page" disabled><ChevronLeft size={15}/></button><span>1 <i>/</i> 1</span><button aria-label="Next page" disabled><ChevronRight size={15}/></button></div></div>
          </div><p className="status-disclaimer"><ShieldCheck size={14}/> Workflow statuses come from completed scheduling actions. Administrators can manage account access; student history is retained.</p>
        </section>}

        {section === 'Advisors' && <section className="directory-section" aria-labelledby="advisor-title">
          <div className="section-heading"><div><div className="eyebrow">PEOPLE &amp; ADVISING <span className="eyebrow-dot">·</span> FR-11—15</div><h2 id="advisor-title">Advisor directory<span className="title-period">.</span></h2><p>Manage advising membership and review student assignments.</p></div><div className="heading-actions"><button className="btn-primary" onClick={() => setAdvisorDialog(true)}><Plus size={16}/>Add advisor</button></div></div>
          <div className="advisor-panel"><div className="advisor-panel-head"><div><h3>Advising system members</h3><p>Removing a member keeps their historical actions and student records intact.</p></div><span className="member-count">{activeAdvisors.length} ACTIVE ADVISORS</span></div><div className="advisor-list">{advisors.filter((advisor) => advisor.active).map((advisor,index) => <article className="advisor-row" key={advisor.id}><div className="advisor-identity"><span className="advisor-avatar">{initials(advisor.name)}</span><span><b>{advisor.name}</b><small>{advisor.email}</small></span></div><div className="advisor-assigned"><span className="assigned-number">{students.filter((student) => student.advisor === advisor.name).length.toString().padStart(2,'0')}</span><span>ASSIGNED<br/>STUDENTS</span></div><div className="advisor-students">{students.filter((student) => student.advisor === advisor.name).slice(0,3).map((student) => <button key={student.id} className="assigned-student" onClick={() => {setSection('Students');setSelectedId(student.id);}} title={`View ${student.name}`}><span className="mini-avatar">{initials(student.name)}</span>{student.name.split(' ')[0]}</button>)}{students.filter((student) => student.advisor === advisor.name).length === 0 && <span className="table-muted">No current assignments</span>}</div><button className="remove-button" onClick={() => setConfirmRemove(advisor)}><X size={14}/>Remove</button></article>)}</div></div>
          <p className="status-disclaimer"><Mail size={14}/> Advisor email notices are queued in this demo only; delivery needs the agreed backend notification service.</p>
        </section>}

        {section === 'Academic' && <div className="academic-tabs" aria-label="Academic views"><button className={academicView === 'Terms' ? 'subtle-button current' : 'subtle-button'} onClick={() => setAcademicView('Terms')}>Academic terms</button><button className={academicView === 'Catalogue' ? 'subtle-button current' : 'subtle-button'} onClick={() => setAcademicView('Catalogue')}>Course catalogue</button></div>}

        {section === 'Academic' && academicView === 'Terms' && <section className="directory-section" aria-labelledby="academic-title">
          <div className="section-heading"><div><div className="eyebrow">ACADEMIC CONFIGURATION <span className="eyebrow-dot">·</span> FR-16—17</div><h2 id="academic-title">Academic terms<span className="title-period">.</span></h2><p>Set the term, teaching, advising, and normal-student schedule-swap dates.</p></div><div className="heading-actions">{role === 'Administrator' && <button className="btn-primary" onClick={() => openTermDialog()}><Plus size={16}/>Create term</button>}</div></div>
          <div className="directory-panel"><div className="academic-panel-head"><div><h3>Term calendar</h3><p>Saved deadlines are available for later registration, advising, and scheduling workflows.</p></div><span className="member-count">{academicTerms.length} CONFIGURED TERMS</span></div><div className="student-table-wrap"><table className="student-table academic-table"><thead><tr><th>TERM</th><th>TERM DATES</th><th>TEACHING PERIOD</th><th>ADVISING DEADLINE</th><th>WHOLE-SCHEDULE SWAP</th>{role === 'Administrator' && <th><span className="sr-only">Edit term</span></th>}</tr></thead><tbody>{!termsLoading && academicTerms.map((term) => <tr key={term.id}><td><b>{term.name}</b></td><td><span className="date-label">{fullDateLabel(term.termStart)}</span><small className="blocker-label">to {fullDateLabel(term.termEnd)}</small></td><td><span className="date-label">{fullDateLabel(term.teachingStart)}</span><small className="blocker-label">to {fullDateLabel(term.teachingEnd)}</small></td><td><span className="date-label">{fullDateLabel(term.advisingDeadline)}</span></td><td><span className="date-label">{fullDateLabel(term.swapDeadline)}</span><small className="blocker-label">Normal students</small></td>{role === 'Administrator' && <td><button className="subtle-button term-edit-button" onClick={() => openTermDialog(term)}>Edit</button></td>}</tr>)}</tbody></table>{termsLoading && <div className="empty-state"><Activity size={22}/><b>Loading academic terms</b><span>Contacting the Academic Services server.</span></div>}{!termsLoading && academicTerms.length === 0 && <div className="empty-state"><BookOpen size={22}/><b>No academic terms yet</b><span>Create a term when the academic calendar is ready.</span></div>}</div></div>
          {termsLoadError && <p className="status-disclaimer"><ShieldCheck size={14}/>{termsLoadError}</p>}
          {role === 'Coordinator' && <p className="status-disclaimer"><ShieldCheck size={14}/>Academic terms are read-only when viewing as Coordinator. Only Administrators can create or update them.</p>}
        </section>}

        {section === 'Academic' && academicView === 'Catalogue' && <section className="directory-section" aria-labelledby="catalogue-title">
          <div className="section-heading"><div><div className="eyebrow">ACADEMIC CONFIGURATION <span className="eyebrow-dot">·</span> FR-18—21 <span className="eyebrow-dot">·</span> FR-128</div><h2 id="catalogue-title">Course catalogue<span className="title-period">.</span></h2><p>Browse the catalogue and maintain core, elective, and huma courses.</p></div><div className="heading-actions">{role === 'Administrator' && <><button className="subtle-button" onClick={openImportDialog}><ArrowDownUp size={15}/>Import CSV</button><button className="btn-primary" onClick={() => openCourseDialog()}><Plus size={16}/>Add course</button></>}</div></div>
          <div className="directory-panel"><div className="directory-toolbar"><label className="search-input"><Search size={16}/><input value={courseQuery} onChange={(event) => setCourseQuery(event.target.value)} placeholder="Search course code or name" aria-label="Search courses"/><kbd><Command size={11}/> K</kbd></label><div className="toolbar-side"><span className="results-count">{filteredCourses.length} <span>courses</span></span></div></div><div className="student-table-wrap"><table className="student-table catalogue-table"><thead><tr><th>COURSE</th><th>TYPE</th><th>FACULTY / MAJOR</th><th>RECOMMENDED SEM.</th><th>CREDIT HOURS</th><th>OFFERING SEASON</th><th><span className="sr-only">Open course</span></th></tr></thead><tbody>{!coursesLoading && filteredCourses.map((course) => <tr key={course.id} onClick={() => setSelectedCourseId(course.id)} tabIndex="0" onKeyDown={(event) => event.key === 'Enter' && setSelectedCourseId(course.id)}><td><div className="course-identity"><b>{course.code}</b><small>{course.name}</small></div></td><td><span className="type-label">{course.type}</span></td><td>{course.major}</td><td>{course.recommendedSemester}</td><td>{course.creditHours}</td><td>{course.offeringSeason}</td><td><button className="row-open" aria-label={`Open ${course.code}`} onClick={(event) => {event.stopPropagation();setSelectedCourseId(course.id);}}><ArrowRight size={15}/></button></td></tr>)}</tbody></table>{coursesLoading && <div className="empty-state"><Activity size={22}/><b>Loading course catalogue</b><span>Contacting the Academic Services server.</span></div>}{!coursesLoading && filteredCourses.length === 0 && <div className="empty-state"><Search size={22}/><b>{courses.length ? 'No courses match this search' : 'No courses in the catalogue'}</b><span>{courses.length ? 'Try another course code or name.' : 'Add a course when the catalogue is ready.'}</span>{courses.length > 0 && <button className="text-button" onClick={() => setCourseQuery('')}>Clear search</button>}</div>}</div><div className="table-footer"><span>Showing {filteredCourses.length} of {courses.length} server courses</span></div></div>
          {coursesLoadError && <p className="status-disclaimer"><ShieldCheck size={14}/>{coursesLoadError}</p>}
          {role === 'Coordinator' && <p className="status-disclaimer"><ShieldCheck size={14}/>Course catalogue changes are restricted to Administrators. You are viewing this catalogue read-only.</p>}
        </section>}
        {section === 'Advising' && <AdvisingStudents/>}
        {section === 'Offerings' && <CourseOfferings/>}
        <footer className="portal-footer"><span>PROJECT-X <i>·</i> GERMAN UNIVERSITY IN CAIRO</span><span>Student journeys, thoughtfully managed.</span><button onClick={() => setToast('Help desk · Academic Services') }><CircleHelp size={14}/>Help desk</button></footer>
      </div>
    </main>

    {selected && <div className="drawer-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setSelectedId(null)}><aside className="student-drawer" aria-label={`${selected.name} student record`}>
      <div className="drawer-top"><button className="back-button" onClick={() => setSelectedId(null)}><ArrowLeft size={15}/>Directory</button><button className="icon-button" aria-label="Close student record" onClick={() => setSelectedId(null)}><X size={17}/></button></div>
      <div className="drawer-profile"><div className="profile-cover"><span className="profile-coordinate">GUC · STUDENT FILE</span><div className="profile-watermark">{selected.major}</div></div><div className="profile-main"><span className="profile-avatar">{initials(selected.name)}</span><div className="profile-heading"><div className="eyebrow">{selected.type.toUpperCase()} STUDENT</div><h2>{selected.name}</h2><a href={`mailto:${selected.email}`}>{selected.email}</a></div></div>
        <div className="profile-id-row"><span>STUDENT ID <b>{selected.studentId}</b></span><span className={`account-label ${selected.active ? 'active' : 'inactive'}`}><i/>{selected.active ? 'Active account' : 'Inactive account'}</span></div>
      </div>
      <div className="drawer-body"><div className="drawer-section-title">ACADEMIC PROFILE <span>01</span></div><div className="detail-grid"><div><small>MAJOR</small><b>{selected.major}</b></div><div><small>CURRENT SEMESTER</small><b>{selected.semester}</b></div><div><small>ACADEMIC STANDING</small><b>{selected.standing}</b></div><div><small>GPA</small><b>{selected.gpa}</b></div></div>
        <div className="drawer-section-title spaced">SCHEDULING WORKFLOW <span>02</span></div><div className="workflow-card"><div className="workflow-card-head"><span className={`workflow-label ${workflowTone(selected.workflow)}`}><i/>{selected.workflow}</span><span className="table-muted"><Clock3 size={13}/>{dateLabel(selected.updated)}</span></div><div className="workflow-detail"><span>Current blocking step</span><b>{selected.blocker}</b></div></div>
        <div className="drawer-section-title spaced">ADVISOR ASSIGNMENT <span>03</span></div><div className="assignment-control"><div className="assignment-current"><span className="advisor-avatar small">{selected.advisor === '—' ? '?' : initials(selected.advisor)}</span><span><small>ASSIGNED ADVISOR</small><b>{selected.advisor === '—' ? 'No advisor assigned' : selected.advisor}</b>{selected.advisor !== '—' && <small>{advisors.find((advisor) => advisor.name === selected.advisor)?.email || advisorDirectory.find((advisor) => advisor.name === selected.advisor)?.email}</small>}</span></div><label className="assignment-select"><span className="sr-only">Assign or reassign advisor</span><select value={selected.advisor} onChange={(event) => setAssignment(selected.id,event.target.value)}><option>—</option>{activeAdvisors.map((advisor) => <option key={advisor.id}>{advisor.name}</option>)}</select><ChevronDown size={13}/></label><p>Reassignment preserves the schedule, requests, plans, and advisor history.</p></div>
        <div className="drawer-section-title spaced">RECENT ACTIVITY <span>04</span></div><div className="timeline">{selected.history.slice(0,4).map((item,index) => <div className="timeline-item" key={`${selected.id}-${item}`}><span className={`timeline-dot ${index === 0 ? 'current' : ''}`}/><span>{item}</span></div>)}</div>
      </div>
      <div className="drawer-actions">{role === 'Administrator' ? <button className={selected.active ? 'deactivate-action' : 'activate-action'} onClick={() => changeAccount(selected)}><span>{selected.active ? 'Deactivate account' : 'Activate account'}</span><ArrowRight size={15}/></button> : <p className="permission-note"><ShieldCheck size={14}/>Account changes are restricted to Administrators.</p>}</div>
    </aside></div>}

    {advisorDialog && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setAdvisorDialog(false)}><form className="modal" onSubmit={submitAdvisor}><button type="button" className="modal-close" aria-label="Close" onClick={() => setAdvisorDialog(false)}><X size={17}/></button><div className="modal-icon"><UserRound size={18}/></div><div className="eyebrow">ADVISOR MANAGEMENT · FR-11</div><h2>Add an advisor</h2><p>Enter their GUC email. We’ll show the matching directory record before adding them to advising.</p><label className="field-label" htmlFor="advisor-email">GUC email address</label><div className="email-input"><Mail size={16}/><input id="advisor-email" type="email" placeholder="name@guc.edu.eg" value={advisorEmail} onChange={(event) => searchAdvisor(event.target.value)} autoFocus required/><button type="button" aria-label="Clear advisor email" onClick={() => {setAdvisorEmail('');setMatchedAdvisor(null);}}><X size={14}/></button></div>{matchedAdvisor ? <div className="match-card"><span className="advisor-avatar small">{initials(matchedAdvisor.name)}</span><span><b>{matchedAdvisor.name}</b><small>{matchedAdvisor.email}</small></span><Check size={16}/></div> : advisorEmail && <div className="field-hint">No exact GUC directory match found. Check the email address.</div>}<div className="modal-note"><ShieldCheck size={14}/><span>Advisor membership is separate from account access. The existing User record is retained.</span></div><button className="btn-primary modal-submit" disabled={!matchedAdvisor} type="submit">Add to advising system <ArrowRight size={15}/></button></form></div>}

    {confirmRemove && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setConfirmRemove(null)}><div className="modal confirm-modal"><button className="modal-close" aria-label="Close" onClick={() => setConfirmRemove(null)}><X size={17}/></button><div className="modal-icon warning"><X size={18}/></div><div className="eyebrow">ADVISOR MANAGEMENT · FR-12</div><h2>Remove from advising?</h2><p><b>{confirmRemove.name}</b> will be removed from the active advising roster. Their previous schedule activity and history remain available.</p><div className="modal-note"><Mail size={14}/><span>An advisor removal email will be queued when the notification backend is connected.</span></div><div className="modal-buttons"><button className="subtle-button" onClick={() => setConfirmRemove(null)}>Keep advisor</button><button className="danger-button" onClick={() => removeAdvisor(confirmRemove)}>Remove advisor</button></div></div></div>}

    {termDialog && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setTermDialog(false)}><form className="modal" onSubmit={saveTerm}><button type="button" className="modal-close" aria-label="Close" onClick={() => setTermDialog(false)}><X size={17}/></button><div className="modal-icon"><BookOpen size={18}/></div><div className="eyebrow">ACADEMIC CONFIGURATION · FR-16—17</div><h2>{editingTermId ? 'Edit academic term' : 'Create academic term'}</h2><p>Set the dates that later registration, advising, and scheduling workflows will consume.</p><label className="field-label" htmlFor="term-name">Term name</label><div className="email-input"><input id="term-name" type="text" placeholder="e.g. Winter 2026" value={termDraft.name} onChange={(event) => setTermDraft((current) => ({...current,name:event.target.value}))} autoFocus/></div>{termErrors.name && <div className="field-hint">{termErrors.name}</div>}<div className="term-form-grid"><label><span className="field-label">Term start</span><input className="date-input" type="date" value={termDraft.termStart} onChange={(event) => setTermDraft((current) => ({...current,termStart:event.target.value}))}/>{termErrors.termStart && <span className="field-hint">{termErrors.termStart}</span>}</label><label><span className="field-label">Term end</span><input className="date-input" type="date" value={termDraft.termEnd} onChange={(event) => setTermDraft((current) => ({...current,termEnd:event.target.value}))}/>{termErrors.termEnd && <span className="field-hint">{termErrors.termEnd}</span>}</label><label><span className="field-label">Teaching start</span><input className="date-input" type="date" value={termDraft.teachingStart} onChange={(event) => setTermDraft((current) => ({...current,teachingStart:event.target.value}))}/>{termErrors.teachingStart && <span className="field-hint">{termErrors.teachingStart}</span>}</label><label><span className="field-label">Teaching end</span><input className="date-input" type="date" value={termDraft.teachingEnd} onChange={(event) => setTermDraft((current) => ({...current,teachingEnd:event.target.value}))}/>{termErrors.teachingEnd && <span className="field-hint">{termErrors.teachingEnd}</span>}</label><label><span className="field-label">Advising deadline</span><input className="date-input" type="date" value={termDraft.advisingDeadline} onChange={(event) => setTermDraft((current) => ({...current,advisingDeadline:event.target.value}))}/>{termErrors.advisingDeadline && <span className="field-hint">{termErrors.advisingDeadline}</span>}</label><label><span className="field-label">Whole-schedule swap deadline</span><input className="date-input" type="date" value={termDraft.swapDeadline} onChange={(event) => setTermDraft((current) => ({...current,swapDeadline:event.target.value}))}/>{termErrors.swapDeadline && <span className="field-hint">{termErrors.swapDeadline}</span>}</label></div><div className="modal-note"><ShieldCheck size={14}/><span>Deadlines are stored for later modules. This configuration screen does not enforce scheduling rules.</span></div><button className="btn-primary modal-submit" type="submit">{editingTermId ? 'Save term changes' : 'Create academic term'} <ArrowRight size={15}/></button></form></div>}

    {selectedCourse && <div className="drawer-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setSelectedCourseId(null)}><aside className="student-drawer" aria-label={`${selectedCourse.code} course details`}><div className="drawer-top"><button className="back-button" onClick={() => setSelectedCourseId(null)}><ArrowLeft size={15}/>Catalogue</button><button className="icon-button" aria-label="Close course details" onClick={() => setSelectedCourseId(null)}><X size={17}/></button></div><div className="drawer-profile"><div className="profile-cover"><span className="profile-coordinate">ACADEMIC SERVICES · COURSE FILE</span><div className="profile-watermark">{selectedCourse.major}</div></div><div className="profile-main"><span className="profile-avatar">{selectedCourse.code.slice(0,2)}</span><div className="profile-heading"><div className="eyebrow">{selectedCourse.type.toUpperCase()} COURSE</div><h2>{selectedCourse.name}</h2><span className="course-code">{selectedCourse.code}</span></div></div><div className="profile-id-row"><span>COURSE CODE <b>{selectedCourse.code}</b></span><span className="type-label">{selectedCourse.type}</span></div></div><div className="drawer-body"><div className="drawer-section-title">CATALOGUE DETAILS <span>01</span></div><div className="detail-grid"><div><small>FACULTY / MAJOR</small><b>{selectedCourse.major}</b></div><div><small>CREDIT HOURS</small><b>{selectedCourse.creditHours}</b></div><div><small>RECOMMENDED SEMESTER</small><b>{selectedCourse.recommendedSemester}</b></div><div><small>OFFERING SEASON</small><b>{selectedCourse.offeringSeason}</b></div></div><div className="drawer-section-title spaced">PREREQUISITES <span>02</span></div><div className="workflow-card"><div className="prerequisite-list">{selectedCourse.prerequisites.length ? selectedCourse.prerequisites.map((prerequisite) => <span className="type-label" key={prerequisite}>{prerequisite}</span>) : <span className="table-muted">No prerequisites listed</span>}</div></div></div>{role === 'Administrator' ? <div className="drawer-actions course-actions"><button className="subtle-button" onClick={() => openCourseDialog(selectedCourse)}>Edit course</button><button className="danger-button" onClick={() => setConfirmCourseDelete(selectedCourse)}>Delete course</button></div> : <div className="drawer-actions"><p className="permission-note"><ShieldCheck size={14}/>Catalogue changes are restricted to Administrators.</p></div>}</aside></div>}

    {courseDialog && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setCourseDialog(false)}><form className="modal course-modal" onSubmit={saveCourse}><button type="button" className="modal-close" aria-label="Close" onClick={() => setCourseDialog(false)}><X size={17}/></button><div className="modal-icon"><BookOpen size={18}/></div><div className="eyebrow">COURSE CATALOGUE · FR-18—20</div><h2>{editingCourseId ? 'Edit course' : 'Add course'}</h2><p>Use structured course data so future offering workflows can reference this catalogue.</p><div className="course-form-grid"><label><span className="field-label">Course code</span><input className="form-input" type="text" placeholder="e.g. MET210" value={courseDraft.code} onChange={(event) => setCourseDraft((current) => ({...current,code:event.target.value}))} autoFocus/>{courseErrors.code && <span className="field-hint">{courseErrors.code}</span>}</label><label><span className="field-label">Course name</span><input className="form-input" type="text" value={courseDraft.name} onChange={(event) => setCourseDraft((current) => ({...current,name:event.target.value}))}/>{courseErrors.name && <span className="field-hint">{courseErrors.name}</span>}</label><label><span className="field-label">Credit hours</span><input className="form-input" type="number" min="0" step="0.5" value={courseDraft.creditHours} onChange={(event) => setCourseDraft((current) => ({...current,creditHours:event.target.value}))}/>{courseErrors.creditHours && <span className="field-hint">{courseErrors.creditHours}</span>}</label><label><span className="field-label">Course type</span><span className="assignment-select"><select value={courseDraft.type} onChange={(event) => setCourseDraft((current) => ({...current,type:event.target.value}))}><option value="">Select type</option><option value="core">Core</option><option value="elective">Elective</option><option value="huma">Huma</option></select><ChevronDown size={13}/></span>{courseErrors.type && <span className="field-hint">{courseErrors.type}</span>}</label><label><span className="field-label">Faculty / major</span><input className="form-input" type="text" placeholder="e.g. MET" value={courseDraft.major} onChange={(event) => setCourseDraft((current) => ({...current,major:event.target.value}))}/>{courseErrors.major && <span className="field-hint">{courseErrors.major}</span>}</label><label><span className="field-label">Recommended semester</span><input className="form-input" type="number" min="1" step="1" value={courseDraft.recommendedSemester} onChange={(event) => setCourseDraft((current) => ({...current,recommendedSemester:event.target.value}))}/>{courseErrors.recommendedSemester && <span className="field-hint">{courseErrors.recommendedSemester}</span>}</label><label><span className="field-label">Offering season</span><input className="form-input" type="text" placeholder="e.g. Winter" value={courseDraft.offeringSeason} onChange={(event) => setCourseDraft((current) => ({...current,offeringSeason:event.target.value}))}/>{courseErrors.offeringSeason && <span className="field-hint">{courseErrors.offeringSeason}</span>}</label><label><span className="field-label">Prerequisites</span><input className="form-input" type="text" placeholder="Comma-separated course codes" value={courseDraft.prerequisitesText} onChange={(event) => setCourseDraft((current) => ({...current,prerequisitesText:event.target.value}))}/>{courseErrors.prerequisitesText && <span className="field-hint">{courseErrors.prerequisitesText}</span>}</label></div><div className="modal-note"><ShieldCheck size={14}/><span>Prerequisites are saved as course-code references. Add a prerequisite course to the catalogue first.</span></div><button className="btn-primary modal-submit" type="submit">{editingCourseId ? 'Save course changes' : 'Add course'} <ArrowRight size={15}/></button></form></div>}

    {importDialog && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setImportDialog(false)}><div className="modal course-modal"><button className="modal-close" aria-label="Close" onClick={() => setImportDialog(false)}><X size={17}/></button><div className="modal-icon"><ArrowDownUp size={18}/></div><div className="eyebrow">COURSE CATALOGUE · FR-128</div><h2>Import courses from CSV</h2><p>Validate the entire file before adding or updating any catalogue records.</p><div className="modal-note"><ShieldCheck size={14}/><span><b>Required header:</b> {csvCourseColumns.join(', ')}<br/><b>Prerequisites:</b> separate multiple course codes with semicolons inside the CSV field.</span></div><label className="file-input"><span>{importFileName || 'Choose a CSV file'}</span><input type="file" accept=".csv,text/csv" onChange={(event) => { readCourseImport(event.target.files?.[0]); event.target.value = ''; }}/><span className="subtle-button">Choose file</span></label>{importErrors.length > 0 && <div className="import-errors">{importErrors.map((error,index) => <div className="import-error" key={`${error.row}-${index}`}><b>{error.row === 'Header' ? 'Header' : `Row ${error.row}`}</b><span>{error.messages.join(' ')}</span></div>)}</div>}{importPreview && importCounts && <div className="import-ready"><Check size={16}/><span><b>{importPreview.length} rows are valid.</b> {importCounts.created} will be created and {importCounts.updated} will be updated.</span></div>}<div className="modal-buttons"><button className="subtle-button" onClick={() => setImportDialog(false)}>Cancel</button><button className="btn-primary" disabled={!importPreview || importErrors.length > 0} onClick={applyCourseImport}>Import valid file <ArrowRight size={15}/></button></div></div></div>}

    {confirmCourseDelete && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setConfirmCourseDelete(null)}><div className="modal confirm-modal"><button className="modal-close" aria-label="Close" onClick={() => setConfirmCourseDelete(null)}><X size={17}/></button><div className="modal-icon warning"><X size={18}/></div><div className="eyebrow">COURSE CATALOGUE · FR-21</div><h2>Delete course?</h2><p><b>{confirmCourseDelete.code} · {confirmCourseDelete.name}</b> will be removed from this demo catalogue.</p><div className="modal-note"><ShieldCheck size={14}/><span>Course Offering dependency checks will be added when Course Offerings exist.</span></div><div className="modal-buttons"><button className="subtle-button" onClick={() => setConfirmCourseDelete(null)}>Keep course</button><button className="danger-button" onClick={() => deleteCourse(confirmCourseDelete)}>Delete course</button></div></div></div>}

    {toast && <div className="toast" role="status"><Check size={16}/><span>{toast}</span><button aria-label="Dismiss notification" onClick={() => setToast('')}><X size={15}/></button></div>}
  </div>;
}

export default App;
