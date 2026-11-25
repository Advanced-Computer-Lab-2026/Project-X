import DataTable from '../components/ui/DataTable.jsx';
import React, { useEffect, useRef, useState } from 'react';

export function AssignedCourseDetails({ course, onClose }) {
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, [course.courseCode]);
  return <section className="advisor-panel" aria-label="Assigned course details" style={{ marginBottom: 19 }}>
    <div className="advisor-panel-head"><h3 ref={heading} tabIndex={-1}>{course.courseCode} · Assigned components</h3><button className="subtle-button" type="button" onClick={onClose}>Close details</button></div>
    {course.slots?.length ? <div className="student-table-wrap"><DataTable className="student-table">
      <thead><tr><th>COMPONENT</th><th>GROUP</th><th>DAY</th><th>TIME / PERIOD</th><th>LOCATION</th></tr></thead>
      <tbody>{['Lecture', 'Tutorial', 'Lab'].flatMap(type => course.slots.filter(slot => slot.type === type).map((slot, index) => <tr key={`${type}-${slot.slotId || slot._id || index}`}>
        <td>{type}</td><td>{slot.group || 'All'}</td><td>{slot.day || 'Not provided'}</td><td>{slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : slot.period ? `Period ${slot.period}` : 'Not provided'}</td><td>{slot.location || 'Not provided'}</td>
      </tr>))}</tbody>
    </DataTable></div> : <div className="empty-state" role="status"><b>Assigned sections are unavailable</b><span>Ask your advisor to complete this course’s lecture, tutorial and lab assignments.</span></div>}
  </section>;
}

export default function RegisteredCourses({ courses = [] }) {
  const [selectedCode, setSelectedCode] = useState('');
  const buttons = useRef(new Map());
  useEffect(() => { setSelectedCode(''); }, [courses]);
  const selected = courses.find(course => course.courseCode === selectedCode);
  const known = courses.every(course => Number.isFinite(course.creditHours) && course.creditHours > 0);
  const total = known ? courses.reduce((sum, course) => sum + course.creditHours, 0) : null;
  const close = () => { setSelectedCode(''); requestAnimationFrame(() => buttons.current.get(selectedCode)?.focus()); };
  return <>
    <div className="advisor-panel" style={{ marginBottom: 19 }}>
      <div className="advisor-panel-head"><h3>Registered courses</h3><span className="member-count">{courses.length} {courses.length === 1 ? 'COURSE' : 'COURSES'}</span></div>
      {courses.length ? <div className="student-table-wrap"><DataTable className="student-table">
        <thead><tr><th>COURSE CODE</th><th>COURSE NAME</th><th>CREDIT HOURS</th></tr></thead>
        <tbody>{courses.map(course => <tr key={course.courseCode} onClick={() => setSelectedCode(course.courseCode)}>
          <td><button type="button" className="text-button" aria-pressed={selectedCode === course.courseCode} ref={element => { if (element) buttons.current.set(course.courseCode, element); else buttons.current.delete(course.courseCode); }} onClick={() => setSelectedCode(course.courseCode)}>{course.courseCode}</button></td>
          <td><b>{course.courseName}</b></td><td>{Number.isFinite(course.creditHours) && course.creditHours > 0 ? course.creditHours : 'Not provided'}</td>
        </tr>)}</tbody>
        <tfoot><tr><td colSpan={2}><b>Total registered credit hours</b></td><td><b>{total ?? 'Unavailable — missing course credits'}</b></td></tr></tfoot>
      </DataTable></div> : <div className="empty-state"><b>No registered courses</b><span>No completed review-ready or processed schedule is available. Contact your advisor if you expect registered courses.</span><span>Total registered credit hours: 0</span></div>}
    </div>
    {selected && <AssignedCourseDetails course={selected} onClose={close}/>}
  </>;
}
