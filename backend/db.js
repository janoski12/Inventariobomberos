const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const schemaPath = path.join(__dirname, "schema.sql");

// El path de la BD es configurable (DB_PATH) para que los tests usen
// una base temporal aislada. Por defecto: data/inventario.db
const dbPath = process.env.DB_PATH || path.join(__dirname, "data", "inventario.db");
const dataDir = path.dirname(dbPath);

if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true});

const db = new Database(dbPath);

const schema = fs.readFileSync(schemaPath, "utf8");
db.exec(schema);

db.exec("PRAGMA foreign_keys = ON;");
// WAL: las lecturas no se bloquean durante escrituras largas (p.ej. importaciones)
db.pragma("journal_mode = WAL");

// Migraciones: columnas trauma
try { db.exec("ALTER TABLE item ADD COLUMN fecha_recepcion TEXT"); } catch {}
try { db.exec("ALTER TABLE item ADD COLUMN fecha_vencimiento TEXT"); } catch {}

// Migraciones: fecha fabricación en item
try { db.exec("ALTER TABLE item ADD COLUMN fecha_fabricacion TEXT"); } catch {}

// Migraciones: campos bombero
try { db.exec("ALTER TABLE bombero ADD COLUMN rut TEXT"); } catch {}
try { db.exec("ALTER TABLE bombero ADD COLUMN numero_registro TEXT"); } catch {}
try { db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_bombero_rut ON bombero(rut) WHERE rut IS NOT NULL"); } catch {}
try { db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_bombero_registro ON bombero(numero_registro) WHERE numero_registro IS NOT NULL"); } catch {}
// Normalizar estados existentes a uppercase
try { db.exec("UPDATE bombero SET estado = UPPER(estado) WHERE estado != UPPER(estado)"); } catch {}

// Normalizar tipos de ubicacion legacy (minusculas o valores invalidos)
try {
    db.exec("UPDATE ubicacion SET tipo = UPPER(tipo) WHERE tipo != UPPER(tipo)");
    db.exec("UPDATE ubicacion SET tipo = 'OTRO' WHERE tipo IS NULL OR tipo = '' OR tipo NOT IN ('BODEGA','SALA','SALON','CONTAINER','CARRO','CASILLERO','OTRO')");
} catch {}

// codigo_qr gestionado por el sistema: formato UBIC-XXXX para todas
try { db.exec("UPDATE ubicacion SET codigo_qr = 'UBIC-' || printf('%04d', id) WHERE codigo_qr IS NULL OR codigo_qr = '' OR codigo_qr NOT LIKE 'UBIC-%'"); } catch {}

// Migracion: vincula el movimiento de asignacion con el acta de entrega que lo respalda
try { db.exec("ALTER TABLE movimiento ADD COLUMN asignacion_id INTEGER"); } catch {}

// Migracion: talla (EPP con tallas: uniforme, botas, chaqueta, etc.)
try { db.exec("ALTER TABLE item ADD COLUMN talla TEXT"); } catch {}

// Migracion: ubicacion exacta dentro de un carro (gaveta/compartimiento)
try { db.exec("ALTER TABLE item ADD COLUMN ubicacion_detalle TEXT"); } catch {}

// Migracion: contraseña temporal obligatoria a cambiar en el primer login
// (se asigna al crear el usuario, o cuando un admin le resetea la clave)
try { db.exec("ALTER TABLE usuario ADD COLUMN debe_cambiar_password INTEGER NOT NULL DEFAULT 0"); } catch {}

// Migracion: actas de devolucion. Reutilizan la misma tabla acta_entrega que
// las de entrega (mismo ciclo solicitar -> firmar -> confirmar), distinguidas
// por "tipo". ubicacion_destino_* solo aplica a las de tipo DEVOLUCION: a
// donde vuelve el item al confirmarse la devolucion.
try { db.exec("ALTER TABLE acta_entrega ADD COLUMN tipo TEXT NOT NULL DEFAULT 'ENTREGA'"); } catch {}
try { db.exec("ALTER TABLE acta_entrega ADD COLUMN ubicacion_destino_id INTEGER"); } catch {}
try { db.exec("ALTER TABLE acta_entrega ADD COLUMN ubicacion_destino_detalle TEXT"); } catch {}

// Migracion: vincula opcionalmente una cuenta de usuario con su registro de
// bombero (identificar quien es quien, y el atajo "Mi ficha"). Un bombero
// solo puede estar vinculado a una cuenta (indice unico parcial, mismo
// patron que idx_bombero_rut/idx_bombero_registro).
try { db.exec("ALTER TABLE usuario ADD COLUMN bombero_id INTEGER REFERENCES bombero(id)"); } catch {}
try { db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_usuario_bombero ON usuario(bombero_id) WHERE bombero_id IS NOT NULL"); } catch {}

// Migracion: correo de contacto de la cuenta (opcional). Se guarda en minusculas
// y no puede repetirse entre cuentas (mismo patron de indice unico parcial que
// idx_usuario_bombero).
try { db.exec("ALTER TABLE usuario ADD COLUMN correo TEXT"); } catch {}
try { db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_usuario_correo ON usuario(correo) WHERE correo IS NOT NULL"); } catch {}

// Migracion: contraseña temporal enviada por correo al recuperar la clave. Es una
// SEGUNDA credencial, con vencimiento (ms desde epoch), que no reemplaza a la
// contraseña actual hasta que se usa: asi, pedir la recuperacion de la cuenta de
// otro no le quita el acceso a su dueño.
try { db.exec("ALTER TABLE usuario ADD COLUMN recuperacion_hash TEXT"); } catch {}
try { db.exec("ALTER TABLE usuario ADD COLUMN recuperacion_expira INTEGER"); } catch {}

// Migracion: revision de una sola gaveta/compartimiento del carro, en vez del
// carro completo. NULL significa que la revision cubrio el carro completo.
try { db.exec("ALTER TABLE revision_carro ADD COLUMN gaveta TEXT"); } catch {}

// Migracion: revisiones en grupo (ver lib/revisionCarro.js). El código las
// identifica para siempre, por eso es unico. Los nombres se guardan ademas del
// vinculo al bombero: el historial los conserva aunque despues se elimine su ficha.
// total_lugares es la cantidad que tenia el carro ese dia.
try {
    db.exec(`
        CREATE TABLE IF NOT EXISTS revision_grupo (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            codigo        TEXT NOT NULL UNIQUE,
            ubicacion_id  INTEGER NOT NULL REFERENCES ubicacion(id) ON DELETE CASCADE,
            iniciada_por  TEXT NOT NULL,
            total_lugares INTEGER NOT NULL,
            fecha         TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );
        CREATE TABLE IF NOT EXISTS revision_grupo_participante (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            grupo_id   INTEGER NOT NULL REFERENCES revision_grupo(id) ON DELETE CASCADE,
            bombero_id INTEGER REFERENCES bombero(id) ON DELETE SET NULL,
            nombre     TEXT NOT NULL,
            clave      TEXT NOT NULL UNIQUE,
            fecha      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            UNIQUE (grupo_id, bombero_id)
        );
        CREATE INDEX IF NOT EXISTS idx_revision_grupo_ubicacion ON revision_grupo(ubicacion_id, fecha);
    `);
} catch {}
try { db.exec("ALTER TABLE revision_carro ADD COLUMN grupo_id INTEGER REFERENCES revision_grupo(id)"); } catch {}
try { db.exec("CREATE INDEX IF NOT EXISTS idx_revision_carro_grupo ON revision_carro(grupo_id) WHERE grupo_id IS NOT NULL"); } catch {}

// Migracion: ultimo informe anual de la Comandancia que se cargo (una sola fila, ver
// routes/comandancia.js). De ahi salen los valores unitarios, las cantidades del año
// anterior y las hojas que se copian; datos es el JSON de lo que devuelve leerInforme().
try {
    db.exec(`
        CREATE TABLE IF NOT EXISTS informe_comandancia (
            id          INTEGER PRIMARY KEY CHECK (id = 1),
            archivo     TEXT NOT NULL,
            cargado_por TEXT NOT NULL,
            fecha       TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            datos       TEXT NOT NULL
        );
    `);
} catch {}

// La tabla asignacion_pendiente (un item por acta) se reemplazo por acta_entrega +
// acta_entrega_item (varios items por acta). No hubo datos reales en producción
// bajo el modelo anterior, asi que se descarta en vez de migrarla.
try { db.exec("DROP TABLE IF EXISTS asignacion_pendiente"); } catch {}

// Seed: si no existe ningun usuario, crear admin inicial (admin / admin123)
try {
    const { total } = db.prepare("SELECT COUNT(*) AS total FROM usuario").get();
    if (total === 0) {
        const bcrypt = require("bcryptjs");
        const hash = bcrypt.hashSync("admin123", 10);
        db.prepare("INSERT INTO usuario (username, password_hash, nombre, rol) VALUES (?, ?, ?, 'ADMIN')")
            .run("admin", hash, "Administrador");
        console.log("⚠️  Usuario admin inicial creado → usuario: admin / clave: admin123 (cámbiala tras el primer login)");
    }
} catch (e) { console.error("Error en seed de usuario:", e); }

module.exports = db;