#!/bin/bash
# Latido del servidor hacia un monitor externo (healthchecks.io). Corre en el
# HOST via cron (instalado a mano: "*/10 * * * * $HOME/bin/latido.sh").
#
# Solo avisa "estoy vivo" si la app responde. Si el equipo se apaga, se queda
# sin internet o la app se cae, el aviso deja de llegar y es el servicio
# externo el que manda el correo: desde aqui no se podria.
#
# La URL va en ~/.config/cbt10-monitor.conf (PING_LATIDO=...), fuera del
# repositorio porque es publico: quien la tenga puede falsear el aviso.
CONF="$HOME/.config/cbt10-monitor.conf"
[ -f "$CONF" ] && . "$CONF"
[ -n "$PING_LATIDO" ] || exit 0

curl -fsS -m 10 -o /dev/null "http://localhost:3001/api/health" 2>/dev/null || exit 1
curl -fsS -m 10 --retry 3 -o /dev/null "$PING_LATIDO" 2>/dev/null
