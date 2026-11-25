import React, { Children, cloneElement, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

// Pagination stays outside the table so existing headings, totals and row actions remain intact.
export default function DataTable({ children, pageSize = 10, ...props }) {
  const [page, setPage] = useState(1);
  const sections = Children.toArray(children);
  const body = sections.find(child => child.type === 'tbody');
  const rows = Children.toArray(body?.props.children);
  const signature = rows.map(row => row.key).join('|');
  useEffect(() => setPage(1), [signature]);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages);
  return <>
    <table {...props}>{sections.map(child => child === body
      ? cloneElement(body, {}, rows.slice((current - 1) * pageSize, current * pageSize)) : child)}</table>
    {rows.length > pageSize && <nav className="data-pagination" aria-label="Table pages">
      <span>{(current - 1) * pageSize + 1}-{Math.min(current * pageSize, rows.length)} of {rows.length}</span>
      <button type="button" className="icon-button" aria-label="Previous table page" disabled={current === 1} onClick={() => setPage(current - 1)}><ChevronLeft size={17}/></button>
      <span>Page {current} of {pages}</span>
      <button type="button" className="icon-button" aria-label="Next table page" disabled={current === pages} onClick={() => setPage(current + 1)}><ChevronRight size={17}/></button>
    </nav>}
  </>;
}
