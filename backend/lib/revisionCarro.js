// Revision fisica de un carro: quien revisa, que lugares van y las revisiones en grupo.
//
// En grupo, una persona la inicia y recibe un código, y los demas se unen con el. Cada
// lugar que revisan se guarda como una revision_carro cualquiera, amarrada al grupo
// (grupo_id), asi que reportes y ficha del carro la leen igual que una individual.
const crypto = require("crypto");
const db = require("../db");
const limite = require("./limitarLogin");
const { crearLimitador } = require("./limitarSolicitudes");

// Lo que dura una jornada de revision: cuanto sirve un código y hasta cuando se
// marca un lugar como ya revisado. Son 12 horas y no "hoy" porque las revisiones
// cruzan la medianoche.
const RECIENTE = "fecha >= datetime('now', 'localtime', '-12 hours')";

// Los items del carro sin gaveta/compartimiento se revisan como un lugar mas: si
// no, en una revision por lugares nadie los veria.
const SIN_LUGAR = "Sin lugar asignado";

// ── Código ──

// Tres letras y tres numeros: se dicta facil y en el telefono obliga a cambiar de
// teclado una sola vez. Sin vocales (no forma palabras) ni lo que se confunde al
// leerlo (I/1, O/0) o al escucharlo (B/V, M/N).
const LETRAS = "BCDFGHJKLMPQRSTWXYZ";
const NUMEROS = "23456789";

const alAzar = (alfabeto) => alfabeto[crypto.randomInt(alfabeto.length)];

function generarCodigo() {
    const existe = db.prepare("SELECT 1 FROM revision_grupo WHERE codigo = ?");
    let codigo;
    do {
        codigo = [LETRAS, LETRAS, LETRAS, NUMEROS, NUMEROS, NUMEROS].map(alAzar).join("");
    } while (existe.get(codigo));
    return codigo;
}

