const router = require("express").Router();
const db = require("../db");
const { upload, badRequest, serverError, parseXlsxBuffer, fechaLocalISO } = require("../lib/helpers");
const { quienRegistra } = require("../lib/auth");
const { armarLineas, generarInforme, leerInforme } = require("../lib/formatoComandancia");

// Inventario anual en el formato que se envía a la Comandancia. Es aparte del
// reporte completo (GET /items/exportar): agrupa los ítems por tipo y los reparte
// en las hojas del formato.

// Último informe cargado (lo que devolvió leerInforme() y quién lo cargó), o null
function informeCargado() {
    const fila = db.prepare("SELECT archivo, cargado_por, fecha, datos FROM informe_comandancia WHERE id = 1").get();
    if (!fila) return null;
    const { datos, ...carga } = fila;
    return { ...carga, ...JSON.parse(datos) };
}

function lineasDelAnio(informe, anio) {
    // Lo dado de baja hace más de un año ya se informó: no vuelve a salir. La fecha es
    // la del cambio de estado o, si no quedó registrado (importación desde Excel), la
    // última actualización del ítem.
    const items = db.prepare(`
        SELECT i.*, u.nombre AS ubicacion, u.tipo AS ubicacion_tipo
        FROM item i
        LEFT JOIN ubicacion u ON u.id = i.ubicacion_actual_id
        WHERE i.estado <> 'BAJA' OR COALESCE(
            (SELECT MAX(m.fecha) FROM movimiento m WHERE m.item_id = i.id AND m.tipo = 'CAMBIO_ESTADO' AND m.hacia = 'BAJA'),
            i.actualizado_en
        ) >= date('now', 'localtime', '-1 year')
        ORDER BY i.codigo
    `).all();
    return armarLineas(items, informe, anio);
}

// Lo que saldría en el Excel, para mostrarlo antes de descargarlo
function resumen() {
    const informe = informeCargado();
    const anio = informe ? informe.anio + 1 : Number(fechaLocalISO().slice(0, 4));
    const lineas = lineasDelAnio(informe, anio);
    const conItems = lineas.filter((l) => l.cantidad !== null);
    return {
        anio,
        informe: informe && { anio: informe.anio, archivo: informe.archivo, cargado_por: informe.cargado_por, fecha: informe.fecha },
        lineas: conItems.length,
        sin_valor: conItems.filter((l) => l.valor === null).length,
        // Líneas del informe cargado que no tienen ningún ítem en el sistema
        sin_items: lineas.length - conItems.length,
    };
}

router.get("/comandancia", (_req, res) => {
    try {
        res.json(resumen());
    } catch (e) { return serverError(res, e, "Error preparando el informe"); }
});

// Carga el informe del año anterior (mismo formato), reemplazando al que hubiera
router.post("/comandancia/informe", upload.single("archivo"), (req, res) => {
    const buffer = parseXlsxBuffer(req, res);
    if (!buffer) return;
    let informe = null;
    try { informe = leerInforme(buffer); } catch { /* no es un Excel legible: se responde abajo */ }
    if (!informe) return badRequest(res, "El archivo no tiene el formato de la Comandancia: no se encontraron sus hojas con VALOR UNITARIO y CANTIDAD por año.");

    try {
        // multer entrega el nombre en latin1: sin esto "COMPAÑIA" queda ilegible
        const archivo = Buffer.from(req.file.originalname, "latin1").toString("utf8");
        db.prepare(`
            INSERT INTO informe_comandancia (id, archivo, cargado_por, datos) VALUES (1, @archivo, @cargado_por, @datos)
            ON CONFLICT(id) DO UPDATE SET archivo = @archivo, cargado_por = @cargado_por, datos = @datos,
                fecha = datetime('now','localtime')
        `).run({ archivo, cargado_por: quienRegistra(req), datos: JSON.stringify(informe) });
        res.json(resumen());
    } catch (e) { return serverError(res, e, "Error guardando el informe"); }
});

router.get("/comandancia/exportar", async (req, res) => {
    try {
        const anio = Number(req.query.anio);
        if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) return badRequest(res, "Indica el año del informe (por ejemplo, 2027)");

        const informe = informeCargado();
        const buf = await generarInforme(lineasDelAnio(informe, anio), anio, informe?.copiadas);
        res.attachment(`INVENTARIO GENERAL DECIMA COMPAÑIA ${anio}.xlsx`);
        res.send(buf);
    } catch (e) { return serverError(res, e, "Error generando el informe"); }
});

module.exports = router;
