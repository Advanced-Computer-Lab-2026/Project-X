import React, { useEffect } from 'react';
import BrandMark from './BrandMark.jsx';
import '../auth.css';

export default function AuthLayout({ children }) {
  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.getItem('projectx-theme') === 'dark' ? 'dark' : 'light';
  }, []);
  return <div className="app identity-page">
    <header className="topbar"><div className="brand"><BrandMark/><span className="brand-copy"><strong>PROJECT-X</strong><small>GERMAN UNIVERSITY IN CAIRO</small></span></div></header>
    <main className="identity-main">{children}</main>
    <footer className="identity-footer">PROJECT-X · GERMAN UNIVERSITY IN CAIRO</footer>
  </div>;
}
