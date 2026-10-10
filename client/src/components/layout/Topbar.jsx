import React from 'react';
import { Bell, ChevronDown, Moon, Sun } from 'lucide-react';
import BrandMark from '../shared/BrandMark';

export default function Topbar({ section, setSection, dark, setDark }) {
  return (
    <header className="topbar">
      <a className="brand" href="#home" aria-label="Project-X campus registry home">
        <BrandMark/><span className="brand-copy"><strong>PROJECT-X</strong><small>GERMAN UNIVERSITY IN CAIRO</small></span>
      </a>
      <nav className="main-nav" aria-label="Main navigation">
        <button className={section === 'Overview' ? 'nav-item current' : 'nav-item'} onClick={() => setSection('Overview')}>Overview</button>
        <button className={section === 'Students' ? 'nav-item current' : 'nav-item'} onClick={() => {setSection('Students');}}>Students</button>
        <button className={section === 'Advisors' ? 'nav-item current' : 'nav-item'} onClick={() => {setSection('Advisors');}}>Advisors</button>
        <button className="nav-item disabled-nav" title="Academic setup is owned by another module">Academic</button>
      </nav>
      <div className="header-actions">
        <span className="term-chip"><span className="online-dot"/>Winter 2026</span>
        <button className="icon-button" aria-label="Toggle dark mode" onClick={() => setDark(!dark)}>{dark ? <Sun size={17}/> : <Moon size={17}/>}</button>
        <button className="icon-button" aria-label="Notifications"><Bell size={17}/><i className="notification-dot"/></button>
        <div className="user-menu"><span className="user-avatar">H</span><span className="user-name">Hicham</span><ChevronDown size={14}/></div>
      </div>
    </header>
  );
}
