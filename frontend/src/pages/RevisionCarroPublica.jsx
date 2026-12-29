import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { obtenerCarroPublico, enviarRevision } from "../api/carrosPublico";
import { useDialog } from "../context/DialogContext";
import DiagramaCarro from "../components/DiagramaCarro";
import DibujoCarro from "../components/DibujoCarro";
import { claveLugar, dibujoDe, LUGARES, ubicarEnDibujo } from "../utils/lugaresCarro";

const OPCIONES = [
  { valor: "OK",       label: "OK" },
  { valor: "FALLA",    label: "Falla" },
  { valor: "FALTANTE", label: "Faltante" },
];

// Qué se está revisando. undefined: todavía no elige. null: "todo el carro".
// string: un lugar puntual (gaveta, cajonera, cabina...).
const SIN_ELEGIR = undefined;
const TODO_EL_CARRO = null;

const contar = (n, singular, plural) => `${n} ${n === 1 ? singular : plural}`;

// Título de cada paso: al entrar vuelve arriba y recibe el foco, para que un
// lector de pantalla anuncie el cambio.
function TituloPaso({ children }) {
  const ref = useRef(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    ref.current.focus({ preventScroll: true });
  }, []);
  return <h1 ref={ref} tabIndex={-1} className="revision-titulo">{children}</h1>;
}

