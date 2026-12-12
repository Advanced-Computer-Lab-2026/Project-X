import { request } from '../api.js';

const toQuery = (params = {}) => {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && String(value).trim() !== '' && value !== false) {
      qs.set(key, String(value).trim());
    }
  });
  const str = qs.toString();
  return str ? `?${str}` : '';
};

// Catalogue (students and Administrators)
export const getLibraryFilters = (signal) => request('/library/filters', { signal });
export const getLibraryBooks = (params = {}, signal) => request(`/library/books${toQuery(params)}`, { signal });

// Students
export const getMyLoans = (view = 'current', signal) => request(`/library/loans/me${toQuery({ view })}`, { signal });
export const borrowBook = (bookId, days) => request(`/library/books/${encodeURIComponent(bookId)}/borrow`, { method: 'POST', body: { days } });
export const joinWaitingList = (bookId) => request(`/library/books/${encodeURIComponent(bookId)}/queue`, { method: 'POST', body: {} });
export const leaveWaitingList = (bookId) => request(`/library/books/${encodeURIComponent(bookId)}/queue`, { method: 'DELETE' });
export const claimOffer = (entryId, days) => request(`/library/waitlist/${encodeURIComponent(entryId)}/claim`, { method: 'POST', body: { days } });
export const reportReturned = (loanId) => request(`/library/loans/${encodeURIComponent(loanId)}/return`, { method: 'POST', body: {} });
export const extendLoan = (loanId, extraDays) => request(`/library/loans/${encodeURIComponent(loanId)}/extend`, { method: 'POST', body: { extraDays } });

// Administrators
export const getAdminLoans = (params = {}, signal) => request(`/library/admin/loans${toQuery(params)}`, { signal });
export const lookupStudent = (studentId) => request(`/library/admin/students/${encodeURIComponent(studentId)}`);
export const confirmReturn = (loanId) => request(`/library/admin/loans/${encodeURIComponent(loanId)}/confirm-return`, { method: 'POST', body: {} });
export const denyReturn = (loanId) => request(`/library/admin/loans/${encodeURIComponent(loanId)}/deny-return`, { method: 'POST', body: {} });
export const createBook = (book) => request('/library/admin/books', { method: 'POST', body: book });
export const updateBook = (bookId, book) => request(`/library/admin/books/${encodeURIComponent(bookId)}`, { method: 'PATCH', body: book });
export const removeBook = (bookId) => request(`/library/admin/books/${encodeURIComponent(bookId)}`, { method: 'DELETE' });
