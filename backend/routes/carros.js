// Modulo "Carros": vista aparte del inventario general, solo ubicaciones tipo
// CARRO con sus items y el historial de revisiones fisicas (registradas sin
// sesion desde routes/carrosPublico.js). Requiere sesion (montado despues del
// gate de auth en server.js).
const router = require("express").Router();
const db = require("../db");
const { badRequest, notFound, serverError } = require("../lib/helpers");
const { resumenGrupo } = require("../lib/revisionCarro");

// Listado de carros con resumen: total de items y ultima revision
router.get("/carros", (_req, res) => {
    const carros = db.prepare(`
        SELECT u.id, u.nombre, u.codigo_qr, u.responsable,
               (SELECT COUNT(*) FROM item i WHERE i.ubicacion_actual_id = u.id) AS total_items,
               (SELECT COUNT(*) FROM item i WHERE i.ubicacion_actual_id = u.id AND i.estado != 'OPERATIVO') AS items_no_operativos
        FROM ubicacion u
        WHERE u.tipo = 'CARRO' AND u.activo = 1
        ORDER BY u.nombre
    `).all();

    const ultimaRevision = db.prepare(`
        SELECT id, realizada_por, fecha, gaveta, grupo_id
        FROM revision_carro WHERE ubicacion_id = ?
        ORDER BY fecha DESC, id DESC LIMIT 1
    `);
    const fallasDeRevision = db.prepare(`
        SELECT COUNT(*) AS total FROM revision_carro_item WHERE revision_id = ? AND resultado != 'OK'
    `);

    // Si la ultima se hizo en grupo, "grupo" trae el resumen de toda esa revision
    res.json(carros.map((c) => {
        const rev = ultimaRevision.get(c.id);
        if (!rev) return { ...c, ultima_revision: null };
        const { grupo_id, ...datos } = rev;
        return {
            ...c,
            ultima_revision: {
                ...datos,
                fallas: fallasDeRevision.get(rev.id).total,
                grupo: grupo_id ? resumenGrupo(grupo_id) : null,
            },
        };
    }));
});

// Ficha de un carro: sus items (con gaveta/compartimiento) + historial de revisiones
router.get("/carros/:id", (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return badRequest(res, "ID inválido");

    const carro = db.prepare("SELECT * FROM ubicacion WHERE id=? AND tipo='CARRO'").get(id);
    if (!carro) return notFound(res, "Carro no encontrado");

    // resultado/fecha/observacion de la revisión más reciente que incluyó a cada
    // item (si alguna), para avisar en la ficha sin tener que abrir el historial
    const items = db.prepare(`
        WITH ultima AS (
            SELECT rci.item_id, rci.resultado, rci.observacion, rc.fecha,
                   ROW_NUMBER() OVER (PARTITION BY rci.item_id ORDER BY rc.fecha DESC, rc.id DESC) AS rn
            FROM revision_carro_item rci
            JOIN revision_carro rc ON rc.id = rci.revision_id
            WHERE rc.ubicacion_id = ?
        )
        SELECT i.id, i.codigo, i.descripcion, i.categoria, i.subcategoria, i.estado, i.criticidad, i.marca, i.modelo, i.ubicacion_detalle,
               ultima.resultado AS ultima_revision_resultado, ultima.fecha AS ultima_revision_fecha, ultima.observacion AS ultima_revision_observacion
        FROM item i
        LEFT JOIN ultima ON ultima.item_id = i.id AND ultima.rn = 1
        WHERE i.ubicacion_actual_id = ?
        ORDER BY i.ubicacion_detalle IS NULL, i.ubicacion_detalle, i.subcategoria IS NULL, i.subcategoria, i.codigo
    `).all(id, id);

    // Historial: las ultimas 50 revisiones. Una hecha en grupo cuenta como una sola:
    // su resumen, con las de cada lugar adentro (revisiones), ordenadas por lugar.
    const listar = (filtro, orden = "rc.fecha DESC") => db.prepare(`
        SELECT rc.id, rc.realizada_por, rc.fecha, rc.observacion_general, rc.gaveta,
               (SELECT COUNT(*) FROM revision_carro_item WHERE revision_id = rc.id AND resultado != 'OK') AS fallas,
               (SELECT COUNT(*) FROM revision_carro_item WHERE revision_id = rc.id) AS total_items
        FROM revision_carro rc
        WHERE ${filtro}
        ORDER BY ${orden}, rc.id DESC
        LIMIT 50
    `);
    const delGrupo = listar("rc.grupo_id = ?", "rc.gaveta");
    const enGrupo = db.prepare(`
        SELECT id FROM revision_grupo g
        WHERE ubicacion_id = ? AND EXISTS (SELECT 1 FROM revision_carro WHERE grupo_id = g.id)
        ORDER BY id DESC LIMIT 50
    `).all(id).map((g) => ({ ...resumenGrupo(g.id), revisiones: delGrupo.all(g.id) }));
    const revisiones = [...listar("rc.ubicacion_id = ? AND rc.grupo_id IS NULL").all(id), ...enGrupo]
        .sort((a, b) => b.fecha.localeCompare(a.fecha))
        .slice(0, 50);

    res.json({ ...carro, items, revisiones });
});

