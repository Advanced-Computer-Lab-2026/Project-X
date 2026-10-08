const baseURL = (import.meta.env?.VITE_API_URL || 'http://localhost:4000/api').replace(/\/$/, '');

async function request(path, { method = 'GET', body, signal } = {}) {
  const token = localStorage.getItem('token');
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(`${baseURL}${path}`, {
      method, headers, signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Cannot reach the server. Check your connection and that the backend is running, then try again.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.message || 'The request failed. Please try again.');
    error.status = response.status;
    throw error;
  }
  if (!data) throw new Error('The server returned an unexpected response. Please try again.');
  return { data };
}

// Reference-style get/post interface using native fetch; no extra package needed.
export const api = {
  get: (path, options) => request(path, options),
  post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
};
