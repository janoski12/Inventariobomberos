const { test, before, after, beforeEach, afterEach, describe } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

// BD temporal aislada: debe definirse ANTES de importar la app (que carga db.js).
// Va en una carpeta propia porque respaldos/ y documentos/ se crean junto a la BD.
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "cbt10_test_"));
const TMP_DB = path.join(TMP_DIR, "test.db");
process.env.DB_PATH = TMP_DB;
process.env.JWT_SECRET = "test-secret";

const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { fechaLocalISO: fechaISO } = require("../lib/helpers");
const limiteLogin = require("../lib/limitarLogin");
const servicioCorreo = require("../lib/correo");
const recuperacion = require("../lib/recuperacion");
const revisionCarro = require("../lib/revisionCarro");
const { firmarToken } = require("../lib/auth");

let adminToken;
let operadorToken;

before(async () => {
    // El seed crea admin/admin123 automaticamente al cargar db.js
    const res = await request(app).post("/api/auth/login").send({ username: "admin", password: "admin123" });
    adminToken = res.body.token;
});

after(() => {
    try { db.close(); } catch { /* noop */ }
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch { /* noop */ }
});

const auth = (token) => ({ Authorization: `Bearer ${token}` });

// Para revisar un carro hay que identificarse: lo que manda el telefono del bombero con
// ese nombre, que se crea si no existe
let ultimoRegistro = 8000;
const comoBombero = async (nombre) => {
    const existe = db.prepare("SELECT id AS bombero_id, numero_registro FROM bombero WHERE nombre=?").get(nombre);
    if (existe) return existe;
    const numero_registro = String(++ultimoRegistro);
    const res = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre, numero_registro });
    return { bombero_id: res.body.id, numero_registro };
};

describe("Autenticación", () => {
    test("health es público", async () => {
        const res = await request(app).get("/api/health");
        assert.equal(res.status, 200);
        assert.equal(res.body.ok, true);
    });

    test("ruta protegida sin token → 401", async () => {
        const res = await request(app).get("/api/items");
        assert.equal(res.status, 401);
    });

    test("login con credenciales incorrectas → 401", async () => {
        const res = await request(app).post("/api/auth/login").send({ username: "admin", password: "malo" });
        assert.equal(res.status, 401);
    });

    test("login admin correcto devuelve token y datos", async () => {
        const res = await request(app).post("/api/auth/login").send({ username: "admin", password: "admin123" });
        assert.equal(res.status, 200);
        assert.ok(res.body.token);
        assert.equal(res.body.usuario.rol, "ADMIN");
    });

    test("/api/auth/me con token devuelve el usuario", async () => {
        const res = await request(app).get("/api/auth/me").set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.equal(res.body.username, "admin");
    });

    test("ruta protegida con token válido → 200", async () => {
        const res = await request(app).get("/api/items").set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.ok(Array.isArray(res.body));
    });

    test("ruta de API inexistente → 404 JSON (no HTML)", async () => {
        const res = await request(app).get("/api/no-existe").set(auth(adminToken));
        assert.equal(res.status, 404);
        assert.ok(res.body.error);
    });
});

describe("Límite de intentos fallidos de login (por cuenta)", () => {
    const { MAX_FALLOS, VENTANA_MS } = limiteLogin;
    const login = (username, password) => request(app).post("/api/auth/login").send({ username, password });

    // El contador es global al proceso: cada prueba parte de cero y no contamina a las demás
    beforeEach(() => limiteLogin.reiniciar());
    afterEach(() => limiteLogin.reiniciar());

    test("al llegar al máximo de intentos fallidos la cuenta responde 429 con Retry-After, incluso con la clave correcta", async () => {
        for (let i = 0; i < MAX_FALLOS; i++) assert.equal((await login("admin", "clave-mala")).status, 401);

        const bloqueado = await login("admin", "admin123");
        assert.equal(bloqueado.status, 429);
        assert.ok(Number(bloqueado.headers["retry-after"]) > 0, "debe indicar cuánto esperar");
        assert.match(bloqueado.body.error, /intentos/i);
    });

    test("un login correcto borra el contador de intentos fallidos", async () => {
        for (let i = 0; i < MAX_FALLOS - 1; i++) assert.equal((await login("admin", "clave-mala")).status, 401);
        assert.equal((await login("admin", "admin123")).status, 200);

        // de no haberse borrado, estos intentos cruzarían el máximo y darían 429
        for (let i = 0; i < MAX_FALLOS - 1; i++) assert.equal((await login("admin", "clave-mala")).status, 401);
    });

    test("los intentos incompletos (sin usuario o sin clave) no cuentan como fallidos", async () => {
        for (let i = 0; i < MAX_FALLOS + 5; i++) assert.equal((await login("admin", "")).status, 400);
        assert.equal((await login("admin", "admin123")).status, 200);
    });

    test("el bloqueo es por cuenta: bloquear una no afecta a las demás", async () => {
        const otra = await request(app).post("/api/usuarios").set(auth(adminToken)).send({ username: "cuenta_no_bloqueada" });
        for (let i = 0; i < MAX_FALLOS; i++) await login("admin", "clave-mala");
        assert.equal((await login("admin", "admin123")).status, 429);

        assert.equal((await login("cuenta_no_bloqueada", otra.body.password_temporal)).status, 200);
    });

    test("probar nombres de usuario inexistentes comparte un solo cupo y no afecta a cuentas reales", async () => {
        for (let i = 0; i < MAX_FALLOS; i++) assert.equal((await login(`no_existe_${i}`, "x")).status, 401);
        assert.equal((await login("otro_nombre_inexistente", "x")).status, 429);

        assert.equal((await login("admin", "admin123")).status, 200);
    });

    test("una cuenta desactivada también cuenta sus intentos fallidos", async () => {
        const c = await request(app).post("/api/usuarios").set(auth(adminToken)).send({ username: "cuenta_desactivada_login" });
        await request(app).put(`/api/usuarios/${c.body.id}`).set(auth(adminToken)).send({ activo: false });
        for (let i = 0; i < MAX_FALLOS; i++) assert.equal((await login("cuenta_desactivada_login", c.body.password_temporal)).status, 401);
        assert.equal((await login("cuenta_desactivada_login", c.body.password_temporal)).status, 429);
    });

    test("el bloqueo vence con el tiempo y el conteo vuelve a empezar", () => {
        const t = 1_000_000;
        for (let i = 0; i < MAX_FALLOS - 1; i++) assert.equal(limiteLogin.registrarFallo("cuenta-a", t), false);
        assert.equal(limiteLogin.registrarFallo("cuenta-a", t), true, "el último intento bloquea");

        assert.equal(limiteLogin.msBloqueado("cuenta-a", t + VENTANA_MS - 1), 1);
        assert.equal(limiteLogin.msBloqueado("cuenta-a", t + VENTANA_MS), 0);

        // tras vencer, hacen falta otros MAX_FALLOS intentos para volver a bloquear
        for (let i = 0; i < MAX_FALLOS - 1; i++) assert.equal(limiteLogin.registrarFallo("cuenta-a", t + VENTANA_MS), false);
        assert.equal(limiteLogin.msBloqueado("cuenta-a", t + VENTANA_MS), 0);
    });

    test("los fallos espaciados más que la ventana no se acumulan", () => {
        const t = 1_000_000;
        for (let i = 0; i < MAX_FALLOS * 3; i++) {
            assert.equal(limiteLogin.registrarFallo("cuenta-a", t + i * VENTANA_MS), false);
        }
    });
});

describe("Permisos por rol", () => {
    let operadorId;

    test("admin crea un operador", async () => {
        const res = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "operador_test", nombre: "Op Test", rol: "OPERADOR" });
        assert.equal(res.status, 201);
        operadorId = res.body.id;
        assert.ok(res.body.password_temporal, "debe devolver la contraseña temporal generada");

        const login = await request(app).post("/api/auth/login")
            .send({ username: "operador_test", password: res.body.password_temporal });
        operadorToken = login.body.token;
        assert.ok(operadorToken);
        assert.equal(login.body.usuario.debe_cambiar_password, true);

        // Cambia la contraseña temporal: recien ahi el resto de la API deja de bloquearlo (ver describe de mas abajo)
        const cambio = await request(app).put("/api/auth/password").set(auth(operadorToken))
            .send({ actual: res.body.password_temporal, nueva: "oper123456" });
        assert.equal(cambio.status, 200);
    });

    test("operador puede crear (POST) un bombero", async () => {
        const res = await request(app).post("/api/bomberos").set(auth(operadorToken)).send({ nombre: "Bombero Op" });
        assert.equal(res.status, 201);
    });

    test("operador NO puede eliminar (DELETE) → 403", async () => {
        const res = await request(app).delete("/api/bomberos/999999").set(auth(operadorToken));
        assert.equal(res.status, 403);
    });

    test("operador NO puede gestionar usuarios → 403", async () => {
        const res = await request(app).get("/api/usuarios").set(auth(operadorToken));
        assert.equal(res.status, 403);
    });

    test("operador NO puede hacer carga completa → 403", async () => {
        const res = await request(app).post("/api/importar").set(auth(operadorToken));
        assert.equal(res.status, 403);
    });

    test("operador NO puede descargar el respaldo → 403", async () => {
        const res = await request(app).get("/api/backup").set(auth(operadorToken));
        assert.equal(res.status, 403);
    });

    test("admin SÍ puede descargar el respaldo → 200", async () => {
        const res = await request(app).get("/api/backup").set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.match(res.headers["content-type"], /octet-stream/);
    });

    test("admin puede eliminar el operador", async () => {
        const res = await request(app).delete(`/api/usuarios/${operadorId}`).set(auth(adminToken));
        assert.equal(res.status, 200);
    });
});

describe("CRUD y validaciones de ítems", () => {
    test("crear ítem válido → 201", async () => {
        const res = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "TEST-001", categoria: "EPP", descripcion: "Casco de prueba", criticidad: "ALTA" });
        assert.equal(res.status, 201);
    });

    test("el código lo genera el sistema: ignora cualquier valor enviado", async () => {
        const res = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "LO-QUE-SEA", categoria: "EPP", descripcion: "Ignora el código enviado" });
        assert.equal(res.status, 201);
        assert.notEqual(res.body.codigo, "LO-QUE-SEA");
        assert.match(res.body.codigo, /^EPP-\d{4}$/);
    });

    test("el código sigue una secuencia propia por categoría, coincide con la vista previa", async () => {
        const preview = await request(app).get("/api/items/meta/proximo-codigo?categoria=TRAUMA").set(auth(adminToken));
        assert.equal(preview.status, 200);
        assert.match(preview.body.codigo, /^TRM-\d{4}$/);

        const creado = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "TRAUMA", descripcion: "Botiquín para probar la secuencia" });
        assert.equal(creado.body.codigo, preview.body.codigo);

        const siguiente = await request(app).get("/api/items/meta/proximo-codigo?categoria=TRAUMA").set(auth(adminToken));
        assert.notEqual(siguiente.body.codigo, preview.body.codigo, "el próximo disponible ya avanzó");
    });

    test("vista previa del código con categoría inválida → 400", async () => {
        const res = await request(app).get("/api/items/meta/proximo-codigo?categoria=INVENTADA").set(auth(adminToken));
        assert.equal(res.status, 400);
    });

    test("categoría inválida → 400", async () => {
        const res = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "TEST-002", categoria: "INVENTADA", descripcion: "x" });
        assert.equal(res.status, 400);
    });

    test("fecha de fabricación inválida → 400", async () => {
        const res = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "TEST-003", categoria: "EPP", descripcion: "x", fecha_fabricacion: "2026-02-30" });
        assert.equal(res.status, 400);
    });

    test("no se puede crear un ítem ya asignado a un bombero (debe pasar por el acta) → 400", async () => {
        const bom = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero Directo" });
        const res = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "TEST-004", categoria: "EPP", descripcion: "x", asignado_bombero_id: bom.body.id });
        assert.equal(res.status, 400);

        const buscar = await request(app).get("/api/items?q=TEST-004").set(auth(adminToken));
        assert.equal(buscar.body.length, 0, "el item no debe haberse creado");
    });

    test("filtro de estado inválido en búsqueda → 400", async () => {
        const res = await request(app).get("/api/items?estado=NOEXISTE").set(auth(adminToken));
        assert.equal(res.status, 400);
    });
});

describe("Unicidad de nombres", () => {
    test("bombero con nombre duplicado → 409", async () => {
        await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Nombre Unico" });
        const res = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Nombre Unico" });
        assert.equal(res.status, 409);
    });

    test("ubicación duplicada → 409 y genera codigo_qr UBIC-", async () => {
        const r1 = await request(app).post("/api/ubicaciones").set(auth(adminToken)).send({ nombre: "Bodega Test", tipo: "BODEGA" });
        assert.equal(r1.status, 201);
        const ficha = await request(app).get(`/api/ubicaciones/${r1.body.id}`).set(auth(adminToken));
        assert.match(ficha.body.codigo_qr, /^UBIC-\d{4}$/);

        const r2 = await request(app).post("/api/ubicaciones").set(auth(adminToken)).send({ nombre: "Bodega Test", tipo: "BODEGA" });
        assert.equal(r2.status, 409);
    });
});

describe("Integridad referencial (TRAUMA + usos)", () => {
    test("eliminar ítem TRAUMA con usos registrados → 200 (no falla por FK)", async () => {
        const crea = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "TRA-TEST", categoria: "TRAUMA", descripcion: "Material trauma" });
        const itemId = crea.body.id;

        const uso = await request(app).post(`/api/trauma/${itemId}/usos`).set(auth(adminToken))
            .send({ fecha: "2026-06-01", cantidad: 2, motivo: "test" });
        assert.equal(uso.status, 201);

        const del = await request(app).delete(`/api/items/${itemId}`).set(auth(adminToken));
        assert.equal(del.status, 200);
    });
});

describe("Protección del último administrador", () => {
    test("no se puede eliminar el único admin → 400", async () => {
        const usuarios = await request(app).get("/api/usuarios").set(auth(adminToken));
        const admin = usuarios.body.find(u => u.username === "admin");
        const res = await request(app).delete(`/api/usuarios/${admin.id}`).set(auth(adminToken));
        assert.equal(res.status, 400);
    });
});

describe("Vínculo entre usuario y bombero", () => {
    let bomberoId, otroBomberoId, usuarioId;

    test("preparar dos bomberos de prueba", async () => {
        const b1 = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero Vinculo 1" });
        const b2 = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero Vinculo 2" });
        bomberoId = b1.body.id;
        otroBomberoId = b2.body.id;
    });

    test("crear un usuario con bombero_id inexistente → 404", async () => {
        const res = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "vinc_404", bombero_id: 999999 });
        assert.equal(res.status, 404);
    });

    test("crear un usuario vinculado a un bombero → aparece en el listado", async () => {
        const res = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "vinc_ok", nombre: "Vinculado Ok", bombero_id: bomberoId });
        assert.equal(res.status, 201);
        usuarioId = res.body.id;

        const lista = await request(app).get("/api/usuarios").set(auth(adminToken));
        const fila = lista.body.find(u => u.id === usuarioId);
        assert.equal(fila.bombero_id, bomberoId);
        assert.equal(fila.bombero_nombre, "Bombero Vinculo 1");
    });

    test("no se puede vincular dos usuarios al mismo bombero → 409", async () => {
        const res = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "vinc_dup", bombero_id: bomberoId });
        assert.equal(res.status, 409);
    });

    test("re-guardar el mismo usuario con su propio bombero_id no genera un 409 falso", async () => {
        const res = await request(app).put(`/api/usuarios/${usuarioId}`).set(auth(adminToken))
            .send({ nombre: "Vinculado Ok Editado", bombero_id: bomberoId });
        assert.equal(res.status, 200);
    });

    test("no se puede robarle a otro usuario su bombero vinculado → 409", async () => {
        const otro = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "vinc_otro", bombero_id: otroBomberoId });
        const res = await request(app).put(`/api/usuarios/${otro.body.id}`).set(auth(adminToken))
            .send({ bombero_id: bomberoId });
        assert.equal(res.status, 409);
    });

    test("PUT con bombero_id: null desvincula", async () => {
        const res = await request(app).put(`/api/usuarios/${usuarioId}`).set(auth(adminToken))
            .send({ bombero_id: null });
        assert.equal(res.status, 200);

        const lista = await request(app).get("/api/usuarios").set(auth(adminToken));
        const fila = lista.body.find(u => u.id === usuarioId);
        assert.equal(fila.bombero_id, null);

        // una vez libre, otro usuario sí puede vincularse a ese bombero
        const otro = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "vinc_libre", bombero_id: bomberoId });
        assert.equal(otro.status, 201);
    });

    test("login y /auth/me devuelven bombero_id y bombero_nombre cuando hay vínculo", async () => {
        const bomberoLogin = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero Vinculo Login" });
        const creado = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "vinc_login", bombero_id: bomberoLogin.body.id });
        assert.equal(creado.status, 201);

        const login = await request(app).post("/api/auth/login")
            .send({ username: "vinc_login", password: creado.body.password_temporal });
        assert.equal(login.body.usuario.bombero_id, bomberoLogin.body.id);
        assert.equal(login.body.usuario.bombero_nombre, "Bombero Vinculo Login");

        const me = await request(app).get("/api/auth/me").set(auth(login.body.token));
        assert.equal(me.body.bombero_id, bomberoLogin.body.id);
        assert.equal(me.body.bombero_nombre, "Bombero Vinculo Login");
    });

    test("no se puede eliminar un bombero vinculado a una cuenta → 409 que nombra la cuenta", async () => {
        const bom = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero Vinculado A Borrar" });
        const cuenta = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "vinc_borrar", bombero_id: bom.body.id });
        assert.equal(cuenta.status, 201);

        const del = await request(app).delete(`/api/bomberos/${bom.body.id}`).set(auth(adminToken));
        assert.equal(del.status, 409);
        assert.match(del.body.error, /vinc_borrar/);

        const sigue = await request(app).get(`/api/bomberos/${bom.body.id}`).set(auth(adminToken));
        assert.equal(sigue.status, 200, "el bombero debe seguir existiendo");

        // una vez desvinculado, sí se puede eliminar
        await request(app).put(`/api/usuarios/${cuenta.body.id}`).set(auth(adminToken)).send({ bombero_id: null });
        const delOk = await request(app).delete(`/api/bomberos/${bom.body.id}`).set(auth(adminToken));
        assert.equal(delOk.status, 200);
    });
});

describe("Correo de la cuenta de usuario", () => {
    const crear = (body) => request(app).post("/api/usuarios").set(auth(adminToken)).send(body);
    const editar = (id, body) => request(app).put(`/api/usuarios/${id}`).set(auth(adminToken)).send(body);
    const fila = async (id) => (await request(app).get("/api/usuarios").set(auth(adminToken))).body.find((u) => u.id === id);

    test("se guarda normalizado (sin espacios, en minúsculas) y aparece en el listado", async () => {
        const res = await crear({ username: "correo_ok", correo: "  Ana.Perez@Gmail.COM " });
        assert.equal(res.status, 201);
        assert.equal((await fila(res.body.id)).correo, "ana.perez@gmail.com");
    });

    test("el correo es opcional: sin él la cuenta queda con correo null", async () => {
        const res = await crear({ username: "correo_ninguno" });
        assert.equal(res.status, 201);
        assert.equal((await fila(res.body.id)).correo, null);

        const vacio = await crear({ username: "correo_vacio", correo: "   " });
        assert.equal(vacio.status, 201);
        assert.equal((await fila(vacio.body.id)).correo, null);
    });

    test("un correo con formato inválido → 400, al crear y al editar", async () => {
        for (const malo of ["sin-arroba", "a@b", "con espacio@dominio.cl", "@dominio.cl", `${"a".repeat(250)}@dominio.cl`]) {
            const res = await crear({ username: "correo_malo", correo: malo });
            assert.equal(res.status, 400, `debió rechazar "${malo.slice(0, 30)}"`);
        }
        const cuenta = await crear({ username: "correo_edit_malo" });
        assert.equal((await editar(cuenta.body.id, { correo: "esto no es un correo" })).status, 400);
    });

    test("no se puede repetir entre cuentas (sin distinguir mayúsculas) → 409 que nombra la cuenta", async () => {
        await crear({ username: "correo_dueno", correo: "unico@bomberos.cl" });

        const dup = await crear({ username: "correo_copia", correo: "UNICO@bomberos.cl" });
        assert.equal(dup.status, 409);
        assert.match(dup.body.error, /correo_dueno/);

        const otra = await crear({ username: "correo_otra" });
        const robo = await editar(otra.body.id, { correo: "unico@bomberos.cl" });
        assert.equal(robo.status, 409);
    });

    test("re-guardar la misma cuenta con su propio correo no da un 409 falso", async () => {
        const cuenta = await crear({ username: "correo_propio", correo: "propio@bomberos.cl" });
        const res = await editar(cuenta.body.id, { nombre: "Nombre Nuevo", correo: "propio@bomberos.cl" });
        assert.equal(res.status, 200);
    });

    test("editar sin el campo lo conserva; con null o vacío lo borra y deja el correo libre", async () => {
        const cuenta = await crear({ username: "correo_ciclo", correo: "ciclo@bomberos.cl" });

        await editar(cuenta.body.id, { nombre: "Solo cambio el nombre" });
        assert.equal((await fila(cuenta.body.id)).correo, "ciclo@bomberos.cl", "no enviarlo no debe borrarlo");

        assert.equal((await editar(cuenta.body.id, { correo: null })).status, 200);
        assert.equal((await fila(cuenta.body.id)).correo, null);

        const otra = await crear({ username: "correo_reutiliza", correo: "ciclo@bomberos.cl" });
        assert.equal(otra.status, 201, "una vez libre, otra cuenta puede usarlo");

        assert.equal((await editar(otra.body.id, { correo: "" })).status, 200);
        assert.equal((await fila(otra.body.id)).correo, null);
    });
});

