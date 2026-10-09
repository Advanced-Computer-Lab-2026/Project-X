export function isStudentEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@student\.guc\.edu\.eg$/.test(email);
}
export function isAllowedIdentityEmail(email, student) {
  if (typeof email !== 'string') return false;
  return student ? isStudentEmail(email) : /^[^\s@]+@guc\.edu\.eg$/.test(email);
}
export function isLoginEmail(email) {
  return isStudentEmail(email) || (typeof email === 'string' && /^[^\s@]+@guc\.edu\.eg$/.test(email));
}
