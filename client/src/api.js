const defaultApiHost = typeof window !== 'undefined' && window.location.hostname
  ? window.location.hostname
  : 'localhost';
const API_BASE = (import.meta.env?.VITE_API_URL || `http://${defaultApiHost}:4000/api`).replace(/\/$/, '');
const sessionInvalidListeners = new Set();
export function onSessionInvalid(listener) {
  sessionInvalidListeners.add(listener);
  return () => sessionInvalidListeners.delete(listener);
}
function checkSession(response, path, token, authorization) {
  const publicAuthRequest = path === '/auth/login' || path.startsWith('/auth/password-reset/');
  if (response.status !== 401 || publicAuthRequest || !token ||
      authorization !== `Bearer ${token}` || localStorage.getItem('token') !== token) return;
  for (const listener of sessionInvalidListeners) listener(token);
}
export class ApiError extends Error { constructor(message,hint='',code='REQUEST_FAILED',status=0){super(message);this.name='ApiError';this.hint=hint;this.code=code;this.status=status;} }
export async function request(path,{method='GET',body,signal,headers:extraHeaders={},responseType='json'}={}){const headers={Accept:'application/json',...extraHeaders};const token=localStorage.getItem('token');if(token)headers.Authorization='Bearer '+token;if(body!==undefined)headers['Content-Type']='application/json';let response;try{response=await fetch(API_BASE+path,{method,headers,signal,credentials:'include',body:body===undefined?undefined:JSON.stringify(body)});}catch(error){if(error.name==='AbortError')throw error;throw new ApiError('Cannot reach the server.','Make sure the backend is running at localhost:4000, then retry.','NETWORK_ERROR');}checkSession(response,path,token,headers.Authorization);if(response.ok&&responseType==='blob')return response.blob();const payload=response.status===204?null:await response.json().catch(()=>null);if(!response.ok||payload?.success===false){const e=payload?.error||{};throw new ApiError(e.message||payload?.message||'Request failed ('+response.status+').',e.hint||'Review the request and retry; contact support if the problem continues.',e.code,response.status);}return payload&&Object.hasOwn(payload,'data')?payload.data:payload;}
export const api={get:async(path,options)=>({data:await request(path,options)}),post:async(path,body,options)=>({data:await request(path,{...options,method:'POST',body})})};
const dateValue=v=>typeof v==='string'?v.slice(0,10):v;const normalizeTerm=t=>({...t,id:t.id||t._id,termStart:dateValue(t.termStart),termEnd:dateValue(t.termEnd),teachingStart:dateValue(t.teachingStart),teachingEnd:dateValue(t.teachingEnd),advisingDeadline:dateValue(t.advisingDeadline),swapDeadline:dateValue(t.swapDeadline)});const normalizeCourse=c=>({...c,id:c.id||c._id,prerequisites:c.prerequisites||[]});
export const getAcademicTerms=async()=>(await request('/academic-terms')).map(normalizeTerm);export const createAcademicTerm=async(t)=>normalizeTerm(await request('/academic-terms',{method:'POST',body:t}));export const updateAcademicTerm=async(id,t)=>normalizeTerm(await request('/academic-terms/'+id,{method:'PATCH',body:t}));export const getCourses=async()=>(await request('/courses')).map(normalizeCourse);export const createCourse=async(c)=>normalizeCourse(await request('/courses',{method:'POST',body:c}));export const updateCourse=async(id,c)=>normalizeCourse(await request('/courses/'+id,{method:'PATCH',body:c}));export const deleteCourse=id=>request('/courses/'+id,{method:'DELETE'});export const importCourses=async(courses)=>{const result=await request('/courses/import',{method:'POST',body:{courses}});return {...result,courses:(result.courses||[]).map(normalizeCourse)};};