describe("Trazabilidad atribuida al usuario logueado", () => {
    test("mover un ítem registra el movimiento a nombre del usuario", async () => {
        const ubic = await request(app).post("/api/ubicaciones").set(auth(adminToken))
            .send({ nombre: "Bodega Trazas", tipo: "BODEGA" });
        const item = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "TRZ-001", categoria: "EPP", descripcion: "Casco trazas" });

        const mov = await request(app).post(`/api/items/${item.body.id}/mover`).set(auth(adminToken))
            .send({ ubicacion_id: ubic.body.id, responsable: "Texto que debe ignorarse" });
        assert.equal(mov.status, 200);

        const movs = await request(app).get(`/api/items/${item.body.id}/movimientos`).set(auth(adminToken));
        assert.equal(movs.body[0].tipo, "MOVIMIENTO", "el más reciente va primero");
        const traslado = movs.body.find(m => m.tipo === "MOVIMIENTO");
        assert.equal(traslado.responsable, "Administrador");
    });
});

describe("Ubicaciones inactivas", () => {
    test("una ubicación desactivada sigue visible con ?todas=1 y puede reactivarse", async () => {
        const crea = await request(app).post("/api/ubicaciones").set(auth(adminToken))
            .send({ nombre: "Bodega Clausurada", tipo: "BODEGA" });
        const id = crea.body.id;

        await request(app).put(`/api/ubicaciones/${id}`).set(auth(adminToken)).send({ activo: 0 });

        const activas = await request(app).get("/api/ubicaciones").set(auth(adminToken));
        assert.ok(!activas.body.some(u => u.id === id), "no debe aparecer en el listado por defecto");

        const todas = await request(app).get("/api/ubicaciones?todas=1").set(auth(adminToken));
        assert.ok(todas.body.some(u => u.id === id && u.activo === 0), "debe aparecer con ?todas=1");

        const react = await request(app).put(`/api/ubicaciones/${id}`).set(auth(adminToken)).send({ activo: 1 });
        assert.equal(react.status, 200);
        const activas2 = await request(app).get("/api/ubicaciones").set(auth(adminToken));
        assert.ok(activas2.body.some(u => u.id === id), "reactivada vuelve al listado");
    });
});

describe("Errores controlados", () => {
    test("JSON malformado → 400 JSON (no HTML)", async () => {
        const res = await request(app).post("/api/auth/login")
            .set("Content-Type", "application/json")
            .send('{"username": "admin", ');
        assert.equal(res.status, 400);
        assert.ok(res.body.error);
    });
});

describe("Cambio de contraseña propio", () => {
    test("flujo completo: crear usuario, cambiar clave y reloguear", async () => {
        const creado = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "cambia_clave", nombre: "Cambia Clave", rol: "OPERADOR" });
        const clave1 = creado.body.password_temporal;
        const login = await request(app).post("/api/auth/login").send({ username: "cambia_clave", password: clave1 });
        const token = login.body.token;

        const mala = await request(app).put("/api/auth/password").set(auth(token))
            .send({ actual: "incorrecta", nueva: "clave2nueva" });
        assert.equal(mala.status, 401);

        const ok = await request(app).put("/api/auth/password").set(auth(token))
            .send({ actual: clave1, nueva: "clave2nueva" });
        assert.equal(ok.status, 200);

        const reloginViejo = await request(app).post("/api/auth/login").send({ username: "cambia_clave", password: clave1 });
        assert.equal(reloginViejo.status, 401);
        const reloginNuevo = await request(app).post("/api/auth/login").send({ username: "cambia_clave", password: "clave2nueva" });
        assert.equal(reloginNuevo.status, 200);
    });
});

describe("Recuperación de contraseña por correo", () => {
    const enviados = [];
    const transporteFalso = { sendMail: async (mensaje) => { enviados.push(mensaje); return { messageId: "prueba" }; } };

    const pedir = (correo) => request(app).post("/api/auth/recuperar").send({ correo });
    const entrar = (username, password) => request(app).post("/api/auth/login").send({ username, password });
    const temporalDe = (mensaje) => mensaje.text.match(/Contraseña temporal: (\S+)/)[1];
    // El envío ocurre en segundo plano: se espera a que termine antes de mirar lo enviado
    const pedirYEsperar = async (correo) => {
        const res = await pedir(correo);
        await recuperacion.esperarPendientes();
        return res;
    };

    // Cuenta lista para usar: ya cambió su clave temporal, así que su contraseña "actual" es conocida
    async function crearCuenta(username, correo, extra = {}) {
        const creada = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username, nombre: `Nombre ${username}`, correo, ...extra });
        const login = await entrar(username, creada.body.password_temporal);
        await request(app).put("/api/auth/password").set(auth(login.body.token))
            .send({ actual: creada.body.password_temporal, nueva: "clave-original-1" });
        return { id: creada.body.id, username, correo, password: "clave-original-1" };
    }

    before(() => servicioCorreo.usarTransporteDePrueba(transporteFalso));
    after(() => servicioCorreo.usarTransporteDePrueba(null));
    beforeEach(() => {
        enviados.length = 0;
        recuperacion.reiniciarLimites();
        limiteLogin.reiniciar();
    });

    test("GET /auth/recuperacion informa si el envío de correo está configurado", async () => {
        assert.equal((await request(app).get("/api/auth/recuperacion")).body.disponible, true);

        servicioCorreo.usarTransporteDePrueba(null);
        try {
            const sinConfigurar = await request(app).get("/api/auth/recuperacion");
            assert.equal(sinConfigurar.status, 200);
            assert.equal(sinConfigurar.body.disponible, false);
            assert.equal((await pedir("alguien@bomberos.cl")).status, 503, "sin envío configurado no se puede recuperar");
        } finally {
            servicioCorreo.usarTransporteDePrueba(transporteFalso);
        }
    });

    test("un correo vacío o con formato inválido → 400 y no envía nada", async () => {
        for (const malo of ["", "   ", "sin-arroba", "a@b", "con espacio@dominio.cl"]) {
            assert.equal((await pedirYEsperar(malo)).status, 400, `debió rechazar "${malo}"`);
        }
        assert.equal(enviados.length, 0);
    });

    test("un correo registrado recibe el usuario y una contraseña temporal", async () => {
        const c = await crearCuenta("rec_ok", "rec_ok@bomberos.cl");
        const res = await pedirYEsperar(c.correo);
        assert.equal(res.status, 200);

        assert.equal(enviados.length, 1);
        assert.equal(enviados[0].to, "rec_ok@bomberos.cl");
        assert.match(enviados[0].subject, /contraseña/i);
        assert.match(enviados[0].text, /Usuario: rec_ok/);
        assert.match(temporalDe(enviados[0]), /^[A-Za-z2-9]{10}$/);
        assert.doesNotMatch(enviados[0].text, /clave-original-1/, "el correo no debe mencionar la contraseña actual");
    });

    test("la respuesta es idéntica si el correo NO está registrado (no revela qué correos existen)", async () => {
        await crearCuenta("rec_igual", "rec_igual@bomberos.cl");
        const existente = await pedirYEsperar("rec_igual@bomberos.cl");
        const inexistente = await pedirYEsperar("nadie@bomberos.cl");

        assert.equal(inexistente.status, existente.status);
        assert.deepEqual(inexistente.body, existente.body);
        assert.equal(enviados.length, 1, "solo el correo registrado recibe algo");
    });

    test("el correo se busca sin distinguir mayúsculas ni espacios", async () => {
        await crearCuenta("rec_mayus", "rec_mayus@bomberos.cl");
        await pedirYEsperar("  REC_Mayus@Bomberos.CL ");
        assert.equal(enviados.length, 1);
        assert.equal(enviados[0].to, "rec_mayus@bomberos.cl");
    });

    test("una cuenta inactiva no recibe correo (con la misma respuesta)", async () => {
        const c = await crearCuenta("rec_inactiva", "rec_inactiva@bomberos.cl");
        await request(app).put(`/api/usuarios/${c.id}`).set(auth(adminToken)).send({ activo: false });

        const res = await pedirYEsperar(c.correo);
        assert.equal(res.status, 200);
        assert.equal(enviados.length, 0);
    });

    test("con la temporal se ingresa, se obliga a cambiarla, y la clave anterior deja de servir", async () => {
        const c = await crearCuenta("rec_flujo", "rec_flujo@bomberos.cl");
        await pedirYEsperar(c.correo);
        const temporal = temporalDe(enviados[0]);

        const login = await entrar(c.username, temporal);
        assert.equal(login.status, 200);
        assert.equal(login.body.usuario.debe_cambiar_password, true);
        assert.equal((await request(app).get("/api/items").set(auth(login.body.token))).status, 403, "bloqueado hasta cambiarla");

        const cambio = await request(app).put("/api/auth/password").set(auth(login.body.token))
            .send({ actual: temporal, nueva: "clave-nueva-2" });
        assert.equal(cambio.status, 200);
        assert.equal((await request(app).get("/api/items").set(auth(login.body.token))).status, 200);

        assert.equal((await entrar(c.username, c.password)).status, 401, "la clave original fue reemplazada");
        assert.equal((await entrar(c.username, temporal)).status, 401, "la temporal ya no existe");
        assert.equal((await entrar(c.username, "clave-nueva-2")).status, 200);
    });

    test("pedir la recuperación NO le quita el acceso a su dueño con la clave actual", async () => {
        const c = await crearCuenta("rec_victima", "rec_victima@bomberos.cl");
        for (let i = 0; i < 3; i++) await pedirYEsperar(c.correo);

        const login = await entrar(c.username, c.password);
        assert.equal(login.status, 200);
        assert.equal(login.body.usuario.debe_cambiar_password, false);
    });

    test("si la persona entra con su clave actual, la temporal pendiente se descarta", async () => {
        const c = await crearCuenta("rec_descarta", "rec_descarta@bomberos.cl");
        await pedirYEsperar(c.correo);
        const temporal = temporalDe(enviados[0]);

        assert.equal((await entrar(c.username, c.password)).status, 200);
        assert.equal((await entrar(c.username, temporal)).status, 401);
    });

    test("la temporal vence (y la clave actual sigue funcionando)", async () => {
        const c = await crearCuenta("rec_vence", "rec_vence@bomberos.cl");
        await pedirYEsperar(c.correo);
        const temporal = temporalDe(enviados[0]);

        db.prepare("UPDATE usuario SET recuperacion_expira = ? WHERE id = ?").run(Date.now() - 1000, c.id);

        assert.equal((await entrar(c.username, temporal)).status, 401);
        assert.equal((await entrar(c.username, c.password)).status, 200);
    });

    test("la temporal de una cuenta no sirve en otra", async () => {
        const a = await crearCuenta("rec_cuenta_a", "rec_cuenta_a@bomberos.cl");
        const b = await crearCuenta("rec_cuenta_b", "rec_cuenta_b@bomberos.cl");
        await pedirYEsperar(a.correo);

        assert.equal((await entrar(b.username, temporalDe(enviados[0]))).status, 401);
    });

    test("una segunda solicitud invalida la temporal anterior", async () => {
        const c = await crearCuenta("rec_dos", "rec_dos@bomberos.cl");
        await pedirYEsperar(c.correo);
        await pedirYEsperar(c.correo);
        assert.equal(enviados.length, 2);

        assert.equal((await entrar(c.username, temporalDe(enviados[0]))).status, 401);
        assert.equal((await entrar(c.username, temporalDe(enviados[1]))).status, 200);
    });

    test("límite por correo: la cuarta solicitud en una hora → 429 y no envía", async () => {
        await crearCuenta("rec_limite", "rec_limite@bomberos.cl");
        for (let i = 0; i < 3; i++) assert.equal((await pedirYEsperar("rec_limite@bomberos.cl")).status, 200);
        assert.equal((await pedirYEsperar("rec_limite@bomberos.cl")).status, 429);
        assert.equal(enviados.length, 3);
    });

    test("el límite por correo se aplica igual a correos que no existen (no delata cuáles están registrados)", async () => {
        for (let i = 0; i < 3; i++) assert.equal((await pedirYEsperar("fantasma@bomberos.cl")).status, 200);
        assert.equal((await pedirYEsperar("fantasma@bomberos.cl")).status, 429);
    });

    test("límite global: tras 30 solicitudes en una hora, cualquier correo → 429", async () => {
        for (let i = 0; i < 30; i++) assert.equal((await pedir(`masivo_${i}@bomberos.cl`)).status, 200);
        assert.equal((await pedir("otro@bomberos.cl")).status, 429);
    });

    test("si el envío falla, la temporal se retira y el servidor sigue respondiendo", async () => {
        const c = await crearCuenta("rec_falla", "rec_falla@bomberos.cl");
        servicioCorreo.usarTransporteDePrueba({ sendMail: async () => { throw new Error("SMTP caído"); } });
        try {
            const res = await pedirYEsperar(c.correo);
            assert.equal(res.status, 200, "la persona no debe enterarse del fallo interno");
            assert.equal(db.prepare("SELECT recuperacion_hash FROM usuario WHERE id=?").get(c.id).recuperacion_hash, null);
        } finally {
            servicioCorreo.usarTransporteDePrueba(transporteFalso);
        }
        assert.equal((await entrar(c.username, c.password)).status, 200);
    });

    test("cambiar la clave propia, o que un admin la restablezca, descarta la temporal pendiente", async () => {
        const c1 = await crearCuenta("rec_cambia", "rec_cambia@bomberos.cl");
        const sesion = await entrar(c1.username, c1.password);
        await pedirYEsperar(c1.correo);
        const temporal1 = temporalDe(enviados[0]);
        await request(app).put("/api/auth/password").set(auth(sesion.body.token))
            .send({ actual: c1.password, nueva: "clave-cambiada-3" });
        assert.equal((await entrar(c1.username, temporal1)).status, 401);

        const c2 = await crearCuenta("rec_admin_reset", "rec_admin_reset@bomberos.cl");
        await pedirYEsperar(c2.correo);
        const temporal2 = temporalDe(enviados[1]);
        await request(app).put(`/api/usuarios/${c2.id}`).set(auth(adminToken)).send({ password: "clave-del-admin-4" });
        assert.equal((await entrar(c2.username, temporal2)).status, 401);
    });

    test("el listado de usuarios no expone datos de recuperación ni hashes", async () => {
        const c = await crearCuenta("rec_fuga", "rec_fuga@bomberos.cl");
        await pedirYEsperar(c.correo);

        const lista = await request(app).get("/api/usuarios").set(auth(adminToken));
        const fila = lista.body.find((u) => u.id === c.id);
        for (const campo of ["recuperacion_hash", "recuperacion_expira", "password_hash"]) {
            assert.equal(campo in fila, false, `no debe exponer ${campo}`);
        }
        assert.doesNotMatch(JSON.stringify(lista.body), /\$2[aby]\$/, "no debe aparecer ningún hash bcrypt");
    });
});

describe("Sesiones: desactivar, eliminar o degradar una cuenta surte efecto de inmediato", () => {
    // Crea una cuenta lista para usar (ya cambió su clave temporal) y devuelve su token
    async function crearCuentaConSesion(username, rol) {
        const creado = await request(app).post("/api/usuarios").set(auth(adminToken)).send({ username, rol });
        const login = await request(app).post("/api/auth/login")
            .send({ username, password: creado.body.password_temporal });
        const cambio = await request(app).put("/api/auth/password").set(auth(login.body.token))
            .send({ actual: creado.body.password_temporal, nueva: "clave-de-prueba-1" });
        assert.equal(cambio.status, 200);
        return { id: creado.body.id, token: login.body.token };
    }

    test("una cuenta desactivada pierde el acceso aunque su token no haya vencido", async () => {
        const cuenta = await crearCuentaConSesion("sesion_desactivada", "OPERADOR");
        assert.equal((await request(app).get("/api/items").set(auth(cuenta.token))).status, 200);

        await request(app).put(`/api/usuarios/${cuenta.id}`).set(auth(adminToken)).send({ activo: false });

        assert.equal((await request(app).get("/api/items").set(auth(cuenta.token))).status, 401);
        assert.equal((await request(app).get("/api/auth/me").set(auth(cuenta.token))).status, 401);
    });

    test("reactivar la cuenta le devuelve el acceso (el estado se lee de la BD, no del token)", async () => {
        const cuenta = await crearCuentaConSesion("sesion_reactivada", "OPERADOR");
        await request(app).put(`/api/usuarios/${cuenta.id}`).set(auth(adminToken)).send({ activo: false });
        assert.equal((await request(app).get("/api/items").set(auth(cuenta.token))).status, 401);

        await request(app).put(`/api/usuarios/${cuenta.id}`).set(auth(adminToken)).send({ activo: true });
        assert.equal((await request(app).get("/api/items").set(auth(cuenta.token))).status, 200);
    });

    test("una cuenta eliminada pierde el acceso aunque su token no haya vencido", async () => {
        const cuenta = await crearCuentaConSesion("sesion_eliminada", "OPERADOR");
        assert.equal((await request(app).get("/api/items").set(auth(cuenta.token))).status, 200);

        const del = await request(app).delete(`/api/usuarios/${cuenta.id}`).set(auth(adminToken));
        assert.equal(del.status, 200);

        assert.equal((await request(app).get("/api/items").set(auth(cuenta.token))).status, 401);
    });

    test("un admin degradado a operador pierde los permisos de admin de inmediato", async () => {
        const cuenta = await crearCuentaConSesion("sesion_degradada", "ADMIN");
        // DELETE y /usuarios exigen ADMIN: con un id inexistente, 404 significa que pasó el control de rol
        assert.equal((await request(app).delete("/api/items/999999").set(auth(cuenta.token))).status, 404);
        assert.equal((await request(app).get("/api/usuarios").set(auth(cuenta.token))).status, 200);

        await request(app).put(`/api/usuarios/${cuenta.id}`).set(auth(adminToken)).send({ rol: "OPERADOR" });

        assert.equal((await request(app).delete("/api/items/999999").set(auth(cuenta.token))).status, 403);
        assert.equal((await request(app).get("/api/usuarios").set(auth(cuenta.token))).status, 403);
        // sigue pudiendo operar con normalidad
        assert.equal((await request(app).get("/api/items").set(auth(cuenta.token))).status, 200);
    });

    test("un operador ascendido a admin gana los permisos de inmediato", async () => {
        const cuenta = await crearCuentaConSesion("sesion_ascendida", "OPERADOR");
        assert.equal((await request(app).get("/api/usuarios").set(auth(cuenta.token))).status, 403);

        await request(app).put(`/api/usuarios/${cuenta.id}`).set(auth(adminToken)).send({ rol: "ADMIN" });

        assert.equal((await request(app).get("/api/usuarios").set(auth(cuenta.token))).status, 200);
    });
});

describe("Entrega de kit (uno o varios items) con acta de recepción", () => {
    let item1Id, item2Id, item1Codigo, item2Codigo, bomberoId, actaId;

    test("crear items y bombero de prueba", async () => {
        const i1 = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "EPP", descripcion: "Casco acta", talla: "" });
        const i2 = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "EPP", descripcion: "Chaqueta acta", talla: "S" });
        item1Id = i1.body.id;
        item2Id = i2.body.id;
        item1Codigo = i1.body.codigo;
        item2Codigo = i2.body.codigo;
        const bom = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero Acta" });
        bomberoId = bom.body.id;
    });

    test("solicitar entrega de 2 items genera un acta y NO los reasigna todavía", async () => {
        const res = await request(app).post("/api/actas-entrega").set(auth(adminToken))
            .send({ bombero_id: bomberoId, item_ids: [item1Id, item2Id], observacion: "Kit inicial" });
        assert.equal(res.status, 201);
        actaId = res.body.id;

        const ficha1 = await request(app).get(`/api/items/${item1Id}`).set(auth(adminToken));
        const ficha2 = await request(app).get(`/api/items/${item2Id}`).set(auth(adminToken));
        assert.equal(ficha1.body.asignado_bombero_id, null, "ningún item cambia de dueño hasta confirmar");
        assert.equal(ficha2.body.asignado_bombero_id, null);
        assert.ok(ficha1.body.acta_pendiente, "debe reflejar la solicitud pendiente");
        assert.equal(ficha1.body.acta_pendiente.bombero_nombre, "Bombero Acta");
        assert.equal(ficha1.body.acta_pendiente.items.length, 2, "la ficha muestra el kit completo, no solo este item");
        assert.deepEqual(
            ficha1.body.acta_pendiente.items.map(i => i.codigo).sort(),
            [item1Codigo, item2Codigo].sort()
        );
    });

    test("no se puede solicitar una nueva entrega mientras un item ya está en un acta pendiente → 409", async () => {
        const res = await request(app).post("/api/actas-entrega").set(auth(adminToken))
            .send({ bombero_id: bomberoId, item_ids: [item1Id] });
        assert.equal(res.status, 409);
    });

    test("el acta sin firmar se puede descargar como PDF", async () => {
        const res = await request(app).get(`/api/actas-entrega/${actaId}/documento`).set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.match(res.headers["content-type"], /pdf/);
    });

    test("confirmar sin adjuntar archivo → 400", async () => {
        const res = await request(app).post(`/api/actas-entrega/${actaId}/confirmar`).set(auth(adminToken));
        assert.equal(res.status, 400);
    });

    test("confirmar con el documento firmado asigna AMBOS items y registra sus movimientos", async () => {
        const res = await request(app).post(`/api/actas-entrega/${actaId}/confirmar`).set(auth(adminToken))
            .attach("archivo", Buffer.from("contenido de prueba"), "acta_firmada.jpg");
        assert.equal(res.status, 200);

        const ficha1 = await request(app).get(`/api/items/${item1Id}`).set(auth(adminToken));
        const ficha2 = await request(app).get(`/api/items/${item2Id}`).set(auth(adminToken));
        assert.equal(ficha1.body.asignado_bombero_id, bomberoId);
        assert.equal(ficha2.body.asignado_bombero_id, bomberoId);
        assert.equal(ficha1.body.acta_pendiente, null);

        for (const itemId of [item1Id, item2Id]) {
            const movs = await request(app).get(`/api/items/${itemId}/movimientos`).set(auth(adminToken));
            const mov = movs.body.find(m => m.asignacion_id === actaId);
            assert.ok(mov, `debe existir un movimiento ligado al acta para el item ${itemId}`);
            assert.equal(mov.tipo, "ASIGNACION");
        }

        const firmado = await request(app).get(`/api/actas-entrega/${actaId}/documento-firmado`).set(auth(adminToken));
        assert.equal(firmado.status, 200);
    });

    test("confirmar una solicitud ya resuelta → 400", async () => {
        const res = await request(app).post(`/api/actas-entrega/${actaId}/confirmar`).set(auth(adminToken))
            .attach("archivo", Buffer.from("x"), "otra.pdf");
        assert.equal(res.status, 400);
    });

    test("cancelar una solicitud pendiente no modifica ningún item", async () => {
        const item3 = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "ACTA-003", categoria: "EPP", descripcion: "Botas acta" });
        const sol = await request(app).post("/api/actas-entrega").set(auth(adminToken))
            .send({ bombero_id: bomberoId, item_ids: [item3.body.id] });
        assert.equal(sol.status, 201);

        const cancel = await request(app).post(`/api/actas-entrega/${sol.body.id}/cancelar`).set(auth(adminToken));
        assert.equal(cancel.status, 200);

        const ficha = await request(app).get(`/api/items/${item3.body.id}`).set(auth(adminToken));
        assert.equal(ficha.body.asignado_bombero_id, null);
        assert.equal(ficha.body.acta_pendiente, null);

        // al estar cancelada, se puede volver a solicitar sobre el mismo item
        const reintento = await request(app).post("/api/actas-entrega").set(auth(adminToken))
            .send({ bombero_id: bomberoId, item_ids: [item3.body.id] });
        assert.equal(reintento.status, 201);
    });

    test("listado de pendientes solo incluye solicitudes en estado PENDIENTE", async () => {
        const res = await request(app).get("/api/actas-entrega?estado=PENDIENTE").set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.ok(res.body.every(p => p.estado === undefined || p.estado === "PENDIENTE"));
        assert.ok(!res.body.some(p => p.id === actaId), "la ya confirmada no debe aparecer");
    });

    test("eliminar un item con acta confirmada no falla por FK (cascada)", async () => {
        const del = await request(app).delete(`/api/items/${item1Id}`).set(auth(adminToken));
        assert.equal(del.status, 200);
    });

    test("eliminar un bombero con historial de actas no falla por FK (cascada)", async () => {
        // item2 sigue asignado a este bombero: hay que liberarlo primero (regla de negocio aparte)
        await request(app).delete(`/api/items/${item2Id}`).set(auth(adminToken));
        const del = await request(app).delete(`/api/bomberos/${bomberoId}`).set(auth(adminToken));
        assert.equal(del.status, 200);
    });
});

