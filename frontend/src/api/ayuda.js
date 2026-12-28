import { API_URL } from "./config";

// Contacto del equipo administrador, configurado en el servidor (CONTACTO_SOPORTE).
// No vive en el repositorio porque este es publico.
export async function obtenerContactoSoporte() {
  const r = await fetch(`${API_URL}/ayuda/contacto`);
  if (!r.ok) throw new Error("Error obteniendo el contacto");
  return r.json();
}
