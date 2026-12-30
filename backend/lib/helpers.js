const multer = require("multer");
const crypto = require("crypto");
const db = require("../db");

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const ESTADOS_ITEM       = ["OPERATIVO", "MANTENCION", "FUERA_SERVICIO", "BAJA"];
const CRITICIDADES       = ["BAJA", "MEDIA", "ALTA"];
const CATEGORIAS         = ["EPP", "TRAUMA", "HERRAMIENTA", "COMUNICACION", "OTRO"];
const ESTADOS_BOMBERO    = ["ACTIVO", "INACTIVO"];
const TIPOS_UBICACION    = ["BODEGA", "SALA", "SALON", "CONTAINER", "CARRO", "CASILLERO", "OTRO"];
const TIPOS_CONTROL      = ["INSPECCION", "MANTENCION", "CERTIFICACION", "OTRO"];
const RESULTADOS_CONTROL = ["APROBADO", "RECHAZADO", "PENDIENTE"];
const ESTADOS_ASIGNACION = ["PENDIENTE", "CONFIRMADA", "CANCELADA"];
const RESULTADOS_REVISION = ["OK", "FALLA", "FALTANTE"];
const EXT_DOCUMENTO      = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };

// Prefijo del código de item según su categoría (mismo esquema que ya usan
// los datos de ejemplo y las plantillas de importación: EPP-0001, TRM-0001...)
const PREFIJO_CODIGO_ITEM = {
    EPP: "EPP",
    TRAUMA: "TRM",
    HERRAMIENTA: "HRR",
    COMUNICACION: "COM",
    OTRO: "OTR",
};

// Contraseña temporal aleatoria para usuarios nuevos (o al resetear la de
// otro usuario): 10 caracteres, sin 0/O/1/l/I para que no se preste a
// confusión al transcribirla a mano o dictarla por teléfono.
function generarPasswordTemporal(longitud = 10) {
    const alfabeto = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
    const bytes = crypto.randomBytes(longitud);
    let out = "";
    for (let i = 0; i < longitud; i++) out += alfabeto[bytes[i] % alfabeto.length];
    return out;
}

function isNil(v) {
    return v === null || v === undefined;
}

function cleanText(v) {
    if (isNil(v)) return null;
    const s = String(v).trim();
    return s.length ? s : null;
}

// Mismas mayúsculas/minúsculas, tildes y espacios -> misma clave. No normaliza
// el VALOR (eso lo decide canonizarValorLibre); solo lo compara.
function normalizarComparable(s) {
    return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").trim().replace(/\s+/g, " ").toUpperCase();
}

// Campos de texto libre (no son un enum, como categoria/estado) donde ya
// pasó que el mismo valor terminó escrito de formas distintas (p.ej. "MSA" /
// "msa", "Casco" / "CASCO") — ver auditorías de inventario de sept-2026.
const CAMPOS_CANONIZABLES_ITEM = ["subcategoria", "marca", "modelo", "talla"];

// Si ya existe en item.<campo> un valor equivalente a `valor` (mismo texto sin
// distinguir mayúsculas/tildes/espacios), devuelve ESE valor tal como está
// guardado, para no crear una variante nueva del mismo dato. Si no hay ningún
// valor parecido, deja pasar `valor` tal cual: no restringe vocabulario nuevo,
// solo evita repetir uno que ya existe de otra forma. Se usa al crear/editar
// items (routes/items.js) y al importar desde Excel (routes/importar.js), que
// son los tres lugares donde se escribe alguno de estos campos.
function canonizarValorLibre(campo, valor) {
    const limpio = cleanText(valor);
    if (!limpio) return null;
    if (!CAMPOS_CANONIZABLES_ITEM.includes(campo)) return limpio;

    const clave = normalizarComparable(limpio);
    const existentes = db.prepare(`SELECT DISTINCT ${campo} AS v FROM item WHERE ${campo} IS NOT NULL`).all();
    const igual = existentes.find((r) => normalizarComparable(r.v) === clave);
    return igual ? igual.v : limpio;
}

function badRequest(res, message) {
    return res.status(400).json({ error: message });
}

function notFound(res, message) {
    return res.status(404).json({ error: message });
}

function conflict(res, message) {
    return res.status(409).json({ error: message });
}

function serverError(res, e, fallback = "Error en el servidor") {
    console.error(e);
    return res.status(500).json({ error: fallback });
}

