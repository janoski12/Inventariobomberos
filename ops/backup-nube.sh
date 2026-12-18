#!/bin/bash
# Sincroniza (cifrado) los backups de la base de datos y los documentos
# firmados (actas) hacia Google Drive. Corre en el HOST via cron (instalado
# a mano: "15 3 * * * $HOME/bin/backup-nube.sh"), ejecutando rclone DENTRO
# del contenedor, donde rclone y su config viven en el volumen persistente
# /app/backend/data/_rclone (sobreviven a "docker compose up --build").
#
# Si alguno de los dos sync falla, avisa por correo a la cuenta "admin"
# (backend/lib/alertas.js + backend/scripts/alertar_backup_fallido.js),
# reusando el SMTP ya configurado para recuperación de contraseña.
#
# Ese correo no sale si el equipo está apagado o sin internet, así que además
# informa el resultado a un monitor externo (healthchecks.io), que avisa si el
# respaldo falla o si no llega noticia. La URL va en
# ~/.config/cbt10-monitor.conf (PING_RESPALDO=...), fuera del repositorio
# porque es público; sin ella, el respaldo funciona igual.
set -o pipefail

CONTAINER="inventario-bomberos"
RCLONE_BIN="/app/backend/data/_rclone/rclone"
RCLONE_CFG="/app/backend/data/_rclone/rclone.conf"
LOG="/app/backend/data/_rclone/sync.log"
CRONLOG="$HOME/backup-nube-cron.log"
MONITOR_CONF="$HOME/.config/cbt10-monitor.conf"
[ -f "$MONITOR_CONF" ] && . "$MONITOR_CONF"

# Informa al monitor externo: "" = OK, "/fail" = falló. Un problema con el
# monitor queda anotado, pero no cambia el resultado del respaldo.
avisar_monitor() {
    [ -n "$PING_RESPALDO" ] || return 0
    curl -fsS -m 10 --retry 3 -o /dev/null --data-raw "$2" "$PING_RESPALDO$1" 2>/dev/null \
        || echo "$(date '+%Y-%m-%d %H:%M:%S') (no se pudo avisar al monitor externo)" >> "$CRONLOG"
}

run() {
    docker exec "$CONTAINER" "$RCLONE_BIN" --config "$RCLONE_CFG" --log-file "$LOG" --log-level INFO "$@"
}

echo "$(date '+%Y-%m-%d %H:%M:%S') --- inicio backup a la nube ---" >> "$CRONLOG"

run sync /app/backend/data/backups cryptdrive:db
EXIT_DB=$?

run sync /app/backend/data/documentos cryptdrive:documentos
EXIT_DOCS=$?

if [ $EXIT_DB -ne 0 ] || [ $EXIT_DOCS -ne 0 ]; then
    DETALLE="db=$EXIT_DB documentos=$EXIT_DOCS (ver $LOG dentro del contenedor)"
    echo "$(date '+%Y-%m-%d %H:%M:%S') FALLO: $DETALLE" >> "$CRONLOG"
    avisar_monitor /fail "$DETALLE"
    docker exec -w /app/backend "$CONTAINER" node scripts/alertar_backup_fallido.js "$DETALLE" >> "$CRONLOG" 2>&1
    exit 1
fi

echo "$(date '+%Y-%m-%d %H:%M:%S') OK" >> "$CRONLOG"
avisar_monitor "" "OK"
exit 0
