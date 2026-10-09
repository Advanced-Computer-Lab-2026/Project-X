import React from 'react';
import { Activity, GraduationCap, Users } from 'lucide-react';

export default function Hero({ section, students, openWorkflows, pulseOpen, setPulseOpen, scrolled }) {
  return (
    <section className={`hero ${scrolled > 180 ? 'hero-scrolled' : ''}`} style={{'--parallax':`${Math.min(scrolled*.16,70)}px`}}>
      <div className="hero-grain"/><div className="hero-orbit orbit-one"/><div className="hero-orbit orbit-two"/><div className="hero-facet"/>
      <div className="hero-inner">
        <div className="breadcrumb"><span>ACADEMIC SERVICES</span><i>/</i><span>{section.toUpperCase()}</span></div>
        <div className="hero-copy">
          <div className="hero-kicker"><span className="kicker-line"/>A campus in motion · Fall 2026</div>
          <h1>{section === 'Students' ? <>Make room for<br/><em>every student.</em></> : section === 'Advisors' ? <>People who help<br/><em>students thrive.</em></> : <>See the whole<br/><em>campus picture.</em></>}</h1>
          <p>A thoughtful workspace for the people guiding every student's next step.</p>
          <div className="hero-meta">
            <span><Users size={14}/>{students.length} students in view</span>
            <span className="meta-divider"/>
            <span><Activity size={14}/>{openWorkflows} advising workflows active</span>
          </div>
        </div>
        <button className="hero-seal" onClick={() => setPulseOpen(!pulseOpen)} aria-label="Open campus pulse detail" title="Campus pulse">
          <span className="seal-ring"><span className="seal-guc">GUC</span><span className="seal-text">LEARN · LEAD · CREATE</span><GraduationCap size={21}/></span>
          <span className="seal-tip">{pulseOpen ? 'Winter term is underway' : 'CAMPUS PULSE · 01'}</span>
        </button>
      </div>
      <div className="hero-bottom"><span>REGISTRAR'S OFFICE</span><span>31° 26′ N · 30° 01′ E</span></div>
    </section>
  );
}
