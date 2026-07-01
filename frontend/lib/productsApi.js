// Products API client — per-workspace product containers (workspace-scoped via the session cookie).
// A product holds { id, name, area, color, status, owner, description,
//   integrations:{slug:bool}  (the per-integration coverage toggle), created_at, updated_at }.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body = null } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const detail = (data && (data.detail || data.error || data.message)) || `Request failed (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function listProducts() {
  const data = await call('/api/products');
  return (data && data.products) || [];
}

export async function createProduct(fields) {
  const data = await call('/api/products', { method: 'POST', body: fields });
  if (!data?.ok || !data.product) throw new Error(data?.error || 'Could not create the product');
  return data.product;
}

export async function updateProduct(id, fields) {
  const data = await call(`/api/products/${encodeURIComponent(id)}`, { method: 'POST', body: fields });
  if (!data?.ok || !data.product) throw new Error(data?.error || 'Could not update the product');
  return data.product;
}

// status ∈ 'enabled' (added, feeds) | 'disabled' (added, paused) | 'removed' (un-added)
export async function setProductIntegration(id, slug, status) {
  const data = await call(`/api/products/${encodeURIComponent(id)}/integration`, {
    method: 'POST', body: { slug, status },
  });
  if (!data?.ok || !data.product) throw new Error(data?.error || 'Could not update coverage');
  return data.product;
}

// Replace the product's whole workflow set (the Settings → Workflows editor).
export async function setProductWorkflows(id, workflows) {
  const data = await call(`/api/products/${encodeURIComponent(id)}/workflows`, {
    method: 'POST', body: { workflows },
  });
  if (!data?.ok || !data.product) throw new Error(data?.error || 'Could not save workflows');
  return data.product;
}

export async function deleteProduct(id) {
  const data = await call(`/api/products/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!data?.ok) throw new Error(data?.error || 'Could not delete the product');
  return true;
}

export default { listProducts, createProduct, updateProduct, setProductIntegration, setProductWorkflows, deleteProduct };
