import React, { useEffect, useRef, useState } from 'react';
import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import { getAcademicTerms } from '../api.js';
import { createMandatoryRemovalRequest, getMandatoryRemovalContext } from './api.js';

const codeKey = value => String(value || '').replace(/\s+/g, '').toUpperCase();
const failureText = error => `${error.message} ${error.hint || ''}`.trim();

export default function MandatoryRemovalRequest({ student, course, termId = '', reasonCategories, onClose, onSubmitted }) {
  const [studentId, setStudentId] = useState(student?.studentId || '');
  const [context, setContext] = useState(null);
  const [courseCode, setCourseCode] = useState('');
  const [academicTermId, setAcademicTermId] = useState(termId);
  const [terms, setTerms] = useState([]);
  const [termsLoading, setTermsLoading] = useState(true);
  const [termsError, setTermsError] = useState('');
  const [termsAttempt, setTermsAttempt] = useState(0);
  const [reasonCategory, setReasonCategory] = useState('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const lookupController = useRef(null);

  useEffect(() => {
    let current = true;
    setTermsLoading(true); setTermsError('');
    getAcademicTerms().then(list => {
      if (!current) return;
      setTerms(list);
      setAcademicTermId(value => list.some(term => term.id === value) ? value : '');
    }).catch(error => { if (current) setTermsError(failureText(error)); })
      .finally(() => { if (current) setTermsLoading(false); });
    return () => { current = false; };
  }, [termsAttempt]);

  async function findStudent(value, initialCourse = '') {
    lookupController.current?.abort();
    const controller = new AbortController();
    lookupController.current = controller;
    setLoading(true); setError(''); setContext(null); setCourseCode(''); setReasonCategory(''); setReason('');
    try {
      const data = await getMandatoryRemovalContext(value.trim(), controller.signal);
      if (controller.signal.aborted) return;
      setContext(data); setStudentId(data.student.studentId);
      const match = data.candidates.find(item => codeKey(item.courseCode) === codeKey(initialCourse));
      if (match && !match.pending) setCourseCode(match.courseCode);
    } catch (error) {
      if (!controller.signal.aborted) setError(failureText(error));
    } finally { if (!controller.signal.aborted) setLoading(false); }
  }

  useEffect(() => {
    if (student?._id) void findStudent(student._id, course?.courseCode);
    return () => lookupController.current?.abort();
  }, [student?._id]);

  const selectedCourse = context?.candidates.find(item => item.courseCode === courseCode);
  const issue = selectedCourse?.reasons?.find(item => item.category === reasonCategory)?.issue;
  const category = reasonCategories.find(item => item.value === reasonCategory);

  async function submit(event) {
    event.preventDefault();
    if (!selectedCourse || selectedCourse.pending || issue) return;
    setSubmitting(true); setError('');
    try {
      const result = await createMandatoryRemovalRequest({ studentId: context.student._id, academicTermId, courseCode, reasonCategory, reason: reason.trim() });
      onSubmitted?.(result); onClose();
    } catch (error) { setError(failureText(error)); }
    finally { setSubmitting(false); }
  }

  return <WorkspacePage title="Request course removal" label="Back" pageClassName="removal-request-form-page" onBack={onClose}>
    <div className="removal-request-form-shell">
      <header><div className="eyebrow">ADVISING · MANDATORY COURSES</div><h1>Request course removal</h1>
        <p>Ask the Coordinator to remove a course from mandatory scheduling. An unpassed course still counts toward graduation requirements.</p></header>
      {error && <p className="removal-form-error" role="alert">{error}</p>}
      <form className="removal-student-lookup" onSubmit={event => { event.preventDefault(); void findStudent(studentId); }}>
        <label htmlFor="removal-student-id">Student ID<input id="removal-student-id" value={studentId} placeholder="e.g. 63-20101" required disabled={submitting}
          onChange={event => { lookupController.current?.abort(); setStudentId(event.target.value); setContext(null); setLoading(false); }}/></label>
        <button className="subtle-button" type="submit" disabled={loading || submitting || !studentId.trim()}>{loading ? 'Finding student…' : 'Find student'}</button>
      </form>
      {!context && !loading && <p className="field-hint">Enter the ID of an advising student assigned to you. Their mandatory courses will appear here.</p>}
      {context && <form className="removal-request-fields" onSubmit={submit}>
        <div className="removal-student-context"><b>{context.student.fullName} · {context.student.studentId}</b><span>{context.student.major} · Semester {context.student.semester}</span></div>
        <dl className="removal-evidence"><div><dt>Completed hours</dt><dd>{context.evidence.completedHours}</dd></div><div><dt>Failed courses</dt><dd>{context.evidence.failedCourseCount}</dd></div></dl>
        {context.candidates.length === 0 ? <p role="status">This student has no mandatory courses available for removal.</p> : <>
          <div className="removal-form-grid">
            <label>Mandatory course<select aria-label="Mandatory course" required value={courseCode} disabled={submitting} onChange={event => { setCourseCode(event.target.value); setReasonCategory(''); }}>
              <option value="">Choose a course</option>{context.candidates.map(item => <option key={item.courseCode} value={item.courseCode} disabled={item.pending}>{item.courseCode} · {item.courseName}{item.pending ? ' · Pending review' : ''}</option>)}
            </select></label>
            <label>Academic term<select aria-label="Academic term" required value={academicTermId} disabled={submitting || termsLoading || Boolean(termsError)} onChange={event => setAcademicTermId(event.target.value)}>
              <option value="">{termsLoading ? 'Loading terms…' : 'Choose a term'}</option>{terms.map(term => <option key={term.id} value={term.id}>{term.name}</option>)}
            </select></label>
          </div>
          {termsError && <p role="alert">{termsError} <button type="button" className="text-button" onClick={() => setTermsAttempt(value => value + 1)}>Retry terms</button></p>}
          {selectedCourse && <div className="removal-attempt-context"><p>Latest attempt: <b>{selectedCourse.status}</b> · {selectedCourse.term} {selectedCourse.academicYear}{selectedCourse.grade ? ` · ${selectedCourse.grade}` : ''}</p>
            <details><summary>Makeup history ({selectedCourse.evidence.makeupAttempts.length})</summary>{selectedCourse.evidence.makeupAttempts.length ? selectedCourse.evidence.makeupAttempts.map((item, index) => <p key={index}>{item.term} {item.academicYear} · {item.status}{item.grade ? ` · ${item.grade}` : ''}</p>) : <p>No makeup result is recorded for this course.</p>}</details></div>}
          <label>Reason category<select aria-label="Reason category" required value={reasonCategory} disabled={submitting || !selectedCourse} onChange={event => setReasonCategory(event.target.value)}>
            <option value="">Choose a reason</option>{reasonCategories.map(item => {
              const blocked = selectedCourse?.reasons?.find(entry => entry.category === item.value)?.issue;
              return <option key={item.value} value={item.value} disabled={Boolean(blocked)}>{item.label}{blocked ? ' · Not eligible' : ''}</option>;
            })}
          </select></label>
          {selectedCourse?.reasons.some(item => item.issue) && <details className="removal-reason-limits"><summary>Why some reasons are unavailable</summary>{selectedCourse.reasons.filter(item => item.issue).map(item => <p key={item.category}>{item.issue.message} {item.issue.hint}</p>)}</details>}
          {category && <p className="field-hint">{category.hint}</p>}
          {issue && <p className="removal-form-error" role="alert">{issue.message} {issue.hint}</p>}
          {reasonCategory === 'Deferral (Restricted CS/Math/Physics Course Pair)' && <p className="field-hint">Identify both course codes in your explanation. The Coordinator must verify the pair against the official academic rules.</p>}
          <label>Academic justification<textarea required maxLength={2000} rows={4} value={reason} disabled={submitting} onChange={event => setReason(event.target.value)} placeholder="Explain the academic reason for this request."/></label>
        </>}
        <div className="removal-request-form-actions"><button className="subtle-button" type="button" disabled={submitting} onClick={onClose}>Cancel</button><button className="btn-primary" type="submit"
          disabled={submitting || loading || termsLoading || Boolean(termsError) || !selectedCourse || selectedCourse.pending || !academicTermId || !reasonCategory || !reason.trim() || Boolean(issue)}>{submitting ? 'Submitting…' : 'Submit for Coordinator review'}</button></div>
      </form>}
    </div>
  </WorkspacePage>;
}
