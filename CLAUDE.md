# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Inventory management system for a volunteer fire company (10ª Compañía, Cuerpo de
Bomberos de Temuco, Chile). Tracks equipment (EPP, tools, trauma/medical supplies,
comms), its assignment to firefighters or physical locations, maintenance/inspection
controls, and trauma-supply expiry dates. See `README.md` for the full feature list,
environment variables, and deployment instructions — this file only covers what you
need to work in the code.

The codebase (comments, UI strings, commit messages) is in **Spanish**. Match that
when writing code comments or commit messages in this repo.

## Commands

```bash
# Backend dev server (http://localhost:3001)
cd backend && npm run dev

# Frontend dev server (http://localhost:5173, proxies /api to :3001)
cd frontend && npm run dev

# Backend tests (Node's built-in test runner, isolated temp DB — never touches
# backend/data/inventario.db)
cd backend && npm test

# Run a single test by name (substring match against the test()/describe() name)
cd backend && node --test --test-name-pattern="nombre del test" test/api.test.js

# Frontend lint (no backend lint script exists)
cd frontend && npm run lint

# Frontend production build (emits frontend/dist, served by Express in prod)
cd frontend && npm run build

# Full stack via Docker (frontend build + backend + sqlite, one container)
docker compose up -d --build
```

There is no backend lint script — rely on the test suite and `node -c <file>` /
reading the diff for syntax issues.

## Architecture

**Request flow**: `backend/server.js` mounts `/api/auth` and `/api/carros-publico`
as public routes, then a `requireAuth` gate, then one router per module under
`backend/routes/`. DELETE requests additionally require the `admin` role
(enforced centrally in `server.js`, not per-route). In production the same
Express process serves the compiled frontend (`frontend/dist`) with a SPA
fallback, so app and API share one origin and one port.

**Schema changes are migration-only.** `backend/schema.sql` is the initial
schema and is *not* edited for new columns/tables after the fact. Every schema
change ships as an unconditional, swallowed-error migration in `backend/db.js`:
```js
try { db.exec("ALTER TABLE item ADD COLUMN fecha_recepcion TEXT"); } catch {}
```
These run on every startup, so they must be idempotent (hence the empty catch).
Add new migrations at the bottom of that block; don't touch `schema.sql`.

**PUT body convention is per-field, check before assuming.** Most PUT routes
treat `req.body.field === undefined` as "leave unchanged" and any other value
(including `null`/`""`) as an explicit update — e.g. `routes/usuarios.js`'s
`correo`/`bombero_id`/`activo`. Some item fields instead use the `isNil()`
helper (`null` *or* `undefined` → unchanged), e.g. `marca`/`modelo`/`subcategoria`
in `routes/items.js`. Don't assume one rule applies everywhere; read the
specific field's handling in the route you're editing.

**Acta de entrega/devolución (signed custody transfer) is a two-phase
state machine**, not a direct field update. Requesting one (`POST
/actas-entrega`, possibly for several items at once as one "kit") generates a
PDF and creates an `acta_entrega` row with `estado='PENDIENTE'` — items do
**not** change `asignado_bombero_id`/`ubicacion_actual_id` yet. Only
`POST /actas-entrega/:id/confirmar`, which requires an uploaded signed
document (photo/scan), actually flips the items' ownership and sets
`estado='CONFIRMADA'`. `POST /items` and the equivalent PUT path explicitly
reject creating/editing an item into an already-assigned state for this
reason — assignment only ever happens through this flow. See
`backend/routes/actas.js`.

**Truck reviews are one `revision_carro` row per place, individually or in a
group.** A group (`backend/lib/revisionCarro.js`) only adds `grupo_id` to those
same rows, so reports and per-item queries need no special case; only the
truck's history collapses them into one entry, which admins delete as a whole
(never a single place of it). Phones have no login: people
identify themselves once with their registration number (`POST .../identificar`
resolves it to a name, under a global per-minute cap because the numbers are 3-4
digits), and every later call sends the `bombero_id` + number pair, re-checked
server-side. Joining a group returns a per-participant key that the client keeps
in `localStorage` and sends as the `x-participante` header instead; the
reviewer's name always comes from the DB, never from the request body. Public
responses must not list bomberos nor say who reviewed what (`avancePorLugar`
without a group id omits it). Items with no `ubicacion_detalle` are reviewed as
a place called `Sin lugar asignado`, a constant duplicated in the backend lib
and `RevisionCarroPublica.jsx`; `gaveta = NULL` still means the whole truck.

**Free-text catalog fields are canonicalized against existing values**, not
validated against a fixed list. `canonizarValorLibre(campo, valor)` in
`backend/lib/helpers.js` checks `item.{subcategoria,marca,modelo,talla}` for
an existing value that's equivalent ignoring case/accents/whitespace, and
reuses that exact stored form instead of inserting a near-duplicate variant.
It's called from both `routes/items.js` (create/edit) and `lib/importacion.js`
(Excel import) — if you add a new free-text field prone to drift, wire it
through this function rather than storing the raw input. `categoria` and
other enum-like fields are validated against fixed lists in `lib/helpers.js`
instead and don't go through this.