// Lo que escribe una persona, sin espacios, guiones, puntos ni minusculas
const compacto = (v) => String(v ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");

// ── Quien es ──

const sinCerosIniciales = (v) => compacto(v).replace(/^0+(?=.)/, "");
const mismoRegistro = (a, b) => sinCerosIniciales(a) === sinCerosIniciales(b);

// Tope de busquedas por registro, uno solo para todos: detras de Docker los telefonos
// comparten IP (ver limitarLogin.js). Los registros son de 3 o 4 cifras, y sin tope se
// sacaria la lista completa de nombres en un momento. La ventana es corta para que, si
// alguien lo agota, los demas esperen a lo mas un minuto.
const busquedas = crearLimitador({ max: 40, ventanaMs: 60 * 1000 });

// El bombero activo que tiene ese N° de registro. Devuelve { bombero } o { status, error }.
function buscarBombero(numeroRegistro) {
    if (!compacto(numeroRegistro)) return { status: 400, error: "Escribe tu N° de registro" };
    if (!busquedas.permitir("registro"))
        return { status: 429, error: "Hay demasiadas búsquedas seguidas. Espera un minuto e inténtalo de nuevo." };

    const activos = db.prepare("SELECT id, nombre, numero_registro FROM bombero WHERE estado = 'ACTIVO' AND numero_registro IS NOT NULL").all();
    const bombero = activos.find((b) => b.numero_registro === String(numeroRegistro).trim())
        ?? activos.find((b) => mismoRegistro(b.numero_registro, numeroRegistro));
    if (!bombero)
        return { status: 404, error: "No hay ningún bombero activo con ese N° de registro. Revísalo, o pide que lo agreguen en tu ficha de bombero." };
    return { bombero: { id: bombero.id, nombre: bombero.nombre } };
}

// Comprueba que quien inicia, se une o guarda sea quien dijo ser al buscarse: que ese
// registro sea el de ese bombero. Devuelve { bombero } o { status, error }. Lleva el
// mismo freno que el login, por bombero, para que no se pueda adivinar el registro.
function verificarBombero(bomberoId, numeroRegistro) {
    const bombero = db.prepare("SELECT id, nombre, numero_registro FROM bombero WHERE id = ? AND estado = 'ACTIVO'").get(Number(bomberoId) || 0);
    if (!bombero) return { status: 400, error: "Identifícate con tu N° de registro" };

    const clave = `revision:${bombero.id}`;
    const espera = limite.msBloqueado(clave);
    if (espera > 0) {
        const minutos = Math.ceil(espera / 60000);
        return { status: 429, error: `Demasiados intentos fallidos. Espera ${minutos} minuto${minutos !== 1 ? "s" : ""} antes de volver a intentarlo.` };
    }
    if (!bombero.numero_registro || !mismoRegistro(bombero.numero_registro, numeroRegistro)) {
        limite.registrarFallo(clave);
        return { status: 403, error: "Ese N° de registro no corresponde. Vuelve al inicio e identifícate de nuevo." };
    }
    limite.limpiar(clave);
    return { bombero };
}

// ── Avance ──

// Lugares del carro ya revisados, para marcarlos en el dibujo, con la revision mas
// reciente de cada uno. Una revision de todo el carro (gaveta NULL) cuenta para
// todos sus lugares; los problemas se cuentan solo entre los items de cada lugar.
// Con grupoId son los de ese grupo, con quien reviso cada uno. Sin el son los de la
// jornada, de cualquier persona, y no se dice de quien: eso lo ve todo el que
// tenga el enlace del QR.
function avancePorLugar(carroId, grupoId = null) {
    return db.prepare(`
        WITH lugares AS (
            SELECT DISTINCT COALESCE(ubicacion_detalle, @sinLugar) AS lugar FROM item
            WHERE ubicacion_actual_id = @carroId
        )
        SELECT l.lugar, rc.fecha, ${grupoId ? "rc.realizada_por," : ""}
               (SELECT COUNT(*) FROM revision_carro_item rci
                JOIN item i ON i.id = rci.item_id
                WHERE rci.revision_id = rc.id AND rci.resultado != 'OK'
                  AND COALESCE(i.ubicacion_detalle, @sinLugar) = l.lugar) AS problemas
        FROM lugares l
        JOIN revision_carro rc ON rc.id = (
            SELECT id FROM revision_carro
            WHERE ubicacion_id = @carroId AND (gaveta = l.lugar OR gaveta IS NULL)
              AND ${grupoId ? "grupo_id = @grupoId" : RECIENTE}
            ORDER BY fecha DESC, id DESC LIMIT 1
        )
        ORDER BY l.lugar
    `).all({ carroId, grupoId, sinLugar: SIN_LUGAR });
}

function contarLugares(carroId) {
    return db.prepare("SELECT COUNT(DISTINCT COALESCE(ubicacion_detalle, ?)) AS n FROM item WHERE ubicacion_actual_id = ?")
        .get(SIN_LUGAR, carroId).n;
}

// ── Grupo ──

// Suma a alguien y devuelve la clave con que su telefono guarda revisiones en el
// grupo. A quien ya estaba (cambio de telefono, borro los datos del navegador) le
// devuelve la misma.
function sumarParticipante(grupoId, bombero) {
    const ya = db.prepare("SELECT clave FROM revision_grupo_participante WHERE grupo_id = ? AND bombero_id = ?").get(grupoId, bombero.id);
    if (ya) return ya.clave;
    const clave = crypto.randomBytes(16).toString("hex");
    db.prepare("INSERT INTO revision_grupo_participante (grupo_id, bombero_id, nombre, clave) VALUES (?, ?, ?, ?)")
        .run(grupoId, bombero.id, bombero.nombre, clave);
    return clave;
}

const iniciarGrupo = db.transaction((carroId, bombero) => {
    const grupoId = db.prepare("INSERT INTO revision_grupo (codigo, ubicacion_id, iniciada_por, total_lugares) VALUES (?, ?, ?, ?)")
        .run(generarCodigo(), carroId, bombero.nombre, contarLugares(carroId)).lastInsertRowid;
    return sumarParticipante(grupoId, bombero);
});

function grupoPorCodigo(codigo) {
    return db.prepare(`
        SELECT g.id, g.ubicacion_id, u.nombre AS carro, g.${RECIENTE} AS vigente
        FROM revision_grupo g JOIN ubicacion u ON u.id = g.ubicacion_id
        WHERE g.codigo = ?
    `).get(compacto(codigo));
}

// A quien pertenece la clave que manda un telefono, y en que grupo de este carro
function participacion(clave, carroId) {
    return db.prepare(`
        SELECT p.nombre, g.id AS grupo_id, g.${RECIENTE} AS vigente
        FROM revision_grupo_participante p JOIN revision_grupo g ON g.id = p.grupo_id
        WHERE p.clave = ? AND g.ubicacion_id = ?
    `).get(String(clave), carroId);
}

// Lo que ve en su telefono quien participa
function estadoGrupo(grupoId) {
    const { ubicacion_id, ...grupo } = db.prepare("SELECT codigo, iniciada_por, fecha, ubicacion_id FROM revision_grupo WHERE id = ?").get(grupoId);
    return { ...grupo, participantes: nombresDelGrupo(grupoId), avance: avancePorLugar(ubicacion_id, grupoId) };
}

function nombresDelGrupo(grupoId) {
    return db.prepare("SELECT nombre FROM revision_grupo_participante WHERE grupo_id = ? ORDER BY id").all(grupoId).map((p) => p.nombre);
}

// Desde cuando hay un grupo a medio revisar en este carro (null si no hay), para
// que quien escanea el QR sepa que puede unirse en vez de empezar otra revision
function grupoEnCurso(carroId) {
    const g = db.prepare(`SELECT id, fecha FROM revision_grupo WHERE ubicacion_id = ? AND ${RECIENTE} ORDER BY id DESC LIMIT 1`).get(carroId);
    return g && avancePorLugar(carroId, g.id).length < contarLugares(carroId) ? g.fecha : null;
}

// ── Historial ──

// Resumen de un grupo para el historial del carro. Si algo se reviso dos veces
// dentro del grupo, vale la ultima. en_curso: todavia pueden estar revisando en el.
function resumenGrupo(grupoId) {
    const { vigente, ...g } = db.prepare(
        `SELECT codigo, iniciada_por, fecha, total_lugares, ${RECIENTE} AS vigente FROM revision_grupo WHERE id = ?`
    ).get(grupoId);
    const { total_items, fallas } = db.prepare(`
        WITH ultimo AS (
            SELECT rci.resultado, ROW_NUMBER() OVER (PARTITION BY rci.item_id ORDER BY rc.fecha DESC, rc.id DESC) AS rn
            FROM revision_carro_item rci JOIN revision_carro rc ON rc.id = rci.revision_id
            WHERE rc.grupo_id = ?
        )
        SELECT COUNT(*) AS total_items, COALESCE(SUM(resultado != 'OK'), 0) AS fallas FROM ultimo WHERE rn = 1
    `).get(grupoId);
    const { lugares, completo } = db.prepare(
        "SELECT COUNT(DISTINCT gaveta) AS lugares, COALESCE(SUM(gaveta IS NULL), 0) AS completo FROM revision_carro WHERE grupo_id = ?"
    ).get(grupoId);
    const lugares_revisados = completo ? g.total_lugares : Math.min(lugares, g.total_lugares);
    return {
        ...g,
        en_curso: Boolean(vigente) && lugares_revisados < g.total_lugares,
        participantes: nombresDelGrupo(grupoId),
        lugares_revisados,
        total_items,
        fallas,
    };
}

module.exports = {
    SIN_LUGAR,
    busquedas,
    buscarBombero,
    verificarBombero,
    avancePorLugar,
    iniciarGrupo,
    sumarParticipante,
    grupoPorCodigo,
    participacion,
    estadoGrupo,
    grupoEnCurso,
    resumenGrupo,
};