// Detalle de una revision puntual (resultado de cada item)
router.get("/carros/:id/revisiones/:revisionId", (req, res) => {
    const id = Number(req.params.id);
    const revisionId = Number(req.params.revisionId);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(revisionId) || revisionId <= 0)
        return badRequest(res, "ID inválido");

    const revision = db.prepare("SELECT * FROM revision_carro WHERE id=? AND ubicacion_id=?").get(revisionId, id);
    if (!revision) return notFound(res, "Revisión no encontrada");

    const items = db.prepare(`
        SELECT rci.item_id, rci.resultado, rci.observacion, i.codigo, i.descripcion, i.ubicacion_detalle
        FROM revision_carro_item rci
        JOIN item i ON i.id = rci.item_id
        WHERE rci.revision_id = ?
        ORDER BY i.codigo
    `).all(revisionId);

    res.json({ ...revision, items });
});

// Eliminar una revision del historial (solo admin, ver server.js), por ejemplo una de
// prueba: mientras exista, sus resultados tapan los de la ultima que vale. La de un
// lugar revisado en grupo no se elimina suelta, sino con todo su grupo (ver abajo).
router.delete("/carros/:id/revisiones/:revisionId", (req, res) => {
    try {
        const id = Number(req.params.id);
        const revisionId = Number(req.params.revisionId);
        if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(revisionId) || revisionId <= 0)
            return badRequest(res, "ID inválido");

        const revision = db.prepare("SELECT id FROM revision_carro WHERE id=? AND ubicacion_id=? AND grupo_id IS NULL").get(revisionId, id);
        if (!revision) return notFound(res, "Revisión no encontrada");

        db.transaction(() => {
            db.prepare("DELETE FROM revision_carro_item WHERE revision_id=?").run(revisionId);
            db.prepare("DELETE FROM revision_carro WHERE id=?").run(revisionId);
        })();

        res.json({ ok: true });
    } catch (e) {
        return serverError(res, e, "Error eliminando la revisión");
    }
});

// Eliminar una revision en grupo completa, por su código
router.delete("/carros/:id/grupos/:codigo", (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) return badRequest(res, "ID inválido");

        const grupo = db.prepare("SELECT id FROM revision_grupo WHERE codigo=? AND ubicacion_id=?").get(req.params.codigo, id);
        if (!grupo) return notFound(res, "Revisión no encontrada");

        db.transaction(() => {
            db.prepare("DELETE FROM revision_carro_item WHERE revision_id IN (SELECT id FROM revision_carro WHERE grupo_id=?)").run(grupo.id);
            db.prepare("DELETE FROM revision_carro WHERE grupo_id=?").run(grupo.id);
            db.prepare("DELETE FROM revision_grupo WHERE id=?").run(grupo.id); // sus participantes caen en cascada
        })();

        res.json({ ok: true });
    } catch (e) {
        return serverError(res, e, "Error eliminando la revisión en grupo");
    }
});

// Codigo QR que lleva directo al formulario publico de revision de este carro
// (para imprimir y pegar dentro del carro; distinto del QR de ficha)
router.get("/carros/:id/qr-revision", async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) return badRequest(res, "ID inválido");

        const carro = db.prepare("SELECT id, nombre FROM ubicacion WHERE id=? AND tipo='CARRO'").get(id);
        if (!carro) return notFound(res, "Carro no encontrado");

        const qrcode = require("qrcode");
        const origen = process.env.FRONTEND_URL || `${req.protocol}://${req.get("host")}`;
        const url = `${origen}/revision-carro/${id}`;

        const png = await qrcode.toBuffer(url, { type: "png", width: 512, margin: 2, errorCorrectionLevel: "M" });

        const slug = carro.nombre.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Content-Disposition", `attachment; filename="qr_revision_${slug}.png"`);
        res.send(png);
    } catch (e) {
        return serverError(res, e, "Error generando el código QR de revisión");
    }
});

module.exports = router;
