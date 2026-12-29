import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { listarCarros, descargarQRRevision } from "../api/carros";
import { useDialog } from "../context/DialogContext";
import { formatoCodigo } from "../utils/participacion";

// La última revisión de un carro en una línea. Hecha en grupo, se resume completa.
function UltimaRevision({ revision: { fecha, gaveta, realizada_por, fallas, grupo } }) {
  const n = grupo ? grupo.fallas : fallas;
  return (
    <>
      {grupo
        ? `Última revisión en grupo (${formatoCodigo(grupo.codigo)}): ${grupo.fecha}, iniciada por ${grupo.iniciada_por}, ${grupo.lugares_revisados} de ${grupo.total_lugares} lugares`
        : `Última revisión${gaveta ? ` (gaveta: ${gaveta})` : ""}: ${fecha} por ${realizada_por}`}
      {n > 0 && (
        <span className="badge-warning" style={{ marginLeft: 8 }}>
          {n} {n !== 1 ? "observaciones" : "observación"}
        </span>
      )}
    </>
  );
}

export default function Carros() {
  const { toast } = useDialog();
  const [carros, setCarros] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    listarCarros()
      .then(setCarros)
      .catch(() => setError("No se pudieron cargar los carros."))
      .finally(() => setCargando(false));
  }, []);

  if (cargando) return <div className="container"><p className="muted">Cargando...</p></div>;
  if (error) return <div className="container"><p className="error">{error}</p></div>;

  return (
    <div className="container">
      <h2 style={{ marginTop: 0 }}>Carros</h2>
      <p className="muted" style={{ marginBottom: 20 }}>
        Ítems asignados a los carros de bomberos, con su ubicación exacta (gaveta o
        compartimiento) y el historial de revisiones físicas.
      </p>

      {carros.length === 0 ? (
        <p className="muted">No hay ubicaciones de tipo CARRO registradas todavía.</p>
      ) : (
        <div className="stack">
          {carros.map((c) => (
            <div key={c.id} className="card">
              <div className="spread">
                <div>
                  <Link to={`/carros/${c.id}`} className="bombero-link">{c.nombre}</Link>
                  <div className="card-muted">
                    {c.total_items} ítem{c.total_items !== 1 ? "s" : ""}
                    {c.items_no_operativos > 0 && (
                      <span className="badge-danger" style={{ marginLeft: 8 }}>
                        {c.items_no_operativos} no operativo{c.items_no_operativos !== 1 ? "s" : ""}
                      </span>
                    )}
                  </div>
                  <div className="card-detail">
                    {c.ultima_revision ? (
                      <UltimaRevision revision={c.ultima_revision} />
                    ) : (
                      <span className="badge-neutral">Sin revisiones registradas</span>
                    )}
                  </div>
                </div>
                <div className="row">
                  <Link to={`/carros/${c.id}`} className="btn-light">Ver ficha</Link>
                  <button
                    className="btn-light"
                    onClick={async () => {
                      try { await descargarQRRevision(c.id, c.nombre); }
                      catch { toast("No se pudo descargar el QR de revisión."); }
                    }}
                  >
                    QR de revisión
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
