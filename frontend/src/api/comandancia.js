import { API_URL } from "./config";
import { descargarArchivo } from "./importar";

async function request(url, options) {
  const res = await fetch(url, options);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `Error ${res.status}`);
  return body;
}

// Qué saldría en el informe anual y de qué archivo se están tomando los valores
export function obtenerResumenComandancia() {
  return request(`${API_URL}/comandancia`);
}

// Carga el informe del año anterior (reemplaza al que hubiera) y devuelve el nuevo resumen
export function cargarInformeAnterior(file) {
  const fd = new FormData();
  fd.append("archivo", file);
  return request(`${API_URL}/comandancia/informe`, { method: "POST", body: fd });
}

export function exportarComandancia(anio) {
  return descargarArchivo(`${API_URL}/comandancia/exportar?anio=${anio}`, `INVENTARIO GENERAL DECIMA COMPAÑIA ${anio}.xlsx`);
}