// ── Paso 1: elegir en el carro qué se va a revisar ──
function ElegirLugar({ carro, lugares, volviendoDe, onElegir }) {
  const dibujo = dibujoDe(carro.nombre);
  const { enDibujo, aparte } = dibujo
    ? ubicarEnDibujo(dibujo, lugares)
    : { enDibujo: new Map(), aparte: lugares };
  const conDibujo = enDibujo.size > 0;

  const cuentas = new Map(lugares.map((l) => [l, carro.items.filter((it) => it.ubicacion_detalle === l).length]));
  const avances = new Map(carro.avance.map((a) => [a.lugar, a]));
  const sinLugar = carro.items.filter((it) => !it.ubicacion_detalle).length;

  const resumen = (
    <div className="carro-resumen">
      <p className="carro-avance">
        <strong>{lugares.filter((l) => avances.has(l)).length} de {lugares.length}</strong> lugares revisados
      </p>
      {aparte.length > 0 && (
        <div className="carro-lista">
          {conDibujo && <p className="muted">Lugares que no están en el dibujo:</p>}
          {aparte.map((l) => {
            const avance = avances.get(l);
            return (
              <button key={l} type="button" className="btn-light carro-lista-lugar" onClick={() => onElegir(l)}>
                <span>{l}</span>
                <span className="muted">
                  {contar(cuentas.get(l), "ítem", "ítems")}
                  {avance && (avance.problemas > 0 ? `, ${avance.problemas} con problema` : ", revisado")}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <button type="button" className="btn-light" onClick={() => onElegir(TODO_EL_CARRO)}>
        Revisar todo el carro
      </button>
      <p className="muted">
        {contar(carro.items.length, "ítem", "ítems")} en una sola lista
        {sinLugar > 0 && `, ${sinLugar === 1 ? "incluido 1" : `incluidos ${sinLugar}`} sin lugar asignado`}.
      </p>
    </div>
  );

  return (
    <div className={`revision-contenido${conDibujo ? " revision-contenido--ancho" : ""}`}>
      <TituloPaso>{carro.nombre}</TituloPaso>
      <p className="revision-indicacion">
        {conDibujo ? "Toca en el carro el lugar que vas a revisar." : "Elige el lugar que vas a revisar."}
      </p>
      {conDibujo ? (
        <DiagramaCarro
          dibujo={dibujo}
          enDibujo={enDibujo}
          cuentas={cuentas}
          avances={avances}
          volviendoDe={volviendoDe}
          onElegir={onElegir}
        >
          {resumen}
        </DiagramaCarro>
      ) : resumen}
    </div>
  );
}

// Miniatura del carro con el lugar elegido abierto
function DondeEsta({ carro, lugar }) {
  const dibujo = dibujoDe(carro.nombre);
  const clave = claveLugar(lugar);
  const vista = dibujo?.vistas.find((v) => v.zonas.some((z) => z.lugar === clave));
  if (!vista) return null;
  const [x, y, ancho, alto] = vista.zonas.find((z) => z.lugar === clave).ver;
  return (
    <div className="revision-mapa" style={{ aspectRatio: `${vista.ancho} / ${vista.alto}` }}>
      <DibujoCarro dibujo={dibujo} vista={vista} abierto={clave} />
      <span
        style={{
          left: `${(x / vista.ancho) * 100}%`,
          top: `${(y / vista.alto) * 100}%`,
          width: `${(ancho / vista.ancho) * 100}%`,
          height: `${(alto / vista.alto) * 100}%`,
        }}
      />
    </div>
  );
}

// Agrupa los ítems por subcategoría (ya vienen ordenados así desde el backend)
// para que, p.ej., todo lo de la "Mochila de trauma B-10" quede junto. Al revisar
// el carro completo se separa además por lugar.
function agrupar(items, separarPorLugar) {
  const grupos = [];
  for (const it of items) {
    const lugar = separarPorLugar ? it.ubicacion_detalle ?? "Sin lugar asignado" : null;
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.lugar === lugar && ultimo.subcategoria === it.subcategoria) ultimo.items.push(it);
    else grupos.push({ lugar, subcategoria: it.subcategoria, items: [it] });
  }
  return grupos;
}

// ── Paso 2: marcar los ítems del lugar elegido ──
function ListaRevision({ carro, lugar, puedeVolver, onVolver, nombre, onNombre, resultados, onResultado, onGuardar }) {
  const [observacion, setObservacion] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [faltaNombre, setFaltaNombre] = useState(false);
  const [error, setError] = useState("");
  const campoNombre = useRef(null);

  const todoElCarro = lugar === TODO_EL_CARRO;
  const items = todoElCarro ? carro.items : carro.items.filter((it) => it.ubicacion_detalle === lugar);
  const grupos = agrupar(items, todoElCarro && items.some((it) => it.ubicacion_detalle));
  const problemas = items.filter((it) => (resultados[it.id]?.resultado ?? "OK") !== "OK").length;
  const avance = todoElCarro ? null : carro.avance.find((a) => a.lugar === lugar);
  const posicion = todoElCarro ? null : LUGARES[claveLugar(lugar)]?.posicion;

  async function guardar() {
    if (!nombre.trim()) {
      setFaltaNombre(true);
      campoNombre.current.focus();
      return;
    }
    try {
      setEnviando(true);
      setError("");
      await onGuardar({
        realizada_por: nombre.trim(),
        observacion_general: observacion.trim() || null,
        gaveta: lugar,
        items: items.map((it) => {
          const { resultado = "OK", observacion: obs = "" } = resultados[it.id] ?? {};
          // Si se anotó algo y después se volvió a OK, la observación ya no corre
          return { item_id: it.id, resultado, observacion: resultado === "OK" ? null : obs.trim() || null };
        }),
      });
    } catch (e) {
      setError(e.message || "No se pudo guardar la revisión. Intenta de nuevo.");
      setEnviando(false);
    }
  }

  return (
    <div className="revision-contenido">
      {puedeVolver && (
        <button type="button" className="revision-volver" onClick={onVolver}>← Volver al carro</button>
      )}

      <div className="revision-cabecera">
        <div>
          <TituloPaso>{todoElCarro ? carro.nombre : lugar}</TituloPaso>
          <p className="revision-indicacion">
            {todoElCarro ? "Todo el carro" : [carro.nombre, posicion].filter(Boolean).join(". ")}
          </p>
        </div>
        {!todoElCarro && <DondeEsta carro={carro} lugar={lugar} />}
      </div>

      {avance && (
        <p className="revision-previa">
          Este lugar ya se revisó a las {avance.fecha.slice(11, 16)}
          {avance.problemas > 0 && ` y ${contar(avance.problemas, "ítem quedó", "ítems quedaron")} con problema`}.
          Puedes revisarlo otra vez.
        </p>
      )}

      <label className="label">
        Tu nombre
        <input
          ref={campoNombre}
          className="input"
          value={nombre}
          autoComplete="name"
          aria-invalid={faltaNombre}
          onChange={(e) => { onNombre(e.target.value); setFaltaNombre(false); }}
          placeholder="Ej: Juan Pérez"
        />
      </label>
      {faltaNombre && <p className="error" role="alert">Escribe tu nombre para guardar la revisión.</p>}

      <p className="muted" style={{ marginTop: 16 }}>
        Todos los ítems parten en OK: marca solo los que tengan una falla o falten.
      </p>

      {grupos.map((grupo) => {
        const titulo = [grupo.lugar, grupo.subcategoria ?? (grupos.length > 1 ? "Otros ítems" : null)].filter(Boolean).join(": ");
        return (
          <section key={grupo.items[0].id}>
            {titulo && <h2 className="revision-grupo">{titulo} <span>{grupo.items.length}</span></h2>}
            {grupo.items.map((it) => {
              const { resultado = "OK", observacion: obs = "" } = resultados[it.id] ?? {};
              return (
                <div key={it.id} className={`revision-item${resultado !== "OK" ? " revision-item--problema" : ""}`}>
                  <div>
                    <div className="revision-item-nombre">{it.descripcion}</div>
                    <div className="card-muted">{it.codigo}</div>
                  </div>
                  <div className="revision-opciones" role="group" aria-label={`Estado de ${it.descripcion}`}>
                    {OPCIONES.map((op) => (
                      <button
                        key={op.valor}
                        type="button"
                        aria-pressed={resultado === op.valor}
                        className={`revision-opcion${op.valor !== "OK" ? " revision-opcion--problema" : ""}`}
                        onClick={() => onResultado(it.id, { resultado: op.valor })}
                      >
                        {op.label}
                      </button>
                    ))}
                  </div>
                  {resultado !== "OK" && (
                    <input
                      className="input"
                      aria-label={`Observación de ${it.descripcion}`}
                      placeholder="Observación (ej: falta cinta adhesiva)"
                      value={obs}
                      onChange={(e) => onResultado(it.id, { observacion: e.target.value })}
                    />
                  )}
                </div>
              );
            })}
          </section>
        );
      })}

      <label className="label" style={{ marginTop: 20 }}>
        Observación general (opcional)
        <input className="input" value={observacion} onChange={(e) => setObservacion(e.target.value)} />
      </label>

      <div className="revision-barra">
        <div>
          <div>{contar(items.length, "ítem", "ítems")}</div>
          <div className={problemas > 0 ? "badge-warning" : "muted"}>
            {problemas > 0 ? `${problemas} con problema` : "Todo OK"}
          </div>
        </div>
        <button type="button" className="btn-primary" disabled={enviando} onClick={guardar}>
          {enviando ? "Guardando..." : "Guardar revisión"}
        </button>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </div>
  );
}

export default function RevisionCarroPublica() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useDialog();

  const [carro, setCarro] = useState(null);
  const [error, setError] = useState("");
  const [nombre, setNombre] = useState("");
  const [resultados, setResultados] = useState({}); // item_id -> { resultado, observacion }; sin entrada = OK
  const [volviendoDe, setVolviendoDe] = useState(null);
  const [enviada, setEnviada] = useState(false);

  useEffect(() => {
    obtenerCarroPublico(id)
      .then(setCarro)
      .catch(() => setError("No se encontró este carro, o el enlace ya no es válido."));
  }, [id]);

  // Lugares en uso en este carro, en el orden en que vienen. Si ningún ítem tiene
  // lugar asignado, no tiene sentido ofrecer el paso de elegir.
  const lugares = [...new Set((carro?.items ?? []).map((it) => it.ubicacion_detalle).filter(Boolean))];
  const hayQueElegir = lugares.length > 0;

  // Lo elegido va en la dirección (?lugar=Gaveta 1, o ?todo=si): así el botón
  // "atrás" del teléfono vuelve al carro en vez de salirse de la revisión.
  let elegido = SIN_ELEGIR;
  if (!hayQueElegir || params.has("todo")) elegido = TODO_EL_CARRO;
  else if (lugares.includes(params.get("lugar"))) elegido = params.get("lugar");

  function elegir(lugar) {
    setVolviendoDe(lugar);
    setParams(lugar === TODO_EL_CARRO ? { todo: "si" } : { lugar });
  }

  // "default" es la primera página de la visita: se abrió la dirección directa y
  // no hay un paso anterior al que retroceder
  function volver() {
    if (location.key === "default") setParams({}, { replace: true });
    else navigate(-1);
  }

  async function guardar(revision) {
    const { avance } = await enviarRevision(id, revision);
    setCarro((c) => ({ ...c, avance }));
    if (!hayQueElegir) {
      setEnviada(true);
      return;
    }
    toast(`Revisión guardada: ${revision.gaveta ?? "todo el carro"}.`, "success");
    volver();
  }

  function marcar(itemId, cambio) {
    setResultados((r) => ({ ...r, [itemId]: { ...r[itemId], ...cambio } }));
  }

  let contenido;
  if (error) {
    contenido = <div className="revision-contenido"><p className="error">{error}</p></div>;
  } else if (!carro) {
    contenido = <div className="revision-contenido"><p className="muted">Cargando...</p></div>;
  } else if (carro.items.length === 0) {
    contenido = (
      <div className="revision-contenido">
        <TituloPaso>{carro.nombre}</TituloPaso>
        <p className="muted">Este carro no tiene ítems asignados actualmente.</p>
      </div>
    );
  } else if (enviada) {
    contenido = (
      <div className="revision-contenido">
        <TituloPaso>Revisión guardada</TituloPaso>
        <p className="revision-indicacion">Gracias, {nombre}. Tu revisión de {carro.nombre} quedó registrada.</p>
      </div>
    );
  } else if (elegido === SIN_ELEGIR) {
    contenido = <ElegirLugar carro={carro} lugares={lugares} volviendoDe={volviendoDe} onElegir={elegir} />;
  } else {
    contenido = (
      <ListaRevision
        key={elegido ?? "todo"}
        carro={carro}
        lugar={elegido}
        puedeVolver={hayQueElegir}
        onVolver={volver}
        nombre={nombre}
        onNombre={setNombre}
        resultados={resultados}
        onResultado={marcar}
        onGuardar={guardar}
      />
    );
  }

  return (
    <div className="revision-publica">
      <header className="revision-publica-header">
        <span className="app-header-badge">CBT10</span>
        <span className="app-header-title">Revisión de carro</span>
      </header>
      {contenido}
    </div>
  );
}
