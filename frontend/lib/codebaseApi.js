// Workspace-approved codebase API.  The server is the authority for every decision here; this tiny
// client only drives Settings and the Act preflight UI.
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.detail || data.error || `Request failed (${res.status})`);
    error.status = res.status;
    throw error;
  }
  return data;
}

export const codebaseApi = {
  status: () => call('/api/codebases/act'),
  githubRepositories: () => call('/api/codebases/github-repositories'),
  select: (repo_full_name) => call('/api/codebases/act', { method: 'POST', body: { repo_full_name } }),
  clear: () => call('/api/codebases/act', { method: 'DELETE' }),
};

export default codebaseApi;
