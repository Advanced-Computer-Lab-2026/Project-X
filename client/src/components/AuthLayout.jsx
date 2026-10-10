import React, { useEffect } from 'react';
import BrandMark from './BrandMark.jsx';
import '../auth.css';

export default function AuthLayout({ children, showBrand = true }) {
  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.getItem('projectx-theme') === 'dark' ? 'dark' : 'light';
  }, []);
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
        {showBrand && <a className="brand auth-brand" href="#home" aria-label="Project-X home">
          <BrandMark/><span className="brand-copy"><strong>PROJECT-X</strong><small>STUDENT &amp; ADVISOR SERVICES</small></span>
        </a>}
        {children}
      </section>
    </main>
  </div>;
}
