import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity, ArrowDownUp, ArrowLeft, ArrowRight, Bell, BookOpen, Check, ChevronDown,
  ChevronLeft, ChevronRight, CircleHelp, Clock3, Command, GraduationCap, LayoutGrid,
  Mail, Moon, MoreHorizontal, Plus, Search, ShieldCheck, SlidersHorizontal, Sun,
  UserRound, Users, X,
} from 'lucide-react';

import Topbar from './components/layout/Topbar';
import Hero from './components/layout/Hero';
import Footer from './components/layout/Footer';
import Toast from './components/ui/Toast';
import OverviewPage from './pages/Overview/OverviewPage';
import StudentsPage from './pages/Students/StudentsPage';
import StudentDrawer from './pages/Students/StudentDrawer';
import AdvisorsPage from './pages/Advisors/AdvisorsPage';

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
  { id:'s10', studentId:'61-07420', name:'Tarek Emad', email:'t.emad@student.guc.edu.eg', type:'Advising', major:'MET', semester:8, standing:'Good Academic Standing', advisor:'Dr. Salma Adel', workflow:'Processed', blocker:'—', updated:'2026-09-26T08:30:00', active:true, reason:'Unattended courses', gpa:'2.33', courses:17, history:['Schedule processed · 26 Sep, 08:30'] },
];

const seedAdvisors = [
  { id:'a1', name:'Dr. Noura Hassan', email:'noura.hassan@guc.edu.eg', active:true, assigned:3 },
  { id:'a2', name:'Dr. Salma Adel', email:'salma.adel@guc.edu.eg', active:true, assigned:3 },
  { id:'a3', name:'Dr. Karim Mansour', email:'karim.mansour@guc.edu.eg', active:true, assigned:0 },
  { id:'a4', name:'Dr. Mariam Zaki', email:'mariam.zaki@guc.edu.eg', active:true, assigned:0 },
  { id:'a5', name:'Dr. Ahmed El-Sayed', email:'ahmed.elsayed@guc.edu.eg', active:true, assigned:0 },
];
const advisorDirectory = [...seedAdvisors, {id:'a6',name:'Dr. Hadeer Sameh',email:'hadeer.sameh@guc.edu.eg',active:false,assigned:0}];
const dateLabel = (value) => new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short'}).format(new Date(value));
const timeLabel = (value) => new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit'}).format(new Date(value));
const workflowTone = (status) => status === 'Processed' || status === 'Schedule Assigned' ? 'green' : status === 'Not Started' ? 'gray' : 'gold';

function App() {
  const [students, setStudents] = useState(() => {
    try { return JSON.parse(localStorage.getItem('projectx-students')) || seedStudents; } catch { return seedStudents; }
  });
  const [advisors, setAdvisors] = useState(() => {
    try { return JSON.parse(localStorage.getItem('projectx-advisors')) || seedAdvisors; } catch { return seedAdvisors; }
  });
  const [dark, setDark] = useState(() => localStorage.getItem('projectx-theme') === 'dark');
  const [role, setRole] = useState('Administrator');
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

  useEffect(() => localStorage.setItem('projectx-students', JSON.stringify(students)), [students]);
  useEffect(() => localStorage.setItem('projectx-advisors', JSON.stringify(advisors)), [advisors]);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; localStorage.setItem('projectx-theme', dark ? 'dark' : 'light'); }, [dark]);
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

  return (
    <div className={`app ${dark ? 'dark' : ''}`}>
      <div className={`cursor-glow ${cursor.visible ? ' visible' : ''} ${cursor.active ? ' active' : ''}`} style={{transform:`translate3d(${cursor.x}px,${cursor.y}px,0)`}} aria-hidden="true"><span/></div>
      <Topbar section={section} setSection={setSection} dark={dark} setDark={setDark} />
      <main id="home">
        <Hero section={section} students={students} openWorkflows={openWorkflows} pulseOpen={pulseOpen} setPulseOpen={setPulseOpen} scrolled={scrolled} />
        <div className="portal-content">
          <section className="overview-strip" aria-label="Student directory summary">
            <div className="overview-label"><span className="section-index">01</span><span>THE REGISTRY<br/><b>At a glance</b></span></div>
            <div className="stat"><span className="stat-value">{students.length.toString().padStart(2,'0')}</span><span className="stat-label">STUDENT RECORDS</span></div>
            <div className="stat"><span className="stat-value">{activeCount.toString().padStart(2,'0')}</span><span className="stat-label">ACTIVE ACCOUNTS</span></div>
            <div className="stat"><span className="stat-value">{advisingCount.toString().padStart(2,'0')}</span><span className="stat-label">ADVISING STUDENTS</span></div>
            <div className="strip-note">One record.<br/><em>A complete picture.</em></div>
          </section>

          {section === 'Overview' && <OverviewPage students={students} activeCount={activeCount} advisingCount={advisingCount} setSection={setSection} />}

          {(section === 'Students' || section === 'Overview') && (
            <StudentsPage
              query={query} setQuery={setQuery}
              filters={filters} setFilter={setFilter} clearFilters={clearFilters}
              filteredStudents={filteredStudents} students={students}
              selectedId={selectedId} setSelectedId={setSelectedId}
              role={role} setRole={setRole} setToast={setToast}
              dateLabel={dateLabel} timeLabel={timeLabel} workflowTone={workflowTone}
              activeAdvisors={activeAdvisors}
            />
          )}

          {section === 'Advisors' && <AdvisorsPage
            advisors={advisors} students={students} activeAdvisors={activeAdvisors}
            setAdvisorDialog={setAdvisorDialog} setAdvisorEmail={setAdvisorEmail}
            setMatchedAdvisor={setMatchedAdvisor} confirmRemove={confirmRemove}
            setConfirmRemove={setConfirmRemove} removeAdvisor={removeAdvisor}
            setSection={setSection} setSelectedId={setSelectedId}
            submitAdvisor={submitAdvisor} searchAdvisor={searchAdvisor}
            matchedAdvisor={matchedAdvisor} advisorEmail={advisorEmail}
          />}

          <Footer />
        </div>
      </main>

      <StudentDrawer
        selected={selected} setSelectedId={setSelectedId}
        role={role} setAssignment={setAssignment}
        activeAdvisors={activeAdvisors} changeAccount={changeAccount}
        dateLabel={dateLabel} timeLabel={timeLabel} workflowTone={workflowTone}
      />

      <Toast message={toast} onClose={() => setToast('')} />
    </div>
  );
}

export default App;
