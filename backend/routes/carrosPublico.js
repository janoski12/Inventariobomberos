// Rutas PUBLICAS (sin sesion): permiten a cualquier bombero, escaneando el QR
// de revision pegado en un carro, ver los items de ESE carro y registrar una
// revision. No exponen nada mas del sistema (ni otros carros, ni el resto del
// inventario, ni historial), y no permiten modificar el inventario: la
// revision es un registro aparte, no cambia el estado oficial de los items.
// De las revisiones solo se informa el avance reciente por lugar (ver
// avancePorLugar), sin nombres ni detalle.
const router = require("express").Router();
const db = require("../db");
const { cleanText, badRequest, notFound, serverError, RESULTADOS_REVISION } = require("../lib/helpers");

function obtenerCarro(id) {
    const ubicacion = db.prepare("SELECT id, nombre, tipo, codigo_qr FROM ubicacion WHERE id=?").get(id);
    if (!ubicacion || ubicacion.tipo !== "CARRO") return null;
    return ubicacion;
}

// Que lugares (gavetas/compartimientos) del carro ya se revisaron en esta
// jornada, para marcarlos en el dibujo: suelen revisar varios bomberos a la vez,
// cada uno con su telefono. Son 12 horas y no "hoy" porque las revisiones cruzan
// la medianoche. Una revision de todo el carro (gaveta NULL) cuenta para todos
// sus lugares; los problemas se cuentan solo entre los items de cada lugar.
function avancePorLugar(carroId) {
    return db.prepare(`
        WITH lugares AS (
            SELECT DISTINCT ubicacion_detalle AS lugar FROM item
            WHERE ubicacion_actual_id = @carroId AND ubicacion_detalle IS NOT NULL
        )
        SELECT l.lugar, rc.fecha,
               (SELECT COUNT(*) FROM revision_carro_item rci
                JOIN item i ON i.id = rci.item_id
                WHERE rci.revision_id = rc.id AND rci.resultado != 'OK'
                  AND i.ubicacion_detalle = l.lugar) AS problemas
        FROM lugares l
        JOIN revision_carro rc ON rc.id = (
            SELECT id FROM revision_carro
            WHERE ubicacion_id = @carroId AND (gaveta = l.lugar OR gaveta IS NULL)
              AND fecha >= datetime('now', 'localtime', '-12 hours')
            ORDER BY fecha DESC, id DESC LIMIT 1
        )
        ORDER BY l.lugar
    `).all({ carroId });
}

// Ficha minima del carro para el formulario publico de revision
router.get("/carros-publico/:id", (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) return badRequest(res, "ID inválido");

        const carro = obtenerCarro(id);
        if (!carro) return notFound(res, "Carro no encontrado");

        // Dentro de cada gaveta, se agrupa por subcategoria (en mochilas/bolsos
        // de trauma se usa para indicar a que bolso pertenece cada elemento,
        // p.ej. "Mochila de trauma B-10") para que el listado de revision no
        // quede desordenado a medida que se van agregando items con el tiempo.
        const items = db.prepare(`
            SELECT id, codigo, descripcion, categoria, subcategoria, marca, modelo, estado, ubicacion_detalle
            FROM item WHERE ubicacion_actual_id = ?
            ORDER BY ubicacion_detalle IS NULL, ubicacion_detalle, subcategoria IS NULL, subcategoria, codigo
        `).all(id);

        res.json({ id: carro.id, nombre: carro.nombre, items, avance: avancePorLugar(id) });
    } catch (e) {
        return serverError(res, e, "Error obteniendo el carro");
    }
});

// Registrar una revision del carro (sin sesion)
router.post("/carros-publico/:id/revisiones", (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) return badRequest(res, "ID inválido");

        const carro = obtenerCarro(id);
        if (!carro) return notFound(res, "Carro no encontrado");

        const realizadaPor = cleanText(req.body.realizada_por);
        if (!realizadaPor) return badRequest(res, "Debes indicar tu nombre");

        const observacionGeneral = cleanText(req.body.observacion_general);
        const gaveta = cleanText(req.body.gaveta);
        const items = Array.isArray(req.body.items) ? req.body.items : [];
        if (items.length === 0) return badRequest(res, "No hay ítems para revisar");

        const itemsDelCarro = new Map(
            db.prepare("SELECT id, ubicacion_detalle FROM item WHERE ubicacion_actual_id=?").all(id).map((r) => [r.id, r.ubicacion_detalle])
        );

        const filas = [];
        for (const it of items) {
            const itemId = Number(it.item_id);
            if (!Number.isInteger(itemId) || !itemsDelCarro.has(itemId))
                return badRequest(res, `Ítem inválido o no pertenece a este carro: ${it.item_id}`);
            // Si la revision es de una gaveta puntual, cada item enviado debe pertenecer a ella
            // (evita que un envio manipulado mezcle items de otra gaveta bajo esa etiqueta)
            if (gaveta && itemsDelCarro.get(itemId) !== gaveta)
                return badRequest(res, `El ítem ${itemId} no pertenece a la gaveta "${gaveta}"`);
            const resultado = cleanText(it.resultado);
            if (!RESULTADOS_REVISION.includes(resultado))
                return badRequest(res, `Resultado inválido para el ítem ${itemId}. Use: ${RESULTADOS_REVISION.join(", ")}`);
            filas.push({ itemId, resultado, observacion: cleanText(it.observacion) });
        }

        const nuevoId = db.transaction(() => {
            const revId = db.prepare(`
                INSERT INTO revision_carro (ubicacion_id, realizada_por, observacion_general, gaveta)
                VALUES (?, ?, ?, ?)
            `).run(id, realizadaPor, observacionGeneral, gaveta).lastInsertRowid;

            const insItem = db.prepare(`
                INSERT INTO revision_carro_item (revision_id, item_id, resultado, observacion)
                VALUES (?, ?, ?, ?)
            `);
            for (const f of filas) insItem.run(revId, f.itemId, f.resultado, f.observacion);

            return revId;
        })();

        res.status(201).json({ id: nuevoId, avance: avancePorLugar(id) });
    } catch (e) {
        return serverError(res, e, "Error registrando la revisión");
    }
});

module.exports = router;