describe("Acta de devolución (bombero devuelve items a una ubicación)", () => {
    let bomberoId, bodegaId, carroId, itemId;

    test("preparar: bombero con un item asignado (vía acta de entrega confirmada)", async () => {
        const bom = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero Devolución" });
        bomberoId = bom.body.id;
        const bodega = await request(app).post("/api/ubicaciones").set(auth(adminToken)).send({ nombre: "Bodega Devolución", tipo: "BODEGA" });
        bodegaId = bodega.body.id;
        const carro = await request(app).post("/api/ubicaciones").set(auth(adminToken)).send({ nombre: "Carro Devolución", tipo: "CARRO" });
        carroId = carro.body.id;

        const item = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "DEV-001", categoria: "EPP", descripcion: "Casco a devolver" });
        itemId = item.body.id;

        const acta = await request(app).post("/api/actas-entrega").set(auth(adminToken))
            .send({ bombero_id: bomberoId, item_ids: [itemId] });
        await request(app).post(`/api/actas-entrega/${acta.body.id}/confirmar`).set(auth(adminToken))
            .attach("archivo", Buffer.from("firma"), "firma.jpg");

        const ficha = await request(app).get(`/api/items/${itemId}`).set(auth(adminToken));
        assert.equal(ficha.body.asignado_bombero_id, bomberoId);
    });

    test("no se puede solicitar devolución de un item que no está asignado a nadie → 400", async () => {
        const suelto = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "DEV-SUELTO", categoria: "EPP", descripcion: "Sin dueño" });
        const res = await request(app).post("/api/actas-devolucion").set(auth(adminToken))
            .send({ item_ids: [suelto.body.id], ubicacion_id: bodegaId });
        assert.equal(res.status, 400);
    });

    test("items asignados a bomberos distintos en la misma solicitud → 400", async () => {
        const otroBombero = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Otro Bombero" });
        const otroItem = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "DEV-OTRO", categoria: "EPP", descripcion: "De otro bombero" });
        const acta = await request(app).post("/api/actas-entrega").set(auth(adminToken))
            .send({ bombero_id: otroBombero.body.id, item_ids: [otroItem.body.id] });
        await request(app).post(`/api/actas-entrega/${acta.body.id}/confirmar`).set(auth(adminToken))
            .attach("archivo", Buffer.from("firma"), "firma.jpg");

        const res = await request(app).post("/api/actas-devolucion").set(auth(adminToken))
            .send({ item_ids: [itemId, otroItem.body.id], ubicacion_id: bodegaId });
        assert.equal(res.status, 400);
    });

    test("ubicación de destino inexistente → 404", async () => {
        const res = await request(app).post("/api/actas-devolucion").set(auth(adminToken))
            .send({ item_ids: [itemId], ubicacion_id: 999999 });
        assert.equal(res.status, 404);
    });

    let actaDevolucionId;
    test("solicitar devolución genera un acta y NO mueve el item todavía", async () => {
        const res = await request(app).post("/api/actas-devolucion").set(auth(adminToken))
            .send({ item_ids: [itemId], ubicacion_id: bodegaId, observacion: "Fin de turno" });
        assert.equal(res.status, 201);
        actaDevolucionId = res.body.id;

        const ficha = await request(app).get(`/api/items/${itemId}`).set(auth(adminToken));
        assert.equal(ficha.body.asignado_bombero_id, bomberoId, "el item sigue con el bombero hasta confirmar");
        assert.ok(ficha.body.acta_pendiente);
        assert.equal(ficha.body.acta_pendiente.tipo, "DEVOLUCION");
        assert.equal(ficha.body.acta_pendiente.ubicacion_destino_nombre, "Bodega Devolución");
    });

    test("no se puede solicitar una nueva devolución mientras el item ya está en un acta pendiente → 409", async () => {
        const res = await request(app).post("/api/actas-devolucion").set(auth(adminToken))
            .send({ item_ids: [itemId], ubicacion_id: bodegaId });
        assert.equal(res.status, 409);
    });

    test("el acta de devolución sin firmar se puede descargar como PDF", async () => {
        const res = await request(app).get(`/api/actas-entrega/${actaDevolucionId}/documento`).set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.match(res.headers["content-type"], /pdf/);
    });

    test("cancelar una devolución pendiente no modifica el item, y se puede reintentar", async () => {
        const cancel = await request(app).post(`/api/actas-entrega/${actaDevolucionId}/cancelar`).set(auth(adminToken));
        assert.equal(cancel.status, 200);

        const ficha = await request(app).get(`/api/items/${itemId}`).set(auth(adminToken));
        assert.equal(ficha.body.asignado_bombero_id, bomberoId);
        assert.equal(ficha.body.acta_pendiente, null);

        const reintento = await request(app).post("/api/actas-devolucion").set(auth(adminToken))
            .send({ item_ids: [itemId], ubicacion_id: carroId, ubicacion_detalle: "Gaveta 4" });
        assert.equal(reintento.status, 201);
        actaDevolucionId = reintento.body.id;
    });

    test("confirmar la devolución libera el item y lo ubica en el destino (con gaveta)", async () => {
        const res = await request(app).post(`/api/actas-entrega/${actaDevolucionId}/confirmar`).set(auth(adminToken))
            .attach("archivo", Buffer.from("firma devolución"), "firma_devolucion.jpg");
        assert.equal(res.status, 200);

        const ficha = await request(app).get(`/api/items/${itemId}`).set(auth(adminToken));
        assert.equal(ficha.body.asignado_bombero_id, null, "ya no está asignado a ningún bombero");
        assert.equal(ficha.body.ubicacion_actual_id, carroId);
        assert.equal(ficha.body.ubicacion_detalle, "Gaveta 4");
        assert.equal(ficha.body.acta_pendiente, null);

        const movs = await request(app).get(`/api/items/${itemId}/movimientos`).set(auth(adminToken));
        const mov = movs.body.find(m => m.asignacion_id === actaDevolucionId);
        assert.ok(mov, "debe existir un movimiento ligado al acta de devolución");
        assert.equal(mov.tipo, "DEVOLUCION");
        assert.match(mov.desde, /Asignado a Bombero Devolución/);
        assert.match(mov.hacia, /Carro Devolución/);

        const firmado = await request(app).get(`/api/actas-entrega/${actaDevolucionId}/documento-firmado`).set(auth(adminToken));
        assert.equal(firmado.status, 200);
    });

    test("confirmar una devolución ya resuelta → 400", async () => {
        const res = await request(app).post(`/api/actas-entrega/${actaDevolucionId}/confirmar`).set(auth(adminToken))
            .attach("archivo", Buffer.from("x"), "otra.jpg");
        assert.equal(res.status, 400);
    });

    test("eliminar el item con una devolución confirmada no falla por FK (cascada, borra también el PDF)", async () => {
        const acta = await request(app).get(`/api/actas-entrega/${actaDevolucionId}/documento`).set(auth(adminToken));
        assert.equal(acta.status, 200);

        const del = await request(app).delete(`/api/items/${itemId}`).set(auth(adminToken));
        assert.equal(del.status, 200);

        const rutas = db.prepare("SELECT documento_path, documento_firmado_path FROM acta_entrega WHERE id=?").get(actaDevolucionId);
        assert.equal(rutas, undefined, "el acta de devolución debe haberse borrado junto al item (sin otros items en el kit)");
    });
});

describe("Campo talla", () => {
    test("se puede crear y editar un item con talla, y viaja en la exportación", async () => {
        const crea = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "TALLA-001", categoria: "EPP", descripcion: "Chaqueta con talla", talla: "M" });
        assert.equal(crea.status, 201);

        const ficha = await request(app).get(`/api/items/${crea.body.id}`).set(auth(adminToken));
        assert.equal(ficha.body.talla, "M");

        const edit = await request(app).put(`/api/items/${crea.body.id}`).set(auth(adminToken)).send({ talla: "L" });
        assert.equal(edit.status, 200);
        const ficha2 = await request(app).get(`/api/items/${crea.body.id}`).set(auth(adminToken));
        assert.equal(ficha2.body.talla, "L");
    });
});

describe("Normalización de marca/modelo/subcategoría/talla (evita variantes del mismo valor)", () => {
    const crear = (body) => request(app).post("/api/items").set(auth(adminToken))
        .send({ categoria: "EPP", descripcion: "Ítem de prueba", ...body });
    const editar = (id, body) => request(app).put(`/api/items/${id}`).set(auth(adminToken)).send(body);
    const ficha = async (id) => (await request(app).get(`/api/items/${id}`).set(auth(adminToken))).body;

    test("al crear, una variante de mayúsculas/tildes de un valor ya existente se guarda con la forma ya establecida", async () => {
        const base = await crear({ marca: "MSA-Canon" });
        assert.equal(base.status, 201);

        const variante = await crear({ marca: "msa-canon" });
        assert.equal(variante.status, 201);
        assert.equal((await ficha(variante.body.id)).marca, "MSA-Canon", "debe snapear a la forma ya guardada, no a la recién escrita");

        const conTilde = await crear({ marca: "MSA-CANÓN" }); // variante también por tilde
        assert.equal((await ficha(conTilde.body.id)).marca, "MSA-Canon");
    });

    test("un valor genuinamente nuevo se guarda tal cual, sin alterarlo", async () => {
        const res = await crear({ subcategoria: "Categoría Nunca Antes Vista" });
        assert.equal((await ficha(res.body.id)).subcategoria, "Categoría Nunca Antes Vista");
    });

    test("al editar, una variante de un valor existente también se normaliza", async () => {
        await crear({ modelo: "Ux-900" });
        const item = await crear({ modelo: "Otro" });
        const edit = await editar(item.body.id, { modelo: "ux-900" });
        assert.equal(edit.status, 200);
        assert.equal((await ficha(item.body.id)).modelo, "Ux-900");
    });

    test("editar sin enviar el campo no lo toca (sigue el convenio undefined = no cambiar)", async () => {
        const item = await crear({ talla: "XXL-Propia" });
        await editar(item.body.id, { descripcion: "Solo cambio la descripción" });
        assert.equal((await ficha(item.body.id)).talla, "XXL-Propia");
    });

    test("categoria/estado/criticidad no pasan por esta normalización (siguen siendo un enum exacto)", async () => {
        const item = await crear({ categoria: "EPP", estado: "OPERATIVO", criticidad: "ALTA" });
        const f = await ficha(item.body.id);
        assert.equal(f.categoria, "EPP");
        assert.equal(f.estado, "OPERATIVO");
        assert.equal(f.criticidad, "ALTA");
    });

    test("la importación parcial también normaliza contra lo que ya existe en el sistema", async () => {
        const xlsx = require("xlsx");
        await crear({ marca: "Cobra-Parcial" });

        const filas = [{
            codigo: "NORM-PARCIAL-1", categoria: "HERRAMIENTA", subcategoria: "", descripcion: "Ítem importado",
            marca: "cobra-parcial", modelo: "", serie: "", talla: "", estado: "OPERATIVO", criticidad: "MEDIA",
            ubicacion_nombre: "", bombero_nombre: "", fecha_fabricacion: "", fecha_recepcion: "", fecha_vencimiento: "",
        }];
        const wb = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet(filas), "Items");
        const buf = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });

        const imp = await request(app).post("/api/importar/items").set(auth(adminToken)).attach("archivo", buf, "items.xlsx");
        assert.equal(imp.status, 200);
        assert.equal(imp.body.resumen.insertados, 1);

        const nuevo = await request(app).get("/api/items").set(auth(adminToken)).query({ q: "NORM-PARCIAL-1" });
        assert.equal(nuevo.body[0].marca, "Cobra-Parcial");
    });
});

describe("Importación parcial de ítems", () => {
    test("celdas de asignación vacías conservan la asignación actual", async () => {
        const xlsx = require("xlsx");

        const bom = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero Importa" });
        const item = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "EPP", descripcion: "Casco importado" });
        assert.equal(item.status, 201);

        // La asignación, incluso para el setup del test, pasa por el acta de entrega
        const acta = await request(app).post("/api/actas-entrega").set(auth(adminToken))
            .send({ bombero_id: bom.body.id, item_ids: [item.body.id] });
        await request(app).post(`/api/actas-entrega/${acta.body.id}/confirmar`).set(auth(adminToken))
            .attach("archivo", Buffer.from("firma"), "firma.jpg");

        // Excel con el mismo código (el que generó el sistema al crearlo) pero
        // ubicación/bombero vacíos (caso típico de re-importación)
        const filas = [{
            codigo: item.body.codigo, categoria: "EPP", subcategoria: "", descripcion: "Casco importado v2",
            marca: "", modelo: "", serie: "", estado: "OPERATIVO", criticidad: "ALTA",
            ubicacion_nombre: "", bombero_nombre: "",
            fecha_fabricacion: "", fecha_recepcion: "", fecha_vencimiento: "",
        }];
        const wb = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet(filas), "Items");
        const buf = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });

        const imp = await request(app).post("/api/importar/items").set(auth(adminToken))
            .attach("archivo", buf, "items.xlsx");
        assert.equal(imp.status, 200);
        assert.equal(imp.body.resumen.actualizados, 1);

        const ficha = await request(app).get(`/api/items/${item.body.id}`).set(auth(adminToken));
        assert.equal(ficha.body.asignado_bombero_id, bom.body.id, "debe conservar el bombero asignado");
        assert.equal(ficha.body.descripcion, "Casco importado v2", "los demás campos sí se actualizan");
        assert.equal(ficha.body.criticidad, "ALTA");
    });
});

// Libro Excel en memoria a partir de { hoja: [filas] } (o { hoja: [[encabezados], ...] } con aoa: true)
function libroExcel(hojas, { aoa = false } = {}) {
    const xlsx = require("xlsx");
    const wb = xlsx.utils.book_new();
    for (const [nombre, filas] of Object.entries(hojas)) {
        xlsx.utils.book_append_sheet(wb, aoa ? xlsx.utils.aoa_to_sheet(filas) : xlsx.utils.json_to_sheet(filas), nombre);
    }
    return xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
}

describe("Importación parcial: una celda vacía no borra datos", () => {
    test("un Excel solo con código y descripción conserva categoría, estado, criticidad, marca, serie y fechas", async () => {
        const item = await request(app).post("/api/items").set(auth(adminToken)).send({
            categoria: "EPP", subcategoria: "Casco-Vacio", descripcion: "Casco original", marca: "Marca-Vacio",
            modelo: "Modelo-Vacio", serie: "SER-VACIO-1", talla: "L", estado: "FUERA_SERVICIO", criticidad: "ALTA",
            fecha_fabricacion: "2021-03-04",
        });
        assert.equal(item.status, 201, JSON.stringify(item.body));

        const imp = await request(app).post("/api/importar/items").set(auth(adminToken))
            .attach("archivo", libroExcel({ Items: [{ codigo: item.body.codigo, descripcion: "Casco renombrado" }] }), "items.xlsx");
        assert.equal(imp.status, 200, JSON.stringify(imp.body));
        assert.equal(imp.body.resumen.actualizados, 1);

        const f = (await request(app).get(`/api/items/${item.body.id}`).set(auth(adminToken))).body;
        assert.equal(f.descripcion, "Casco renombrado", "lo que sí viene en el Excel se actualiza");
        assert.equal(f.categoria, "EPP");
        assert.equal(f.subcategoria, "Casco-Vacio");
        assert.equal(f.marca, "Marca-Vacio");
        assert.equal(f.modelo, "Modelo-Vacio");
        assert.equal(f.serie, "SER-VACIO-1");
        assert.equal(f.talla, "L");
        assert.equal(f.estado, "FUERA_SERVICIO", "un ítem fuera de servicio no puede volver a OPERATIVO por una celda vacía");
        assert.equal(f.criticidad, "ALTA");
        assert.equal(f.fecha_fabricacion, "2021-03-04");
    });

    test("un ítem nuevo con celdas vacías recibe los valores por defecto", async () => {
        const imp = await request(app).post("/api/importar/items").set(auth(adminToken))
            .attach("archivo", libroExcel({ Items: [{ codigo: "IMP-DEFECTO-1", categoria: "", estado: "", criticidad: "" }] }), "items.xlsx");
        assert.equal(imp.status, 200, JSON.stringify(imp.body));
        assert.equal(imp.body.resumen.insertados, 1);
        const [f] = (await request(app).get("/api/items").set(auth(adminToken)).query({ q: "IMP-DEFECTO-1" })).body;
        assert.equal(f.categoria, "OTRO");
        assert.equal(f.estado, "OPERATIVO");
        assert.equal(f.criticidad, "MEDIA");
        assert.equal(f.descripcion, "IMP-DEFECTO-1");
    });

    test("bomberos: celdas vacías conservan cargo, estado, RUT y N° de registro", async () => {
        const bom = await request(app).post("/api/bomberos").set(auth(adminToken)).send({
            nombre: "Bombero Celdas Vacias", cargo: "Teniente", estado: "INACTIVO", rut: "11111111-1", numero_registro: "777",
        });
        assert.equal(bom.status, 201, JSON.stringify(bom.body));

        const imp = await request(app).post("/api/importar/bomberos").set(auth(adminToken))
            .attach("archivo", libroExcel({ Bomberos: [{ nombre: "Bombero Celdas Vacias", observaciones: "Nueva observación" }] }), "b.xlsx");
        assert.equal(imp.status, 200, JSON.stringify(imp.body));

        const f = (await request(app).get(`/api/bomberos/${bom.body.id}`).set(auth(adminToken))).body;
        assert.equal(f.observaciones, "Nueva observación");
        assert.equal(f.cargo, "Teniente");
        assert.equal(f.estado, "INACTIVO");
        assert.equal(f.rut, "11111111-1");
        assert.equal(f.numero_registro, "777");
    });

    test("ubicaciones: celdas vacías conservan tipo, responsable y activo; activo acepta SI/NO", async () => {
        const u = await request(app).post("/api/ubicaciones").set(auth(adminToken))
            .send({ nombre: "Carro Celdas Vacias", tipo: "CARRO", responsable: "Encargado" });
        assert.equal(u.status, 201, JSON.stringify(u.body));

        let imp = await request(app).post("/api/importar/ubicaciones").set(auth(adminToken))
            .attach("archivo", libroExcel({ Ubicaciones: [{ nombre: "Carro Celdas Vacias", tipo: "", responsable: "", activo: "" }] }), "u.xlsx");
        assert.equal(imp.status, 200, JSON.stringify(imp.body));
        let f = db.prepare("SELECT * FROM ubicacion WHERE id = ?").get(u.body.id);
        assert.equal(f.tipo, "CARRO");
        assert.equal(f.responsable, "Encargado");
        assert.equal(f.activo, 1);

        imp = await request(app).post("/api/importar/ubicaciones").set(auth(adminToken))
            .attach("archivo", libroExcel({ Ubicaciones: [{ nombre: "Carro Celdas Vacias", activo: "No" }] }), "u.xlsx");
        assert.equal(imp.status, 200, JSON.stringify(imp.body));
        f = db.prepare("SELECT * FROM ubicacion WHERE id = ?").get(u.body.id);
        assert.equal(f.activo, 0);
        assert.equal(f.tipo, "CARRO");
    });
});

