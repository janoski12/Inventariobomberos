// Rutas PUBLICAS (sin sesion): permiten a cualquier bombero, escaneando el QR
// de revision pegado en un carro, ver los items de ESE carro y registrar una
// revision. No exponen nada mas del sistema (ni otros carros, ni el resto del
// inventario, ni historial), y no permiten modificar el inventario: la
// revision es un registro aparte, no cambia el estado oficial de los items.
// De las revisiones solo se informa el avance reciente por lugar, sin nombres ni
// detalle; quien reviso cada cosa lo ven unicamente los que participan en el mismo
// grupo. Quien revisa se identifica con su N° de registro: nunca se entrega la lista
// de bomberos, solo el nombre del que tiene el numero que se escribe. La logica esta
// en lib/revisionCarro.js.
const router = require("express").Router();
const db = require("../db");
const { cleanText, badRequest, notFound, conflict, serverError, RESULTADOS_REVISION } = require("../lib/helpers");
const revisiones = require("../lib/revisionCarro");

function obtenerCarro(id) {
    const ubicacion = db.prepare("SELECT id, nombre, tipo, codigo_qr FROM ubicacion WHERE id=?").get(id);
    if (!ubicacion || ubicacion.tipo !== "CARRO") return null;
    return ubicacion;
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

        res.json({
            id: carro.id, nombre: carro.nombre, items,
            avance: revisiones.avancePorLugar(id),
            grupo_en_curso: revisiones.grupoEnCurso(id),
        });
    } catch (e) {
        return serverError(res, e, "Error obteniendo el carro");
    }
});

// Deja en req.carro el carro de la ruta
function conCarro(req, res, next) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return badRequest(res, "ID inválido");
    req.carro = obtenerCarro(id);
    if (!req.carro) return notFound(res, "Carro no encontrado");
    next();
}

// Quien es el bombero con ese N° de registro, para que la persona confirme que es ella
// antes de empezar. Es POST para que el numero no quede en el registro de peticiones.
router.post("/carros-publico/:id/identificar", conCarro, (req, res) => {
    try {
        const { bombero, status, error } = revisiones.buscarBombero(req.body.numero_registro);
        if (error) return res.status(status).json({ error });
        res.json(bombero);
    } catch (e) {
        return serverError(res, e, "Error buscando al bombero");
    }
});

// ── Revision en grupo ──

// Lo que recibe el telefono al iniciar un grupo o unirse. La clave es suya: la
// manda en el encabezado x-participante para guardar revisiones y ver el avance.
function responderParticipacion(res, status, clave, carroId, bombero) {
    const { grupo_id } = revisiones.participacion(clave, carroId);
    res.status(status).json({ clave, nombre: bombero.nombre, ...revisiones.estadoGrupo(grupo_id) });
}

// Iniciar una revision en grupo: entrega el código para que se unan los demas
router.post("/carros-publico/:id/grupos", conCarro, (req, res) => {
    try {
        const { bombero, status, error } = revisiones.verificarBombero(req.body.bombero_id, req.body.numero_registro);
        if (error) return res.status(status).json({ error });

        const clave = revisiones.iniciarGrupo(req.carro.id, bombero);
        responderParticipacion(res, 201, clave, req.carro.id, bombero);
    } catch (e) {
        return serverError(res, e, "Error iniciando la revisión en grupo");
    }
});

// Unirse a una revision en grupo con su código
router.post("/carros-publico/:id/grupos/unirse", conCarro, (req, res) => {
    try {
        const { bombero, status, error } = revisiones.verificarBombero(req.body.bombero_id, req.body.numero_registro);
        if (error) return res.status(status).json({ error });

        const grupo = revisiones.grupoPorCodigo(req.body.codigo);
        if (!grupo) return notFound(res, "No hay ninguna revisión con ese código. Revísalo con quien la inició.");
        if (grupo.ubicacion_id !== req.carro.id)
            return conflict(res, `Ese código es de una revisión de ${grupo.carro}. Escanea el QR de ese carro.`);
        if (!grupo.vigente) return conflict(res, "Esa revisión empezó hace más de 12 horas y ya se cerró.");

        const clave = revisiones.sumarParticipante(grupo.id, bombero);
        responderParticipacion(res, 200, clave, req.carro.id, bombero);
    } catch (e) {
        return serverError(res, e, "Error uniéndose a la revisión");
    }
});

// Comprueba la clave del telefono (encabezado x-participante). Devuelve la
// participacion, o null si ya respondio con el error.
function exigirParticipacion(req, res, carroId) {
    const p = revisiones.participacion(req.get("x-participante"), carroId);
    if (!p) { res.status(403).json({ error: "La revisión en grupo en que estabas ya no existe. Inicia otra, o únete a una con su código." }); return null; }
    if (!p.vigente) { conflict(res, "Esta revisión en grupo empezó hace más de 12 horas y ya se cerró."); return null; }
    return p;
}

// Como va el grupo: participantes y lugares revisados
router.get("/carros-publico/:id/grupo", conCarro, (req, res) => {
    try {
        const p = exigirParticipacion(req, res, req.carro.id);
        if (p) res.json({ nombre: p.nombre, ...revisiones.estadoGrupo(p.grupo_id) });
    } catch (e) {
        return serverError(res, e, "Error obteniendo la revisión en grupo");
    }
});

// Registrar una revision del carro (sin sesion). Con el encabezado x-participante
// queda en el grupo de esa persona. Sin el es individual, a nombre del bombero que se
// identifico (bombero_id y numero_registro).
router.post("/carros-publico/:id/revisiones", (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) return badRequest(res, "ID inválido");

        const carro = obtenerCarro(id);
        if (!carro) return notFound(res, "Carro no encontrado");

        const enGrupo = req.get("x-participante") ? exigirParticipacion(req, res, id) : undefined;
        if (enGrupo === null) return;

        let revisor = enGrupo;
        if (!enGrupo) {
            const { bombero, status, error } = revisiones.verificarBombero(req.body.bombero_id, req.body.numero_registro);
            if (error) return res.status(status).json({ error });
            revisor = bombero;
        }

        const observacionGeneral = cleanText(req.body.observacion_general);
        const gaveta = cleanText(req.body.gaveta);
        const items = Array.isArray(req.body.items) ? req.body.items : [];
        if (items.length === 0) return badRequest(res, "No hay ítems para revisar");

        const itemsDelCarro = new Map(
            db.prepare("SELECT id, ubicacion_detalle FROM item WHERE ubicacion_actual_id=?").all(id).map((r) => [r.id, r.ubicacion_detalle ?? revisiones.SIN_LUGAR])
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
                INSERT INTO revision_carro (ubicacion_id, realizada_por, observacion_general, gaveta, grupo_id)
                VALUES (?, ?, ?, ?, ?)
            `).run(id, revisor.nombre, observacionGeneral, gaveta, enGrupo?.grupo_id ?? null).lastInsertRowid;

            const insItem = db.prepare(`
                INSERT INTO revision_carro_item (revision_id, item_id, resultado, observacion)
                VALUES (?, ?, ?, ?)
            `);
            for (const f of filas) insItem.run(revId, f.itemId, f.resultado, f.observacion);

            return revId;
        })();

        res.status(201).json({ id: nuevoId, avance: revisiones.avancePorLugar(id, enGrupo?.grupo_id) });
    } catch (e) {
        return serverError(res, e, "Error registrando la revisión");
    }
});

module.exports = router;
