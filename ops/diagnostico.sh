#!/bin/bash
# Diagnóstico de SOLO LECTURA del servidor del inventario: estado del
# contenedor, logs, disco, respaldos, copia a la nube y revisión de la base de
# datos (sobre una copia temporal, nunca sobre la base en uso).
#
# No modifica nada. Lo único que escribe es una copia temporal de la base en
# /tmp DENTRO del contenedor, que borra al terminar.
#
# Uso (en el servidor, dentro de la carpeta del proyecto):
#   bash ops/diagnostico.sh > diagnostico.txt 2>&1
# y compartir diagnostico.txt. No incluye contraseñas ni claves: solo indica
# si están configuradas.

CONTAINER="inventario-bomberos"
PUERTO="${PORT:-3001}"

titulo() { echo; echo "=================== $* ==================="; }

titulo "GENERAL"
date '+%Y-%m-%d %H:%M:%S %Z'
echo "Equipo: $(hostname)  |  Encendido: $(uptime -p 2>/dev/null || uptime)"
echo "Carpeta: $(pwd)"

titulo "VERSIÓN DEL CÓDIGO"
if git rev-parse --git-dir >/dev/null 2>&1; then
    git log -1 --format='Commit desplegado: %h  %ad  %s' --date=short
    echo "Rama: $(git rev-parse --abbrev-ref HEAD)"
    git status --short | head -20 | sed 's/^/  cambio local: /'
    if timeout 20 git fetch -q origin 2>/dev/null; then
        echo "Commits en origin/main que aún no están aquí: $(git rev-list --count HEAD..origin/main 2>/dev/null)"
    else
        echo "(no se pudo consultar GitHub para comparar versiones)"
    fi
else
    echo "(esta carpeta no es un repositorio git)"
fi

titulo "DISCO Y MEMORIA"
df -h / 2>/dev/null
free -h 2>/dev/null
docker system df 2>/dev/null

titulo "CONTENEDOR"
docker compose ps 2>/dev/null || docker ps --filter "name=$CONTAINER"
docker inspect "$CONTAINER" --format 'Estado: {{.State.Status}} | Salud: {{if .State.Health}}{{.State.Health.Status}}{{else}}sin healthcheck{{end}} | Iniciado: {{.State.StartedAt}} | Reinicios: {{.RestartCount}} | Política: {{.HostConfig.RestartPolicy.Name}}' 2>/dev/null \
    || { echo "No existe el contenedor $CONTAINER. Fin del diagnóstico."; exit 1; }
echo "Docker arranca con el sistema: $(systemctl is-enabled docker 2>/dev/null || echo 'desconocido')"

titulo "RESPUESTA DE LA APP"
curl -s -m 5 -o /dev/null -w "GET /api/health -> HTTP %{http_code} en %{time_total}s\n" "http://localhost:$PUERTO/api/health" \
    || echo "La app NO responde en el puerto $PUERTO"
curl -s -m 5 -o /dev/null -w "GET / (frontend) -> HTTP %{http_code}\n" "http://localhost:$PUERTO/"

