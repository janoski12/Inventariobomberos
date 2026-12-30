# Inventario Bomberos — CBT10

Sistema de gestión de inventario para una compañía de bomberos. Permite llevar el
control de equipos (EPP, herramientas, material de trauma, comunicaciones), su
asignación a bomberos o ubicaciones, controles/revisiones, y material de trauma con
fechas de vencimiento y registro de uso.

## Características

- **Inventario** — alta, búsqueda y ficha de ítems con código, categoría, estado,
  criticidad, marca/modelo (con autocompletado), serie y fecha de fabricación
  (con cálculo de tiempo en servicio).
- **Asignación y trazabilidad** — cada ítem se asigna a un bombero o ubicación;
  todo movimiento queda registrado en su historial a nombre del usuario que lo hizo.
- **Acta de recepción firmada** — al entregar uno o varios ítems a un bombero
  (un kit completo de EPP en una sola acta), el sistema genera el acta de
  recepción oficial de la compañía en PDF; la entrega queda pendiente hasta
  subir el documento firmado (foto o escaneo), que se guarda ligado al
  movimiento de cada ítem.
- **Bomberos** — gestión con RUT y N° de registro únicos, cargo y ficha con sus
  ítems asignados.
- **Carros** — módulo aparte con los ítems asignados a los carros de bomberos,
  su gaveta/compartimiento exacto y el historial de revisiones físicas. La
  revisión la puede registrar cualquier bombero **sin cuenta en el sistema**,
  escaneando el QR de revisión pegado en el carro y tocando en un **dibujo del
  carro** el lugar que va a revisar. Se puede hacer individual o **en grupo**, con
  un código que junta lo que revisó cada persona.
- **Ubicaciones** — gestión con código QR generado automáticamente (`UBIC-XXXX`),
  descargable como etiqueta PNG imprimible que enlaza a la ficha de la ubicación.
- **Material de Trauma** — control de fechas de recepción/vencimiento, estado de
  vencimiento y registro de usos para reposición.
- **Controles / revisiones** — inspecciones y mantenciones con alertas de vencidos
  y próximos.
- **Reportes y dashboard** — resumen por estado, criticidad y categoría; alertas.
- **Importación / exportación Excel** — carga completa o parcial por sección,
  plantillas descargables, exportación completa en varias hojas (todo, trauma,
  asignados y una por ubicación), inventario anual en el formato de la Comandancia
  y respaldo de la base de datos.
- **Autenticación con roles** — login de usuarios con roles **admin** y **operador**.

## Guías

Ambas guías se ven también **dentro del sistema**, en el apartado **Ayuda** del
menú (la de restauración, solo para administradores), con un botón para
imprimirlas o guardarlas en PDF. Se muestran tal como están en `guias/*.md`:
al editar esos archivos, el cambio aparece en Ayuda en el próximo
`docker compose up -d --build`.

- [Manual de uso para operadores](guias/manual-operador.md): tareas del día a
  día (entregas y devoluciones con acta, trauma, revisión de carros, reportes).
- [Restaurar un respaldo](guias/restaurar-respaldo.md): paso a paso con Docker,
  incluido traer respaldos desde Google Drive.

## Requisitos

