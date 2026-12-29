import { formatoCodigo } from "../utils/participacion";
import TituloPaso from "./TituloPaso";

// El código, como la patente de un carro
export function Patente({ codigo, grande }) {
  return <span className={`patente${grande ? " patente--grande" : ""}`}>{formatoCodigo(codigo)}</span>;
}

// Recién iniciado el grupo: el código en grande, para mostrarlo o dictarlo
export function CodigoListo({ codigo, onSeguir }) {
  return (
    <div className="revision-contenido">
      <TituloPaso>Este es el código</TituloPaso>
      <p className="revision-indicacion">Dáselo a quienes van a revisar contigo.</p>
      <Patente codigo={codigo} grande />
      <p>Para unirse, cada persona:</p>
      <ol className="grupo-pasos">
        <li>Escanea el QR de este carro.</li>
        <li>Elige <strong>Unirme a una revisión</strong>.</li>
        <li>Escribe su N° de registro y este código.</li>
      </ol>
      <p className="muted">Lo seguirás viendo mientras revisas. Sirve por 12 horas.</p>
      <button type="button" className="btn-primary grupo-seguir" onClick={onSeguir}>Ir al carro</button>
    </div>
  );
}

// Bajo el nombre del carro mientras se revisa en grupo: quiénes están y, cuando ya
// no queda ningún lugar, el cierre
export function EstadoGrupo({ grupo, nombre, completa }) {
  const n = grupo.participantes.length;
  const problemas = grupo.avance.reduce((suma, a) => suma + a.problemas, 0);
  return (
    <>
      <details className="grupo-equipo">
        <summary>Revisión en grupo, {n} {n === 1 ? "persona" : "personas"}</summary>
        <ul>
          {grupo.participantes.map((p) => <li key={p}>{p}{p === nombre && " (tú)"}</li>)}
        </ul>
      </details>
      <div role="status">
        {completa && (
          <p className="revision-previa">
            <strong>Revisión completa.</strong> Quedó guardada con este código,{" "}
            {problemas === 0 ? "sin problemas" : `con ${problemas} ${problemas === 1 ? "ítem" : "ítems"} con problema`}.
          </p>
        )}
      </div>
    </>
  );
}
