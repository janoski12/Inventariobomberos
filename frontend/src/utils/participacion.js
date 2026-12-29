// Lo que este teléfono recuerda de una revisión de carro. Si el navegador no deja
// guardar (modo privado), dura lo que la página abierta.
function leer(almacen, llave) {
  try { return JSON.parse(almacen().getItem(llave)); } catch { return null; }
}
function guardar(almacen, llave, valor) {
  try {
    if (valor === null) almacen().removeItem(llave);
    else almacen().setItem(llave, JSON.stringify(valor));
  } catch { /* sin almacenamiento */ }
}
const permanente = () => localStorage;
const deEstaPestana = () => sessionStorage;

// El grupo en que está, por carro: { clave, nombre, codigo }. Permanente, para no
// perderlo si la página se recarga, el teléfono se bloquea o se vuelve a escanear el QR.
export const leerParticipacion = (carroId) => leer(permanente, `revision-grupo-${carroId}`);
export const guardarParticipacion = (carroId, participacion) => guardar(permanente, `revision-grupo-${carroId}`, participacion);

// Quién hace la revisión individual: { bombero_id, numero_registro, nombre }. Solo
// aguanta recargas: cada revisión que empieza vuelve a preguntar quién es.
export const leerRevisor = (carroId) => leer(deEstaPestana, `revision-individual-${carroId}`);
export const guardarRevisor = (carroId, revisor) => guardar(deEstaPestana, `revision-individual-${carroId}`, revisor);

// El último N° de registro usado, para dejarlo ya escrito
export const registroRecordado = () => leer(permanente, "revision-registro") ?? "";
export const recordarRegistro = (registro) => guardar(permanente, "revision-registro", registro);

// "KMR482" se muestra y se dicta como "KMR 482"
export const formatoCodigo = (codigo) => `${codigo.slice(0, 3)} ${codigo.slice(3)}`;
