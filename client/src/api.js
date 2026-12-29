let token = localStorage.getItem('pg_token') || '';
let user = null;
try {
  user = JSON.parse(localStorage.getItem('pg_user') || 'null');
} catch {
  user = null;
}

export function getToken() {
  return token;
}

export function getUser() {
  return user;
}

export function saveSession(t, u) {
  token = t;
  user = u;
  localStorage.setItem('pg_token', t);
  localStorage.setItem('pg_user', JSON.stringify(u));
}

export function clearSession() {
  token = '';
  user = null;
  localStorage.removeItem('pg_token');
  localStorage.removeItem('pg_user');
}

export async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    ...opts,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
      ...(opts.headers || {}),
    },
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (res.status === 401) {
    clearSession();
    window.location.reload();
    throw new Error('session expired');
  }
  if (!res.ok) {
    const err = new Error(data.error || 'request failed (' + res.status + ')');
    err.status = res.status;
    throw err;
  }
  return data;
}
