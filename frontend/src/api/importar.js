import { API_URL } from "./config";
import { fechaLocalISO } from "../utils/fechas";

export async function importarExcel(file) {
  const fd = new FormData();
  fd.append("archivo", file);
  const res = await fetch(`${API_URL}/importar`, { method: "POST", body: fd });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `Error ${res.status}`);
  return body;
}

export async function importarParcial(seccion, file) {
  const fd = new FormData();
  fd.append("archivo", file);
  const res = await fetch(`${API_URL}/importar/${seccion}`, { method: "POST", body: fd });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `Error ${res.status}`);
  return body;
}

export async function descargarPlantilla() {
  await descargarArchivo(`${API_URL}/plantilla`, "plantilla_importacion.xlsx");
}

export async function descargarPlantillaParcial(seccion) {
  await descargarArchivo(`${API_URL}/plantilla/${seccion}`, `plantilla_${seccion}.xlsx`);
}

export async function descargarBackup() {
  const fecha = fechaLocalISO();
  await descargarArchivo(`${API_URL}/backup`, `inventario_backup_${fecha}.db`);
}

export async function descargarArchivo(url, nombre) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("Error descargando el archivo");
  const blob = await r.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = nombre;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 100);
}
