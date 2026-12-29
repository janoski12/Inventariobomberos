import DibujoCarro from "./DibujoCarro";
import TituloPaso from "./TituloPaso";
import { dibujoDe } from "../utils/lugaresCarro";
import { formatoCodigo } from "../utils/participacion";

function Opcion({ titulo, destacada, onClick, children }) {
  return (
    <button type="button" className={`inicio-opcion${destacada ? " inicio-opcion--destacada" : ""}`} onClick={onClick}>
      <strong>{titulo}</strong>
      <span>{children}</span>
    </button>
  );
}

// Lo primero al escanear el QR: revisar individual, en grupo, o unirse a un grupo.
//   participacion: el grupo en que ya está este teléfono, si lo hay
//   aviso: por qué se volvió aquí (p.ej. el grupo ya se cerró)
export default function InicioRevision({ carro, participacion, aviso, onElegir }) {
  const dibujo = dibujoDe(carro.nombre);
  const [lateral] = dibujo?.vistas ?? [];
  const enCurso = !participacion && carro.grupo_en_curso?.slice(11, 16);

  return (
    <div className="revision-contenido">
      <TituloPaso>{carro.nombre}</TituloPaso>
      <p className="revision-indicacion">¿Cómo vas a hacer la revisión?</p>
      {aviso && <p className="revision-previa" role="alert">{aviso}</p>}
      {lateral && (
        <div className="carro-lienzo" style={{ aspectRatio: `${lateral.ancho} / ${lateral.alto}` }}>
          <DibujoCarro dibujo={dibujo} vista={lateral} abierto={null} />
        </div>
      )}
      <div className="inicio-opciones">
        {participacion && (
          <Opcion destacada titulo={`Seguir en la revisión ${formatoCodigo(participacion.codigo)}`} onClick={() => onElegir("grupo")}>
            Estás en el grupo como {participacion.nombre}.
          </Opcion>
        )}
        <Opcion titulo="Individual" onClick={() => onElegir("individual")}>
          Revisas por tu cuenta.
        </Opcion>
        <Opcion titulo="En grupo" onClick={() => onElegir("iniciar")}>
          Recibes un código para que otros se unan, y toda la revisión queda junta.
        </Opcion>
        <Opcion titulo="Unirme a una revisión" destacada={Boolean(enCurso)} onClick={() => onElegir("unirse")}>
          {enCurso ? `Hay una en curso desde las ${enCurso}. Pide el código a quien la inició.` : "Necesitas el código de quien la inició."}
        </Opcion>
      </div>
    </div>
  );
}