titulo "CONFIGURACIÓN (solo si está definida, sin mostrar valores)"
docker exec "$CONTAINER" sh -c '
    if [ -z "$JWT_SECRET" ]; then echo "JWT_SECRET: FALTA"
    elif [ "$JWT_SECRET" = "cambia-esta-clave-secreta-por-una-larga-y-aleatoria" ]; then echo "JWT_SECRET: ES EL VALOR DE EJEMPLO (inseguro)"
    elif [ ${#JWT_SECRET} -lt 32 ]; then echo "JWT_SECRET: definido pero corto (${#JWT_SECRET} caracteres)"
    else echo "JWT_SECRET: definido (${#JWT_SECRET} caracteres)"; fi
    [ -n "$SMTP_HOST" ] && [ -n "$SMTP_USER" ] && [ -n "$SMTP_PASS" ] && echo "Correo SMTP: configurado ($SMTP_HOST)" || echo "Correo SMTP: NO configurado"
    [ -n "$FRONTEND_URL" ] && echo "FRONTEND_URL: $FRONTEND_URL" || echo "FRONTEND_URL: no definido (QR usan la URL de acceso)"
    echo "Zona horaria: $TZ  |  Hora del contenedor: $(date "+%Y-%m-%d %H:%M")"
    [ -f assets/escudo.png ] && echo "Escudo para actas: presente" || echo "Escudo para actas: FALTA"
    [ -f assets/firma_capitan.png ] && echo "Firma del Capitán: presente" || echo "Firma del Capitán: FALTA (las actas salen sin timbre)"
'

titulo "LOGS (últimos 7 días)"
LOGS=$(docker logs --since 168h "$CONTAINER" 2>&1)
echo "Líneas: $(echo "$LOGS" | wc -l)"
echo "Respuestas 500 (error del servidor): $(echo "$LOGS" | grep -c ' 500 ')"
echo "Logins bloqueados por intentos fallidos: $(echo "$LOGS" | grep -c 'Login bloqueado')"
echo "Respaldos automáticos OK: $(echo "$LOGS" | grep -c 'Respaldo automático guardado')  |  con error: $(echo "$LOGS" | grep -c 'Error en respaldo automático')"
echo "Errores de correo: $(echo "$LOGS" | grep -c 'No se pudo enviar')"
echo "--- últimas líneas de error ---"
echo "$LOGS" | grep -iE 'error|exception| 500 ' | grep -v 'GET /api/health' | tail -25

titulo "DATOS EN DISCO"
docker exec "$CONTAINER" sh -c '
    cd /app/backend/data || exit
    ls -la
    echo
    echo "Documentos (actas): $(ls documentos 2>/dev/null | wc -l) archivos, $(du -sh documentos 2>/dev/null | cut -f1)"
    echo "Respaldos locales: $(ls backups/*.db 2>/dev/null | wc -l)"
    ls -lt backups 2>/dev/null | head -6
    ls -d antes_de_restaurar_* 2>/dev/null | sed "s/^/Copia previa a una restauración: /"
'

titulo "COPIA A LA NUBE (Google Drive)"
echo "--- cron del usuario actual ---"
crontab -l 2>/dev/null | grep -i backup || echo "No hay tarea de respaldo en el crontab de $(whoami)"
CRONLOG="$HOME/backup-nube-cron.log"
if [ -f "$CRONLOG" ]; then
    echo "--- $CRONLOG (últimas 12 líneas) ---"
    tail -12 "$CRONLOG"
else
    echo "No existe $CRONLOG (¿el cron corre con otro usuario?)"
fi
docker exec "$CONTAINER" sh -c '
    D=/app/backend/data/_rclone
    if [ -x $D/rclone ]; then
        echo "rclone instalado en el volumen"
        [ -f $D/sync.log ] && { echo "--- sync.log: últimos errores ---"; grep -iE "error|failed" $D/sync.log | tail -8; echo "--- sync.log: últimas líneas ---"; tail -5 $D/sync.log; }
    else
        echo "rclone NO está en $D"
    fi
'

titulo "BASE DE DATOS (sobre una copia temporal)"
docker exec -i -w /app/backend "$CONTAINER" node - <<'JS'
const fs = require("fs");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");

const ORIGEN = "data/inventario.db";
const COPIA = `/tmp/diagnostico_${Date.now()}.db`;
const hoy = new Date().toLocaleDateString("sv-SE");
const en30 = new Date(Date.now() + 30 * 864e5).toLocaleDateString("sv-SE");
const linea = (t) => console.log(`\n--- ${t} ---`);

(async () => {
    const st = fs.statSync(ORIGEN);
    console.log(`Archivo: ${(st.size / 1048576).toFixed(1)} MB, modificado ${st.mtime.toLocaleString("sv-SE")}`);
    const vivo = new Database(ORIGEN, { readonly: true, fileMustExist: true });
    await vivo.backup(COPIA);
    vivo.close();
    const db = new Database(COPIA, { readonly: true });
    const q = (sql, ...p) => db.prepare(sql).all(...p);
    const n = (sql, ...p) => db.prepare(sql).get(...p).n;
    const tabla = (filas) => filas.length ? console.table(filas) : console.log("(ninguno)");

    try {
        linea("Integridad");
        console.log("integrity_check:", db.pragma("integrity_check", { simple: true }));
        const fk = db.pragma("foreign_key_check");
        console.log("Referencias rotas (foreign_key_check):", fk.length);
        if (fk.length) tabla(fk.slice(0, 20));

        linea("Totales");
        for (const t of ["usuario", "bombero", "ubicacion", "item", "movimiento", "control", "uso_trauma", "acta_entrega", "acta_entrega_item", "revision_carro", "revision_carro_item"])
            console.log(`${t.padEnd(20)} ${n(`SELECT COUNT(*) n FROM ${t}`)}`);

        linea("Actividad");
        console.log("Último movimiento:", db.prepare("SELECT MAX(fecha) f FROM movimiento").get().f);
        console.log("Movimientos últimos 30 días:", n("SELECT COUNT(*) n FROM movimiento WHERE fecha >= date('now','localtime','-30 day')"));
        console.log("Última revisión de carro:", db.prepare("SELECT MAX(fecha) f FROM revision_carro").get().f);
        tabla(q("SELECT responsable, COUNT(*) movimientos, MAX(fecha) ultimo FROM movimiento WHERE fecha >= date('now','localtime','-90 day') GROUP BY responsable ORDER BY movimientos DESC"));

        linea("Ítems por estado y categoría");
        tabla(q("SELECT categoria, estado, COUNT(*) n FROM item GROUP BY categoria, estado ORDER BY categoria, estado"));

        linea("Consistencia de ítems");
        console.log("Asignado a bombero Y en ubicación a la vez:", n("SELECT COUNT(*) n FROM item WHERE asignado_bombero_id IS NOT NULL AND ubicacion_actual_id IS NOT NULL"));
        console.log("Sin ubicar ni asignar:", n("SELECT COUNT(*) n FROM item WHERE asignado_bombero_id IS NULL AND ubicacion_actual_id IS NULL"));
        console.log("En ubicaciones inactivas:", n("SELECT COUNT(*) n FROM item i JOIN ubicacion u ON u.id=i.ubicacion_actual_id WHERE u.activo=0"));
        console.log("Asignados a bomberos INACTIVOS:", n("SELECT COUNT(*) n FROM item i JOIN bombero b ON b.id=i.asignado_bombero_id WHERE b.estado='INACTIVO'"));
        console.log("Asignados sin acta confirmada que lo respalde:", n(`
            SELECT COUNT(*) n FROM item i WHERE i.asignado_bombero_id IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM acta_entrega_item ai JOIN acta_entrega ae ON ae.id=ai.acta_id
              WHERE ai.item_id=i.id AND ae.estado='CONFIRMADA' AND ae.tipo='ENTREGA' AND ae.bombero_id=i.asignado_bombero_id)`));
        console.log("Gaveta indicada fuera de un carro:", n("SELECT COUNT(*) n FROM item i JOIN ubicacion u ON u.id=i.ubicacion_actual_id WHERE i.ubicacion_detalle IS NOT NULL AND u.tipo!='CARRO'"));
        console.log("Código que no corresponde a su categoría:", n(`SELECT COUNT(*) n FROM item WHERE NOT (
            (categoria='EPP' AND codigo LIKE 'EPP-%') OR (categoria='TRAUMA' AND codigo LIKE 'TRM-%') OR
            (categoria='HERRAMIENTA' AND codigo LIKE 'HRR-%') OR (categoria='COMUNICACION' AND codigo LIKE 'COM-%') OR
            (categoria='OTRO' AND codigo LIKE 'OTR-%'))`));
        tabla(q(`SELECT codigo, categoria FROM item WHERE NOT (
            (categoria='EPP' AND codigo LIKE 'EPP-%') OR (categoria='TRAUMA' AND codigo LIKE 'TRM-%') OR
            (categoria='HERRAMIENTA' AND codigo LIKE 'HRR-%') OR (categoria='COMUNICACION' AND codigo LIKE 'COM-%') OR
            (categoria='OTRO' AND codigo LIKE 'OTR-%')) LIMIT 15`));
        console.log("Ítems sin ningún movimiento en el historial:", n("SELECT COUNT(*) n FROM item i WHERE NOT EXISTS (SELECT 1 FROM movimiento m WHERE m.item_id=i.id)"));

        linea("Fechas con formato inválido (deberían ser AAAA-MM-DD)");
        const malFecha = (c) => `${c} IS NOT NULL AND ${c} NOT GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'`;
        for (const [t, c] of [["item", "fecha_fabricacion"], ["item", "fecha_recepcion"], ["item", "fecha_vencimiento"], ["control", "fecha_objetivo"], ["control", "fecha_real"], ["uso_trauma", "fecha"]])
            console.log(`${t}.${c}: ${n(`SELECT COUNT(*) n FROM ${t} WHERE ${malFecha(c)}`)}`);
        tabla(q(`SELECT 'control' tabla, c.id, i.codigo, c.fecha_objetivo valor FROM control c JOIN item i ON i.id=c.item_id WHERE ${malFecha("c.fecha_objetivo")} LIMIT 10`));

        linea("Valores escritos de distintas formas (marca/modelo/subcategoría/talla)");
        const norm = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toUpperCase();
        let variantes = 0;
        for (const c of ["subcategoria", "marca", "modelo", "talla"]) {
            const grupos = new Map();
            for (const { v, k } of q(`SELECT ${c} v, COUNT(*) k FROM item WHERE ${c} IS NOT NULL GROUP BY ${c}`)) {
                const key = norm(v); if (!grupos.has(key)) grupos.set(key, []); grupos.get(key).push(`"${v}" (${k})`);
            }
            for (const lista of grupos.values()) if (lista.length > 1) { variantes++; console.log(`${c}: ${lista.join(" / ")}`); }
        }
        if (!variantes) console.log("(ninguno)");

        linea("Actas");
        tabla(q("SELECT tipo, estado, COUNT(*) n FROM acta_entrega GROUP BY tipo, estado"));
        console.log("Pendientes de firma con más de 14 días:");
        tabla(q(`SELECT ae.id, ae.tipo, ae.fecha_solicitud, ae.solicitado_por,
                   (SELECT COUNT(*) FROM acta_entrega_item WHERE acta_id=ae.id) items
                 FROM acta_entrega ae WHERE ae.estado='PENDIENTE' AND ae.fecha_solicitud < datetime('now','localtime','-14 day') ORDER BY ae.fecha_solicitud`));
        let sinPdf = 0, sinFirmado = 0;
        for (const a of q("SELECT id, estado, documento_path, documento_firmado_path FROM acta_entrega")) {
            if (!a.documento_path || !fs.existsSync(a.documento_path)) sinPdf++;
            if (a.estado === "CONFIRMADA" && (!a.documento_firmado_path || !fs.existsSync(a.documento_firmado_path))) sinFirmado++;
        }
        console.log("Actas cuyo PDF ya no está en disco:", sinPdf);
        console.log("Actas confirmadas cuyo documento FIRMADO no está en disco:", sinFirmado);
        console.log("Actas sin ningún ítem:", n("SELECT COUNT(*) n FROM acta_entrega ae WHERE NOT EXISTS (SELECT 1 FROM acta_entrega_item WHERE acta_id=ae.id)"));

        linea("Controles y trauma");
        console.log("Controles vencidos (sin realizar):", n("SELECT COUNT(*) n FROM control WHERE fecha_real IS NULL AND fecha_objetivo < ?", hoy));
        console.log("Controles próximos 30 días:", n("SELECT COUNT(*) n FROM control WHERE fecha_real IS NULL AND fecha_objetivo BETWEEN ? AND ?", hoy, en30));
        console.log("Trauma vencido:", n("SELECT COUNT(*) n FROM item WHERE categoria='TRAUMA' AND fecha_vencimiento < ? AND estado!='BAJA'", hoy));
        console.log("Trauma por vencer (30 días):", n("SELECT COUNT(*) n FROM item WHERE categoria='TRAUMA' AND fecha_vencimiento BETWEEN ? AND ? AND estado!='BAJA'", hoy, en30));
        console.log("Trauma sin fecha de vencimiento:", n("SELECT COUNT(*) n FROM item WHERE categoria='TRAUMA' AND fecha_vencimiento IS NULL AND estado!='BAJA'"));

        linea("Carros");
        tabla(q(`SELECT u.id, u.nombre, u.activo,
                   (SELECT COUNT(*) FROM item WHERE ubicacion_actual_id=u.id) items,
                   (SELECT COUNT(*) FROM item WHERE ubicacion_actual_id=u.id AND ubicacion_detalle IS NULL) sin_gaveta,
                   (SELECT MAX(fecha) FROM revision_carro WHERE ubicacion_id=u.id) ultima_revision
                 FROM ubicacion u WHERE u.tipo='CARRO' ORDER BY u.nombre`));

        linea("Bomberos");
        tabla(q("SELECT estado, COUNT(*) n, SUM(rut IS NULL) sin_rut, SUM(numero_registro IS NULL) sin_registro FROM bombero GROUP BY estado"));

        linea("Cuentas de usuario");
        const usuarios = q("SELECT id, username, rol, activo, correo IS NOT NULL tiene_correo, debe_cambiar_password, bombero_id IS NOT NULL vinculado, password_hash FROM usuario ORDER BY rol, username");
        tabla(usuarios.map(({ password_hash, ...u }) => ({ ...u, clave_admin123: bcrypt.compareSync("admin123", password_hash) ? "SÍ (cambiar)" : "no" })));
        const admin = usuarios.find((u) => u.username === "admin");
        console.log(admin
            ? `Cuenta "admin" (recibe la alerta si falla el respaldo a la nube): ${admin.tiene_correo ? "tiene correo" : "SIN correo: la alerta no llegará"}`
            : 'No existe la cuenta "admin": la alerta de respaldo fallido no tiene a quién llegar');
    } finally {
        db.close();
        fs.unlinkSync(COPIA);
    }
})().catch((e) => { console.error("Error revisando la base:", e.message); try { fs.unlinkSync(COPIA); } catch {} process.exit(1); });
JS

titulo "FIN"
echo "Diagnóstico terminado: $(date '+%H:%M:%S'). No se modificó nada."