- [Node.js](https://nodejs.org) 20.x – 26.x (probado en 24 LTS)
- npm

## Instalación

```bash
# 1. Clonar el repositorio
git clone <url-del-repo>
cd Inventariobomberos

# 2. Backend
cd backend
npm install
cp .env.example .env      # y editar los valores (ver abajo)

# 3. Frontend
cd ../frontend
npm install
```

### Variables de entorno (`backend/.env`)

| Variable       | Descripción                                                                          |
|----------------|--------------------------------------------------------------------------------------|
| `PORT`         | Puerto del servidor (por defecto `3001`). Sirve la app y la API en el mismo puerto.  |
| `JWT_SECRET`   | Clave para firmar los tokens de sesión. **Obligatoria**: el servidor no arranca sin ella. |
| `FRONTEND_URL` | *(Opcional)* Fuerza el origen de los QR de ubicaciones. Normalmente no hace falta: se usa la URL con la que se accede al sistema. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (y `SMTP_SECURE`, `SMTP_FROM`) | *(Opcionales)* Envío de correo para [recuperar contraseñas](#recuperación-de-contraseña-por-correo). Sin ellas la recuperación no se ofrece. |
| `CONTACTO_SOPORTE` | *(Opcional)* Contacto del equipo administrador que se muestra en **Ayuda** (texto libre). Va en el `.env` y no en el código porque el repositorio es público. |

> Con Docker estas mismas variables van en el `.env` de la **raíz** del
> proyecto (junto a `docker-compose.yml`), no en `backend/.env` — ver
> [Despliegue con Docker](#con-docker-recomendado-para-un-servidor-dedicado).

## Ejecución

### Desarrollo

En dos terminales separadas:

```bash
# Terminal 1 — backend (http://localhost:3001)
cd backend
npm run dev

# Terminal 2 — frontend (http://localhost:5173)
cd frontend
npm run dev
```

El frontend de desarrollo redirige las llamadas `/api` al backend automáticamente
(proxy de Vite), igual que en producción.

### Producción (un solo puerto)

Se compila el frontend una vez y Express lo sirve junto con la API:

```bash
cd frontend
npm run build     # genera frontend/dist

cd ../backend
npm start
```

La aplicación completa queda disponible en `http://<ip-del-servidor>:3001` para
cualquier equipo o teléfono de la red local.

### Con Docker (recomendado para un servidor dedicado)

Requiere Docker Engine con el plugin `docker compose` (ver instalación en Ubuntu/Debian
más abajo). Todo — frontend compilado, backend y base de datos — corre en un
solo contenedor:

```bash
cp .env.example .env    # editar JWT_SECRET (ver variables más abajo)
docker compose up -d --build
```

La app queda en `http://<ip-del-servidor>:3001`. La base de datos, los
respaldos automáticos y los documentos generados (actas, escudo) viven en el
volumen `inventario_data`, así que sobreviven a `docker compose down` y a
actualizaciones de la imagen.

```bash
docker compose logs -f app     # ver logs en vivo
docker compose ps              # estado / healthcheck
docker compose restart app     # reiniciar
docker compose down            # detener (el volumen con los datos NO se borra)

# Actualizar a una versión nueva del código:
git pull
docker compose up -d --build
```

El contenedor arranca solo tras un reinicio del servidor o una caída (política
`restart: unless-stopped`, y en Linux el propio `dockerd` se registra como
servicio systemd) — no hace falta configurar nada aparte para eso.

### Primer acceso

Al arrancar el backend por primera vez (base de datos vacía) se crea un usuario
administrador inicial:

```
usuario:  admin
clave:    admin123
```

> **Cambia esta contraseña** tras el primer login: haz clic en tu nombre en la
> cabecera (o pide a un admin editarla en **Usuarios**). Antes de desplegar,
> define también un `JWT_SECRET` propio.

### Roles

- **Admin** — todo lo del operador, además de eliminar registros, gestionar usuarios,
  hacer la carga completa desde Excel y descargar el respaldo de la base de datos.
- **Operador** — ver y editar el inventario (no elimina, no gestiona usuarios y no
  accede a la carga completa ni al respaldo).

Los cambios sobre una cuenta (desactivarla, eliminarla, cambiarle el rol) se aplican
de inmediato, aunque la persona tenga la sesión abierta.

### Recuperación de contraseña por correo

Desde la pantalla de ingreso, **¿Olvidaste tu contraseña?** pide el correo registrado en
la cuenta y le envía una contraseña temporal, que se debe cambiar al ingresar. El correo
de cada cuenta lo cargan los administradores en **Usuarios**.

Para activarla hay que configurar el envío de correo con estas variables (en el `.env` de
la raíz si usas Docker, o en `backend/.env`; ver `.env.example`). Sin ellas el sistema
funciona igual, pero el enlace no aparece:

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=correo-del-sistema@gmail.com
SMTP_PASS=contraseña-de-aplicacion
```

Con Gmail hace falta activar la verificación en 2 pasos y crear una **contraseña de
aplicación** (cuenta de Google → Seguridad → Contraseñas de aplicaciones); no sirve la
contraseña normal de la cuenta. En Docker, después de editar el `.env`: `docker compose up -d`.

Cómo funciona, y por qué:

- La temporal es una **segunda** contraseña válida por 60 minutos: no reemplaza a la de
  siempre hasta que se usa. Así, pedir la recuperación de la cuenta de otra persona no la
  deja fuera, y si la persona recuerda su clave y entra normalmente, la temporal se descarta.
- La respuesta es la misma exista o no el correo, para no revelar qué correos están registrados.
- Máximo 3 solicitudes por correo y 30 en total por hora, para evitar llenar un buzón ajeno
  o agotar la cuota del servicio de correo.
- Si el correo no llega (o la cuenta no tiene correo), un administrador puede restablecer la
  contraseña desde **Usuarios**, como siempre.

### Intentos fallidos de login

Tras 10 intentos fallidos seguidos con una misma cuenta, esa cuenta queda bloqueada
15 minutos (incluso con la clave correcta); un login correcto reinicia la cuenta.
El límite es por cuenta y no por IP porque, detrás de Docker, todos los clientes
llegan con la misma IP interna. Si alguien queda bloqueado, basta esperar; el
contador está en memoria, así que reiniciar el servidor también lo libera.

## Tests

La suite cubre la API del backend (autenticación, permisos por rol, validaciones,
unicidad e integridad referencial). Usa el runner nativo de Node y una base de datos
temporal aislada (no toca la base real).

```bash
cd backend
npm test
```

## Despliegue en un servidor Ubuntu/Debian con Docker

Pensado para un PC dedicado dentro del cuartel (puede ser un equipo antiguo:
la app es liviana).

**1. Instalar Docker Engine** (no hace falta Docker Desktop, eso es para
escritorio; en un servidor Linux basta el motor):

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
# cerrar sesión y volver a entrar para que el grupo tome efecto
```

**2. Copiar el proyecto al servidor** (con `git clone` si tiene acceso a
internet/red, o transfiriendo la carpeta por USB/`scp`).

**3. Configurar y levantar**:

```bash
cd Inventariobomberos
cp .env.example .env
nano .env               # define un JWT_SECRET real (ver abajo)
docker compose up -d --build
```

**4. IP fija**: asigna una IP fija al servidor (reserva DHCP en el router es
lo más simple) para que la URL no cambie — importante porque los QR de
ubicaciones y carros codifican esa IP.

**5. Firewall**: si usas `ufw`, abre el puerto:

```bash
sudo ufw allow 3001/tcp
```

**6. Verificar desde otro equipo de la red**: `http://<ip-del-servidor>:3001`
desde un teléfono o PC en la misma red — debería cargar el login.

### Generar un JWT_SECRET real

```bash
openssl rand -hex 32
```

Pega el resultado como `JWT_SECRET` en `.env` antes del primer `docker compose up`.

## Uso de códigos QR en la red local

Los QR de las ubicaciones codifican la **misma URL con la que se accede al sistema**.
Basta con:

1. Asignar una **IP fija** al equipo servidor (o reserva DHCP en el router).
2. Usar el sistema desde esa IP (p.ej. `http://192.168.1.10:3001`) al descargar
   las etiquetas QR: cualquier teléfono de la red podrá escanearlas y abrir la ficha.

## Acta de recepción y firma

El acta reproduce el formato oficial de la 10° Compañía (Cuerpo de Bomberos de
Temuco): encabezado institucional, tabla de elementos con Talla/Cantidad/Marca,
y dos firmas (voluntario que recibe y Capitán de Compañía). Se puede entregar
un solo ítem o un kit completo (ej. uniforme + botas + casco) en una sola acta:

1. Desde la ficha de un ítem (*Asignar a bombero*) o la ficha de un bombero
   (*Entregar equipo*) se abre el mismo formulario: elegir el bombero y agregar
   uno o varios ítems (buscador con checklist). Al generar, el sistema arma el
   **acta de recepción** en PDF con todos los ítems en la tabla y la abre en una
   pestaña nueva para imprimirla. Los ítems **todavía no cambian de dueño** —
   quedan marcados como *pendientes de firma*.
2. Se imprime el acta y la firman el voluntario y quien la emite.
3. Desde la ficha del ítem o del bombero, *Subir documento firmado* — una foto o
   escaneo (PDF, JPG o PNG) del acta ya firmada. Recién en ese momento **todos**
   los ítems del acta quedan asignados, y el documento firmado queda disponible
   desde el historial de movimientos de cada uno (*Ver acta firmada*).

Mientras una solicitud está pendiente, esos ítems no admiten una segunda
solicitud (se puede cancelar la pendiente desde el mismo banner). El listado
completo de actas pendientes de firma está en **Reportes**.

Un ítem asignado a un bombero (o con un acta pendiente) **no se puede mover
directamente** a una ubicación: sale de su custodia solo con *Iniciar
devolución*, que genera el acta de devolución y exige subirla firmada. *Mover a
ubicación* queda para ítems que no están en manos de nadie.

**Escudo de la compañía**: si se coloca una imagen en
`backend/assets/escudo.png` (PNG, fondo transparente recomendado), el acta la
incluye automáticamente en el encabezado; si no existe el archivo, el
encabezado se genera solo con texto.

## Carros y revisión física

El módulo **Carros** (menú superior) muestra solo las ubicaciones tipo `CARRO`
con sus ítems, la gaveta/compartimiento donde va cada uno (se indica al mover
un ítem a una ubicación) y cuántos ítems no están operativos ahora mismo.

La revisión física la hace cualquier bombero, sin necesidad de cuenta:

1. Desde el módulo Carros (o la ficha de un carro), un admin/operador descarga
   el **QR de revisión** — distinto del QR de ficha — y lo pega dentro del carro.
2. Cualquier bombero lo escanea con su teléfono y llega a una página pública
   (`/revision-carro/:id`) donde elige **individual**, **en grupo** o **unirse a
   una revisión**, y se identifica una sola vez con su N° de registro: el sistema
   muestra de quién es y la persona confirma. No necesita usuario ni clave.
3. Ve el dibujo del carro y toca el lugar que va a revisar (o elige todo el
   carro). Marca cada ítem como OK / Falla / Faltante, agrega una observación si
   corresponde y guarda. Vuelve al dibujo, que marca lo ya revisado.

**En grupo.** Quien inicia recibe un código de tres letras y tres números, y los
demás se unen con él. Sirve por 12 horas. Cada lugar queda a nombre de quien lo
revisó, todos ven el avance en su teléfono, y en la ficha del carro la revisión
completa aparece junta bajo su código.

La revisión queda como un registro histórico aparte (no cambia el `estado`
oficial del ítem): el encargado de material la revisa desde la ficha
autenticada del carro y decide si corresponde cambiar el estado de algún ítem
por el flujo normal. Desde ahí mismo un admin puede eliminar una revisión de
prueba o hecha por error (una en grupo, completa): cada ítem vuelve a mostrar el
resultado de su revisión anterior.

**Dibujos de los carros.** Son SVG propios, a escala, en
`frontend/src/components/DibujoCarro.jsx`; los lugares y sus coordenadas están
en `frontend/src/utils/lugaresCarro.js`. Hoy existen para **B-10** y **BX-10**
y se enlazan por el **nombre del carro** y el texto de la **gaveta** de cada
ítem ("Gaveta 1", "Cajonera 1", "Cabina", "Techo", "Cuerpo bomba"), sin importar
mayúsculas ni tildes. Un carro sin dibujo muestra sus lugares como una lista, y
un lugar que no está en el dibujo aparece en una lista junto a él.

> **Nota de seguridad**: `/revision-carro/:id` es la única ruta pública del
> sistema fuera del ingreso y la recuperación de contraseña. Solo permite leer
> los ítems de ESE carro, qué lugares se revisaron en las últimas 12 horas y con
> cuántos problemas (sin decir quién los revisó ni qué ítem falló), y registrar una
> revisión; no edita inventario ni expone otros datos. Quien revisa se identifica
> con su N° de registro, que se comprueba en el servidor. La página no entrega la
> lista de bomberos: dado un N° de registro, dice el **nombre** de su dueño, con un
> tope de 40 búsquedas por minuto en total para que no se saquen todos probando
> números. Ese número **no es una clave secreta**: identifica, no autentica, y quien
> conozca el de otra persona puede revisar a su nombre. Es un riesgo aceptado para
> una red interna de cuartel, no para un despliegue expuesto a internet.

## Importación desde Excel

Pestaña **Importar**. Las plantillas descargables traen los encabezados exactos que se
esperan en la fila 1 de cada hoja.

- **Parcial** (ubicaciones, bomberos o ítems): crea los registros nuevos y actualiza los
  existentes (por nombre, o por código en los ítems). Una **celda vacía, o una columna que
  no viene, conserva el valor actual**: un Excel con solo `codigo` y `estado` cambia solo
  el estado. Para borrar un dato se usa la ficha.
- **Completa** *(solo admin)*: reemplaza bomberos, ítems y controles, y **borra el
  historial** (movimientos, actas —incluidas las pendientes— y revisiones de carros).
  Las ubicaciones que siguen en el archivo **conservan su id y su QR**, así que las
  etiquetas ya pegadas en carros y bodegas siguen funcionando; las que no están en el
  archivo se eliminan, y su id no se reutiliza. Antes de escribir se guarda un respaldo
  `pre_carga_completa_*`. También se puede correr por consola:
  `node scripts/importar_excel.js archivo.xlsx`.
- **Catálogos** (categoría, estado, criticidad, tipo de ubicación, estado del bombero,
  tipo y resultado de control): no importan las mayúsculas, las tildes ni la palabra
  "de" (`Fuera de servicio` → `FUERA_SERVICIO`, `mantención` → `MANTENCION`). Un valor
  que no se reconoce **detiene la importación** y se informa la hoja y la fila de cada
  error; no se importa ninguna fila hasta corregirlo. En un registro nuevo, un catálogo
  vacío toma su valor por defecto (`OTRO`, `OPERATIVO`, `MEDIA`, `ACTIVO`...).

## Respaldo y restauración

- **Automático**: al arrancar y cada 24 h el servidor guarda una copia en
  `backend/data/backups/` (conserva las 14 más recientes). Antes de cada carga
  completa desde Excel se guarda además un respaldo `pre_carga_completa_*`.
- **Manual** *(solo admin)*: pestaña *Importar → Descargar respaldo de la BD*
  (genera un `.db`). Recomendado para guardar copias fuera del equipo.
- **Restaurar**: ver [guias/restaurar-respaldo.md](guias/restaurar-respaldo.md).
  Ojo: además de reemplazar `inventario.db` hay que borrar `inventario.db-wal`
  e `inventario.db-shm`, o el respaldo restaurado queda mezclado con datos nuevos.

## Estructura

```
backend/
├── server.js          Punto de entrada: API bajo /api, auth y frontend compilado
├── db.js              Conexión SQLite, migraciones y seed del admin inicial
├── schema.sql         Definición de tablas
├── lib/
│   ├── helpers.js     Constantes, validaciones y utilidades compartidas
│   └── auth.js        Firma/verificación JWT y middlewares de rol
├── routes/            Un router por módulo (items, bomberos, trauma, ...)
└── test/api.test.js   Suite de tests de la API

frontend/
└── src/
    ├── pages/         Una página por vista (Login, Inventario, Trauma, ...)
    ├── components/    Componentes reutilizables (Modal, NavBar, ...)
    ├── context/       AuthContext y DialogContext
    ├── auth/          Manejo de token e interceptor de fetch
    └── api/           Cliente HTTP por módulo

Dockerfile            Build multi-etapa (frontend -> deps del backend -> runtime)
docker-compose.yml    Orquesta el contenedor + volumen persistente
.env.example           Plantilla de variables para docker compose (JWT_SECRET, ...)
```

## Stack

- **Backend**: Node.js, Express 5, better-sqlite3, JWT (jsonwebtoken), bcryptjs,
  multer + xlsx (Excel), qrcode, pdfkit (actas de entrega).
- **Frontend**: React 19, Vite 7, React Router 7.
- **Despliegue**: Docker (imagen multi-etapa, `docker compose` con volumen
  persistente y healthcheck).
