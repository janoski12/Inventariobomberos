import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { obtenerCarro, obtenerRevision, eliminarRevision, eliminarRevisionGrupo, descargarQRRevision } from "../api/carros";
import { useAuth } from "../context/AuthContext";
import { useDialog } from "../context/DialogContext";
import SearchBar from "../components/SearchBar";
import { Patente } from "../components/RevisionEnGrupo";
import { formatoCodigo } from "../utils/participacion";

// Valores únicos ya presentes en esta lista de ítems, en el orden en que
// aparecen por primera vez (para no ofrecer, p.ej., filtrar por TRAUMA en un
// carro que no tiene ningún ítem de esa categoría)
function valoresPresentes(items, campo) {
  return [...new Set(items.map((it) => it[campo]).filter(Boolean))];
}

const CHIP_ESTADO = {
  OPERATIVO:      "chip chip--operativo",
  MANTENCION:     "chip chip--mantencion",
  FUERA_SERVICIO: "chip chip--fuera_servicio",
  BAJA:           "chip chip--baja",
};

const CHIP_RESULTADO = {
  OK:       "chip chip--operativo",
  FALLA:    "chip chip--fuera_servicio",
  FALTANTE: "chip chip--fuera_servicio",
};

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

function Hallazgos({ fallas }) {
  return fallas > 0
    ? <span className="badge-warning">{plural(fallas, "observación", "observaciones")}</span>
    : <span className="badge-neutral">Todo OK</span>;
}

// Va dentro de la revisión ya abierta y no en cada fila, para que se elimine viendo
// cuál es. Los lugares de un grupo no lo llevan: el grupo se elimina completo.
function BotonEliminar({ onEliminar }) {
  return <button type="button" className="btn-danger" onClick={onEliminar}>Eliminar revisión</button>;
}

