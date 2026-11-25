import React from 'react';
import { GraduationCap } from 'lucide-react';

export default function CampusBanner({ student, name, section = 'Dashboard', children }) {
  return <section className="hero campus-banner">
    <div className="hero-grain"/><div className="hero-orbit orbit-one"/><div className="hero-orbit orbit-two"/><div className="hero-facet"/>
    <div className="hero-inner">
      <div className="breadcrumb"><span>ACADEMIC SERVICES</span><i>/</i><span>{section.toUpperCase()}</span></div>
      <div className="hero-copy">
        <div className="hero-kicker"><span className="kicker-line"/>A campus in motion · Fall 2026</div>
        <h1>{student ? <>Welcome back,<br/><em>{name.split(' ')[0]}.</em></> : <>Make room for<br/><em>every student.</em></>}</h1>
        <p>{student ? 'Your academic journey, all in one place.' : 'A thoughtful workspace for the people guiding every student’s next step.'}</p>
        {children && <div className="hero-meta">{children}</div>}
      </div>
      <div className="hero-seal" aria-hidden="true"><span className="seal-ring"><span className="seal-guc">GUC</span><span className="seal-text">LEARN · LEAD · CREATE</span><GraduationCap size={21}/></span><span className="seal-tip">CAMPUS PULSE · 01</span></div>
    </div>
    <div className="hero-bottom"><span>{student ? 'MY CAMPUS' : 'REGISTRAR’S OFFICE'}</span><span>GERMAN UNIVERSITY IN CAIRO</span></div>
  </section>;
}