// Fecha local del servidor en YYYY-MM-DD (toISOString daria la fecha UTC,
// que en Chile se adelanta un dia desde las 20:00-21:00)
function fechaLocalISO(offsetDias = 0) {
    const d = new Date(Date.now() + offsetDias * 86400000);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function normXlsx(v) {
    if (v === undefined || v === null) return "";
    return String(v).trim();
}

// Normaliza una celda de fecha de Excel a "YYYY-MM-DD" (o null).
// Acepta numeros de serie de Excel, objetos Date, "YYYY-MM-DD" y "DD/MM/YYYY".
function normFechaXlsx(v) {
    if (v === undefined || v === null || v === "") return null;
    if (typeof v === "number" && Number.isFinite(v)) {
        const d = new Date(Math.round((v - 25569) * 86400000));
        return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
    }
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    const s = String(v).trim();
    if (!s) return null;
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return null;
}

// Valida formato YYYY-MM-DD y que sea una fecha real de calendario
function esFechaValida(s) {
    if (typeof s !== "string") return false;
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const date = new Date(y, mo - 1, d);
    return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d;
}

// Formato razonable de correo (algo@dominio.ext, sin espacios, hasta 254
// caracteres). Solo revisa la forma: no verifica que la casilla exista.
function esCorreoValido(s) {
    return typeof s === "string" && s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

function parseXlsxBuffer(req, res) {
    if (!req.file) { badRequest(res, "No se recibió ningún archivo"); return null; }
    const ext = req.file.originalname.split(".").pop().toLowerCase();
    if (ext !== "xlsx" && ext !== "xls") { badRequest(res, "El archivo debe ser .xlsx o .xls"); return null; }
    return req.file.buffer;
}

// Describe donde estaba un item antes de moverlo o asignarlo (el "desde" de
// un movimiento): asignado a un bombero, ubicado en un lugar, o sin asignar.
function descripcionOrigenItem(item) {
    if (item.asignado_bombero_id) {
        const bombero = db.prepare("SELECT nombre FROM bombero WHERE id=?").get(item.asignado_bombero_id);
        return `Asignado a ${bombero?.nombre ?? "Bombero desconocido"}`;
    }
    if (item.ubicacion_actual_id) {
        const ubicacion = db.prepare("SELECT nombre FROM ubicacion WHERE id=?").get(item.ubicacion_actual_id);
        return `Ubicado en ${ubicacion?.nombre ?? "Ubicación desconocida"}`;
    }
    return "Sin asignación";
}

// Próximo código disponible para un item de esta categoría: PREFIJO-0001,
// PREFIJO-0002... La numeración es propia de cada categoría y se calcula
// como el mayor número ya usado + 1 (no un conteo), para no repetirse aunque
// se hayan borrado items intermedios. Se recalcula en el momento de insertar
// (no solo al mostrar la vista previa) para no colisionar con creaciones
// simultáneas.
function siguienteCodigoItem(categoria) {
    const prefijo = PREFIJO_CODIGO_ITEM[categoria] ?? "OTR";
    const filas = db.prepare("SELECT codigo FROM item WHERE codigo LIKE ?").all(`${prefijo}-%`);
    const patron = new RegExp(`^${prefijo}-(\\d+)$`);
    let maximo = 0;
    for (const { codigo } of filas) {
        const m = codigo.match(patron);
        if (m) maximo = Math.max(maximo, Number(m[1]));
    }
    return `${prefijo}-${String(maximo + 1).padStart(4, "0")}`;
}

// Valida el archivo subido como acta de entrega firmada (foto o escaneo)
function parseDocumentoBuffer(req, res) {
    if (!req.file) { badRequest(res, "Debes subir el documento firmado"); return null; }
    const ext = req.file.originalname.split(".").pop().toLowerCase();
    if (!EXT_DOCUMENTO[ext]) { badRequest(res, "El documento debe ser PDF, JPG o PNG"); return null; }
    return { buffer: req.file.buffer, ext, mime: EXT_DOCUMENTO[ext] };
}

module.exports = {
    upload,
    ESTADOS_ITEM, CRITICIDADES, CATEGORIAS, ESTADOS_BOMBERO, TIPOS_UBICACION,
    TIPOS_CONTROL, RESULTADOS_CONTROL, ESTADOS_ASIGNACION, RESULTADOS_REVISION,
    isNil, cleanText, normalizarComparable, badRequest, notFound, conflict, serverError, generarPasswordTemporal,
    normXlsx, normFechaXlsx, parseXlsxBuffer, esFechaValida, esCorreoValido, fechaLocalISO, parseDocumentoBuffer,
    descripcionOrigenItem, siguienteCodigoItem, canonizarValorLibre,
};