// Una revisión registrada: al tocarla carga y muestra el resultado de cada ítem.
// Dentro de un grupo (enGrupo) la encabeza el lugar, y afuera la fecha.
// onEliminar viene solo si quien mira puede eliminarla (ver BotonEliminar).
function Revision({ carroId, revision: r, enGrupo, onEliminar }) {
  const { toast } = useDialog();
  const [abierta, setAbierta] = useState(false);
  const [detalle, setDetalle] = useState(null);

  async function alternar() {
    setAbierta(!abierta);
    if (abierta || detalle) return;
    try {
      setDetalle(await obtenerRevision(carroId, r.id));
    } catch {
      toast("No se pudo cargar el detalle de la revisión.");
      setAbierta(false);
    }
  }

  return (
    <div className={enGrupo ? "historial-lugar" : "card"}>
      <button type="button" className="historial-fila" aria-expanded={abierta} onClick={alternar}>
        <div>
          <div className="card-title">
            {enGrupo ? r.gaveta ?? "Todo el carro" : r.fecha}
            {!enGrupo && r.gaveta && <span className="chip chip--media" style={{ marginLeft: 8 }}>{r.gaveta}</span>}
          </div>
          <div className="card-muted">
            {enGrupo ? `${r.realizada_por}, ${r.fecha.slice(11, 16)}` : `Realizada por ${r.realizada_por}`} · {plural(r.total_items, "ítem revisado", "ítems revisados")}
          </div>
        </div>
        <Hallazgos fallas={r.fallas} />
      </button>

      {r.observacion_general && <div className="card-detail">Obs: {r.observacion_general}</div>}

      {abierta && onEliminar && <div className="historial-acciones"><BotonEliminar onEliminar={onEliminar} /></div>}

      {abierta && (
        <div className="stack" style={{ marginTop: 10, gap: 4 }}>
          {!detalle ? (
            <p className="muted">Cargando...</p>
          ) : (
            detalle.items.map((it) => (
              <div key={it.item_id} className="spread" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}>
                <div>
                  <span className="item-code">{it.codigo}</span>
                  <span className="item-desc">{it.descripcion}</span>
                  {it.observacion && <div className="card-detail">Obs: {it.observacion}</div>}
                </div>
                <span className={CHIP_RESULTADO[it.resultado] ?? "chip"}>{it.resultado}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

// Una revisión hecha entre varios, junta bajo su código
function RevisionGrupo({ carroId, grupo: g, onEliminar }) {
  const [abierta, setAbierta] = useState(false);
  return (
    <div className="card">
      <button type="button" className="historial-fila" aria-expanded={abierta} onClick={() => setAbierta(!abierta)}>
        <div>
          <div className="card-title">{g.fecha}<Patente codigo={g.codigo} /></div>
          <div className="card-muted">
            En grupo, {plural(g.participantes.length, "persona", "personas")} · {g.lugares_revisados} de {plural(g.total_lugares, "lugar", "lugares")} · {plural(g.total_items, "ítem revisado", "ítems revisados")}
          </div>
        </div>
        <Hallazgos fallas={g.fallas} />
      </button>
      {abierta && (
        <div style={{ marginTop: 10 }}>
          <div className="historial-acciones">
            <div className="card-detail">
              Iniciada por {g.iniciada_por}. Participaron: {g.participantes.join(", ")}.
            </div>
            {onEliminar && <BotonEliminar onEliminar={onEliminar} />}
          </div>
          {g.revisiones.map((r) => <Revision key={r.id} carroId={carroId} revision={r} enGrupo />)}
        </div>
      )}
    </div>
  );
}

export default function FichaCarro() {
  const { id } = useParams();
  const { esAdmin } = useAuth();
  const { toast, confirm } = useDialog();
  const [carro, setCarro] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [descargando, setDescargando] = useState(false);

  const [q, setQ] = useState("");
  const [filtroEstado, setFiltroEstado] = useState("");
  const [filtroCategoria, setFiltroCategoria] = useState("");
  const [filtroCriticidad, setFiltroCriticidad] = useState("");
  const [filtroGaveta, setFiltroGaveta] = useState("");

  const items = useMemo(() => carro?.items ?? [], [carro]);
  const estadosPresentes     = useMemo(() => valoresPresentes(items, "estado"), [items]);
  const categoriasPresentes  = useMemo(() => valoresPresentes(items, "categoria"), [items]);
  const criticidadesPresentes= useMemo(() => valoresPresentes(items, "criticidad"), [items]);
  const gavetasPresentes     = useMemo(() => valoresPresentes(items, "ubicacion_detalle").sort(), [items]);

  const hayFiltros = q.trim() || filtroEstado || filtroCategoria || filtroCriticidad || filtroGaveta;

  const itemsFiltrados = useMemo(() => {
    const texto = q.trim().toLowerCase();
    return items.filter((it) => {
      if (texto && !`${it.codigo} ${it.descripcion}`.toLowerCase().includes(texto)) return false;
      if (filtroEstado      && it.estado !== filtroEstado) return false;
      if (filtroCategoria   && it.categoria !== filtroCategoria) return false;
      if (filtroCriticidad  && it.criticidad !== filtroCriticidad) return false;
      if (filtroGaveta      && it.ubicacion_detalle !== filtroGaveta) return false;
      return true;
    });
  }, [items, q, filtroEstado, filtroCategoria, filtroCriticidad, filtroGaveta]);

  function limpiarFiltros() {
    setQ("");
    setFiltroEstado("");
    setFiltroCategoria("");
    setFiltroCriticidad("");
    setFiltroGaveta("");
  }

  useEffect(() => {
    setCargando(true);
    setError("");
    obtenerCarro(id)
      .then(setCarro)
      .catch(() => setError("No se pudo cargar la ficha del carro."))
      .finally(() => setCargando(false));
  }, [id]);

  async function eliminar(r) {
    const pregunta = r.codigo
      ? `¿Eliminar completa la revisión en grupo ${formatoCodigo(r.codigo)} (${plural(r.lugares_revisados, "lugar revisado", "lugares revisados")})?`
        + (r.en_curso ? " Sigue en curso: quienes la están haciendo tendrán que empezar otra." : "")
      : `¿Eliminar la revisión del ${r.fecha} (${r.gaveta ?? "todo el carro"}), hecha por ${r.realizada_por}?`;
    if (!await confirm(`${pregunta} Los ítems no se borran: mostrarán el resultado de la última revisión que quede. Esta acción no se puede deshacer.`)) return;
    try {
      await (r.codigo ? eliminarRevisionGrupo(id, r.codigo) : eliminarRevision(id, r.id));
      toast("Revisión eliminada", "success");
      // La ficha completa y no solo el historial: cambia la última revisión de cada ítem
      setCarro(await obtenerCarro(id));
    } catch (e) {
      toast(e.message);
    }
  }

  if (cargando) return <div className="container"><p className="muted">Cargando...</p></div>;
  if (error || !carro) return <div className="container"><Link to="/carros">← Volver</Link><p className="error">{error}</p></div>;

  return (
    <div className="container">
      <Link to="/carros" style={{ textDecoration: "none" }}>← Volver a Carros</Link>

      <div className="spread" style={{ margin: "12px 0" }}>
        <h2 style={{ margin: 0 }}>{carro.nombre}</h2>
        <button
          className="btn-light"
          disabled={descargando}
          onClick={async () => {
            try {
              setDescargando(true);
              await descargarQRRevision(carro.id, carro.nombre);
            } catch { toast("No se pudo descargar el QR de revisión."); }
            finally { setDescargando(false); }
          }}
        >
          {descargando ? "Generando..." : "QR de revisión"}
        </button>
      </div>

      {carro.responsable && <p className="muted">Responsable: {carro.responsable}</p>}

      <h3 style={{ marginTop: 22 }}>Ítems en este carro</h3>
      {items.length === 0 ? (
        <p className="muted">No hay ítems asignados a este carro.</p>
      ) : (
        <>
          <SearchBar value={q} onChange={setQ} placeholder="Busca por código o descripción..." />
          <div className="filtros" style={{ marginTop: 10 }}>
            <select
              className={`filtro-select${filtroEstado ? " filtro-activo" : ""}`}
              value={filtroEstado}
              onChange={(e) => setFiltroEstado(e.target.value)}
            >
              <option value="">Todos los estados</option>
              {estadosPresentes.map((e) => <option key={e} value={e}>{e.replace("_", " ")}</option>)}
            </select>

            {categoriasPresentes.length > 1 && (
              <select
                className={`filtro-select${filtroCategoria ? " filtro-activo" : ""}`}
                value={filtroCategoria}
                onChange={(e) => setFiltroCategoria(e.target.value)}
              >
                <option value="">Todas las categorías</option>
                {categoriasPresentes.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            )}

            <select
              className={`filtro-select${filtroCriticidad ? " filtro-activo" : ""}`}
              value={filtroCriticidad}
              onChange={(e) => setFiltroCriticidad(e.target.value)}
            >
              <option value="">Todas las criticidades</option>
              {criticidadesPresentes.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>

            {gavetasPresentes.length > 0 && (
              <select
                className={`filtro-select${filtroGaveta ? " filtro-activo" : ""}`}
                value={filtroGaveta}
                onChange={(e) => setFiltroGaveta(e.target.value)}
              >
                <option value="">Todas las gavetas</option>
                {gavetasPresentes.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            )}

            {hayFiltros && (
              <button className="btn-clear-filtros" onClick={limpiarFiltros}>
                Limpiar filtros
              </button>
            )}
          </div>

          <p className="muted" style={{ marginTop: 8 }}>
            {hayFiltros ? `${itemsFiltrados.length} de ${items.length} ítem(s)` : `${items.length} ítem(s)`}
          </p>

          {itemsFiltrados.length === 0 ? (
            <p className="muted">Ningún ítem coincide con la búsqueda o los filtros.</p>
          ) : (
            <div className="stack">
              {itemsFiltrados.map((it) => (
                <Link key={it.id} to={`/items/${it.id}`} style={{ textDecoration: "none" }}>
                  <div className="card clickable">
                    <div className="spread">
                      <div>
                        <span className="item-code">{it.codigo}</span>
                        <span className="item-desc">{it.descripcion}</span>
                      </div>
                      <div className="row" style={{ gap: 6 }}>
                        <span className={CHIP_ESTADO[it.estado] ?? "chip"}>{it.estado.replace("_", " ")}</span>
                      </div>
                    </div>
                    <div className="card-detail">
                      {it.ubicacion_detalle ? <b>{it.ubicacion_detalle}</b> : <span className="muted">Sin gaveta/compartimiento indicado</span>}
                      {(it.marca || it.modelo) ? ` · ${[it.marca, it.modelo].filter(Boolean).join(" / ")}` : ""}
                    </div>
                    {it.ultima_revision_resultado && it.ultima_revision_resultado !== "OK" && (
                      <div className="card-detail" style={{ color: "var(--c-fuera-servicio)" }}>
                        Última revisión ({it.ultima_revision_fecha.slice(0, 10)}): {it.ultima_revision_resultado}
                        {it.ultima_revision_observacion && ` — "${it.ultima_revision_observacion}"`}
                      </div>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </>
      )}

      <h3 style={{ marginTop: 22 }}>Historial de revisiones</h3>
      {carro.revisiones.length === 0 ? (
        <p className="muted">Este carro todavía no tiene revisiones registradas.</p>
      ) : (
        <div className="stack historial">
          {carro.revisiones.map((r) => {
            const onEliminar = esAdmin ? () => eliminar(r) : null;
            return r.codigo
              ? <RevisionGrupo key={r.codigo} carroId={id} grupo={r} onEliminar={onEliminar} />
              : <Revision key={r.id} carroId={id} revision={r} onEliminar={onEliminar} />;
          })}
        </div>
      )}
    </div>
  );
}
