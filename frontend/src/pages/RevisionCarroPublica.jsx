import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { enviarRevision, obtenerCarroPublico, obtenerGrupo } from "../api/carrosPublico";
import { useDialog } from "../context/DialogContext";
import DiagramaCarro from "../components/DiagramaCarro";
import DibujoCarro from "../components/DibujoCarro";
import Identificarse from "../components/Identificarse";
import InicioRevision from "../components/InicioRevision";
import { CodigoListo, EstadoGrupo, Patente } from "../components/RevisionEnGrupo";
import TituloPaso from "../components/TituloPaso";
import { claveLugar, dibujoDe, LUGARES, ubicarEnDibujo } from "../utils/lugaresCarro";
import { guardarParticipacion, guardarRevisor, leerParticipacion, leerRevisor } from "../utils/participacion";

const OPCIONES = [
  { valor: "OK",       label: "OK" },
  { valor: "FALLA",    label: "Falla" },
  { valor: "FALTANTE", label: "Faltante" },
];

// Qué se está revisando. undefined: todavía no elige. null: "todo el carro".
// string: un lugar puntual (gaveta, cajonera, cabina...).
const SIN_ELEGIR = undefined;
const TODO_EL_CARRO = null;

// Los ítems sin gaveta/compartimiento se revisan como un lugar más. El servidor usa
// este mismo texto (SIN_LUGAR en backend/lib/revisionCarro.js).
const SIN_LUGAR = "Sin lugar asignado";
const lugarDe = (item) => item.ubicacion_detalle ?? SIN_LUGAR;

// Cada cuánto se pregunta cómo va el grupo mientras se mira el carro
const MS_ACTUALIZAR_GRUPO = 10000;

const contar = (n, singular, plural) => `${n} ${n === 1 ? singular : plural}`;