**Item codes are always server-assigned**, never taken from the request body.
`siguienteCodigoItem(categoria)` computes the next `PREFIJO-NNNN` by scanning
existing codes for that category's prefix (max + 1, not a count), recomputed
inside the insert transaction to avoid collisions under concurrent creates.

**Two different Excel libraries, used for opposite directions — don't mix
them up.** `xlsx` (SheetJS CE) is used for *reading* uploaded files
(`lib/importacion.js`, `routes/importar.js`, `scripts/importar_excel.js`) and
for the unrelated trauma-module export (`routes/trauma.js`). It is **not**
used for the main inventory export because the free/community build silently
drops cell styling on write (verified empirically — writing a colored cell
and reading the file back shows no color at all). The inventory export
(`lib/exportarInventario.js`, `GET /items/exportar`) uses `exceljs` instead,
specifically because it needs real fills/fonts/print setup. If you need
styled `.xlsx` output anywhere else, use `exceljs`, not `xlsx`.

**The inventory export is always the full multi-sheet report** (`GET
/items/exportar` takes no filter query params): "Inventario Completo",
"Trauma", "Asignados a Bomberos", and one sheet per active `ubicacion` (via
`nombreHojaUnico()`, which sanitizes/truncates/dedupes names to valid Excel
sheet names). Every sheet is built by the same `construirHojaInventario()` so
styling/print setup stay consistent — extend that function, not individual
call sites, when changing the sheet format.

**The annual Comandancia report is a separate export** (`GET
/comandancia/exportar?anio=`) that groups items by type instead of listing them.
`lib/clasificacionComandancia.js` picks the sheet, table and line name of each
item; its line names are the official form's, because unit values are looked up by
that name (the form's own misspellings are fixed on read, see `ERRATAS`). Don't
add a doubtful equivalence: it would give an item another item's price. A jacket +
trousers pair, or an SCBA harness + cylinder pair, counts as one unit; the station's
surveillance cameras, screen and DVR (`KIT_CAMARAS`) are one kit, always quantity 1. `lib/formatoComandancia.js` writes
the workbook (`exceljs`) and reads last year's (`xlsx`). The system has no prices
of its own: values and last year's quantities come from the previous report,
uploaded in the UI and kept as JSON in `informe_comandancia` (a single row). The
three sheets that aren't inventory: `INMUEBLES` and `MATERIAL MAYOR` are copied
from that report (values only, same cells); `CUENTAS` is written blank and never
read, because it holds bank account numbers the system must not store. Never
commit that file or its values: the repo is public. Lines of that report with no
item in the system are kept with a blank quantity on purpose — dropping them
would silently remove those assets from the report.

**`backend/assets/firma_capitan.png`** (the Capitán's signature, stamped
automatically onto generated actas in `lib/documentos.js`) is **gitignored on
purpose** and must never be committed — this repo is public. It's placed
manually on each deployment, same as `.env`. Its absence is handled
gracefully (`fs.existsSync` check before drawing it); don't add a fallback
that tries to fetch or regenerate it.

**The in-app Help page renders `guias/*.md` directly.** `frontend/src/pages/Ayuda.jsx`
imports `guias/manual-operador.md` and `guias/restaurar-respaldo.md` with
Vite's `?raw` and renders them with `marked` (heading ids use GitHub-style
slugs so the guides' tables of contents work both on GitHub and in the app).
Those `.md` files are therefore part of the frontend build: the Dockerfile
copies `guias/` into the frontend stage and `.dockerignore` re-includes
`guias/*.md`. Keep the guides as the single source of truth — don't copy
their content into JSX. The admin team's contact is deliberately **not** in
the guides (public repo); it comes from the `CONTACTO_SOPORTE` env var via
`GET /api/ayuda/contacto`.

**Rate limiting is per-account, not per-IP** (`lib/limitarLogin.js`,
`lib/limitarSolicitudes.js`), because Docker's bridge network makes every LAN
client at the firehouse appear as the same internal IP to the app — a per-IP
limiter would lock out the whole building at once.

## Tests

`backend/test/api.test.js` is one large file covering the whole API against a
real temporary SQLite database (created fresh per run, deleted after) via
`supertest` — not mocks. Outbound email is stubbed via
`servicioCorreo.usarTransporteDePrueba({ sendMail: ... })`, restored to `null`
in an `after()` hook; follow that pattern for any new email-sending test
rather than touching real SMTP config. Fixtures created in one `describe()`
block (bomberos, ubicaciones, items) are **not** cleaned up afterward and
persist for the rest of the file, since later blocks reuse the same DB.
