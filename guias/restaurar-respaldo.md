# Restaurar un respaldo de la base de datos

Guía para volver el sistema al estado de un respaldo anterior (por ejemplo,
tras una carga completa equivocada, un borrado accidental o un disco dañado).
Pensada para el servidor del cuartel con **Docker**. Al final hay una sección
para una instalación sin Docker.

> **Antes de empezar**
> - Restaurar **reemplaza todo** lo que se registró después de la fecha del
>   respaldo (ítems, movimientos, actas, revisiones, usuarios). No se mezcla:
>   se vuelve exactamente a ese momento.
> - El sistema queda detenido unos minutos. Avisa a quienes lo estén usando.
> - Todos los comandos se ejecutan en el servidor, dentro de la carpeta del
>   proyecto (donde está `docker-compose.yml`):
>   ```bash
>   cd ~/Inventariobomberos
>   ```

## Dónde hay respaldos

| Origen | Qué es | Dónde está |
|---|---|---|
| Automático | Uno al arrancar el servidor y uno cada 24 h. Se guardan los 14 más recientes (`auto_AAAA-MM-DD_HHMMSS.db`). | Dentro del contenedor, en `data/backups/` |
| Antes de carga completa | Se crea solo, justo antes de una *Carga completa* desde Excel (`pre_carga_completa_*.db`). | `data/backups/` |
| Manual | *Importar → Descargar respaldo de la BD* (solo admin). | En el PC de quien lo descargó |
| Nube | Copia cifrada en Google Drive, cada noche a las 03:15 (`ops/backup-nube.sh`). | Google Drive, carpeta cifrada `db` |

> La copia en la nube es un **espejo** de `data/backups/`: también guarda
> solo los 14 más recientes. Si necesitas algo más antiguo, tiene que venir de
> un respaldo manual guardado aparte.

---

## Paso 1 — Elegir el respaldo

Lista los respaldos disponibles en el servidor:

```bash
docker compose exec app ls -lh data/backups
```

Elige el de la fecha y hora **anterior** al problema. En los pasos siguientes,
reemplaza `NOMBRE.db` por ese nombre (p. ej. `auto_2026-12-17_031500.db`).

## Paso 2 — Comprobar que el respaldo está sano

```bash
docker compose exec app node -e "const d=new (require('better-sqlite3'))('data/backups/NOMBRE.db',{readonly:true});console.log('integridad:',d.pragma('integrity_check',{simple:true}),'| items:',d.prepare('SELECT COUNT(*) n FROM item').get().n,'| ultimo movimiento:',d.prepare('SELECT MAX(fecha) f FROM movimiento').get().f)"
```

Debe decir `integridad: ok`. La cantidad de ítems y la fecha del último
movimiento sirven para confirmar que es el respaldo correcto. Si no dice `ok`,
prueba con otro respaldo.

## Paso 3 — Detener el sistema

```bash
docker compose stop app
```

## Paso 4 — Restaurar

Este comando, en un solo paso:

1. guarda una copia de la base **actual** en `data/antes_de_restaurar_<fecha>/`
   (por si hay que deshacer),
2. copia el respaldo elegido como base de datos,
3. borra los archivos `inventario.db-wal` y `inventario.db-shm`.

```bash
docker compose run --rm --no-deps --entrypoint sh app -c "set -e; D=data/antes_de_restaurar_\$(date +%Y-%m-%d_%H%M); mkdir -p \$D; cp -p data/inventario.db* \$D/; cp data/backups/NOMBRE.db data/inventario.db; rm -f data/inventario.db-wal data/inventario.db-shm; ls -l data"
```

> **Por qué hay que borrar `-wal` y `-shm`**: la base trabaja en modo WAL y
> los cambios recientes viven en `inventario.db-wal`. Al detener el servidor
> ese archivo **no desaparece solo**. Si se deja, SQLite lo aplicaría sobre el
> respaldo restaurado y el resultado quedaría corrupto o con datos mezclados.
> Por la misma razón, nunca copies solo `inventario.db` mientras el sistema
> está corriendo.

## Paso 5 — Volver a levantar y comprobar

```bash
docker compose start app
docker compose ps          # debe decir "Up ... (healthy)" tras unos segundos
```

Entra al sistema desde el navegador y revisa que estén los datos esperados.
Las sesiones abiertas siguen funcionando si el usuario existía en el respaldo.
Si no existía, tendrá que volver a ingresar.

---

## Variante — Restaurar un respaldo descargado al PC

