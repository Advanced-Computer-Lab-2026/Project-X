import FilterToolbar from '../components/FilterToolbar.jsx';
import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import DataTable from '../components/ui/DataTable.jsx';
import './course-catalogue.css';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Activity, ArrowDownUp, ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, Command, Info, Plus, Search, ShieldCheck, X } from 'lucide-react';
import { createAcademicTerm as createAcademicTermRequest, createCourse as createCourseRequest, deleteCourse as deleteCourseRequest, getAcademicTerms, getCourses, importCourses as importCoursesRequest, updateAcademicTerm as updateAcademicTermRequest, updateCourse as updateCourseRequest } from '../api.js';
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

const fullDateLabel = (value) => value ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${value}T12:00:00`)) : '—';
const courseContactHoursLabel = (hours) => hours?.total == null ? 'Not listed in workbook' : `L ${hours.lecture ?? '—'} · T ${hours.tutorial ?? '—'} · Lab ${hours.lab ?? '—'} · ${hours.total} / week`;
const courseCurriculumSemesters = (course) => [...new Set((course.curriculumPlacements || []).map((placement) => placement.semester))].sort((a, b) => a - b).join(', ');
const courseMajorScope = (course) => languageCourseCodes.has(course.code) ? 'General' : [...new Set((course.curriculumPlacements || []).map((placement) => placement.scope))].join(', ') || course.major || '';
const courseCreditHours = (course) => Number(course.creditHours) > 0 ? course.creditHours : course.contactHours?.total;
const languageCourseCodes = new Set(['AS 102', 'SM 101', 'CPS 402', 'RPW 401', 'DE 101', 'DE 202', 'DE 303', 'DE 404']);
const courseSemesterLabel = (course) => languageCourseCodes.has(course.code) ? 'Every semester (1–10)' : courseCurriculumSemesters(course) || course.recommendedSemester || '';
const humanitiesCourseCodes = new Set(['MNGT 601', 'HUMA 1001', 'DE 101', 'DE 202', 'DE 303', 'DE 404']);
const courseTypeLabel = (course) => humanitiesCourseCodes.has(course.code) || /^seminar$/i.test(course.name?.trim() || '') ? 'huma' : /elective/i.test(`${course.code} ${course.name}`) ? 'elective' : languageCourseCodes.has(course.code) ? 'core' : course.type || 'core';
const missingWorkbookValue = <span className="catalogue-unavailable">Not listed in workbook</span>;

export default function AcademicConfiguration({ user, onTermsChanged }) {
  const role = user.role === 'ADMINISTRATOR' ? 'Administrator' : 'Coordinator';
  const section = 'Academic';
  const [academicTerms, setAcademicTerms] = useState([]);
  const [courses, setCourses] = useState([]);
  const [courseFilters, setCourseFilters] = useState({ type: '', major: '', semester: '' });
  const [toast, setToast] = useState('');
  const [saving, setSaving] = useState(false);
  const mutationPending = useRef(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  async function mutate(action) {
    if (mutationPending.current) return;
    mutationPending.current = true; setSaving(true); setToast('');
    try { await action(); }
    finally { mutationPending.current = false; setSaving(false); }
  }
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
  useEffect(() => {
    let active = true;
    getAcademicTerms().then((terms) => { if (active) { setAcademicTerms(terms); setTermsLoadError(''); } }).catch((error) => { if (active) { setTermsLoadError(error.message); setToast(error.message); } }).finally(() => { if (active) setTermsLoading(false); });
    return () => { active = false; };
  },[loadAttempt]);
  useEffect(() => {
    let active = true;
    getCourses().then((catalogue) => { if (active) { setCourses(catalogue); setCoursesLoadError(''); } }).catch((error) => { if (active) { setCoursesLoadError(error.message); setToast(error.message); } }).finally(() => { if (active) setCoursesLoading(false); });
    return () => { active = false; };
  },[loadAttempt]);
  useEffect(() => {
    if (!confirmCourseDelete) return;
    const onKeyDown = (event) => { if (event.key === 'Escape' && !saving) setConfirmCourseDelete(null); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  },[confirmCourseDelete,saving]);
  const openTermDialog = (term) => {
    setToast('');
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
      onTermsChanged?.();
    } catch (error) { setTermErrors({form:error.message}); setToast(error.message); }
  };
  const openCourseDialog = (course) => {
    setToast('');
    setEditingCourseId(course?.id || null);
    setCourseDraft(course ? {code:course.code,name:course.name,creditHours:String(courseCreditHours(course) ?? ''),type:courseTypeLabel(course),major:course.major || '',recommendedSemester:String(course.recommendedSemester ?? ''),offeringSeason:course.offeringSeason || '',prerequisitesText:course.prerequisites.join(', ')} : emptyCourseDraft);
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
  const openImportDialog = () => { setToast(''); resetCourseImport(); setImportDialog(true); };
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
    try {
      const result = validateCourseImport(await file.text());
      if (result.errors) { setImportErrors(result.errors); return; }
      setImportPreview(result.records);
      setImportCounts(result.counts);
    } catch (error) { setImportErrors([{ row: 'File', messages: [error.message || 'Unable to read this CSV. Choose the file again.'] }]); }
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
    return courses.filter(course => (!terms || [course.code, course.name].some(value => value.toLowerCase().includes(terms)))
      && (!courseFilters.type || courseTypeLabel(course) === courseFilters.type)
      && (!courseFilters.major || courseMajorScope(course).split(',').map(value => value.trim()).includes(courseFilters.major))
      && (!courseFilters.semester || languageCourseCodes.has(course.code) || (course.curriculumPlacements || []).some(placement => String(placement.semester) === courseFilters.semester) || String(course.recommendedSemester) === courseFilters.semester));
  },[courses,courseQuery,courseFilters]);

  const selectedCourse = courses.find((course) => course.id === selectedCourseId);
  return <>{(termsLoadError || coursesLoadError) && <div className="api-error" role="alert"><span>{termsLoadError || coursesLoadError}</span><button className="text-button" onClick={() => { setTermsLoading(true); setCoursesLoading(true); setLoadAttempt((value) => value + 1); }}>Retry loading academic data</button></div>}
        {section === 'Academic' && <div className="academic-tabs" aria-label="Academic views"><button className={academicView === 'Terms' ? 'subtle-button current' : 'subtle-button'} onClick={() => setAcademicView('Terms')}>Academic terms</button><button className={academicView === 'Catalogue' ? 'subtle-button current' : 'subtle-button'} onClick={() => setAcademicView('Catalogue')}>Course catalogue</button></div>}

        {section === 'Academic' && academicView === 'Terms' && <section className="directory-section" aria-labelledby="academic-title">
          <div className="section-heading"><div><h2 id="academic-title">Academic terms<span className="title-period">.</span></h2><p>Set the term, teaching, advising, and normal-student schedule-swap dates.</p></div><div className="heading-actions">{role === 'Administrator' && <button className="btn-primary" onClick={() => openTermDialog()}><Plus size={16}/>Create term</button>}</div></div>
          <div className="directory-panel"><div className="academic-panel-head"><div><h3>Term calendar</h3><p>Saved deadlines are available for later registration, advising, and scheduling workflows.</p></div><span className="member-count">{academicTerms.length} CONFIGURED TERMS</span></div><div className="student-table-wrap"><DataTable className="student-table academic-table"><thead><tr><th>TERM</th><th>TERM DATES</th><th>TEACHING PERIOD</th><th>ADVISING DEADLINE</th><th>WHOLE-SCHEDULE SWAP</th>{role === 'Administrator' && <th><span className="sr-only">Edit term</span></th>}</tr></thead><tbody>{!termsLoading && academicTerms.map((term) => <tr key={term.id}><td><b>{term.name}</b></td><td><span className="date-label">{fullDateLabel(term.termStart)}</span><small className="blocker-label">to {fullDateLabel(term.termEnd)}</small></td><td><span className="date-label">{fullDateLabel(term.teachingStart)}</span><small className="blocker-label">to {fullDateLabel(term.teachingEnd)}</small></td><td><span className="date-label">{fullDateLabel(term.advisingDeadline)}</span></td><td><span className="date-label">{fullDateLabel(term.swapDeadline)}</span><small className="blocker-label">Normal students</small></td>{role === 'Administrator' && <td><button className="subtle-button term-edit-button" onClick={() => openTermDialog(term)}>Edit</button></td>}</tr>)}</tbody></DataTable>{termsLoading && <div className="empty-state"><Activity size={22}/><b>Loading academic terms</b><span>Contacting the Academic Services server.</span></div>}{!termsLoading && academicTerms.length === 0 && <div className="empty-state"><BookOpen size={22}/><b>No academic terms yet</b><span>Create a term when the academic calendar is ready.</span></div>}</div></div>
          {termsLoadError && <p className="status-disclaimer"><ShieldCheck size={14}/>{termsLoadError}</p>}
          {role === 'Coordinator' && <p className="status-disclaimer"><ShieldCheck size={14}/>Academic terms are read-only when viewing as Coordinator. Only Administrators can create or update them.</p>}
        </section>}

        {section === 'Academic' && academicView === 'Catalogue' && <section className="directory-section course-catalogue-page" aria-labelledby="catalogue-title">
          <div className="section-heading"><div><div className="eyebrow">ACADEMIC SERVICES · COURSE REFERENCE</div><h2 id="catalogue-title">Course catalogue<span className="title-period">.</span></h2><p>Browse course requirements, curriculum placement, and teaching workload.</p></div><div className="heading-actions">{role === 'Administrator' && <><button className="subtle-button" onClick={openImportDialog}><ArrowDownUp size={15}/>Import CSV</button><button className="btn-primary" onClick={() => openCourseDialog()}><Plus size={16}/>Add course</button></>}</div></div>
          <div className="catalogue-source-note" role="note"><Info size={17}/><span>Credit hours use each course’s <b>Total Hours</b> value from the curriculum sheet. Lecture, tutorial, and lab hours are also shown separately. The workbook does not specify offering seasons; any season shown is a saved catalogue value and should be confirmed.</span></div>
          <div className="directory-panel"><FilterToolbar
            search={{ value: courseQuery, onChange: setCourseQuery, label: 'Search courses', placeholder: 'Search by course code or name' }}
            definitions={[
              { key: 'type', label: 'Course type', emptyLabel: 'All types', options: [...new Set(courses.map(courseTypeLabel))].sort() },
              { key: 'major', label: 'Major scope', emptyLabel: 'All majors', options: [...new Set(courses.flatMap(course => courseMajorScope(course).split(',').map(value => value.trim()).filter(Boolean)))].sort() },
              { key: 'semester', label: 'Semester', emptyLabel: 'All semesters', options: Array.from({ length: 10 }, (_, index) => String(index + 1)) },
            ]} filters={courseFilters} onChange={(key, value) => setCourseFilters(current => ({ ...current, [key]: value }))}
            onClear={() => { setCourseQuery(''); setCourseFilters({ type: '', major: '', semester: '' }); }} count={filteredCourses.length} countLabel="courses"/><div className="student-table-wrap"><DataTable className="student-table catalogue-table"><thead><tr><th>COURSE</th><th>TYPE</th><th>MAJOR SCOPE</th><th>SEMESTER(S)</th><th>WEEKLY CONTACT HOURS</th><th>CREDIT HOURS</th><th>OFFERING SEASON</th><th>PREREQUISITES</th><th><span className="sr-only">Open course</span></th></tr></thead><tbody>{!coursesLoading && filteredCourses.map((course) => <tr key={course.id} onClick={() => setSelectedCourseId(course.id)} tabIndex="0" onKeyDown={(event) => ['Enter', ' '].includes(event.key) && (event.preventDefault(), setSelectedCourseId(course.id))}><td><div className="course-identity"><b>{course.code}</b><small>{course.name}</small></div></td><td><span className={`course-type-badge ${courseTypeLabel(course)}`}>{courseTypeLabel(course)}</span></td><td>{courseMajorScope(course) || missingWorkbookValue}</td><td>{courseSemesterLabel(course) || missingWorkbookValue}</td><td>{courseContactHoursLabel(course.contactHours)}</td><td>{courseCreditHours(course) ?? missingWorkbookValue}</td><td>{course.offeringSeason || missingWorkbookValue}</td><td><div className="catalogue-prerequisites">{course.prerequisites?.length ? course.prerequisites.join(', ') : 'None'}</div></td><td><button className="row-open" aria-label={`Open details for ${course.code}`} onClick={(event) => {event.stopPropagation();setSelectedCourseId(course.id);}}><ArrowRight size={17}/></button></td></tr>)}</tbody></DataTable>{coursesLoading && <div className="empty-state"><Activity size={22}/><b>Loading course catalogue</b><span>Loading the saved course records.</span></div>}{!coursesLoading && filteredCourses.length === 0 && <div className="empty-state"><Search size={22}/><b>{courses.length ? 'No courses match these filters' : 'No courses in the catalogue'}</b><span>{courses.length ? 'Try another search or clear the filters.' : 'Add a course when the catalogue is ready.'}</span>{courses.length > 0 && <button className="text-button" onClick={() => { setCourseQuery(''); setCourseFilters({ type: '', major: '', semester: '' }); }}>Clear filters</button>}</div>}</div><div className="table-footer"><span>Showing {filteredCourses.length} of {courses.length} courses</span></div></div>
          {coursesLoadError && <p className="status-disclaimer"><ShieldCheck size={14}/>{coursesLoadError}</p>}
          {role === 'Coordinator' && <p className="status-disclaimer"><ShieldCheck size={14}/>Course catalogue changes are restricted to Administrators. You are viewing this catalogue read-only.</p>}
        </section>}
    {termDialog && <WorkspacePage title="Academic services" onBack={() => setTermDialog(false)}><form role="region" aria-label="Academic term" className="page-form academic-term-form" onSubmit={(event) => { event.preventDefault(); void mutate(() => saveTerm(event)); }} aria-busy={saving}><button type="button" className="modal-close" aria-label="Close" onClick={() => setTermDialog(false)}><X size={17}/></button><div className="modal-icon"><BookOpen size={18}/></div><div className="eyebrow">ACADEMIC CONFIGURATION</div><h2>{editingTermId ? 'Edit academic term' : 'Create academic term'}</h2><p>Set the dates used for advising and scheduling.</p><label className="field-label" htmlFor="term-name">Term name</label><input className="term-name-input" id="term-name" type="text" placeholder="e.g. Winter 2026" value={termDraft.name} onChange={(event) => setTermDraft((current) => ({...current,name:event.target.value}))} autoFocus/>{termErrors.name && <div className="field-hint">{termErrors.name}</div>}<div className="term-form-grid"><label><span className="field-label">Term start</span><input className="date-input" type="date" value={termDraft.termStart} onChange={(event) => setTermDraft((current) => ({...current,termStart:event.target.value}))}/>{termErrors.termStart && <span className="field-hint">{termErrors.termStart}</span>}</label><label><span className="field-label">Term end</span><input className="date-input" type="date" value={termDraft.termEnd} onChange={(event) => setTermDraft((current) => ({...current,termEnd:event.target.value}))}/>{termErrors.termEnd && <span className="field-hint">{termErrors.termEnd}</span>}</label><label><span className="field-label">Teaching start</span><input className="date-input" type="date" value={termDraft.teachingStart} onChange={(event) => setTermDraft((current) => ({...current,teachingStart:event.target.value}))}/>{termErrors.teachingStart && <span className="field-hint">{termErrors.teachingStart}</span>}</label><label><span className="field-label">Teaching end</span><input className="date-input" type="date" value={termDraft.teachingEnd} onChange={(event) => setTermDraft((current) => ({...current,teachingEnd:event.target.value}))}/>{termErrors.teachingEnd && <span className="field-hint">{termErrors.teachingEnd}</span>}</label><label><span className="field-label">Advising deadline</span><input className="date-input" type="date" value={termDraft.advisingDeadline} onChange={(event) => setTermDraft((current) => ({...current,advisingDeadline:event.target.value}))}/>{termErrors.advisingDeadline && <span className="field-hint">{termErrors.advisingDeadline}</span>}</label><label><span className="field-label">Whole-schedule swap deadline</span><input className="date-input" type="date" value={termDraft.swapDeadline} onChange={(event) => setTermDraft((current) => ({...current,swapDeadline:event.target.value}))}/>{termErrors.swapDeadline && <span className="field-hint">{termErrors.swapDeadline}</span>}</label></div><div className="modal-note"><ShieldCheck size={14}/><span>Deadlines are stored for later modules. This screen saves dates; workflow rules are enforced in their related steps.</span></div>{toast && <p className="identity-error" role="alert">{toast}</p>}<button className="btn-primary modal-submit" type="submit" disabled={saving}>{editingTermId ? 'Save term changes' : 'Create academic term'} <ArrowRight size={15}/></button></form></WorkspacePage>}

    {selectedCourse && <WorkspacePage title="Course details" label="Course catalogue" pageClassName="course-catalogue-workspace" onBack={() => setSelectedCourseId(null)}>
      <article className="course-record" aria-labelledby="course-record-title">
        <header className="course-record-identity">
          <div className="course-record-avatar" aria-hidden="true">{selectedCourse.code.slice(0, 2)}</div>
          <div className="course-record-heading">
            <span className="course-record-kicker">COURSE CATALOGUE</span>
            <h1 id="course-record-title">{selectedCourse.name}</h1>
            <div className="course-record-meta"><span>{selectedCourse.code}</span><span className={`course-type-badge ${courseTypeLabel(selectedCourse)}`}>{courseTypeLabel(selectedCourse)}</span></div>
          </div>
          <span className="course-record-state"><i/>Catalogue record</span>
        </header>
        <div className="course-record-content">
          <section className="course-record-section" aria-labelledby="course-overview-title">
            <div className="course-record-section-heading"><div><span className="course-record-kicker">REFERENCE DETAILS</span><h2 id="course-overview-title">Course overview</h2></div></div>
            <dl className="course-record-facts">
              <div><dt>Course type</dt><dd><span className={`course-type-badge ${courseTypeLabel(selectedCourse)}`}>{courseTypeLabel(selectedCourse)}</span></dd></div>
              <div><dt>Faculty / major scope</dt><dd>{courseMajorScope(selectedCourse) || missingWorkbookValue}</dd></div>
              <div><dt>{languageCourseCodes.has(selectedCourse.code) ? 'Semester availability' : 'Recommended semester'}</dt><dd>{courseSemesterLabel(selectedCourse) || missingWorkbookValue}</dd></div>
              <div><dt>Credit hours</dt><dd>{courseCreditHours(selectedCourse) ?? missingWorkbookValue}</dd></div>
              <div><dt>Offering season</dt><dd>{selectedCourse.offeringSeason || missingWorkbookValue}</dd></div>
              <div className="course-record-hours"><dt>Weekly contact hours</dt><dd>{courseContactHoursLabel(selectedCourse.contactHours)}</dd></div>
            </dl>
          </section>
          <section className="course-record-section" aria-labelledby="course-prerequisites-title">
            <div className="course-record-section-heading"><div><span className="course-record-kicker">ACADEMIC RULES</span><h2 id="course-prerequisites-title">Prerequisites</h2></div></div>
            {selectedCourse.prerequisites?.length ? <ul className="course-prerequisite-list">{selectedCourse.prerequisites.map((prerequisite) => <li key={prerequisite}>{prerequisite}</li>)}</ul> : <p className="course-record-muted">No prerequisites are listed in the curriculum workbook.</p>}
          </section>
          {selectedCourse.curriculumFlags?.length > 0 && <section className="course-record-section course-record-source" aria-labelledby="course-source-title"><div className="course-record-section-heading"><div><span className="course-record-kicker">DATA NOTES</span><h2 id="course-source-title">Source notes</h2></div></div><ul>{selectedCourse.curriculumFlags.map((flag) => <li key={flag}>{flag}</li>)}</ul></section>}
          <aside className="course-record-workbook-note" role="note"><Info size={18}/><p>Credit hours are taken from the curriculum sheet’s Total Hours column. The workbook does not specify offering seasons; any saved season shown above should be confirmed against the academic offering plan.</p></aside>
        </div>
        <footer className="course-record-actions">{role === 'Administrator' ? <><button className="subtle-button" onClick={() => openCourseDialog(selectedCourse)}>Edit course</button><button className="danger-button" onClick={() => { setToast(''); setConfirmCourseDelete(selectedCourse); }}>Delete course</button></> : <p className="permission-note"><ShieldCheck size={14}/>Only Administrators can change catalogue records.</p>}</footer>
      </article>
    </WorkspacePage>}

    {courseDialog && <WorkspacePage title="Academic services" onBack={() => setCourseDialog(false)}><form role="region"  aria-label="Course" className="page-form course-modal" onSubmit={(event) => { event.preventDefault(); void mutate(() => saveCourse(event)); }} aria-busy={saving}><button type="button" className="modal-close" aria-label="Close" onClick={() => setCourseDialog(false)}><X size={17}/></button><div className="modal-icon"><BookOpen size={18}/></div><div className="eyebrow">COURSE CATALOGUE · FR-18—20</div><h2>{editingCourseId ? 'Edit course' : 'Add course'}</h2><p>Use structured course data so future offering workflows can reference this catalogue.</p><div className="course-form-grid"><label><span className="field-label">Course code</span><input className="form-input" type="text" placeholder="e.g. MET210" value={courseDraft.code} onChange={(event) => setCourseDraft((current) => ({...current,code:event.target.value}))} autoFocus/>{courseErrors.code && <span className="field-hint">{courseErrors.code}</span>}</label><label><span className="field-label">Course name</span><input className="form-input" type="text" value={courseDraft.name} onChange={(event) => setCourseDraft((current) => ({...current,name:event.target.value}))}/>{courseErrors.name && <span className="field-hint">{courseErrors.name}</span>}</label><label><span className="field-label">Credit hours</span><input className="form-input" type="number" min="0" step="0.5" value={courseDraft.creditHours} onChange={(event) => setCourseDraft((current) => ({...current,creditHours:event.target.value}))}/>{courseErrors.creditHours && <span className="field-hint">{courseErrors.creditHours}</span>}</label><label><span className="field-label">Course type</span><span className="assignment-select"><select value={courseDraft.type} onChange={(event) => setCourseDraft((current) => ({...current,type:event.target.value}))}><option value="">Select type</option><option value="core">Core</option><option value="elective">Elective</option><option value="huma">Huma</option></select><ChevronDown size={13}/></span>{courseErrors.type && <span className="field-hint">{courseErrors.type}</span>}</label><label><span className="field-label">Faculty / major</span><input className="form-input" type="text" placeholder="e.g. MET" value={courseDraft.major} onChange={(event) => setCourseDraft((current) => ({...current,major:event.target.value}))}/>{courseErrors.major && <span className="field-hint">{courseErrors.major}</span>}</label><label><span className="field-label">Recommended semester</span><input className="form-input" type="number" min="1" step="1" value={courseDraft.recommendedSemester} onChange={(event) => setCourseDraft((current) => ({...current,recommendedSemester:event.target.value}))}/>{courseErrors.recommendedSemester && <span className="field-hint">{courseErrors.recommendedSemester}</span>}</label><label><span className="field-label">Offering season</span><input className="form-input" type="text" placeholder="e.g. Winter" value={courseDraft.offeringSeason} onChange={(event) => setCourseDraft((current) => ({...current,offeringSeason:event.target.value}))}/>{courseErrors.offeringSeason && <span className="field-hint">{courseErrors.offeringSeason}</span>}</label><label><span className="field-label">Prerequisites</span><input className="form-input" type="text" placeholder="Comma-separated course codes" value={courseDraft.prerequisitesText} onChange={(event) => setCourseDraft((current) => ({...current,prerequisitesText:event.target.value}))}/>{courseErrors.prerequisitesText && <span className="field-hint">{courseErrors.prerequisitesText}</span>}</label></div><div className="modal-note"><ShieldCheck size={14}/><span>Prerequisites are saved as course-code references. Add a prerequisite course to the catalogue first.</span></div>{toast && <p className="identity-error" role="alert">{toast}</p>}<button className="btn-primary modal-submit" type="submit" disabled={saving}>{editingCourseId ? 'Save course changes' : 'Add course'} <ArrowRight size={15}/></button></form></WorkspacePage>}

    {importDialog && <WorkspacePage title="Academic services" onBack={() => setImportDialog(false)}><div role="region"  aria-label="Import courses" className="page-form course-modal"><button className="modal-close" aria-label="Close" onClick={() => setImportDialog(false)}><X size={17}/></button><div className="modal-icon"><ArrowDownUp size={18}/></div><div className="eyebrow">COURSE CATALOGUE · FR-128</div><h2>Import courses from CSV</h2><p>Validate the entire file before adding or updating any catalogue records.</p><div className="modal-note"><ShieldCheck size={14}/><span><b>Required header:</b> {csvCourseColumns.join(', ')}<br/><b>Prerequisites:</b> separate multiple course codes with semicolons inside the CSV field.</span></div><label className="file-input"><span>{importFileName || 'Choose a CSV file'}</span><input type="file" accept=".csv,text/csv" onChange={(event) => { readCourseImport(event.target.files?.[0]); event.target.value = ''; }}/><span className="subtle-button">Choose file</span></label>{importErrors.length > 0 && <div className="import-errors">{importErrors.map((error,index) => <div className="import-error" key={`${error.row}-${index}`}><b>{error.row === 'Header' ? 'Header' : `Row ${error.row}`}</b><span>{error.messages.join(' ')}</span></div>)}</div>}{importPreview && importCounts && <div className="import-ready"><Check size={16}/><span><b>{importPreview.length} rows are valid.</b> {importCounts.created} will be created and {importCounts.updated} will be updated.</span></div>}{toast && <p className="identity-error" role="alert">{toast}</p>}<div className="modal-buttons"><button className="subtle-button" onClick={() => setImportDialog(false)}>Cancel</button><button className="btn-primary" disabled={saving || !importPreview || importErrors.length > 0} onClick={() => void mutate(applyCourseImport)}>Import valid file <ArrowRight size={15}/></button></div></div></WorkspacePage>}

    {confirmCourseDelete && createPortal(<div className="modal-backdrop course-delete-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !saving && setConfirmCourseDelete(null)}><div role="dialog" aria-modal="true" aria-label="Delete course" className="modal confirm-modal"><button className="modal-close" aria-label="Close" onClick={() => !saving && setConfirmCourseDelete(null)}><X size={17}/></button><div className="modal-icon warning"><X size={18}/></div><div className="eyebrow">COURSE CATALOGUE · FR-21</div><h2>Delete course?</h2><p><b>{confirmCourseDelete.code} · {confirmCourseDelete.name}</b> will be removed from the course catalogue.</p><div className="modal-note"><ShieldCheck size={14}/><span>Delete only courses that are no longer needed by other academic records.</span></div>{toast && <p className="identity-error" role="alert">{toast}</p>}<div className="modal-buttons"><button className="subtle-button" disabled={saving} onClick={() => setConfirmCourseDelete(null)}>Keep course</button><button className="danger-button" disabled={saving} onClick={() => void mutate(() => deleteCourse(confirmCourseDelete))}>Delete course</button></div></div></div>, document.body)}


    {toast && <p className="modal-note" role="status">{toast}</p>}
  </>;
}