describe("Importación: valores de catálogo", () => {
    test("acepta mayúsculas, tildes y 'de' (Fuera de servicio, mantención, Comunicación)", async () => {
        const imp = await request(app).post("/api/importar/items").set(auth(adminToken)).attach("archivo", libroExcel({ Items: [
            { codigo: "CAT-OK-1", categoria: "Comunicación", estado: "Fuera de servicio", criticidad: "alta" },
            { codigo: "CAT-OK-2", categoria: "herramienta", estado: "mantención", criticidad: " Baja " },
            { codigo: "CAT-OK-3", categoria: "EPP", estado: "fuera_servicio", criticidad: "MEDIA" },
        ] }), "items.xlsx");
        assert.equal(imp.status, 200, JSON.stringify(imp.body));

        const fila = (c) => db.prepare("SELECT categoria, estado, criticidad FROM item WHERE codigo = ?").get(c);
        assert.deepEqual({ ...fila("CAT-OK-1") }, { categoria: "COMUNICACION", estado: "FUERA_SERVICIO", criticidad: "ALTA" });
        assert.deepEqual({ ...fila("CAT-OK-2") }, { categoria: "HERRAMIENTA", estado: "MANTENCION", criticidad: "BAJA" });
        assert.deepEqual({ ...fila("CAT-OK-3") }, { categoria: "EPP", estado: "FUERA_SERVICIO", criticidad: "MEDIA" });
    });

    test("un valor no reconocido detiene la importación, indica hoja y fila, y no escribe nada", async () => {
        const item = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "HERRAMIENTA", descripcion: "Hacha intacta", estado: "OPERATIVO" });

        const imp = await request(app).post("/api/importar/items").set(auth(adminToken)).attach("archivo", libroExcel({ Items: [
            { codigo: item.body.codigo, descripcion: "No debe aplicarse" },     // fila 2: válida
            { codigo: "CAT-MAL-1", categoria: "Herramientas", estado: "roto" }, // fila 3: dos errores
        ] }), "items.xlsx");
        assert.equal(imp.status, 400);
        assert.equal(imp.body.errores.length, 2, JSON.stringify(imp.body));
        assert.match(imp.body.errores[0], /Hoja "Items", fila 3: categoria "Herramientas" no es válido/);
        assert.match(imp.body.errores[1], /fila 3: estado "roto" no es válido \(use: OPERATIVO, MANTENCION, FUERA_SERVICIO, BAJA\)/);

        const f = (await request(app).get(`/api/items/${item.body.id}`).set(auth(adminToken))).body;
        assert.equal(f.descripcion, "Hacha intacta", "con un error en el archivo no se importa ninguna fila");
        assert.equal(db.prepare("SELECT COUNT(*) n FROM item WHERE codigo = 'CAT-MAL-1'").get().n, 0);
    });

    test("valida también estado de bomberos, tipo/activo de ubicaciones y tipo/resultado de controles", async () => {
        let imp = await request(app).post("/api/importar/bomberos").set(auth(adminToken))
            .attach("archivo", libroExcel({ Bomberos: [{ nombre: "Bombero Estado Malo", estado: "Licencia" }] }), "b.xlsx");
        assert.equal(imp.status, 400);
        assert.match(imp.body.error, /estado "Licencia" no es válido/);

        imp = await request(app).post("/api/importar/ubicaciones").set(auth(adminToken))
            .attach("archivo", libroExcel({ Ubicaciones: [{ nombre: "Ubic Mala", tipo: "Garage", activo: "quizás" }] }), "u.xlsx");
        assert.equal(imp.status, 400);
        assert.equal(imp.body.errores.length, 2, JSON.stringify(imp.body));

        imp = await request(app).post("/api/importar/items").set(auth(adminToken)).attach("archivo", libroExcel({
            Items: [{ codigo: "CTRL-MAL-1", categoria: "EPP" }],
            Controles: [{ codigo_item: "CTRL-MAL-1", tipo: "Revision", fecha_objetivo: "2027-01-01", resultado: "Bien" }],
        }), "i.xlsx");
        assert.equal(imp.status, 400);
        assert.match(imp.body.errores[0], /Hoja "Controles", fila 2: tipo "Revision" no es válido/);
        assert.match(imp.body.errores[1], /resultado "Bien" no es válido/);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM item WHERE codigo = 'CTRL-MAL-1'").get().n, 0);
    });

    test("fechas: acepta celdas con formato fecha de Excel, rechaza fechas inválidas y exige fecha_objetivo en controles", async () => {
        // 46023 = número de serie de Excel para 2026-01-01 (lo que llega si la celda tiene formato fecha)
        let imp = await request(app).post("/api/importar/items").set(auth(adminToken)).attach("archivo", libroExcel({
            Items: [{ codigo: "FECHA-OK-1", categoria: "EPP", fecha_fabricacion: "15/03/2020" }],
            Controles: [{ codigo_item: "FECHA-OK-1", tipo: "INSPECCION", fecha_objetivo: 46023 }],
        }), "i.xlsx");
        assert.equal(imp.status, 200, JSON.stringify(imp.body));
        const it = db.prepare("SELECT id, fecha_fabricacion FROM item WHERE codigo = 'FECHA-OK-1'").get();
        assert.equal(it.fecha_fabricacion, "2020-03-15");
        assert.equal(db.prepare("SELECT fecha_objetivo FROM control WHERE item_id = ?").get(it.id).fecha_objetivo, "2026-01-01");

        imp = await request(app).post("/api/importar/items").set(auth(adminToken)).attach("archivo", libroExcel({
            Items: [{ codigo: "FECHA-MAL-1", categoria: "EPP", fecha_vencimiento: "31/31/2020" }],
            Controles: [{ codigo_item: "FECHA-MAL-1", tipo: "INSPECCION", fecha_objetivo: "" }],
        }), "i.xlsx");
        assert.equal(imp.status, 400);
        assert.match(imp.body.errores[0], /Hoja "Items", fila 2: fecha_vencimiento "31\/31\/2020" no es una fecha válida/);
        assert.match(imp.body.errores[1], /Hoja "Controles", fila 2: fecha_objetivo es obligatoria/);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM item WHERE codigo = 'FECHA-MAL-1'").get().n, 0);
    });

    test("un Excel sin la columna clave (p.ej. el exportado) se rechaza en vez de responder 'sin cambios'", async () => {
        const buf = libroExcel({ Items: [["Código", "Descripción", "Estado"], ["EPP-0001", "Casco", "OPERATIVO"]] }, { aoa: true });
        const imp = await request(app).post("/api/importar/items").set(auth(adminToken)).attach("archivo", buf, "export.xlsx");
        assert.equal(imp.status, 400);
        assert.match(imp.body.error, /no tiene la columna "codigo"/);
    });
});

describe("Módulo Carros y revisión pública", () => {
    let carroId, itemId;

    test("no se puede mover un ítem asignado a un bombero ni uno con acta pendiente (exige el acta)", async () => {
        const bom = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero Mover Bloqueado" });
        const ubic = await request(app).post("/api/ubicaciones").set(auth(adminToken)).send({ nombre: "Bodega Mover Bloqueado", tipo: "BODEGA" });
        const item = await request(app).post("/api/items").set(auth(adminToken)).send({ categoria: "EPP", descripcion: "Casco mover bloqueado" });

        // Con acta de entrega pendiente
        const acta = await request(app).post("/api/actas-entrega").set(auth(adminToken)).send({ bombero_id: bom.body.id, item_ids: [item.body.id] });
        let mov = await request(app).post(`/api/items/${item.body.id}/mover`).set(auth(adminToken)).send({ ubicacion_id: ubic.body.id });
        assert.equal(mov.status, 409);
        assert.match(mov.body.error, /acta pendiente/);

        // Ya asignado (acta confirmada)
        await request(app).post(`/api/actas-entrega/${acta.body.id}/confirmar`).set(auth(adminToken)).attach("archivo", Buffer.from("firma"), "firma.jpg");
        mov = await request(app).post(`/api/items/${item.body.id}/mover`).set(auth(adminToken)).send({ ubicacion_id: ubic.body.id });
        assert.equal(mov.status, 409);
        assert.match(mov.body.error, /devolución/);
        const it = db.prepare("SELECT asignado_bombero_id, ubicacion_actual_id FROM item WHERE id=?").get(item.body.id);
        assert.equal(it.asignado_bombero_id, bom.body.id, "sigue en custodia del bombero");
        assert.equal(it.ubicacion_actual_id, null);
    });

    test("crear un carro y mover un item con gaveta/compartimiento", async () => {
        const carro = await request(app).post("/api/ubicaciones").set(auth(adminToken))
            .send({ nombre: "Carro Test 1", tipo: "CARRO" });
        assert.equal(carro.status, 201);
        carroId = carro.body.id;

        const item = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "CAR-001", categoria: "EPP", descripcion: "Casco Carro" });
        itemId = item.body.id;

        const mov = await request(app).post(`/api/items/${itemId}/mover`).set(auth(adminToken))
            .send({ ubicacion_id: carroId, ubicacion_detalle: "Gaveta 2" });
        assert.equal(mov.status, 200);

        const ficha = await request(app).get(`/api/items/${itemId}`).set(auth(adminToken));
        assert.equal(ficha.body.ubicacion_detalle, "Gaveta 2");
    });

    test("GET /carros (autenticado) requiere sesión → 401 sin token", async () => {
        const res = await request(app).get("/api/carros");
        assert.equal(res.status, 401);
    });

    test("GET /carros lista solo ubicaciones tipo CARRO con su resumen", async () => {
        const res = await request(app).get("/api/carros").set(auth(adminToken));
        assert.equal(res.status, 200);
        const carro = res.body.find((c) => c.id === carroId);
        assert.ok(carro, "el carro creado debe aparecer en el listado");
        assert.equal(carro.total_items, 1);
        assert.equal(carro.items_no_operativos, 0);
        assert.equal(carro.ultima_revision, null);
    });

    test("GET /carros-publico/:id NO requiere sesión y solo expone datos del carro", async () => {
        const res = await request(app).get(`/api/carros-publico/${carroId}`);
        assert.equal(res.status, 200);
        assert.equal(res.body.nombre, "Carro Test 1");
        assert.equal(res.body.items.length, 1);
        assert.equal(res.body.items[0].ubicacion_detalle, "Gaveta 2");
    });

    test("GET /carros-publico/:id sobre una ubicación que no es CARRO → 404", async () => {
        const bodega = await request(app).post("/api/ubicaciones").set(auth(adminToken))
            .send({ nombre: "Bodega No Carro", tipo: "BODEGA" });
        const res = await request(app).get(`/api/carros-publico/${bodega.body.id}`);
        assert.equal(res.status, 404);
    });

    test("POST revisión pública sin identificarse bien → no se guarda", async () => {
        const inactivo = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero Revisor Inactivo", estado: "INACTIVO", numero_registro: "7999" });
        const { bombero_id, numero_registro } = await comoBombero("Bombero Revisor");
        for (const [quien, status] of [
            [{}, 400],
            [{ realizada_por: "Nombre escrito a mano" }, 400],
            [{ numero_registro }, 400],
            [{ bombero_id: 999999, numero_registro }, 400],
            [{ bombero_id: inactivo.body.id, numero_registro: "7999" }, 400],
            [{ bombero_id }, 403],
            [{ bombero_id, numero_registro: "1" }, 403],
        ]) {
            const res = await request(app).post(`/api/carros-publico/${carroId}/revisiones`)
                .send({ ...quien, items: [{ item_id: itemId, resultado: "OK" }] });
            assert.equal(res.status, status, JSON.stringify(quien));
        }
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM revision_carro WHERE ubicacion_id=?").get(carroId).n, 0);
    });

    test("POST revisión pública con item que no pertenece al carro → 400", async () => {
        const otroItem = await request(app).post("/api/items").set(auth(adminToken))
            .send({ codigo: "CAR-999", categoria: "EPP", descripcion: "Item ajeno" });
        const res = await request(app).post(`/api/carros-publico/${carroId}/revisiones`)
            .send({ ...await comoBombero("Bombero X"), items: [{ item_id: otroItem.body.id, resultado: "OK" }] });
        assert.equal(res.status, 400);
    });

    let revisionId;
    test("POST revisión pública válida (sin token) queda registrada", async () => {
        const res = await request(app).post(`/api/carros-publico/${carroId}/revisiones`)
            .send({
                ...await comoBombero("Bombero Revisor"),
                observacion_general: "Todo en orden salvo el casco",
                items: [{ item_id: itemId, resultado: "FALLA", observacion: "Correa cortada" }],
            });
        assert.equal(res.status, 201);
        revisionId = res.body.id;
    });

    test("la revisión aparece en el resumen y en la ficha autenticada del carro", async () => {
        const lista = await request(app).get("/api/carros").set(auth(adminToken));
        const carro = lista.body.find((c) => c.id === carroId);
        assert.ok(carro.ultima_revision, "debe reflejar la última revisión");
        assert.equal(carro.ultima_revision.realizada_por, "Bombero Revisor");
        assert.equal(carro.ultima_revision.fallas, 1);

        const ficha = await request(app).get(`/api/carros/${carroId}`).set(auth(adminToken));
        assert.equal(ficha.body.revisiones.length, 1);
        assert.equal(ficha.body.revisiones[0].fallas, 1);

        const casco = ficha.body.items.find((i) => i.id === itemId);
        assert.equal(casco.ultima_revision_resultado, "FALLA");
        assert.equal(casco.ultima_revision_observacion, "Correa cortada");
        assert.ok(casco.ultima_revision_fecha);

        // Un item del mismo carro que nunca se revisó no debe traer datos de revisión
        const sinRevisar = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "EPP", descripcion: "Nunca revisado", ubicacion_actual_id: carroId });
        const ficha2 = await request(app).get(`/api/carros/${carroId}`).set(auth(adminToken));
        const itemSinRevisar = ficha2.body.items.find((i) => i.id === sinRevisar.body.id);
        assert.equal(itemSinRevisar.ultima_revision_resultado, null);
        assert.equal(itemSinRevisar.ultima_revision_fecha, null);

        // Limpieza: un test posterior de este mismo describe espera el carro sin items
        await request(app).delete(`/api/items/${sinRevisar.body.id}`).set(auth(adminToken));
    });

    test("GET /carros/:id/revisiones/:revisionId trae el detalle por item", async () => {
        const res = await request(app).get(`/api/carros/${carroId}/revisiones/${revisionId}`).set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.equal(res.body.items.length, 1);
        assert.equal(res.body.items[0].resultado, "FALLA");
        assert.equal(res.body.items[0].observacion, "Correa cortada");
    });

    test("no se puede confirmar dos veces la misma revisión sobre un item ya eliminado (cascada al borrar item)", async () => {
        const del = await request(app).delete(`/api/items/${itemId}`).set(auth(adminToken));
        assert.equal(del.status, 200, "eliminar un item con revisiones no debe fallar por FK");
    });

    test("eliminar el carro con historial de revisiones (sin items) no falla por FK", async () => {
        const del = await request(app).delete(`/api/ubicaciones/${carroId}`).set(auth(adminToken));
        assert.equal(del.status, 200);
    });
});

describe("Revisión pública de una sola gaveta del carro", () => {
    let carroId, itemAId, itemBId;

    test("preparar carro con items en dos gavetas distintas", async () => {
        const carro = await request(app).post("/api/ubicaciones").set(auth(adminToken))
            .send({ nombre: "Carro Revisión Gaveta Test", tipo: "CARRO" });
        carroId = carro.body.id;

        const a = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "EPP", descripcion: "Casco A", ubicacion_actual_id: carroId, ubicacion_detalle: "Gaveta A" });
        const b = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "EPP", descripcion: "Casco B", ubicacion_actual_id: carroId, ubicacion_detalle: "Gaveta B" });
        itemAId = a.body.id;
        itemBId = b.body.id;
    });

    test("revisión de una gaveta con un item de OTRA gaveta → 400", async () => {
        const res = await request(app).post(`/api/carros-publico/${carroId}/revisiones`)
            .send({
                ...await comoBombero("Bombero X"),
                gaveta: "Gaveta A",
                items: [{ item_id: itemBId, resultado: "OK" }],
            });
        assert.equal(res.status, 400);
    });

    let revisionGavetaId;
    test("revisión válida de solo la Gaveta A queda registrada con esa etiqueta", async () => {
        const res = await request(app).post(`/api/carros-publico/${carroId}/revisiones`)
            .send({
                ...await comoBombero("Bombero A"),
                gaveta: "Gaveta A",
                items: [{ item_id: itemAId, resultado: "OK" }],
            });
        assert.equal(res.status, 201);
        revisionGavetaId = res.body.id;
    });

    test("la ficha del carro y el listado reflejan la revisión como parcial (gaveta)", async () => {
        const ficha = await request(app).get(`/api/carros/${carroId}`).set(auth(adminToken));
        assert.equal(ficha.body.revisiones[0].gaveta, "Gaveta A");
        assert.equal(ficha.body.revisiones[0].total_items, 1);

        const lista = await request(app).get("/api/carros").set(auth(adminToken));
        const carro = lista.body.find((c) => c.id === carroId);
        assert.equal(carro.ultima_revision.gaveta, "Gaveta A");
    });

    test("GET /carros/:id/revisiones/:revisionId incluye la gaveta en el detalle", async () => {
        const res = await request(app).get(`/api/carros/${carroId}/revisiones/${revisionGavetaId}`).set(auth(adminToken));
        assert.equal(res.body.gaveta, "Gaveta A");
        assert.equal(res.body.items.length, 1);
    });

    test("una revisión de todo el carro (sin gaveta) queda con gaveta null", async () => {
        const res = await request(app).post(`/api/carros-publico/${carroId}/revisiones`)
            .send({
                ...await comoBombero("Bombero Completo"),
                items: [
                    { item_id: itemAId, resultado: "OK" },
                    { item_id: itemBId, resultado: "OK" },
                ],
            });
        assert.equal(res.status, 201);

        const lista = await request(app).get("/api/carros").set(auth(adminToken));
        const carro = lista.body.find((c) => c.id === carroId);
        assert.equal(carro.ultima_revision.gaveta, null);
        assert.equal(carro.ultima_revision.realizada_por, "Bombero Completo");
    });
});

describe("Avance de la revisión del carro por lugar", () => {
    let carroId, cascoId, guanteId, linternaId;
    const verAvance = async () => (await request(app).get(`/api/carros-publico/${carroId}`)).body.avance;
    const revisar = async (gaveta, items) => request(app).post(`/api/carros-publico/${carroId}/revisiones`)
        .send({ ...await comoBombero("Bombero Avance"), gaveta, items });
    const resumen = (avance) => avance.map((a) => [a.lugar, a.problemas]);

    test("un carro sin revisiones no tiene avance", async () => {
        const carro = await request(app).post("/api/ubicaciones").set(auth(adminToken))
            .send({ nombre: "Carro Avance Test", tipo: "CARRO" });
        carroId = carro.body.id;
        const crear = async (descripcion, ubicacion_detalle) => (await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "EPP", descripcion, ubicacion_actual_id: carroId, ubicacion_detalle })).body.id;
        cascoId = await crear("Casco avance", "Gaveta 1");
        guanteId = await crear("Guante avance", "Gaveta 2");
        linternaId = await crear("Linterna avance sin lugar", null);

        assert.deepEqual(await verAvance(), []);
    });

    test("revisar una gaveta la marca solo a ella, y no expone quién la revisó", async () => {
        const res = await revisar("Gaveta 1", [{ item_id: cascoId, resultado: "FALLA", observacion: "Correa cortada" }]);
        assert.equal(res.status, 201);
        assert.deepEqual(resumen(res.body.avance), [["Gaveta 1", 1]], "el envío devuelve el avance ya actualizado");

        const avance = await verAvance();
        assert.deepEqual(avance, res.body.avance);
        assert.deepEqual(Object.keys(avance[0]).sort(), ["fecha", "lugar", "problemas"]);
    });

    test("revisar todo el carro marca cada lugar solo con sus propios problemas", async () => {
        const res = await revisar(null, [
            { item_id: cascoId, resultado: "OK" },
            { item_id: guanteId, resultado: "FALTANTE" },
            { item_id: linternaId, resultado: "FALLA" },
        ]);
        assert.deepEqual(resumen(res.body.avance), [["Gaveta 1", 0], ["Gaveta 2", 1], ["Sin lugar asignado", 1]]);
    });

    test("vale la última revisión de cada lugar", async () => {
        const res = await revisar("Gaveta 2", [{ item_id: guanteId, resultado: "OK" }]);
        assert.deepEqual(resumen(res.body.avance), [["Gaveta 1", 0], ["Gaveta 2", 0], ["Sin lugar asignado", 1]]);
    });

    test("los ítems sin gaveta se revisan como un lugar más, sin mezclarse con los otros", async () => {
        const mezcla = await revisar("Sin lugar asignado", [{ item_id: linternaId, resultado: "OK" }, { item_id: cascoId, resultado: "OK" }]);
        assert.equal(mezcla.status, 400);
        const res = await revisar("Sin lugar asignado", [{ item_id: linternaId, resultado: "OK" }]);
        assert.equal(res.status, 201);
        assert.deepEqual(resumen(res.body.avance), [["Gaveta 1", 0], ["Gaveta 2", 0], ["Sin lugar asignado", 0]]);
    });

    test("las revisiones de hace más de 12 horas ya no cuentan", async () => {
        db.prepare("UPDATE revision_carro SET fecha = datetime('now', 'localtime', '-13 hours') WHERE ubicacion_id=?").run(carroId);
        assert.deepEqual(await verAvance(), []);

        const res = await revisar("Gaveta 1", [{ item_id: cascoId, resultado: "OK" }]);
        assert.deepEqual(resumen(res.body.avance), [["Gaveta 1", 0]]);
    });
});