// ── Elegir en el carro qué se va a revisar ──
//   avance: lugares ya revisados. En grupo, los de ese grupo.
function ElegirLugar({ carro, lugares, avance, grupo, nombre, volviendoDe, onElegir, onVolver }) {
  const dibujo = dibujoDe(carro.nombre);
  const { enDibujo, aparte } = dibujo
    ? ubicarEnDibujo(dibujo, lugares)
    : { enDibujo: new Map(), aparte: lugares };
  const conDibujo = enDibujo.size > 0;

  const cuentas = new Map(lugares.map((l) => [l, carro.items.filter((it) => lugarDe(it) === l).length]));
  const avances = new Map(avance.map((a) => [a.lugar, a]));
  const revisados = lugares.filter((l) => avances.has(l)).length;
  const completa = Boolean(grupo) && revisados === lugares.length;

  const resumen = (
    <div className="carro-resumen">
      <p className="carro-avance">
        <strong>{revisados} de {lugares.length}</strong> lugares revisados
      </p>
      {aparte.length > 0 && (
        <div className="carro-lista">
          {conDibujo && <p className="muted">Lugares que no están en el dibujo:</p>}
          {aparte.map((l) => {
            const hecho = avances.get(l);
            return (
              <button key={l} type="button" className="btn-light carro-lista-lugar" onClick={() => onElegir(l)}>
                <span>{l}</span>
                <span className="muted">
                  {contar(cuentas.get(l), "ítem", "ítems")}
                  {hecho && (hecho.problemas > 0 ? `, ${hecho.problemas} con problema` : ", revisado")}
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
        {contar(carro.items.length, "ítem", "ítems")} en una sola lista.
      </p>
    </div>
  );

  return (
    <div className={`revision-contenido${conDibujo ? " revision-contenido--ancho" : ""}`}>
      <button type="button" className="revision-volver" onClick={onVolver}>← Volver al inicio</button>
      <div className="carro-titulo">
        <TituloPaso>{carro.nombre}</TituloPaso>
        {grupo && <Patente codigo={grupo.codigo} />}
      </div>
      {grupo && <EstadoGrupo grupo={grupo} nombre={nombre} completa={completa} />}
      {!completa && (
        <p className="revision-indicacion">
          {conDibujo ? "Toca en el carro el lugar que vas a revisar." : "Elige el lugar que vas a revisar."}
        </p>
      )}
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
    const lugar = separarPorLugar ? lugarDe(it) : null;
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.lugar === lugar && ultimo.subcategoria === it.subcategoria) ultimo.items.push(it);
    else grupos.push({ lugar, subcategoria: it.subcategoria, items: [it] });
  }
  return grupos;
}

// Quién revisó antes el lugar y qué encontró. Solo en grupo se sabe quién fue.
function YaRevisado({ avance, nombre }) {
  const { realizada_por: quien, problemas } = avance;
  const inicio = !quien ? "Este lugar ya se revisó" : quien === nombre ? "Ya revisaste este lugar" : `${quien} ya revisó este lugar`;
  return (
    <p className="revision-previa">
      {inicio} a las {avance.fecha.slice(11, 16)}
      {problemas > 0 && ` y ${contar(problemas, "ítem quedó", "ítems quedaron")} con problema`}.
      Puedes revisarlo otra vez.
    </p>
  );
}

// ── Marcar los ítems del lugar elegido ──
//   nombre: quién revisa, ya identificado antes de empezar
function ListaRevision({ carro, lugar, avance, volverA, onVolver, nombre, resultados, onResultado, onGuardar }) {
  const [observacion, setObservacion] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");

  const todoElCarro = lugar === TODO_EL_CARRO;
  const items = todoElCarro ? carro.items : carro.items.filter((it) => lugarDe(it) === lugar);
  const grupos = agrupar(items, todoElCarro && items.some((it) => it.ubicacion_detalle));
  const problemas = items.filter((it) => (resultados[it.id]?.resultado ?? "OK") !== "OK").length;
  const previo = todoElCarro ? null : avance.find((a) => a.lugar === lugar);
  const posicion = todoElCarro ? null : LUGARES[claveLugar(lugar)]?.posicion;

  async function guardar() {
    try {
      setEnviando(true);
      setError("");
      await onGuardar({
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
      <button type="button" className="revision-volver" onClick={onVolver}>← Volver al {volverA}</button>

      <div className="revision-cabecera">
        <div>
          <TituloPaso>{todoElCarro ? carro.nombre : lugar}</TituloPaso>
          <p className="revision-indicacion">
            {todoElCarro ? "Todo el carro" : [carro.nombre, posicion].filter(Boolean).join(". ")}
          </p>
        </div>
        {!todoElCarro && <DondeEsta carro={carro} lugar={lugar} />}
      </div>

      {previo && <YaRevisado avance={previo} nombre={nombre} />}

      <p>Revisas como <strong>{nombre}</strong>.</p>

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
  const [aviso, setAviso] = useState("");
  const [resultados, setResultados] = useState({}); // item_id -> { resultado, observacion }; sin entrada = OK
  const [volviendoDe, setVolviendoDe] = useState(null);
  const [enviada, setEnviada] = useState(false);

  // Quién hace la revisión individual. Se identifica una sola vez, antes de empezar.
  const [revisor, setRevisor] = useState(() => leerRevisor(id));

  // El grupo en que está este teléfono ({ clave, nombre, codigo }) y cómo va, según el servidor
  const [participacion, setParticipacion] = useState(() => leerParticipacion(id));
  const [grupo, setGrupo] = useState(null);
  const [recienIniciado, setRecienIniciado] = useState(false);

  useEffect(() => {
    obtenerCarroPublico(id)
      .then(setCarro)
      .catch((e) => setError(e.status ? "No se encontró este carro, o el enlace ya no es válido." : e.message));
  }, [id]);

  // Lugares en uso en este carro, en el orden en que vienen. Si ningún ítem tiene
  // lugar asignado, no tiene sentido ofrecer el paso de elegir.
  const lugares = [...new Set((carro?.items ?? []).map(lugarDe))];
  const hayQueElegir = lugares.some((l) => l !== SIN_LUGAR);

  // Cada paso va en la dirección, para que el botón "atrás" del teléfono vuelva al
  // anterior en vez de salirse de la revisión:
  //   ?modo=iniciar | unirse      identificarse para un grupo
  //   ?modo=individual | grupo    el carro; con &lugar=Gaveta 1 o &todo=si, su lista.
  //                               En individual, antes hay que identificarse.
  const modo = params.get("modo");
  const enGrupo = modo === "grupo" && participacion !== null;
  const revisando = enGrupo || (modo === "individual" && revisor !== null);
  let elegido = SIN_ELEGIR;
  if (!hayQueElegir || params.has("todo")) elegido = TODO_EL_CARRO;
  else if (lugares.includes(params.get("lugar"))) elegido = params.get("lugar");

  // Cómo va el grupo: lo mueven todos, así que se vuelve a preguntar mientras se mira
  // el carro. En el inicio también, para no ofrecer seguir en uno que ya se cerró. En
  // una lista no hace falta, salvo que la página se haya recargado ahí y aún no se sepa.
  const clave = participacion?.clave;
  const enLista = revisando && elegido !== SIN_ELEGIR;
  const atento = Boolean(clave) && (!enLista || grupo === null);
  useEffect(() => {
    if (!atento) return;
    let vigente = true;
    const actualizar = () => {
      if (document.hidden) return;
      obtenerGrupo(id, clave)
        .then((g) => { if (vigente) setGrupo(g); })
        .catch((e) => {
          // 403 y 409: el servidor ya no lo reconoce, o el grupo se cerró. Lo demás
          // (un corte de red) se arregla solo en el próximo intento.
          if (!vigente || ![403, 409].includes(e.status)) return;
          guardarParticipacion(id, null);
          setParticipacion(null);
          setGrupo(null);
          if (modo === "grupo") {
            setAviso(e.message);
            setParams({}, { replace: true });
          }
        });
    };
    actualizar();
    const reloj = setInterval(actualizar, MS_ACTUALIZAR_GRUPO);
    document.addEventListener("visibilitychange", actualizar);
    return () => {
      vigente = false;
      clearInterval(reloj);
      document.removeEventListener("visibilitychange", actualizar);
    };
  }, [id, clave, atento, modo, setParams]);

  // "default" es la primera página de la visita: se abrió la dirección directa y no
  // hay un paso anterior al que retroceder
  function volver(destino) {
    if (location.key === "default") setParams(destino, { replace: true });
    else navigate(-1);
  }

  function elegirModo(nuevo) {
    setAviso("");
    setVolviendoDe(null);
    if (nuevo === "individual") {
      ponerRevisor(null); // cada revisión que empieza pregunta quién es
      // Al día con lo que otros revisaron desde que se abrió la página
      obtenerCarroPublico(id).then(setCarro).catch(() => {});
    }
    setParams({ modo: nuevo });
  }

  function ponerRevisor(nuevo) {
    guardarRevisor(id, nuevo);
    setRevisor(nuevo);
  }

  function entrarAlGrupo({ clave: suClave, nombre: suNombre, ...estado }) {
    const nueva = { clave: suClave, nombre: suNombre, codigo: estado.codigo };
    guardarParticipacion(id, nueva);
    setParticipacion(nueva);
    setGrupo(estado);
    setRecienIniciado(modo === "iniciar");
    setParams({ modo: "grupo" }, { replace: true });
  }

  function elegirLugar(lugar) {
    setVolviendoDe(lugar);
    setParams(lugar === TODO_EL_CARRO ? { modo, todo: "si" } : { modo, lugar });
  }

  async function guardar(revision) {
    if (enGrupo) {
      const { avance } = await enviarRevision(id, revision, clave);
      setGrupo((g) => ({ ...g, avance }));
    } else {
      const { bombero_id, numero_registro } = revisor;
      const { avance } = await enviarRevision(id, { ...revision, bombero_id, numero_registro });
      setCarro((c) => ({ ...c, avance }));
    }
    if (!hayQueElegir) {
      setEnviada(true);
      return;
    }
    toast(`Revisión guardada: ${revision.gaveta ?? "todo el carro"}.`, "success");
    volver({ modo });
  }

  function marcar(itemId, cambio) {
    setResultados((r) => ({ ...r, [itemId]: { ...r[itemId], ...cambio } }));
  }

  const nombre = enGrupo ? participacion.nombre : revisor?.nombre;
  const avance = enGrupo ? grupo?.avance : carro?.avance;

  let contenido;
  if (error) {
    contenido = <div className="revision-contenido"><p className="error">{error}</p></div>;
  } else if (!carro || (enGrupo && !grupo)) {
    contenido = <div className="revision-contenido"><p className="muted">Cargando...</p></div>;
  } else if (carro.items.length === 0) {
    contenido = (
      <div className="revision-contenido">
        <TituloPaso>{carro.nombre}</TituloPaso>
        <p className="muted">Este carro no tiene ítems asignados actualmente.</p>
      </div>
    );
  } else if (modo === "iniciar" || modo === "unirse" || (modo === "individual" && !revisor)) {
    contenido = (
      <Identificarse
        key={modo}
        carro={carro}
        para={modo}
        onListo={modo === "individual" ? ponerRevisor : entrarAlGrupo}
        onVolver={() => volver({})}
      />
    );
  } else if (!revisando) {
    contenido = <InicioRevision carro={carro} participacion={participacion} aviso={aviso} onElegir={elegirModo} />;
  } else if (enviada) {
    contenido = (
      <div className="revision-contenido">
        <TituloPaso>Revisión guardada</TituloPaso>
        <p className="revision-indicacion">Gracias, {nombre}. Tu revisión de {carro.nombre} quedó registrada.</p>
      </div>
    );
  } else if (enGrupo && recienIniciado) {
    contenido = <CodigoListo codigo={grupo.codigo} onSeguir={() => setRecienIniciado(false)} />;
  } else if (elegido === SIN_ELEGIR) {
    contenido = (
      <ElegirLugar
        carro={carro}
        lugares={lugares}
        avance={avance}
        grupo={enGrupo ? grupo : null}
        nombre={nombre}
        volviendoDe={volviendoDe}
        onElegir={elegirLugar}
        onVolver={() => volver({})}
      />
    );
  } else {
    contenido = (
      <ListaRevision
        key={elegido ?? "todo"}
        carro={carro}
        lugar={elegido}
        avance={avance}
        volverA={hayQueElegir ? "carro" : "inicio"}
        onVolver={() => volver(hayQueElegir ? { modo } : {})}
        nombre={nombre}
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
