import { API_URL } from "./config";

// Cliente para el formulario publico de revision de carros (sin login).
async function request(url, options) {
  const res = await fetch(url, options).catch(() => {
    throw new Error("No hay conexión con el servidor. Revisa que tu teléfono esté en la red del cuartel e inténtalo de nuevo.");
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    // status permite distinguir un rechazo del servidor de un corte de red
    throw Object.assign(new Error(body?.error ?? `Error ${res.status}`), { status: res.status });
  }
  return res.json();
}

const json = (payload) => ({
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload),
});

export function obtenerCarroPublico(id) {
  return request(`${API_URL}/carros-publico/${id}`);
}

// Con la clave de participante, la revisión queda en el grupo de esa persona
export function enviarRevision(id, payload, clave) {
  const opciones = json(payload);
  if (clave) opciones.headers["x-participante"] = clave;
  return request(`${API_URL}/carros-publico/${id}/revisiones`, { method: "POST", ...opciones });
}

// Quién tiene ese N° de registro: { id, nombre }
export function buscarBombero(id, numero_registro) {
  return request(`${API_URL}/carros-publico/${id}/identificar`, { method: "POST", ...json({ numero_registro }) });
}

export function iniciarGrupo(id, payload) {
  return request(`${API_URL}/carros-publico/${id}/grupos`, { method: "POST", ...json(payload) });
}

export function unirseAGrupo(id, payload) {
  return request(`${API_URL}/carros-publico/${id}/grupos/unirse`, { method: "POST", ...json(payload) });
}

export function obtenerGrupo(id, clave) {
  return request(`${API_URL}/carros-publico/${id}/grupo`, { headers: { "x-participante": clave } });
}