describe("Revisión del carro en grupo, con código", () => {
    let carroId, otroCarroId, cascoId, guanteId, linternaId;
    let ana, beto, inactivo;                // ids de bombero
    let codigo, deAna, deBeto;              // el código y la clave del teléfono de cada uno

    const ruta = (resto = "") => `/api/carros-publico/${carroId}${resto}`;
    const buscar = (numero_registro) => request(app).post(ruta("/identificar")).send({ numero_registro });
    const iniciar = (bombero_id, numero_registro) => request(app).post(ruta("/grupos")).send({ bombero_id, numero_registro });
    const unirse = (bombero_id, numero_registro, cod = codigo, carro = carroId) =>
        request(app).post(`/api/carros-publico/${carro}/grupos/unirse`).send({ bombero_id, numero_registro, codigo: cod });
    const revisar = (clave, gaveta, items, extra = {}) =>
        request(app).post(ruta("/revisiones")).set(clave ? { "x-participante": clave } : {}).send({ gaveta, items, ...extra });
    const verGrupo = (clave) => request(app).get(ruta("/grupo")).set({ "x-participante": clave });
    const ficha = async () => (await request(app).get(`/api/carros/${carroId}`).set(auth(adminToken))).body;

    before(async () => {
        limiteLogin.reiniciar();
        const crear = async (r, cuerpo) => (await request(app).post(`/api/${r}`).set(auth(adminToken)).send(cuerpo)).body.id;
        carroId = await crear("ubicaciones", { nombre: "Carro Grupo Test", tipo: "CARRO" });
        otroCarroId = await crear("ubicaciones", { nombre: "Otro Carro Grupo Test", tipo: "CARRO" });
        const item = (descripcion, ubicacion_detalle) => crear("items", { categoria: "EPP", descripcion, ubicacion_actual_id: carroId, ubicacion_detalle });
        cascoId = await item("Casco grupo", "Gaveta 1");
        guanteId = await item("Guante grupo", "Gaveta 2");
        linternaId = await item("Linterna grupo", null);
        ana = await crear("bomberos", { nombre: "Ana Grupo", numero_registro: "7101", rut: "71.010.101-1" });
        beto = await crear("bomberos", { nombre: "Beto Grupo", numero_registro: "0712" });
        inactivo = await crear("bomberos", { nombre: "Dario Grupo Inactivo", numero_registro: "7104", estado: "INACTIVO" });
    });

    test("el N° de registro encuentra al bombero activo, y no entrega nada más", async () => {
        const res = await buscar(" 7101 ");
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, { id: ana, nombre: "Ana Grupo" }, "ni RUT ni otros datos");
        assert.equal((await buscar("712")).body.nombre, "Beto Grupo", "sin el cero inicial también lo encuentra");
        assert.equal((await buscar("9999")).status, 404);
        assert.equal((await buscar("7104")).status, 404, "un bombero inactivo no revisa");
        assert.equal((await buscar("")).status, 400);
        assert.equal((await request(app).get(ruta("/bomberos"))).status, 401, "la lista de nombres no es pública");
    });

    test("hay un tope de búsquedas por minuto, para que no se saquen los nombres probando números", async () => {
        revisionCarro.busquedas.reiniciar();
        for (let i = 0; i < 40; i++) assert.equal((await buscar(String(100 + i))).status, 404);
        assert.equal((await buscar("7101")).status, 429);
        assert.equal((await unirse(ana, "7101", "ZZZ999")).status, 404, "quien ya se identificó puede seguir");
        revisionCarro.busquedas.reiniciar();
    });

    test("iniciar comprueba que el N° de registro sea el de esa persona", async () => {
        assert.equal((await iniciar(undefined, "7101")).status, 400);
        assert.equal((await iniciar(inactivo, "7104")).status, 400);
        assert.equal((await iniciar(ana, "9999")).status, 403);
        assert.equal((await iniciar(ana, "")).status, 403);
        assert.equal((await iniciar(ana, "0712")).status, 403, "el registro de otro bombero no sirve");
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM revision_grupo WHERE ubicacion_id=?").get(carroId).n, 0);
    });

    test("iniciar entrega un código de 3 letras y 3 números, sin caracteres que se confundan", async () => {
        const res = await iniciar(ana, " 7101 ");
        assert.equal(res.status, 201);
        assert.match(res.body.codigo, /^[BCDFGHJKLMPQRSTWXYZ]{3}[2-9]{3}$/);
        assert.equal(res.body.nombre, "Ana Grupo");
        assert.equal(res.body.iniciada_por, "Ana Grupo");
        assert.deepEqual(res.body.participantes, ["Ana Grupo"]);
        assert.deepEqual(res.body.avance, []);
        ({ codigo, clave: deAna } = res.body);
    });

    test("quien escanea el QR sabe que hay un grupo en curso, pero no su código ni de quién es", async () => {
        const res = await request(app).get(ruta());
        assert.ok(res.body.grupo_en_curso);
        assert.ok(!JSON.stringify(res.body).includes(codigo));
        assert.ok(!JSON.stringify(res.body).includes("Ana Grupo"));
        assert.equal((await request(app).get(`/api/carros-publico/${otroCarroId}`)).body.grupo_en_curso, null);
    });

    test("unirse con el código, escrito de cualquier forma, y con ceros a la izquierda en el registro", async () => {
        const res = await unirse(beto, "712", ` ${codigo.slice(0, 3).toLowerCase()}-${codigo.slice(3)} `);
        assert.equal(res.status, 200);
        assert.equal(res.body.nombre, "Beto Grupo");
        assert.deepEqual(res.body.participantes, ["Ana Grupo", "Beto Grupo"]);
        deBeto = res.body.clave;
        assert.notEqual(deBeto, deAna);

        const otraVez = await unirse(beto, "0712");
        assert.equal(otraVez.body.clave, deBeto, "volver a unirse no duplica a la persona");
        assert.equal(otraVez.body.participantes.length, 2);
    });

    test("código inexistente → 404; de otro carro → 409 y dice de cuál es", async () => {
        assert.equal((await unirse(beto, "0712", "ZZZ999")).status, 404);
        assert.equal((await unirse(beto, "0712", "")).status, 404);
        const res = await unirse(beto, "0712", codigo, otroCarroId);
        assert.equal(res.status, 409);
        assert.match(res.body.error, /Carro Grupo Test/);
    });

    test("cada uno guarda a su nombre, y todos ven el avance del grupo con quién revisó", async () => {
        const a = await revisar(deAna, "Gaveta 1", [{ item_id: cascoId, resultado: "FALLA", observacion: "Visor trizado" }], { bombero_id: beto, numero_registro: "0712" });
        assert.equal(a.status, 201);
        const b = await revisar(deBeto, "Gaveta 2", [{ item_id: guanteId, resultado: "OK" }]);
        assert.equal(b.status, 201);

        const grupo = (await verGrupo(deAna)).body;
        assert.equal(grupo.codigo, codigo);
        assert.equal(grupo.nombre, "Ana Grupo");
        assert.deepEqual(grupo.avance, b.body.avance, "guardar devuelve el avance del grupo");
        assert.deepEqual(grupo.avance.map((l) => [l.lugar, l.realizada_por, l.problemas]),
            [["Gaveta 1", "Ana Grupo", 1], ["Gaveta 2", "Beto Grupo", 0]], "vale la persona verificada, no la que mande el teléfono");
    });

    test("quien no participa no ve nombres, y una clave ajena no sirve", async () => {
        const publico = (await request(app).get(ruta())).body;
        assert.deepEqual(Object.keys(publico.avance[0]).sort(), ["fecha", "lugar", "problemas"]);
        assert.equal((await verGrupo("inventada")).status, 403);
        assert.equal((await request(app).get(ruta("/grupo"))).status, 403);
        assert.equal((await revisar("inventada", "Gaveta 1", [{ item_id: cascoId, resultado: "OK" }])).status, 403);
        assert.equal((await request(app).get(`/api/carros-publico/${otroCarroId}/grupo`).set({ "x-participante": deAna })).status, 403);
    });

    test("una revisión individual hecha entremedio no se mezcla con el grupo", async () => {
        const res = await revisar(null, "Gaveta 1", [{ item_id: cascoId, resultado: "OK" }], await comoBombero("Carla Individual"));
        assert.equal(res.status, 201);
        assert.equal((await verGrupo(deAna)).body.avance[0].realizada_por, "Ana Grupo");
        assert.equal((await verGrupo(deAna)).body.avance[0].problemas, 1);
    });

    test("al revisar el último lugar, el grupo queda completo y deja de estar en curso", async () => {
        const res = await revisar(deBeto, "Sin lugar asignado", [{ item_id: linternaId, resultado: "FALTANTE" }]);
        assert.equal(res.body.avance.length, 3);
        assert.equal((await request(app).get(ruta())).body.grupo_en_curso, null);
    });

    test("en el historial del carro, toda la revisión aparece junta bajo su código", async () => {
        // Se corrige un lugar ya revisado: para el resumen vale lo último
        await revisar(deAna, "Gaveta 1", [{ item_id: cascoId, resultado: "OK" }]);

        const { revisiones } = await ficha();
        assert.equal(revisiones.length, 2, "el grupo cuenta como una sola, aparte de la individual");
        const grupo = revisiones.find((r) => r.codigo);
        assert.equal(grupo.codigo, codigo);
        assert.equal(grupo.iniciada_por, "Ana Grupo");
        assert.deepEqual(grupo.participantes, ["Ana Grupo", "Beto Grupo"]);
        assert.deepEqual([grupo.lugares_revisados, grupo.total_lugares, grupo.total_items, grupo.fallas], [3, 3, 3, 1]);
        assert.deepEqual(grupo.revisiones.map((r) => [r.gaveta, r.fallas]),
            [["Gaveta 1", 0], ["Gaveta 1", 1], ["Gaveta 2", 0], ["Sin lugar asignado", 1]], "por lugar, y lo último primero");

        const detalle = await request(app).get(`/api/carros/${carroId}/revisiones/${grupo.revisiones[0].id}`).set(auth(adminToken));
        assert.equal(detalle.status, 200);

        const individual = revisiones.find((r) => !r.codigo);
        assert.equal(individual.realizada_por, "Carla Individual");
    });

    test("el listado de carros resume la última revisión en grupo", async () => {
        const lista = (await request(app).get("/api/carros").set(auth(adminToken))).body;
        const { ultima_revision } = lista.find((c) => c.id === carroId);
        assert.equal(ultima_revision.grupo.codigo, codigo);
        assert.equal(ultima_revision.grupo.lugares_revisados, 3);
        assert.equal(ultima_revision.grupo_id, undefined);
    });

    test("10 registros equivocados seguidos bloquean ese nombre, y solo ese", async () => {
        for (let i = 0; i < 10; i++) assert.equal((await iniciar(beto, "1")).status, 403);
        const bloqueado = await iniciar(beto, "0712");
        assert.equal(bloqueado.status, 429);
        assert.match(bloqueado.body.error, /Espera \d+ minutos?/);
        assert.equal((await unirse(ana, "7101")).status, 200);
        limiteLogin.reiniciar();
    });

    test("a las 12 horas el código deja de servir y no se puede seguir guardando en él", async () => {
        db.prepare("UPDATE revision_grupo SET fecha = datetime('now', 'localtime', '-13 hours') WHERE codigo=?").run(codigo);
        const tarde = await unirse(ana, "7101");
        assert.equal(tarde.status, 409);
        assert.match(tarde.body.error, /12 horas/);
        assert.equal((await verGrupo(deAna)).status, 409);
        assert.equal((await revisar(deAna, "Gaveta 1", [{ item_id: cascoId, resultado: "OK" }])).status, 409);
        assert.equal((await ficha()).revisiones.find((r) => r.codigo).revisiones.length, 4, "no se agregó nada");
    });

    test("eliminar a un bombero que participó conserva el historial con su nombre", async () => {
        assert.equal((await request(app).delete(`/api/bomberos/${beto}`).set(auth(adminToken))).status, 200);
        assert.deepEqual((await ficha()).revisiones.find((r) => r.codigo).participantes, ["Ana Grupo", "Beto Grupo"]);
    });

    test("eliminar el carro elimina también sus grupos", async () => {
        for (const id of [cascoId, guanteId, linternaId]) await request(app).delete(`/api/items/${id}`).set(auth(adminToken));
        assert.equal((await request(app).delete(`/api/ubicaciones/${carroId}`).set(auth(adminToken))).status, 200);
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM revision_grupo WHERE codigo=?").get(codigo).n, 0);
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM revision_grupo_participante WHERE clave IN (?, ?)").get(deAna, deBeto).n, 0);
    });
});

describe("Eliminar revisiones del historial de un carro", () => {
    let carroId, otroCarroId, cascoId, guanteId, operador;
    const bombero = () => comoBombero("Bombero Historial");
    const eliminar = (resto, { carro = carroId, token = adminToken } = {}) => request(app).delete(`/api/carros/${carro}/${resto}`).set(auth(token));
    const revisar = async (gaveta, itemId, resultado, clave) => (await request(app).post(`/api/carros-publico/${carroId}/revisiones`)
        .set(clave ? { "x-participante": clave } : {})
        .send({ ...(clave ? {} : await bombero()), gaveta, items: [{ item_id: itemId, resultado }] })).body.id;
    const iniciarGrupo = async () => (await request(app).post(`/api/carros-publico/${carroId}/grupos`).send(await bombero())).body;
    const ficha = async () => (await request(app).get(`/api/carros/${carroId}`).set(auth(adminToken))).body;
    // Lo que hoy se muestra de un item: en la ficha del carro y en los reportes
    const seMuestra = async (itemId) => {
        const { itemsConProblemaEnRevision } = (await request(app).get("/api/reportes").set(auth(adminToken))).body;
        return [(await ficha()).items.find((i) => i.id === itemId).ultima_revision_resultado, itemsConProblemaEnRevision.some((r) => r.item_id === itemId)];
    };
    const guardadas = () => db.prepare("SELECT id FROM revision_carro WHERE ubicacion_id=? ORDER BY id").all(carroId).map((r) => r.id);

    before(async () => {
        const crear = async (r, cuerpo) => (await request(app).post(`/api/${r}`).set(auth(adminToken)).send(cuerpo)).body.id;
        carroId = await crear("ubicaciones", { nombre: "Carro Historial Test", tipo: "CARRO" });
        otroCarroId = await crear("ubicaciones", { nombre: "Otro Carro Historial Test", tipo: "CARRO" });
        const item = (descripcion, ubicacion_detalle) => crear("items", { categoria: "EPP", descripcion, ubicacion_actual_id: carroId, ubicacion_detalle });
        cascoId = await item("Casco historial", "Gaveta 1");
        guanteId = await item("Guante historial", "Gaveta 2");
        operador = firmarToken({ id: db.prepare("INSERT INTO usuario (username, password_hash, rol) VALUES ('operador_historial', '-', 'OPERADOR')").run().lastInsertRowid });
    });

    let real;
    test("al eliminar una de prueba vuelve a verse el resultado de la anterior", async () => {
        real = await revisar("Gaveta 1", cascoId, "FALLA");
        const prueba = await revisar("Gaveta 1", cascoId, "OK");
        assert.deepEqual(await seMuestra(cascoId), ["OK", false], "la de prueba tapa la falla");

        assert.equal((await eliminar(`revisiones/${prueba}`)).status, 200);
        assert.deepEqual(await seMuestra(cascoId), ["FALLA", true]);
        assert.deepEqual((await ficha()).revisiones.map((r) => r.id), [real]);
        const lista = (await request(app).get("/api/carros").set(auth(adminToken))).body;
        assert.equal(lista.find((c) => c.id === carroId).ultima_revision.id, real);
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM revision_carro_item WHERE revision_id=?").get(prueba).n, 0);
        assert.equal((await eliminar(`revisiones/${prueba}`)).status, 404, "ya no existe");
    });

    let grupo;
    test("solo un administrador, y solo lo que es de ese carro", async () => {
        grupo = await iniciarGrupo();
        const enGrupo = await revisar("Gaveta 1", cascoId, "OK", grupo.clave);
        for (const [resto, opciones, status] of [
            [`revisiones/${real}`, { token: operador }, 403],
            [`grupos/${grupo.codigo}`, { token: operador }, 403],
            [`revisiones/${real}`, { token: "" }, 401],
            [`grupos/${grupo.codigo}`, { token: "" }, 401],
            [`revisiones/${real}`, { carro: otroCarroId }, 404],
            [`grupos/${grupo.codigo}`, { carro: otroCarroId }, 404],
            ["grupos/ZZZ999", {}, 404],
            ["revisiones/abc", {}, 400],
            [`grupos/${grupo.codigo}`, { carro: "abc" }, 400],
            [`revisiones/${enGrupo}`, {}, 404], // un lugar de un grupo no se elimina suelto
        ]) assert.equal((await eliminar(resto, opciones)).status, status, `DELETE ${resto} debía dar ${status}`);
        assert.deepEqual(guardadas(), [real, enGrupo]);
    });

    test("un grupo se elimina completo, sin tocar las demás revisiones", async () => {
        const otro = await iniciarGrupo();
        const delOtro = await revisar("Gaveta 2", guanteId, "FALTANTE", otro.clave);
        await revisar("Gaveta 2", guanteId, "OK", grupo.clave);
        assert.deepEqual([await seMuestra(cascoId), await seMuestra(guanteId)], [["OK", false], ["OK", false]]);

        assert.equal((await eliminar(`grupos/${grupo.codigo}`)).status, 200);
        assert.deepEqual(guardadas(), [real, delOtro]);
        assert.deepEqual([await seMuestra(cascoId), await seMuestra(guanteId)], [["FALLA", true], ["FALTANTE", true]]);
        assert.deepEqual((await ficha()).revisiones.map((r) => r.codigo ?? r.id).sort(), [otro.codigo, real].sort());
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM revision_grupo_participante WHERE clave=?").get(grupo.clave).n, 0);
        assert.deepEqual(db.pragma("foreign_key_check"), []);
    });

    test("quien seguía revisando en ese grupo se entera, y no puede guardar en él", async () => {
        const conClave = { "x-participante": grupo.clave };
        const avance = await request(app).get(`/api/carros-publico/${carroId}/grupo`).set(conClave);
        assert.equal(avance.status, 403);
        assert.match(avance.body.error, /ya no existe/);
        const envio = await request(app).post(`/api/carros-publico/${carroId}/revisiones`).set(conClave).send({ gaveta: "Gaveta 1", items: [{ item_id: cascoId, resultado: "OK" }] });
        assert.equal(envio.status, 403);
        const unirse = await request(app).post(`/api/carros-publico/${carroId}/grupos/unirse`).send({ ...await bombero(), codigo: grupo.codigo });
        assert.equal(unirse.status, 404);
    });

    test("el historial dice si un grupo sigue en curso: no si se completó ni después de 12 horas", async () => {
        const nuevo = await iniciarGrupo();
        const enCurso = async () => (await ficha()).revisiones.find((r) => r.codigo === nuevo.codigo).en_curso;
        const iniciadoHace = (horas) => db.prepare("UPDATE revision_grupo SET fecha = datetime('now', 'localtime', ?) WHERE codigo=?").run(`-${horas} hours`, nuevo.codigo);
        await revisar("Gaveta 1", cascoId, "OK", nuevo.clave);
        assert.equal(await enCurso(), true);
        iniciadoHace(13);
        assert.equal(await enCurso(), false, "su código ya venció");
        iniciadoHace(0);
        await revisar("Gaveta 2", guanteId, "OK", nuevo.clave);
        assert.equal(await enCurso(), false, "ya se revisaron todos los lugares");
    });
});

describe("Sub-filtro de gaveta al buscar dentro de un carro", () => {
    let carroId, itemGaveta1Id, itemGaveta2Id, itemSinGavetaId;

    test("preparar carro con items en distintas gavetas", async () => {
        const carro = await request(app).post("/api/ubicaciones").set(auth(adminToken))
            .send({ nombre: "Carro Gavetas Test", tipo: "CARRO" });
        carroId = carro.body.id;

        const i1 = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "EPP", descripcion: "Casco en gaveta 1", ubicacion_actual_id: carroId, ubicacion_detalle: "Gaveta 1" });
        const i2 = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "COMUNICACION", descripcion: "Radio en gaveta 2", ubicacion_actual_id: carroId, ubicacion_detalle: "Gaveta 2" });
        const i3 = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "HERRAMIENTA", descripcion: "Herramienta sin gaveta asignada", ubicacion_actual_id: carroId });
        itemGaveta1Id = i1.body.id;
        itemGaveta2Id = i2.body.id;
        itemSinGavetaId = i3.body.id;
    });

    test("GET /items/meta/gavetas lista solo las gavetas realmente en uso en ese carro", async () => {
        const res = await request(app).get(`/api/items/meta/gavetas?ubicacion_id=${carroId}`).set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, ["Gaveta 1", "Gaveta 2"]);
    });

    test("GET /items/meta/gavetas con ubicacion_id inválido → 400", async () => {
        const res = await request(app).get("/api/items/meta/gavetas?ubicacion_id=abc").set(auth(adminToken));
        assert.equal(res.status, 400);
    });

    test("GET /items filtrando por ubicacion_id + ubicacion_detalle trae solo esa gaveta", async () => {
        const res = await request(app).get(`/api/items?ubicacion_id=${carroId}&ubicacion_detalle=${encodeURIComponent("Gaveta 1")}`).set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.map(i => i.id), [itemGaveta1Id]);
    });

    test("GET /items sin el sub-filtro de gaveta sigue trayendo todo el carro", async () => {
        const res = await request(app).get(`/api/items?ubicacion_id=${carroId}`).set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.deepEqual(
            res.body.map(i => i.id).sort(),
            [itemGaveta1Id, itemGaveta2Id, itemSinGavetaId].sort()
        );
    });

    test("GET /items/exportar ya no filtra por query: la hoja de esa ubicación trae los 3 items de todas las gavetas", async () => {
        const ExcelJS = require("exceljs");
        const res = await request(app).get(`/api/items/exportar?ubicacion_id=${carroId}&ubicacion_detalle=${encodeURIComponent("Gaveta 2")}`)
            .set(auth(adminToken))
            .buffer(true)
            .parse((res, cb) => {
                const chunks = [];
                res.on("data", (c) => chunks.push(c));
                res.on("end", () => cb(null, Buffer.concat(chunks)));
            });
        assert.equal(res.status, 200);

        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(res.body);
        const ws = wb.getWorksheet("Carro Gavetas Test");
        assert.ok(ws, "debe existir una hoja con el nombre de la ubicación");
        assert.equal(ws.rowCount, 7, "título + subtítulo + blanco + encabezado + 3 items (ignora los parámetros de query)");
    });
});

