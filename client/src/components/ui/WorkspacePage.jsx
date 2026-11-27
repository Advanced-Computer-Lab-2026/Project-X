import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft } from 'lucide-react';

const pageStack = [];
export default function WorkspacePage({ children, onBack, label = 'Back', title = 'Workspace page', pageClassName = '' }) {
  const top = useRef(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousScroll = window.scrollY;
    const page = top.current.parentElement;
    if (pageStack.length) pageStack[pageStack.length - 1].hidden = true;
    pageStack.push(page);
    document.body.classList.add('workspace-page-open');
    window.scrollTo(0, 0);
    top.current?.focus();
    return () => {
      const index = pageStack.indexOf(page);
      if (index >= 0) pageStack.splice(index, 1);
      if (pageStack.length) pageStack[pageStack.length - 1].hidden = false;
      if (!pageStack.length) document.body.classList.remove('workspace-page-open');
      window.scrollTo(0, previousScroll);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);
  return createPortal(<main className={`workspace-page ${pageClassName}`.trim()} aria-label={title}>
    <button ref={top} type="button" className="back-button" onClick={onBack}><ArrowLeft size={17}/>{label}</button>
    {children}
  </main>, document.body);
}
