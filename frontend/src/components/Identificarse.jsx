import { useState } from "react";
import { buscarBombero, iniciarGrupo, unirseAGrupo } from "../api/carrosPublico";
import { recordarRegistro, registroRecordado } from "../utils/participacion";
import TituloPaso from "./TituloPaso";

const TEXTOS = {
  individual: { titulo: "Revisión individual",   confirmar: "Confirma que eres tú.",                       boton: "Empezar la revisión" },
  iniciar:    { titulo: "Revisión en grupo",     confirmar: "Confirma que eres tú y te damos el código.",  boton: "Crear código" },
  unirse:     { titulo: "Unirme a una revisión", confirmar: "Confirma que eres tú y escribe el código.",   boton: "Unirme" },
};

// Antes de empezar: se escribe el N° de registro, el sistema dice de quién es y la
// persona confirma. Para unirse a un grupo, ahí mismo se pone el código.
//   para: individual | iniciar | unirse
//   onListo: recibe quién revisa (individual) o la participación que entrega el
//            servidor (en grupo)
export default function Identificarse({ carro, para, onListo, onVolver }) {
  const [registro, setRegistro] = useState(registroRecordado);
  const [bombero, setBombero] = useState(null); // { id, nombre }, ya encontrado
  const [codigo, setCodigo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const { titulo, confirmar, boton } = TEXTOS[para];

  async function intentar(e, accion) {
    e.preventDefault();
    try {
      setOcupado(true);
      setError("");
      await accion();
    } catch (err) {
      setError(err.message);
    } finally {
      setOcupado(false);
    }
  }

  const buscar = (e) => intentar(e, async () => {
    setBombero(await buscarBombero(carro.id, registro));
    recordarRegistro(registro.trim());
  });

  const seguir = (e) => intentar(e, async () => {
    const quien = { bombero_id: bombero.id, numero_registro: registro };
    if (para === "individual") onListo({ ...quien, nombre: bombero.nombre });
    else if (para === "iniciar") onListo(await iniciarGrupo(carro.id, quien));
    else onListo(await unirseAGrupo(carro.id, { ...quien, codigo }));
  });

  function corregir() {
    setBombero(null);
    setError("");
  }

  return (
    <div className="revision-contenido">
      <button type="button" className="revision-volver" onClick={onVolver}>← Volver al inicio</button>
      <TituloPaso>{titulo}</TituloPaso>
      <p className="revision-indicacion">{bombero ? confirmar : `Escribe tu N° de registro para revisar ${carro.nombre}.`}</p>

      {/* Siempre presente, para que un lector de pantalla anuncie a quién se encontró */}
      <div role="status">
        {bombero && (
          <div className="quien-soy">
            <div>
              <strong>{bombero.nombre}</strong>
              <span>N° de registro {registro.trim()}</span>
            </div>
            <button type="button" className="btn-light" onClick={corregir}>No soy yo</button>
          </div>
        )}
      </div>

      <form className="grupo-formulario" onSubmit={bombero ? seguir : buscar}>
        {!bombero && (
          <label className="label">
            Tu N° de registro
            <input
              className="input campo-numero" required inputMode="numeric" autoComplete="off"
              value={registro} onChange={(e) => setRegistro(e.target.value)}
            />
          </label>
        )}
        {bombero && para === "unirse" && (
          <label className="label">
            Código de la revisión
            <input
              className="input campo-codigo" required autoFocus autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
              placeholder="KMR 482" value={codigo} onChange={(e) => setCodigo(e.target.value)}
            />
          </label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="btn-primary" disabled={ocupado}>
          {ocupado ? "Un momento..." : bombero ? boton : "Buscar"}
        </button>
      </form>
    </div>
  );
}