describe("Exportación de inventario a Excel: varias hojas (todo, trauma, asignados, por ubicación)", () => {
    const ExcelJS = require("exceljs");
    let bomberoId, ubicacionId, itemAsignadoId, itemUbicadoId, itemTraumaId;

    test("preparar un ítem asignado a un bombero, uno solo ubicado, y uno de categoría TRAUMA", async () => {
        const bom = await request(app).post("/api/bomberos").set(auth(adminToken))
            .send({ nombre: "Bombero Export Test" });
        bomberoId = bom.body.id;

        const ubic = await request(app).post("/api/ubicaciones").set(auth(adminToken))
            .send({ nombre: "Bodega Export Test", tipo: "BODEGA" });
        ubicacionId = ubic.body.id;

        const item1 = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "EPP", descripcion: "Item Asignado Export", estado: "FUERA_SERVICIO" });
        itemAsignadoId = item1.body.id;
        const acta = await request(app).post("/api/actas-entrega").set(auth(adminToken))
            .send({ bombero_id: bomberoId, item_ids: [itemAsignadoId] });
        await request(app).post(`/api/actas-entrega/${acta.body.id}/confirmar`).set(auth(adminToken))
            .attach("archivo", Buffer.from("firma de prueba"), "firma.jpg");

        const item2 = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "EPP", descripcion: "Item Ubicado Export", ubicacion_actual_id: ubicacionId, estado: "OPERATIVO" });
        itemUbicadoId = item2.body.id;

        const item3 = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "TRAUMA", descripcion: "Item Trauma Export", ubicacion_actual_id: ubicacionId });
        itemTraumaId = item3.body.id;
    });

    async function descargarLibro() {
        const res = await request(app).get("/api/items/exportar")
            .set(auth(adminToken))
            .buffer(true)
            .parse((res, cb) => {
                const chunks = [];
                res.on("data", (c) => chunks.push(c));
                res.on("end", () => cb(null, Buffer.concat(chunks)));
            });
        assert.equal(res.status, 200);
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(res.body);
        return wb;
    }

    function codigosDeHoja(ws) {
        if (!ws) return [];
        const colCodigo = ws.getRow(4).values.indexOf("Código");
        const codigos = [];
        for (let n = 5; n <= ws.rowCount; n++) codigos.push(ws.getRow(n).getCell(colCodigo).value);
        return codigos;
    }

    function filaDelCodigo(ws, codigo) {
        const colCodigo = ws.getRow(4).values.indexOf("Código");
        for (let n = 5; n <= ws.rowCount; n++) {
            if (ws.getRow(n).getCell(colCodigo).value === codigo) return ws.getRow(n);
        }
        return null;
    }

    test("hoja 'Inventario Completo' trae los tres items", async () => {
        const codAsignado = (await request(app).get(`/api/items/${itemAsignadoId}`).set(auth(adminToken))).body.codigo;
        const codUbicado  = (await request(app).get(`/api/items/${itemUbicadoId}`).set(auth(adminToken))).body.codigo;
        const codTrauma   = (await request(app).get(`/api/items/${itemTraumaId}`).set(auth(adminToken))).body.codigo;

        const wb = await descargarLibro();
        const codigos = codigosDeHoja(wb.getWorksheet("Inventario Completo"));
        for (const c of [codAsignado, codUbicado, codTrauma]) assert.ok(codigos.includes(c));
    });

    test("hoja 'Trauma' trae solo el item de categoría TRAUMA", async () => {
        const codTrauma = (await request(app).get(`/api/items/${itemTraumaId}`).set(auth(adminToken))).body.codigo;
        const codUbicado = (await request(app).get(`/api/items/${itemUbicadoId}`).set(auth(adminToken))).body.codigo;

        const wb = await descargarLibro();
        const codigos = codigosDeHoja(wb.getWorksheet("Trauma"));
        assert.ok(codigos.includes(codTrauma));
        assert.ok(!codigos.includes(codUbicado));
    });

    test("hoja 'Asignados a Bomberos' trae solo el item asignado, con el tinte celeste", async () => {
        const codAsignado = (await request(app).get(`/api/items/${itemAsignadoId}`).set(auth(adminToken))).body.codigo;
        const codUbicado  = (await request(app).get(`/api/items/${itemUbicadoId}`).set(auth(adminToken))).body.codigo;

        const wb = await descargarLibro();
        const ws = wb.getWorksheet("Asignados a Bomberos");
        const codigos = codigosDeHoja(ws);
        assert.ok(codigos.includes(codAsignado));
        assert.ok(!codigos.includes(codUbicado));

        const fila = filaDelCodigo(ws, codAsignado);
        assert.equal(fila.getCell(1).fill?.fgColor?.argb, "FFE3F2FD");

        const colEstado = ws.getRow(4).values.indexOf("Estado");
        assert.equal(fila.getCell(colEstado).font?.color?.argb, "FFC62828", "FUERA_SERVICIO en rojo");
    });

    test("hoja con el nombre de la ubicación trae solo lo que está ahí (incluye el item TRAUMA, no el asignado)", async () => {
        const codUbicado = (await request(app).get(`/api/items/${itemUbicadoId}`).set(auth(adminToken))).body.codigo;
        const codTrauma  = (await request(app).get(`/api/items/${itemTraumaId}`).set(auth(adminToken))).body.codigo;
        const codAsignado = (await request(app).get(`/api/items/${itemAsignadoId}`).set(auth(adminToken))).body.codigo;

        const wb = await descargarLibro();
        const codigos = codigosDeHoja(wb.getWorksheet("Bodega Export Test"));
        assert.ok(codigos.includes(codUbicado));
        assert.ok(codigos.includes(codTrauma));
        assert.ok(!codigos.includes(codAsignado));
    });

    test("encabezado con relleno/negrita, panel congelado y autofiltro en cada hoja", async () => {
        const wb = await descargarLibro();
        const ws = wb.getWorksheet("Inventario Completo");
        const celdaEncabezado = ws.getRow(4).getCell(1);
        assert.equal(celdaEncabezado.font?.bold, true);
        assert.ok(celdaEncabezado.fill?.fgColor?.argb);
        assert.equal(ws.views?.[0]?.state, "frozen");
        assert.equal(ws.views?.[0]?.ySplit, 4);
        assert.equal(ws.autoFilter, "A4:P4");
    });

    test("configuración de impresión: horizontal, ajustada a 1 página de ancho, encabezado repetido", async () => {
        const wb = await descargarLibro();
        const ws = wb.getWorksheet("Inventario Completo");
        assert.equal(ws.pageSetup.orientation, "landscape");
        assert.equal(ws.pageSetup.fitToPage, true);
        assert.equal(ws.pageSetup.fitToWidth, 1);
        assert.equal(ws.pageSetup.fitToHeight, 0);
        assert.equal(ws.pageSetup.printTitlesRow, "4:4");
        assert.match(ws.pageSetup.printArea, /^A1:P\d+$/);

        // Una hoja vacía (0 items, como una ubicación sin nada todavía) igual
        // debe tener un área de impresión válida, no romper con filas negativas
        await request(app).post("/api/ubicaciones").set(auth(adminToken))
            .send({ nombre: "Ubicación Vacía Export Test", tipo: "BODEGA" });
        const wb2 = await descargarLibro();
        const wsVacia = wb2.getWorksheet("Ubicación Vacía Export Test");
        assert.equal(wsVacia.rowCount, 4, "sin items: solo título + subtítulo + blanco + encabezado");
        assert.equal(wsVacia.pageSetup.printArea, "A1:P4");
    });

    test("una ubicación con caracteres inválidos para un nombre de hoja no rompe la exportación", async () => {
        await request(app).post("/api/ubicaciones").set(auth(adminToken))
            .send({ nombre: "Carro: B-10 / Turno [A]", tipo: "CARRO" });

        const wb = await descargarLibro();
        const nombres = wb.worksheets.map((ws) => ws.name);
        assert.ok(nombres.every((n) => n.length <= 31 && !/[:\\/?*[\]]/.test(n)), nombres.join(", "));
        assert.equal(new Set(nombres).size, nombres.length, "los nombres de hoja deben ser únicos");
    });
});

describe("Inventario anual en el formato de la Comandancia", () => {
    const ExcelJS = require("exceljs");
    const xlsx = require("xlsx");
    const { agruparEnLineas, separarCantidad } = require("../lib/clasificacionComandancia");
    const { armarLineas } = require("../lib/formatoComandancia");

    // ── Clasificación: ítems sueltos, sin pasar por la BD ──
    let correlativo = 0;
    const item = (categoria, descripcion, datos = {}) => ({ id: ++correlativo, categoria, descripcion, estado: "OPERATIVO", ...datos });
    const enCarro = (nombre) => ({ ubicacion: nombre, ubicacion_tipo: "CARRO", ubicacion_actual_id: nombre });
    const resumir = (items) => agruparEnLineas(items).map((l) => `${l.hoja} / ${l.nombre}: ${l.cantidad}${l.bajas ? ` (-${l.bajas})` : ""}`);

    test("la cantidad escrita en la descripción cuenta como unidades, una medida no", () => {
        for (const [texto, unidades] of [
            ["6 Mangueras de 50mm", 6], ["Llaves de acopla (4)", 4], ["3'Tubos endotraqueales", 3],
            ["50 mm de manguera", 1], ["2 x 4 pino", 1], ["3M cinta", 1], ["Casco forestal (falta todo)", 1], ["Manguera 70", 1],
        ]) assert.equal(separarCantidad(texto).unidades, unidades, texto);

        assert.deepEqual(resumir([
            item("OTRO", "6 Mangueras de 50mm", enCarro("B-10")),
            item("HERRAMIENTA", "Mangueras 50 mm (3)", enCarro("B-10")),
            item("EPP", "Manguera  50", enCarro("BX-10")),
        ]), ["MAT. MENOR / Manguera 52 mm: 10"]);
    });

    test("cada ítem va a su hoja aunque la categoría esté mal puesta", () => {
        assert.deepEqual(resumir([
            item("EPP", "Radio", { marca: "Motorola", modelo: "DEP 550" }),
            item("HERRAMIENTA", "Radio", { marca: "MOTOROLA", modelo: "Dep 550" }),
            item("EPP", "silla"),
            item("EPP", "Cilindro era", enCarro("B-10")),
            item("OTRO", "Monitor"),                          // pantalla de computador
            item("HERRAMIENTA", "Monitor", enCarro("B-10")),  // pitón monitor
            item("OTRO", "Lona Azul", enCarro("BX-10")),
            item("EPP", "casco", { marca: "MSA", modelo: "F1" }),
            item("EPP", "Uniforme cuartel", { subcategoria: "PANTALON" }),
            item("OTRO", "Cinturon Blanco"),
        ]).sort(), [
            "MAT. MENOR / Cilindro era: 1", "MAT. MENOR / Lona Azul: 1", "MAT. MENOR / Piton Monitor Protek 622: 1",
            "MOBILIARIO Y ENSERES / Monitor: 1", "MOBILIARIO Y ENSERES / Silla: 1",
            "RADIOCOMUNICACION / Radio Motorola DEP 550: 2",
            "UNIFORMES / CASCO F1: 1", "UNIFORMES / CINTURON BLANCO: 1", "UNIFORMES / PANTALON CUARTEL: 1",
        ]);
    });

    test("escrito de distintas formas es una sola línea, y los insumos de trauma van al final", () => {
        assert.deepEqual(resumir([
            item("TRAUMA", "Apósito", { marca: "Cranberry" }),
            item("HERRAMIENTA", "Taladro", { marca: "UBERMANN", modelo: "Ubermann" }),
            item("HERRAMIENTA", "TALADRO", { marca: "Ubermann" }),
            item("HERRAMIENTA", "Halligan"),
        ]), ["MAT. MENOR / Halligan: 1", "MAT. MENOR / Taladro UBERMANN: 2", "MAT. MENOR / Apósito Cranberry: 1"]);
        assert.deepEqual(resumir([
            item("EPP", "Guantes", { marca: "PRO TECH", modelo: "VISION" }),
            item("EPP", "guante estructural", { marca: "Protech" }),
            item("EPP", "GUANTES", { marca: "PRO TECH" }),
        ]), ["UNIFORMES / GUANTES ESTRUCTURALES PRO TECH: 3"]);
    });

    test("un uniforme (chaqueta + pantalón) y un ERA (arnés + cilindro) cuentan una vez; lo que sobra va aparte", () => {
        const lion = { marca: "LION" };
        assert.deepEqual(resumir([
            item("EPP", "Chaqueta estructural", lion), item("EPP", "CHAQUETA ESTRUCTURAL", lion), item("EPP", "Chaqueta", lion),
            item("EPP", "Jardinera", lion), item("EPP", "jardinera estructural", lion),
        ]), ["UNIFORMES / CHAQUETA ESTRUCTURAL LION: 1", "UNIFORMES / UNIFORMES DE TRABAJO LYON: 2"]);

        const g1 = { marca: "MSA", modelo: "G1" };
        const lineas = agruparEnLineas([
            item("EPP", "Cilindro ERA", { ...g1, ...enCarro("B-10") }), item("EPP", "Cilindro ERA", { ...g1, ...enCarro("B-10") }),
            item("EPP", "Cilindro ERA", { ...g1, ...enCarro("BX-10") }),
            item("EPP", "Arnes ERA", { ...g1, ...enCarro("BX-10") }), item("EPP", "Arnes ERA", { ...g1, ...enCarro("B-10") }),
        ]);
        assert.deepEqual(lineas.map((l) => [l.nombre, l.cantidad, [...l.carros].sort()]), [
            ["Cilindros MSA 4500 PSI (recambio)", 1, ["B-10"]], // el que sobra está en el B-10
            ["ERA MSA G1 4500 PSI", 2, ["B-10", "BX-10"]],
        ]);
    });

    test("una pieza dada de baja no completa un uniforme en uso", () => {
        const iturri = { marca: "ITURRI" };
        const baja = { ...iturri, estado: "BAJA" };
        assert.deepEqual(resumir([
            item("EPP", "Chaqueta estructural", iturri), item("EPP", "Jardinera estructural", baja), item("EPP", "Chaqueta estructural", baja),
        ]), ["UNIFORMES / CHAQUETA ESTRUCTURAL ITURRI: 1", "UNIFORMES / UNIFORME ESTRUCTURAL ITURRI: 1 (-1)"]);
    });

    test("las cámaras de vigilancia del cuartel son un solo kit; las del carro no entran", () => {
        const baja = { estado: "BAJA" };
        assert.deepEqual(resumir([
            item("OTRO", "Camara Vigilancia"), item("OTRO", "Cámara"), item("OTRO", "LCD Cámara"), item("OTRO", "Dvr Antiguo", baja),
            item("OTRO", "Caja Camara Termica"), item("HERRAMIENTA", "Cámara Termal", enCarro("B-10")),
        ]).sort(), ["MAT. MENOR / Camara termica: 1", "MOBILIARIO Y ENSERES / Caja Camara Termica: 1", "MOBILIARIO Y ENSERES / Kit Camaras de vigilancia: 1"]);
        assert.deepEqual(resumir([item("OTRO", "Cámara", baja), item("OTRO", "Dvr", baja)]), ["MOBILIARIO Y ENSERES / Kit Camaras de vigilancia: 1 (-1)"]);
    });

    test("valor y año pasado salen del informe cargado; una línea repetida con dos valores queda sin valor", () => {
        const linea = (nombre, valor, cantidad, anterior) => ({ hoja: "MAT. MENOR", tabla: "MAT. MENOR", nombre, valor, cantidad, anterior, unidad: null });
        const informe = { anio: 2026, lineas: [linea("Combo", 500, 4, 3), linea("Halligan", 100, 2, 1), linea("Filtro Plano 110 mm", 70, 1, 1), linea("Filtro plano 110 mm", 90, 2, 2), linea("Chuzo", 40, 1, 1), linea("Gorgi", 10, 0, 1)] };
        const items = [item("HERRAMIENTA", "Halligan"), item("HERRAMIENTA", "Filtro plano"), item("HERRAMIENTA", "Barreta")];
        const ver = (anio) => armarLineas(items, informe, anio).map((l) => [l.nombre, l.cantidad, l.valor, l.anterior]);

        // En el orden del informe; Combo y Chuzo no están en el sistema: quedan por completar.
        // Gorgi ya estaba en cero y no vuelve a salir.
        assert.deepEqual(ver(2027), [["Combo", null, 500, 4], ["Halligan", 1, 100, 2], ["Filtro Plano 110 mm", 1, null, 3], ["Chuzo", null, 40, 1], ["Barreta", 1, null, null]]);
        // Mismo año (informe ya completado a mano): se respetan sus cantidades
        assert.deepEqual(ver(2026), [["Combo", 4, 500, 3], ["Halligan", 1, 100, 1], ["Filtro Plano 110 mm", 1, null, 3], ["Chuzo", 1, 40, 1], ["Barreta", 1, null, null]]);
        assert.deepEqual(ver(2030).map(([, , , anterior]) => anterior), [null, null, null, null, null]);
    });

    // ── API ──
    const CUENTA = "No. 123456789";
    // Informe del año anterior tal como lo llena la compañía, con valores inventados
    function informeAnterior({ anio = 2026, hojas = ["INMUEBLES", "CUENTAS", "UNIFORMES", "MAT. MENOR", "MATERIAL MAYOR"] } = {}) {
        const wb = xlsx.utils.book_new();
        const datos = {
            "MAT. MENOR": [
                [], [], ["INVENTARIO GENERAL CUERPO DE BOMBEROS DE TEMUCO"], [], ["TESORERIA GENERAL"], [],
                [null, anio, null, null, null, null, null, null, null, anio - 1, null, "TOTALES"],
                ["MATERIAL MENOR", "CANTIDAD", "UNIDAD DESTINO", "UNICACIÓN", "FECHA ADQUISICION", "VALOR UNITARIO", "BAJAS", "No. Oficio baja", null, "CANTIDAD", null, "TOTAL CANT.", "TOTAL VALOR"],
                ["Pértiga Comandancia ", 5, "B10", null, null, "$1.500", 1, null, null, 6, null, 4, 6000],
                ["Bomba manual vieja", 2, "BX10", null, null, 700, 0, null, null, 2, null, 2, 1400],
                ["Chaleco Reflectante Amarilo", 3, "B10", null, null, 50, 0, null, null, 3, null, 3, 150],
                ["SUBTOTAL", null, null, null, null, 2200],
                [], [null, 7],
            ],
            "UNIFORMES": [
                [null, anio, null, null, null, null, null, anio - 1, null, "TOTALES"],
                ["UNIFORMES DE PARADA", "CANTIDAD", "FECHA ADQUISICION", "VALOR UNITARIO", "BAJAS", "No. Oficio baja", null, "CANTIDAD", null, "TOTAL CANT.", "TOTAL VALOR"],
                ["GUERRERA DE GALA", 9, null, 300, 0, null, null, 9, null, 9, 2700],
                [null, 0, null, 0, 0, null, null, 0, null, 0, 0],
                ["SUB TOTAL", 9],
            ],
            "CUENTAS": [["CUENTA CORRIENTE", CUENTA], ["SALDO", 98765]],
            "INMUEBLES": [
                ["TESORERIA GENERAL"], [],
                ["BIENES RAICES Y EDIFICIOS", null, "Dirección", "Terreno Mts2"],
                ["Cuartel de prueba ", null, "Calle 1", 500], [], ["OTROS INMUEBLES"],
            ],
            // Con una columna que el formato no trae, y sin que su total sume todas las filas
            "MATERIAL MAYOR": [
                ["TESORERIA GENERAL"], [],
                ["MATERIAL RODANTE", "MARCA ", "MODELO", "AÑO", "VALOR ADQUISICION / ESTIMADO", "PATENTE"],
                ["UNIDAD X-1", "Marca A", "M1", 1990, 1000, "AA-11"], ["UNIDAD X-2", "Marca B", "M2", 2000, "$2.500"], ["UNIDAD X-3", null, null, 2010, 4000], [],
                ["TOTALES", null, null, null, 1000],
            ],
        };
        for (const hoja of hojas) xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet(datos[hoja]), hoja);
        return xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
    }
    const cargar = (buffer, nombre = "INVENTARIO COMPAÑIA 2026.xlsx") => request(app).post("/api/comandancia/informe").set(auth(adminToken)).attach("archivo", buffer, nombre);
    async function exportar(anio) {
        const res = await request(app).get(`/api/comandancia/exportar?anio=${anio}`).set(auth(adminToken)).buffer(true)
            .parse((r, cb) => { const trozos = []; r.on("data", (c) => trozos.push(c)); r.on("end", () => cb(null, Buffer.concat(trozos))); });
        assert.equal(res.status, 200);
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(res.body);
        return { res, wb };
    }
    // Fila cuya primera celda es ese nombre, con las columnas de MAT. MENOR
    function filaMenor(wb, nombre) {
        let fila = null;
        wb.getWorksheet("MAT. MENOR").eachRow((r) => { if (r.getCell(1).value === nombre) fila = r; });
        const v = (c) => fila.getCell(c).value;
        return fila && { numero: fila.number, cantidad: v("B"), unidad: v("C"), valor: v("E"), bajas: v("F"), anterior: v("I"), total: v("K"), valorTotal: v("L") };
    }

    test("preparar tres pértigas: una en un carro, una en bodega y una dada de baja", async () => {
        const carro  = await request(app).post("/api/ubicaciones").set(auth(adminToken)).send({ nombre: "BQ-10", tipo: "CARRO" });
        const bodega = await request(app).post("/api/ubicaciones").set(auth(adminToken)).send({ nombre: "Bodega Comandancia", tipo: "BODEGA" });
        for (const [ubicacion, estado] of [[carro, "OPERATIVO"], [bodega, "FUERA_SERVICIO"], [bodega, "OPERATIVO"]]) {
            const res = await request(app).post("/api/items").set(auth(adminToken))
                .send({ categoria: "HERRAMIENTA", descripcion: "Pertiga comandancia", ubicacion_actual_id: ubicacion.body.id, estado });
            assert.equal(res.status, 201);
            if (estado === "OPERATIVO" && ubicacion === bodega) await request(app).post(`/api/items/${res.body.id}/estado`).set(auth(adminToken)).send({ estado: "BAJA" });
        }
    });

    test("requiere sesión y un año válido", async () => {
        assert.equal((await request(app).get("/api/comandancia")).status, 401);
        assert.equal((await request(app).get("/api/comandancia/exportar?anio=2027")).status, 401);
        for (const anio of ["", "abc", "1999"]) assert.equal((await request(app).get(`/api/comandancia/exportar?anio=${anio}`).set(auth(adminToken))).status, 400);
    });

    test("sin informe cargado propone el año en curso y deja el valor unitario en blanco", async () => {
        const { body } = await request(app).get("/api/comandancia").set(auth(adminToken));
        assert.equal(body.anio, Number(fechaISO().slice(0, 4)));
        assert.equal(body.informe, null);
        assert.equal(body.sin_valor, body.lineas);
        assert.equal(body.sin_items, 0);

        const { res, wb } = await exportar(2027);
        assert.match(res.headers["content-disposition"], /2027\.xlsx/);
        assert.deepEqual(wb.worksheets.map((w) => w.name), ["INMUEBLES", "MOBILIARIO Y ENSERES", "CUENTAS", "UNIFORMES", "RADIOCOMUNICACION", "MAT. MENOR", "MATERIAL MAYOR"]);
        assert.deepEqual(["A7", "A8"].map((c) => wb.getWorksheet("MATERIAL MAYOR").getCell(c).value), ["MATERIAL RODANTE", null], "sin informe, solo los encabezados");
        assert.equal(wb.getWorksheet("MAT. MENOR").getCell("B7").value, 2027);
        assert.equal(wb.getWorksheet("MAT. MENOR").getCell("I7").value, 2026);
        // Sin la columna de ubicación que trae el formato
        for (const [hoja, fila, titulo] of [["MAT. MENOR", 8, "MATERIAL MENOR"], ["RADIOCOMUNICACION", 7, "EQUIPOS COMUNICACIÓN"]]) {
            assert.deepEqual(wb.getWorksheet(hoja).getRow(fila).values.filter(Boolean),
                [titulo, "CANTIDAD", "UNIDAD DESTINO", "FECHA ADQUISICION", "VALOR UNITARIO", "BAJAS", "No. Oficio baja", "CANTIDAD", "TOTAL CANT.", "TOTAL VALOR"]);
        }

        // Fuera de servicio sigue siendo de la compañía; solo la baja se descuenta
        const f = filaMenor(wb, "Pertiga comandancia");
        assert.deepEqual([f.cantidad, f.bajas, f.valor, f.anterior], [3, 1, null, null]);
        assert.equal(f.unidad, "BQ10");
        assert.deepEqual(f.total, { formula: `B${f.numero}-F${f.numero}`, result: 2 });
    });

    test("al cargar el informe anterior se toman sus valores y cantidades, y nada de Cuentas", async () => {
        const res = await cargar(informeAnterior());
        assert.equal(res.status, 200);
        assert.equal(res.body.anio, 2027, "propone el año siguiente al del informe cargado");
        assert.equal(res.body.informe.archivo, "INVENTARIO COMPAÑIA 2026.xlsx");
        assert.equal(res.body.sin_items, 3);
        assert.doesNotMatch(db.prepare("SELECT datos FROM informe_comandancia").get().datos, /123456789|98765/, "no debe guardar los datos bancarios");

        const { wb } = await exportar(2027);
        const f = filaMenor(wb, "Pértiga Comandancia");
        assert.deepEqual([f.cantidad, f.valor, f.anterior], [3, 1500, 4], "del año pasado se descuentan sus bajas");
        assert.deepEqual(f.valorTotal, { formula: `K${f.numero}*E${f.numero}`, result: 3000 });
        assert.equal(filaMenor(wb, "Chaleco Reflectante Amarillo").valor, 50, "la errata del formato sale corregida, con su valor");

        // Estaba en el informe y no en el sistema: se conserva con la cantidad por completar
        const vieja = filaMenor(wb, "Bomba manual vieja");
        assert.deepEqual([vieja.cantidad, vieja.unidad, vieja.valor, vieja.anterior], [null, "BX10", 700, 2]);
        const parada = [];
        wb.getWorksheet("UNIFORMES").eachRow((r) => parada.push(r.getCell(1).value));
        assert.ok(parada.indexOf("GUERRERA DE GALA") > parada.indexOf("UNIFORMES DE PARADA"));
        assert.ok(parada.indexOf("GUERRERA DE GALA") < parada.indexOf("OTROS UNIFORMES"));
    });

    test("Inmuebles y Material mayor se copian del informe cargado; Cuentas sale en blanco con las fechas del cierre", async () => {
        const { wb } = await exportar(2027);
        const ver = (hoja, celdas) => celdas.map((c) => wb.getWorksheet(hoja).getCell(c).value);
        assert.deepEqual(ver("INMUEBLES", ["A7", "C7", "A8", "C8", "D8", "A9", "A10"]), ["BIENES RAICES Y EDIFICIOS", "Dirección", "Cuartel de prueba", "Calle 1", 500, null, "OTROS INMUEBLES"]);
        assert.deepEqual(ver("MATERIAL MAYOR", ["A8", "B8", "D8", "F7", "F8", "E9", "A10"]), ["UNIDAD X-1", "Marca A", 1990, "PATENTE", "AA-11", 2500, "UNIDAD X-3"]);
        assert.deepEqual(ver("MATERIAL MAYOR", ["A12", "E12"]), ["TOTALES", { formula: "SUM(E8:E11)", result: 7500 }]);

        assert.deepEqual(ver("CUENTAS", ["A8", "A11", "A31"]), ["SALDO AL 31/12/2026", "SALDO AL 01/01/2026", "TOTAL A RECAUDAR 2026"]);
        assert.deepEqual(ver("CUENTAS", ["C7", "C8", "C14", "C22", "D28", "D31"]), [null, null, null, null, null, null]);
        const todo = [];
        wb.eachSheet((ws) => ws.eachRow((r) => r.eachCell((c) => todo.push(String(c.value)))));
        assert.ok(!todo.some((v) => /123456789|98765/.test(v)), "los datos bancarios no deben salir en el Excel");
    });

    test("el subtotal suma todas las filas de la tabla", async () => {
        const { wb } = await exportar(2027);
        const ws = wb.getWorksheet("MAT. MENOR");
        let subtotal = null, suma = 0;
        ws.eachRow((r, n) => {
            if (r.getCell(1).value === "SUB TOTAL") subtotal = r;
            else if (n > 8) suma += r.getCell("K").result ?? 0;
        });
        assert.deepEqual(subtotal.getCell("K").value, { formula: `SUM(K9:K${subtotal.number - 1})`, result: suma });
    });

    test("el Excel exportado sirve como informe anterior del año siguiente, con los valores escritos a mano", async () => {
        const { wb } = await exportar(2027);
        const ws = wb.getWorksheet("MAT. MENOR");
        ws.getCell(`E${filaMenor(wb, "Pértiga Comandancia").numero}`).value = 1800;
        wb.getWorksheet("CUENTAS").getCell("C7").value = CUENTA;
        const res = await cargar(await wb.xlsx.writeBuffer(), "INVENTARIO 2027.xlsx");
        assert.equal(res.status, 200);
        assert.equal(res.body.anio, 2028);

        const siguiente = (await exportar(2028)).wb;
        const f = filaMenor(siguiente, "Pértiga Comandancia");
        assert.deepEqual([f.cantidad, f.valor, f.anterior], [3, 1800, 2]);
        assert.equal(siguiente.getWorksheet("MATERIAL MAYOR").getCell("A10").value, "UNIDAD X-3");
        assert.deepEqual(siguiente.getWorksheet("MATERIAL MAYOR").getCell("E12").value, { formula: "SUM(E8:E11)", result: 7500 });
        assert.equal(siguiente.getWorksheet("INMUEBLES").getCell("C8").value, "Calle 1");
        assert.equal(siguiente.getWorksheet("CUENTAS").getCell("C7").value, null, "la cuenta escrita a mano no pasa al año siguiente");
    });

    test("un archivo con otro formato se rechaza y conserva el que estaba cargado", async () => {
        const antes = db.prepare("SELECT * FROM informe_comandancia").get();
        assert.equal((await cargar(informeAnterior({ hojas: ["CUENTAS"] }))).status, 400);
        assert.equal((await cargar(informeAnterior({ anio: null }))).status, 400);
        assert.equal((await cargar(Buffer.from("no es un excel"))).status, 400);
        assert.equal((await cargar(informeAnterior(), "informe.pdf")).status, 400);
        assert.deepEqual(db.prepare("SELECT * FROM informe_comandancia").get(), antes);
    });

    test("lo dado de baja hace más de un año ya no se informa", async () => {
        db.prepare(`
            UPDATE movimiento SET fecha = datetime('now', 'localtime', '-13 months')
            WHERE tipo = 'CAMBIO_ESTADO' AND hacia = 'BAJA' AND item_id IN (SELECT id FROM item WHERE descripcion = 'Pertiga comandancia')
        `).run();
        const f = filaMenor((await exportar(2028)).wb, "Pértiga Comandancia");
        assert.deepEqual([f.cantidad, f.bajas], [2, 0]);
    });
});

