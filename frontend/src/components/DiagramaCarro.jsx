import { useEffect, useRef, useState } from "react";
import DibujoCarro from "./DibujoCarro";
import { claveLugar, LUGARES } from "../utils/lugaresCarro";

// Lo que se espera antes de pasar a la lista, según el tipo de lugar: lo que tarda
// en abrirse, o en verse bien el chorro (ver .persiana y .chorro en styles.css)
const MS_ABRIR = { persiana: 380, tapa: 380, puertas: 380, chorro: 900 };

const sinAnimaciones = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const porcentaje = (parte, total) => `${(parte / total) * 100}%`;

// Área que responde al dedo (tocar) con el marco puesto sobre lo dibujado (ver)
function Zona({ zona, vista, gaveta, items, avance, abierta, onTocar }) {
  const [tx, ty, tAncho, tAlto] = zona.tocar;
  const [vx, vy, vAncho, vAlto] = zona.ver;
  const [px, py] = zona.placa ?? [vx + vAncho / 2, vy + vAlto / 2];
  const { rotulo, posicion } = LUGARES[zona.lugar];
  const estado = !avance ? "pendiente" : avance.problemas > 0 ? "problemas" : "revisado";

  const descripcion = [
    gaveta,
    posicion,
    `${items} ${items === 1 ? "ítem" : "ítems"}`,
    estado === "revisado" && "ya revisado",
    estado === "problemas" && `revisado, ${avance.problemas} con problema`,
  ].filter(Boolean).join(". ");

  return (
    <button
      type="button"
      className={`zona zona--${estado}${abierta ? " zona--abierta" : ""}`}
      aria-label={descripcion}
      onClick={onTocar}
      style={{
        left: porcentaje(tx, vista.ancho),
        top: porcentaje(ty, vista.alto),
        width: porcentaje(tAncho, vista.ancho),
        height: porcentaje(tAlto, vista.alto),
      }}
    >
      <span
        className="zona-marco"
        style={{
          left: porcentaje(vx - tx, tAncho),
          top: porcentaje(vy - ty, tAlto),
          width: porcentaje(vAncho, tAncho),
          height: porcentaje(vAlto, tAlto),
        }}
      />
      <span className="placa" style={{ left: porcentaje(px - tx, tAncho), top: porcentaje(py - ty, tAlto) }}>
        {estado === "revisado" && (
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5 5 9.5 10 3" /></svg>
        )}
        {rotulo}
        {estado === "problemas" && <span className="placa-cuenta">{avance.problemas}</span>}
      </span>
    </button>
  );
}

// El carro como menú de la revisión: cada gaveta, cajonera, la cabina y el techo
// se eligen tocándolos en el dibujo. Un lugar sin ítems se dibuja, pero no se toca.
//   enDibujo: Map clave de lugar -> texto de la gaveta (ver ubicarEnDibujo)
//   cuentas:  Map texto de la gaveta -> cantidad de ítems
//   avances:  Map texto de la gaveta -> { problemas } si ya se revisó
//   volviendoDe: gaveta que se acaba de revisar, para mostrar cómo se cierra
export default function DiagramaCarro({ dibujo, enDibujo, cuentas, avances, volviendoDe, onElegir, children }) {
  const [abierto, setAbierto] = useState(volviendoDe ? claveLugar(volviendoDe) : null);
  const espera = useRef(null);

  useEffect(() => {
    const cierre = setTimeout(() => setAbierto(null), 120);
    return () => {
      clearTimeout(cierre);
      clearTimeout(espera.current);
    };
  }, []);

  function tocar({ lugar, tipo }) {
    if (lugar === abierto) return; // ya se está abriendo: un doble toque no reinicia la espera
    clearTimeout(espera.current);
    setAbierto(lugar);
    const ms = sinAnimaciones() ? 0 : MS_ABRIR[tipo] ?? 0;
    espera.current = setTimeout(() => onElegir(enDibujo.get(lugar)), ms);
  }

  // Las vistas se reparten el ancho según los centímetros que muestra cada una,
  // para que el carro quede a la misma escala en todas
  const [lateral, , trasera] = dibujo.vistas;
  const columnas = {
    "--lateral": `${lateral.ancho}fr`,
    "--trasera": `${trasera.ancho}fr`,
    "--resto": `${lateral.ancho - trasera.ancho}fr`,
  };

  return (
    <div className="carro-vistas" style={columnas}>
      {dibujo.vistas.map((vista) => (
        <figure key={vista.id} className={`carro-vista carro-vista--${vista.id}`}>
          <figcaption>{vista.titulo}</figcaption>
          <div className="carro-lienzo" style={{ aspectRatio: `${vista.ancho} / ${vista.alto}` }}>
            <DibujoCarro dibujo={dibujo} vista={vista} abierto={abierto} />
            {vista.zonas.filter((z) => enDibujo.has(z.lugar)).map((z) => {
              const gaveta = enDibujo.get(z.lugar);
              return (
                <Zona
                  key={z.lugar}
                  zona={z}
                  vista={vista}
                  gaveta={gaveta}
                  items={cuentas.get(gaveta)}
                  avance={avances.get(gaveta)}
                  abierta={Boolean(z.tipo) && abierto === z.lugar}
                  onTocar={() => tocar(z)}
                />
              );
            })}
          </div>
        </figure>
      ))}
      {children}
    </div>
  );
}
