import React, { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import BrandMark from './BrandMark.jsx';
import '../auth.css';

export default function AuthLayout({ children, showBrand = true }) {
  const [theme, setTheme] = useState('light');

  useEffect(() => {
    const savedTheme = localStorage.getItem('projectx-theme') === 'dark' ? 'dark' : 'light';
    setTheme(savedTheme);
    document.documentElement.dataset.theme = savedTheme;
  }, []);

  const toggleTheme = () => {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(nextTheme);
    localStorage.setItem('projectx-theme', nextTheme);
    document.documentElement.dataset.theme = nextTheme;
  };

  return <div className="app identity-page auth-visual-layout">
    <main className="login-screen auth-screen">
      <section className="login-art" aria-label="Academic services">
        <div className="hero-orbit orbit-one"/>
        <div className="hero-orbit orbit-two"/>
        <div className="hero-facet"/>
        <div className="login-art-copy">
          <span>GERMAN UNIVERSITY IN CAIRO</span>
          <h1>Make room for<br/><em>every student.</em></h1>
          <p>A considered workspace for the people guiding each student’s next step.</p>
        </div>
        <div className="login-art-footer">PROJECT-X <i>·</i> CAMPUS REGISTRY</div>
      </section>
      <section className="auth-panel" aria-label="Account access">
        <button 
          className="icon-button" 
          onClick={toggleTheme} 
          aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
          style={{ position: 'absolute', top: '1.5rem', right: '1.5rem' }}
        >
          {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
        </button>
        {showBrand && <a className="brand auth-brand" href="#home" aria-label="Project-X home">
          <BrandMark/><span className="brand-copy"><strong>PROJECT-X</strong><small>STUDENT &amp; ADVISOR SERVICES</small></span>
        </a>}
        {children}
      </section>
    </main>
  </div>;
}