describe("Orden de ítems dentro de una gaveta: agrupados por subcategoría", () => {
    // En mochilas/bolsos de trauma, subcategoria se usa para indicar a que
    // bolso pertenece cada elemento (p.ej. "Mochila de trauma B-10"). Si solo
    // se ordenara por código, un item agregado despues rompe el agrupamiento
    // aunque sea del mismo bolso que otros ya existentes.
    let carroId;

    test("preparar carro con items de la misma gaveta, subcategorías intercaladas a propósito", async () => {
        const carro = await request(app).post("/api/ubicaciones").set(auth(adminToken))
            .send({ nombre: "Carro Orden Subcategoria Test", tipo: "CARRO" });
        carroId = carro.body.id;

        const base = { categoria: "TRAUMA", ubicacion_actual_id: carroId, ubicacion_detalle: "Cabina" };
        await request(app).post("/api/items").set(auth(adminToken))
            .send({ ...base, descripcion: "Gasa quemaduras", subcategoria: "Bolso Quemaduras" });
        await request(app).post("/api/items").set(auth(adminToken))
            .send({ ...base, descripcion: "Torniquete", subcategoria: "Mochila Trauma" });
        await request(app).post("/api/items").set(auth(adminToken))
            .send({ ...base, descripcion: "Venda quemaduras", subcategoria: "Bolso Quemaduras" });
        await request(app).post("/api/items").set(auth(adminToken))
            .send({ ...base, descripcion: "Sin categorizar" });
    });

    test("GET /carros-publico/:id deja juntos los items de la misma subcategoría aunque sus códigos estén intercalados", async () => {
        const res = await request(app).get(`/api/carros-publico/${carroId}`);
        assert.equal(res.status, 200);
        assert.deepEqual(
            res.body.items.map((i) => i.subcategoria),
            ["Bolso Quemaduras", "Bolso Quemaduras", "Mochila Trauma", null]
        );
    });

    test("GET /carros/:id (autenticado) agrupa igual", async () => {
        const res = await request(app).get(`/api/carros/${carroId}`).set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.deepEqual(
            res.body.items.map((i) => i.subcategoria),
            ["Bolso Quemaduras", "Bolso Quemaduras", "Mochila Trauma", null]
        );
    });
});

describe("Limpieza de PDFs huérfanos al eliminar item/bombero", () => {
    test("borrar el único item de un acta borra tambien el acta y su PDF del disco", async () => {
        const bom = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero PDF 1" });
        const item = await request(app).post("/api/items").set(auth(adminToken)).send({ codigo: "PDF-0001", categoria: "EPP", descripcion: "Item pdf 1" });
        const acta = await request(app).post("/api/actas-entrega").set(auth(adminToken)).send({ bombero_id: bom.body.id, item_ids: [item.body.id] });

        const ruta = db.prepare("SELECT documento_path FROM acta_entrega WHERE id=?").get(acta.body.id).documento_path;
        assert.ok(fs.existsSync(ruta), "el PDF sin firmar debe existir tras crear la solicitud");

        await request(app).delete(`/api/items/${item.body.id}`).set(auth(adminToken));

        assert.ok(!fs.existsSync(ruta), "el PDF debe borrarse del disco al quedar el acta sin items");
        assert.equal(db.prepare("SELECT id FROM acta_entrega WHERE id=?").get(acta.body.id), undefined, "el acta huérfana también se borra de la BD");
    });

    test("kit con 2 items: borrar solo uno conserva el acta y su PDF (el otro item lo sigue necesitando)", async () => {
        const bom = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero PDF 2" });
        const itemA = await request(app).post("/api/items").set(auth(adminToken)).send({ codigo: "PDF-0002", categoria: "EPP", descripcion: "Item pdf A" });
        const itemB = await request(app).post("/api/items").set(auth(adminToken)).send({ codigo: "PDF-0003", categoria: "EPP", descripcion: "Item pdf B" });
        const acta = await request(app).post("/api/actas-entrega").set(auth(adminToken)).send({ bombero_id: bom.body.id, item_ids: [itemA.body.id, itemB.body.id] });
        const ruta = db.prepare("SELECT documento_path FROM acta_entrega WHERE id=?").get(acta.body.id).documento_path;

        await request(app).delete(`/api/items/${itemA.body.id}`).set(auth(adminToken));

        assert.ok(fs.existsSync(ruta), "el PDF del kit debe conservarse: itemB todavia lo referencia");
        assert.ok(db.prepare("SELECT id FROM acta_entrega WHERE id=?").get(acta.body.id), "el acta debe seguir existiendo");
    });

    test("eliminar un bombero borra los PDFs (sin firmar y firmado) de todas sus actas", async () => {
        const bom = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero PDF 3" });
        const item = await request(app).post("/api/items").set(auth(adminToken)).send({ codigo: "PDF-0004", categoria: "EPP", descripcion: "Item pdf 3" });
        const acta = await request(app).post("/api/actas-entrega").set(auth(adminToken)).send({ bombero_id: bom.body.id, item_ids: [item.body.id] });
        await request(app).post(`/api/actas-entrega/${acta.body.id}/confirmar`).set(auth(adminToken)).attach("archivo", Buffer.from("firma"), "firma.jpg");

        const rutas = db.prepare("SELECT documento_path, documento_firmado_path FROM acta_entrega WHERE id=?").get(acta.body.id);
        assert.ok(fs.existsSync(rutas.documento_path) && fs.existsSync(rutas.documento_firmado_path));

        // Hay que soltar la asignación antes de poder borrar al bombero (bloqueado si tiene items asignados):
        // con el acta de devolución firmada, el único camino para sacar un ítem de la custodia de un bombero
        const bodega = await request(app).post("/api/ubicaciones").set(auth(adminToken)).send({ nombre: "Bodega PDF", tipo: "BODEGA" });
        const dev = await request(app).post("/api/actas-devolucion").set(auth(adminToken)).send({ item_ids: [item.body.id], ubicacion_id: bodega.body.id });
        await request(app).post(`/api/actas-entrega/${dev.body.id}/confirmar`).set(auth(adminToken)).attach("archivo", Buffer.from("firma"), "firma.jpg");
        assert.equal(db.prepare("SELECT asignado_bombero_id FROM item WHERE id=?").get(item.body.id).asignado_bombero_id, null);

        await request(app).delete(`/api/bomberos/${bom.body.id}`).set(auth(adminToken));

        assert.ok(!fs.existsSync(rutas.documento_path) && !fs.existsSync(rutas.documento_firmado_path), "ambos PDFs deben borrarse del disco");
    });
});

describe("Controles de mantenimiento/inspección", () => {
    let itemId, controlId;

    test("crear un control requiere tipo y fecha_objetivo válidos", async () => {
        const item = await request(app).post("/api/items").set(auth(adminToken)).send({ codigo: "CTL-0001", categoria: "HERRAMIENTA", descripcion: "Item con control" });
        itemId = item.body.id;

        const sinTipo = await request(app).post(`/api/items/${itemId}/controles`).set(auth(adminToken)).send({ fecha_objetivo: "2026-01-01" });
        assert.equal(sinTipo.status, 400);

        const tipoInvalido = await request(app).post(`/api/items/${itemId}/controles`).set(auth(adminToken)).send({ tipo: "NO_EXISTE", fecha_objetivo: "2026-01-01" });
        assert.equal(tipoInvalido.status, 400);

        const fechaInvalida = await request(app).post(`/api/items/${itemId}/controles`).set(auth(adminToken)).send({ tipo: "MANTENCION", fecha_objetivo: "no-es-fecha" });
        assert.equal(fechaInvalida.status, 400);

        const ok = await request(app).post(`/api/items/${itemId}/controles`).set(auth(adminToken)).send({ tipo: "MANTENCION", fecha_objetivo: "2026-01-01", observacion: "Revisión anual" });
        assert.equal(ok.status, 201);
        controlId = ok.body.id;
    });

    test("GET /items/:id/controles lista el control recién creado", async () => {
        const res = await request(app).get(`/api/items/${itemId}/controles`).set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.ok(res.body.some((c) => c.id === controlId && c.tipo === "MANTENCION"));
    });

    test("completar un control valida resultado y fecha_real", async () => {
        const sinResultado = await request(app).put(`/api/controles/${controlId}`).set(auth(adminToken)).send({ fecha_real: "2026-01-02" });
        assert.equal(sinResultado.status, 400);

        const resultadoInvalido = await request(app).put(`/api/controles/${controlId}`).set(auth(adminToken)).send({ fecha_real: "2026-01-02", resultado: "NO_EXISTE" });
        assert.equal(resultadoInvalido.status, 400);

        const ok = await request(app).put(`/api/controles/${controlId}`).set(auth(adminToken)).send({ fecha_real: "2026-01-02", resultado: "APROBADO" });
        assert.equal(ok.status, 200);

        const lista = await request(app).get(`/api/items/${itemId}/controles`).set(auth(adminToken));
        const completado = lista.body.find((c) => c.id === controlId);
        assert.equal(completado.resultado, "APROBADO");
        assert.equal(completado.fecha_real, "2026-01-02");
    });

    test("control sobre item inexistente → 404", async () => {
        const res = await request(app).post("/api/items/999999/controles").set(auth(adminToken)).send({ tipo: "INSPECCION", fecha_objetivo: "2026-01-01" });
        assert.equal(res.status, 404);
    });
});