Si el respaldo es un archivo `.db` descargado con *Descargar respaldo de la
BD*:

1. Cópialo al servidor, a la carpeta del proyecto (por USB o con
   `scp archivo.db usuario@ip-del-servidor:~/Inventariobomberos/`).
2. Déjalo legible para el contenedor y detén el sistema:
   ```bash
   chmod 644 inventario_backup_AAAA-MM-DD.db
   docker compose stop app
   ```
3. Restaura. Es igual que el Paso 4, pero montando el archivo:
   ```bash
   docker compose run --rm --no-deps -v "$PWD/inventario_backup_AAAA-MM-DD.db:/tmp/respaldo.db:ro" --entrypoint sh app -c "set -e; node -e \"const d=new (require('better-sqlite3'))('/tmp/respaldo.db',{readonly:true});const r=d.pragma('integrity_check',{simple:true});console.log('integridad:',r);if(r!=='ok')process.exit(1)\"; D=data/antes_de_restaurar_\$(date +%Y-%m-%d_%H%M); mkdir -p \$D; cp -p data/inventario.db* \$D/; cp /tmp/respaldo.db data/inventario.db; rm -f data/inventario.db-wal data/inventario.db-shm"
   ```
   Si el archivo no está sano, se detiene antes de tocar nada.
4. `docker compose start app` y comprobar (Paso 5).

## Variante — Traer un respaldo desde Google Drive

Útil si el servidor perdió el volumen de datos o se reinstaló, siempre que la
configuración de rclone (`data/_rclone/`) siga disponible. Con el sistema
corriendo:

```bash
# Ver qué respaldos hay en la nube
docker exec inventario-bomberos /app/backend/data/_rclone/rclone --config /app/backend/data/_rclone/rclone.conf ls cryptdrive:db

# Traer uno a data/backups/ (queda listo para el Paso 2)
docker exec inventario-bomberos /app/backend/data/_rclone/rclone --config /app/backend/data/_rclone/rclone.conf copy cryptdrive:db/NOMBRE.db /app/backend/data/backups/

# Traer también las actas (PDF y documentos firmados)
docker exec inventario-bomberos /app/backend/data/_rclone/rclone --config /app/backend/data/_rclone/rclone.conf copy cryptdrive:documentos /app/backend/data/documentos/
```

Luego sigue desde el Paso 2.

> Si el servidor se reinstaló desde cero, rclone y su configuración (con la
> clave de cifrado) también se perdieron: hay que reinstalarlo y configurarlo
> con la **misma** clave de cifrado. Sin esa clave, los respaldos de Drive no
> se pueden leer. Guárdala fuera del servidor.

## Deshacer una restauración

La base que había antes quedó en `data/antes_de_restaurar_<fecha>/`. Para
volver a ella, repite los pasos 3 a 5, pero en el Paso 4 copia esos archivos
**incluyendo su `-wal`**. Ahí el `-wal` sí corresponde a esa base y tiene sus
últimos cambios. El comando borra primero el `-wal` de la base restaurada, para
que no se mezcle. Reemplaza `FECHA` por el nombre de la carpeta, que aparece
en la lista que muestra el mismo comando:

```bash
docker compose stop app
docker compose run --rm --no-deps --entrypoint sh app -c "set -e; ls data; rm -f data/inventario.db-wal data/inventario.db-shm; cp -p data/antes_de_restaurar_FECHA/inventario.db* data/"
docker compose start app
```

## Sobre las actas (documentos)

Los PDF de las actas y los documentos firmados **no están dentro de la base de
datos**: viven en `data/documentos/`. Restaurar la base no los toca.

- Si restauras a una fecha anterior, las actas posteriores quedan como archivos
  sueltos (no estorban).
- Si se perdió el volumen completo, recupéralos desde Drive (variante de arriba).

---

## Sin Docker (instalación directa con Node)

1. Detén el servidor (`Ctrl+C` en la terminal donde corre `npm start`, o
   el servicio que lo ejecute).
2. En `backend/data/`, mueve `inventario.db`, `inventario.db-wal` e
   `inventario.db-shm` a una carpeta aparte (copia de seguridad).
3. Copia el respaldo elegido (de `backend/data/backups/` o el descargado) como
   `backend/data/inventario.db`.
4. Asegúrate de que **no** queden `inventario.db-wal` ni `inventario.db-shm`
   en `backend/data/`.
5. Vuelve a iniciar el servidor (`npm start`).