describe("Reportes", () => {
    test("GET /reportes agrega estado/categoría/criticidad e incluye controles vencidos y próximos a vencer", async () => {
        const hoy = fechaISO(0);
        const ayer = fechaISO(-1);
        const en10dias = fechaISO(10);

        const sinUbicar = await request(app).post("/api/items").set(auth(adminToken)).send({ codigo: "RPT-0001", categoria: "OTRO", descripcion: "Item sin ubicar para reportes" });

        const conControlVencido = await request(app).post("/api/items").set(auth(adminToken)).send({ codigo: "RPT-0002", categoria: "OTRO", descripcion: "Item con control vencido" });
        const ctrlVencido = await request(app).post(`/api/items/${conControlVencido.body.id}/controles`).set(auth(adminToken)).send({ tipo: "INSPECCION", fecha_objetivo: ayer });

        const conControlProximo = await request(app).post("/api/items").set(auth(adminToken)).send({ codigo: "RPT-0003", categoria: "OTRO", descripcion: "Item con control próximo" });
        const ctrlProximo = await request(app).post(`/api/items/${conControlProximo.body.id}/controles`).set(auth(adminToken)).send({ tipo: "INSPECCION", fecha_objetivo: en10dias });

        const res = await request(app).get("/api/reportes").set(auth(adminToken));
        assert.equal(res.status, 200);

        assert.ok(res.body.porEstado.some((r) => r.estado === "OPERATIVO" && r.total > 0));
        assert.ok(res.body.porCategoria.some((r) => r.categoria === "OTRO" && r.total > 0));
        assert.ok(res.body.sinUbicar.some((i) => i.id === sinUbicar.body.id), "el item recién creado sin ubicar/asignar debe aparecer");
        assert.ok(res.body.controlesVencidos.some((c) => c.id === ctrlVencido.body.id), "el control con fecha_objetivo en el pasado debe aparecer como vencido");
        assert.ok(res.body.proximosControles.some((c) => c.id === ctrlProximo.body.id), "el control con fecha_objetivo dentro de 30 días debe aparecer como próximo");
        assert.ok(!res.body.controlesVencidos.some((c) => c.id === ctrlProximo.body.id), "un control aún no vencido no debe aparecer en vencidos");
    });

    test("GET /reportes incluye ítems cuya revisión física más reciente fue FALLA o FALTANTE", async () => {
        const carro = await request(app).post("/api/ubicaciones").set(auth(adminToken)).send({ nombre: "Carro Reportes Test", tipo: "CARRO" });
        const carroId = carro.body.id;

        const itemFalla = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "HERRAMIENTA", descripcion: "Ítem con falla reciente", ubicacion_actual_id: carroId });
        const itemSeArregla = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "HERRAMIENTA", descripcion: "Ítem que se arregló después", ubicacion_actual_id: carroId });
        const itemYaBaja = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "HERRAMIENTA", descripcion: "Ítem ya dado de baja", ubicacion_actual_id: carroId });
        const itemOk = await request(app).post("/api/items").set(auth(adminToken))
            .send({ categoria: "HERRAMIENTA", descripcion: "Ítem sin problemas", ubicacion_actual_id: carroId });

        await request(app).post(`/api/items/${itemYaBaja.body.id}/estado`).set(auth(adminToken)).send({ estado: "BAJA" });

        // Primera revisión: los cuatro OK, salvo el que se arregla después (que parte con FALLA)
        await request(app).post(`/api/carros-publico/${carroId}/revisiones`).send({
            ...await comoBombero("Bombero Reportes"),
            items: [
                { item_id: itemFalla.body.id, resultado: "OK" },
                { item_id: itemSeArregla.body.id, resultado: "FALLA", observacion: "Correa suelta" },
                { item_id: itemYaBaja.body.id, resultado: "FALLA" },
                { item_id: itemOk.body.id, resultado: "OK" },
            ],
        });
        // Segunda revisión, más reciente: itemFalla ahora falla, itemSeArregla ya quedó OK
        await request(app).post(`/api/carros-publico/${carroId}/revisiones`).send({
            ...await comoBombero("Bombero Reportes"),
            items: [
                { item_id: itemFalla.body.id, resultado: "FALTANTE", observacion: "No está en su gaveta" },
                { item_id: itemSeArregla.body.id, resultado: "OK" },
            ],
        });

        const res = await request(app).get("/api/reportes").set(auth(adminToken));
        assert.equal(res.status, 200);
        const lista = res.body.itemsConProblemaEnRevision;
        const porId = Object.fromEntries(lista.map((r) => [r.item_id, r]));

        assert.ok(porId[itemFalla.body.id], "aparece: su revisión más reciente fue FALTANTE");
        assert.equal(porId[itemFalla.body.id].resultado, "FALTANTE");
        assert.equal(porId[itemFalla.body.id].observacion, "No está en su gaveta");
        assert.equal(porId[itemFalla.body.id].carro_nombre, "Carro Reportes Test");

        assert.ok(!porId[itemSeArregla.body.id], "no aparece: su revisión más reciente fue OK, aunque antes falló");
        assert.ok(!porId[itemYaBaja.body.id], "no aparece: el ítem ya está BAJA, no hace falta alertar de nuevo");
        assert.ok(!porId[itemOk.body.id], "no aparece: nunca tuvo un resultado distinto de OK");
    });
});

describe("Material Trauma", () => {
    let itemId;

    test("PUT /trauma/:id/fechas valida y fija fecha de recepción/vencimiento", async () => {
        const item = await request(app).post("/api/items").set(auth(adminToken)).send({ codigo: "TRM-0100", categoria: "TRAUMA", descripcion: "Botiquín test" });
        itemId = item.body.id;

        const noTrauma = await request(app).post("/api/items").set(auth(adminToken)).send({ codigo: "TRM-0101-NOTRAUMA", categoria: "OTRO", descripcion: "No es trauma" });
        const sobreNoTrauma = await request(app).put(`/api/trauma/${noTrauma.body.id}/fechas`).set(auth(adminToken)).send({ fecha_recepcion: "2026-01-01" });
        assert.equal(sobreNoTrauma.status, 400);

        const vencAntesDeRecepcion = await request(app).put(`/api/trauma/${itemId}/fechas`).set(auth(adminToken))
            .send({ fecha_recepcion: "2026-06-01", fecha_vencimiento: "2026-01-01" });
        assert.equal(vencAntesDeRecepcion.status, 400);

        const ok = await request(app).put(`/api/trauma/${itemId}/fechas`).set(auth(adminToken))
            .send({ fecha_recepcion: "2026-01-01", fecha_vencimiento: "2027-01-01" });
        assert.equal(ok.status, 200);

        const lista = await request(app).get("/api/trauma").set(auth(adminToken));
        const fila = lista.body.find((i) => i.id === itemId);
        assert.equal(fila.fecha_recepcion, "2026-01-01");
        assert.equal(fila.fecha_vencimiento, "2027-01-01");
    });

    let usoId;
    test("registrar y listar un uso de material trauma", async () => {
        const sinCantidad = await request(app).post(`/api/trauma/${itemId}/usos`).set(auth(adminToken)).send({ motivo: "Práctica" });
        assert.equal(sinCantidad.status, 201, "cantidad es opcional, debe usar el default 1");
        usoId = sinCantidad.body.id;

        const lista = await request(app).get(`/api/trauma/${itemId}/usos`).set(auth(adminToken));
        const uso = lista.body.find((u) => u.id === usoId);
        assert.equal(uso.cantidad, 1);
        assert.equal(uso.motivo, "Práctica");

        const usoSobreItemNoTrauma = await request(app).post("/api/items").set(auth(adminToken)).send({ codigo: "TRM-0102-X", categoria: "OTRO", descripcion: "x" })
            .then((it) => request(app).post(`/api/trauma/${it.body.id}/usos`).set(auth(adminToken)).send({}));
        assert.equal(usoSobreItemNoTrauma.status, 400);
    });

    test("eliminar un registro de uso", async () => {
        const del = await request(app).delete(`/api/trauma/usos/${usoId}`).set(auth(adminToken));
        assert.equal(del.status, 200);

        const lista = await request(app).get(`/api/trauma/${itemId}/usos`).set(auth(adminToken));
        assert.ok(!lista.body.some((u) => u.id === usoId));
    });

    test("GET /trauma/exportar responde un archivo Excel", async () => {
        const res = await request(app).get("/api/trauma/exportar").set(auth(adminToken));
        assert.equal(res.status, 200);
        assert.match(res.headers["content-type"], /spreadsheetml/);
    });
});

describe("Contraseña temporal obligatoria en el primer login", () => {
    test("crear un usuario devuelve una contraseña temporal, no acepta una propia", async () => {
        const res = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "temp_pw_1", nombre: "Temp Uno", rol: "OPERADOR", password: "esto-se-ignora" });
        assert.equal(res.status, 201);
        assert.ok(res.body.password_temporal && res.body.password_temporal.length >= 8);

        // La contraseña enviada en el body no sirve: solo la temporal generada por el sistema
        const conClaveEnviada = await request(app).post("/api/auth/login")
            .send({ username: "temp_pw_1", password: "esto-se-ignora" });
        assert.equal(conClaveEnviada.status, 401);

        const conClaveTemporal = await request(app).post("/api/auth/login")
            .send({ username: "temp_pw_1", password: res.body.password_temporal });
        assert.equal(conClaveTemporal.status, 200);
        assert.equal(conClaveTemporal.body.usuario.debe_cambiar_password, true);
    });

    test("con la contraseña pendiente de cambio, el resto de la API queda bloqueada (403)", async () => {
        const creado = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "temp_pw_2", nombre: "Temp Dos", rol: "OPERADOR" });
        const login = await request(app).post("/api/auth/login")
            .send({ username: "temp_pw_2", password: creado.body.password_temporal });
        const token = login.body.token;

        const bloqueado = await request(app).get("/api/items").set(auth(token));
        assert.equal(bloqueado.status, 403);
        assert.equal(bloqueado.body.debe_cambiar_password, true);

        // /auth/me sigue accesible (no queda "encerrado" sin poder ver su propio estado)
        const me = await request(app).get("/api/auth/me").set(auth(token));
        assert.equal(me.status, 200);
        assert.equal(me.body.debe_cambiar_password, true);

        // Tras cambiar la contraseña, el bloqueo se levanta de inmediato (mismo token, sin relogear)
        await request(app).put("/api/auth/password").set(auth(token))
            .send({ actual: creado.body.password_temporal, nueva: "nueva-clave-1" });

        const desbloqueado = await request(app).get("/api/items").set(auth(token));
        assert.equal(desbloqueado.status, 200);

        const meActualizado = await request(app).get("/api/auth/me").set(auth(token));
        assert.equal(meActualizado.body.debe_cambiar_password, false);
    });

    test("un usuario sin contraseña pendiente no queda bloqueado (admin, caso normal)", async () => {
        const res = await request(app).get("/api/items").set(auth(adminToken));
        assert.equal(res.status, 200);
    });

    test("si un admin le resetea la clave a otro usuario, vuelve a quedar pendiente de cambio", async () => {
        const creado = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "temp_pw_3", nombre: "Temp Tres", rol: "OPERADOR" });
        const login1 = await request(app).post("/api/auth/login")
            .send({ username: "temp_pw_3", password: creado.body.password_temporal });
        await request(app).put("/api/auth/password").set(auth(login1.body.token))
            .send({ actual: creado.body.password_temporal, nueva: "clave-propia-1" });

        // Ya cambio su clave: no deberia estar bloqueado
        const sinBloqueo = await request(app).get("/api/items").set(auth(login1.body.token));
        assert.equal(sinBloqueo.status, 200);

        // El admin le resetea la contraseña manualmente
        await request(app).put(`/api/usuarios/${creado.body.id}`).set(auth(adminToken))
            .send({ nombre: "Temp Tres", rol: "OPERADOR", activo: 1, password: "clave-reseteada-admin" });

        const login2 = await request(app).post("/api/auth/login")
            .send({ username: "temp_pw_3", password: "clave-reseteada-admin" });
        assert.equal(login2.body.usuario.debe_cambiar_password, true, "una clave reseteada por un admin tambien es temporal");

        const bloqueadoDeNuevo = await request(app).get("/api/items").set(auth(login2.body.token));
        assert.equal(bloqueadoDeNuevo.status, 403);
    });
});

// Debe ir al final del archivo: la carga completa reemplaza TODOS los datos de la BD
describe("Carga completa desde Excel con cuentas vinculadas a bomberos", () => {
    test("conserva el vínculo por nombre y deja sin vínculo a quien ya no está en el Excel", async () => {
        const xlsx = require("xlsx");

        const permanece = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero Permanece" });
        const seVa = await request(app).post("/api/bomberos").set(auth(adminToken)).send({ nombre: "Bombero Se Va" });
        const cuentaPermanece = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "carga_permanece", bombero_id: permanece.body.id });
        const cuentaSeVa = await request(app).post("/api/usuarios").set(auth(adminToken))
            .send({ username: "carga_se_va", bombero_id: seVa.body.id });
        assert.equal(cuentaPermanece.status, 201);
        assert.equal(cuentaSeVa.status, 201);

        const bomberoFila = (nombre) => ({ nombre, cargo: "Voluntario", estado: "ACTIVO", observaciones: "", rut: "", numero_registro: "" });
        const wb = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet([bomberoFila("Bombero Permanece"), bomberoFila("Bombero Nuevo")]), "Bomberos");
        xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet([{ nombre: "Bodega Carga", tipo: "BODEGA", responsable: "", activo: 1 }]), "Ubicaciones");
        xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet([
            {
                codigo: "EPP-9001", categoria: "EPP", subcategoria: "", descripcion: "Casco de la carga", marca: "", modelo: "",
                serie: "", talla: "", estado: "OPERATIVO", criticidad: "MEDIA", ubicacion_nombre: "Bodega Carga",
                ubicacion_detalle: "", bombero_nombre: "", fecha_fabricacion: "", fecha_recepcion: "", fecha_vencimiento: "",
            },
            // Dos filas con el mismo valor escrito distinto, para comprobar que la
            // carga completa también normaliza entre filas del mismo archivo
            {
                codigo: "EPP-9002", categoria: "EPP", subcategoria: "", descripcion: "Guante de la carga", marca: "Cobra-Carga", modelo: "",
                serie: "", talla: "", estado: "OPERATIVO", criticidad: "MEDIA", ubicacion_nombre: "", ubicacion_detalle: "",
                bombero_nombre: "", fecha_fabricacion: "", fecha_recepcion: "", fecha_vencimiento: "",
            },
            {
                codigo: "EPP-9003", categoria: "EPP", subcategoria: "", descripcion: "Bota de la carga", marca: "cobra-carga", modelo: "",
                serie: "", talla: "", estado: "OPERATIVO", criticidad: "MEDIA", ubicacion_nombre: "", ubicacion_detalle: "",
                bombero_nombre: "", fecha_fabricacion: "", fecha_recepcion: "", fecha_vencimiento: "",
            },
        ]), "Items");
        xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet([["codigo_item", "tipo", "fecha_objetivo"]]), "Controles");
        const buf = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });

        const imp = await request(app).post("/api/importar").set(auth(adminToken)).attach("archivo", buf, "carga.xlsx");
        assert.equal(imp.status, 200, JSON.stringify(imp.body));

        const itemsCarga = await request(app).get("/api/items").set(auth(adminToken)).query({ q: "de la carga" });
        const guante = itemsCarga.body.find((i) => i.codigo === "EPP-9002");
        const bota = itemsCarga.body.find((i) => i.codigo === "EPP-9003");
        assert.equal(guante.marca, "Cobra-Carga");
        assert.equal(bota.marca, "Cobra-Carga", "debe normalizarse a la forma de la fila anterior del mismo archivo");

        const bomberos = await request(app).get("/api/bomberos").set(auth(adminToken));
        const nuevoId = bomberos.body.find((b) => b.nombre === "Bombero Permanece").id;

        const cuentas = await request(app).get("/api/usuarios").set(auth(adminToken));
        const c1 = cuentas.body.find((u) => u.username === "carga_permanece");
        const c2 = cuentas.body.find((u) => u.username === "carga_se_va");
        assert.ok(c1 && c2, "las cuentas de usuario no se borran con la carga completa");
        assert.equal(c1.bombero_id, nuevoId, "se re-vincula por nombre al bombero recreado");
        assert.equal(c1.bombero_nombre, "Bombero Permanece");
        assert.equal(c2.bombero_id, null, "quien ya no está en el Excel queda sin vínculo");
    });
});

// También al final: la carga completa reemplaza los datos de la BD
describe("Carga completa: ubicaciones conservan su id y su QR", () => {
    test("las que siguen en el Excel mantienen id/código; las nuevas no reutilizan ids; las ausentes se eliminan", async () => {
        const carro = await request(app).post("/api/ubicaciones").set(auth(adminToken)).send({ nombre: "Carro QR Fijo", tipo: "CARRO" });
        const sale  = await request(app).post("/api/ubicaciones").set(auth(adminToken)).send({ nombre: "Bodega Que Sale", tipo: "BODEGA" });
        assert.equal(carro.status, 201, JSON.stringify(carro.body));
        const antes = db.prepare("SELECT id, codigo_qr FROM ubicacion WHERE id = ?").get(carro.body.id);
        const maxIdAntes = db.prepare("SELECT MAX(id) m FROM ubicacion").get().m;
        const totalAntes = db.prepare("SELECT COUNT(*) n FROM ubicacion").get().n;
        // Una revisión en grupo del carro que se conserva: se va con el resto del historial
        const grupoId = db.prepare("INSERT INTO revision_grupo (codigo, ubicacion_id, iniciada_por, total_lugares) VALUES ('QRF222', ?, 'Alguien', 1)").run(carro.body.id).lastInsertRowid;
        db.prepare("INSERT INTO revision_grupo_participante (grupo_id, nombre, clave) VALUES (?, 'Alguien', 'clave-qrf')").run(grupoId);
        db.prepare("INSERT INTO revision_carro (ubicacion_id, realizada_por, grupo_id) VALUES (?, 'Alguien', ?)").run(carro.body.id, grupoId);

        const imp = await request(app).post("/api/importar").set(auth(adminToken)).attach("archivo", libroExcel({
            Bomberos: [{ nombre: "Bombero QR" }],
            Ubicaciones: [
                { nombre: "Carro QR Fijo", tipo: "carro", responsable: "Nuevo encargado", activo: 1 },
                { nombre: "Bodega Nueva QR", tipo: "BODEGA" },
            ],
            Items: [{ codigo: "QR-0001", categoria: "HERRAMIENTA", descripcion: "Hacha del carro", ubicacion_nombre: "Carro QR Fijo", ubicacion_detalle: "Gaveta 1" }],
            Controles: [{ codigo_item: "QR-0001", tipo: "INSPECCION", fecha_objetivo: "2027-01-01" }],
        }), "carga.xlsx");
        assert.equal(imp.status, 200, JSON.stringify(imp.body));
        assert.equal(imp.body.resumen.ubicaciones_conservadas, 1);
        assert.equal(imp.body.resumen.ubicaciones_nuevas, 1);
        assert.equal(imp.body.resumen.ubicaciones_eliminadas, totalAntes - 1);
        assert.equal(db.prepare("SELECT (SELECT COUNT(*) FROM revision_grupo) + (SELECT COUNT(*) FROM revision_grupo_participante) AS n").get().n, 0);

        const despues = db.prepare("SELECT id, codigo_qr, responsable FROM ubicacion WHERE nombre = 'Carro QR Fijo'").get();
        assert.equal(despues.id, antes.id, "el QR impreso (/revision-carro/:id) sigue apuntando al mismo carro");
        assert.equal(despues.codigo_qr, antes.codigo_qr);
        assert.equal(despues.responsable, "Nuevo encargado", "sus datos sí se actualizan desde el Excel");

        const nueva = db.prepare("SELECT id, codigo_qr FROM ubicacion WHERE nombre = 'Bodega Nueva QR'").get();
        assert.ok(nueva.id > maxIdAntes, "una ubicación nueva nunca toma el id de una eliminada");
        assert.equal(nueva.codigo_qr, `UBIC-${String(nueva.id).padStart(4, "0")}`);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM ubicacion WHERE id = ?").get(sale.body.id).n, 0);

        // El QR de revisión pegado en el carro sigue funcionando y muestra sus ítems
        const publico = await request(app).get(`/api/carros-publico/${antes.id}`);
        assert.equal(publico.status, 200, JSON.stringify(publico.body));
        assert.ok(JSON.stringify(publico.body).includes("QR-0001"));
    });

    test("un archivo con errores no borra nada ni crea respaldo", async () => {
        const items = db.prepare("SELECT COUNT(*) n FROM item").get().n;
        const backupsDir = path.join(TMP_DIR, "backups");
        const respaldos = () => (fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir).length : 0);
        const respaldosAntes = respaldos();

        const imp = await request(app).post("/api/importar").set(auth(adminToken)).attach("archivo", libroExcel({
            Bomberos: [{ nombre: "Otro" }], Ubicaciones: [{ nombre: "Otra" }],
            Items: [{ codigo: "MAL-1", estado: "Fuera de uso" }],
            Controles: [{ codigo_item: "NO-EXISTE", tipo: "INSPECCION", fecha_objetivo: "2027-01-01" }],
        }), "carga.xlsx");
        assert.equal(imp.status, 400);
        assert.equal(imp.body.errores.length, 2, JSON.stringify(imp.body));
        assert.equal(db.prepare("SELECT COUNT(*) n FROM item").get().n, items);
        assert.equal(respaldos(), respaldosAntes);
    });
});

describe("Alerta por correo cuando falla el respaldo a la nube", () => {
    const { alertarBackupFallido } = require("../lib/alertas");
    const enviados = [];
    const transporteFalso = { sendMail: async (mensaje) => { enviados.push(mensaje); return { messageId: "prueba" }; } };

    before(() => servicioCorreo.usarTransporteDePrueba(transporteFalso));
    after(() => servicioCorreo.usarTransporteDePrueba(null));
    beforeEach(() => { enviados.length = 0; });

    test("sin correo en la cuenta admin, no envía nada", async () => {
        db.prepare("UPDATE usuario SET correo = NULL WHERE username = 'admin'").run();
        const enviado = await alertarBackupFallido("db=1 documentos=1");
        assert.equal(enviado, false);
        assert.equal(enviados.length, 0);
    });

    test("con correo configurado en la cuenta admin, avisa solo a esa cuenta", async () => {
        db.prepare("UPDATE usuario SET correo = 'admin@bomberos.cl' WHERE username = 'admin'").run();
        const enviado = await alertarBackupFallido("db=1 documentos=1");
        assert.equal(enviado, true);
        assert.equal(enviados.length, 1);
        assert.equal(enviados[0].to, "admin@bomberos.cl");
        assert.match(enviados[0].subject, /respaldo/i);
        assert.match(enviados[0].text, /db=1 documentos=1/);
    });

    test("sin envío de correo configurado, no envía nada (y no revienta)", async () => {
        servicioCorreo.usarTransporteDePrueba(null);
        try {
            const enviado = await alertarBackupFallido("db=1 documentos=1");
            assert.equal(enviado, false);
        } finally {
            servicioCorreo.usarTransporteDePrueba(transporteFalso);
        }
    });
});

describe("Apartado Ayuda", () => {
    test("el contacto del equipo administrador requiere sesión y sale de CONTACTO_SOPORTE", async () => {
        const sinSesion = await request(app).get("/api/ayuda/contacto");
        assert.equal(sinSesion.status, 401);

        const anterior = process.env.CONTACTO_SOPORTE;
        try {
            delete process.env.CONTACTO_SOPORTE;
            let res = await request(app).get("/api/ayuda/contacto").set(auth(adminToken));
            assert.equal(res.status, 200);
            assert.equal(res.body.contacto, null, "sin configurar no se muestra nada");

            process.env.CONTACTO_SOPORTE = "  Equipo de soporte · +56 9 0000 0000  ";
            res = await request(app).get("/api/ayuda/contacto").set(auth(adminToken));
            assert.equal(res.body.contacto, "Equipo de soporte · +56 9 0000 0000");
        } finally {
            if (anterior === undefined) delete process.env.CONTACTO_SOPORTE;
            else process.env.CONTACTO_SOPORTE = anterior;
        }
    });
});
