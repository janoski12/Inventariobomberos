import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Marked } from "marked";
import { useAuth } from "../context/AuthContext";
import { obtenerContactoSoporte } from "../api/ayuda";
// Las guias se escriben UNA sola vez, en guias/*.md (las mismas que se leen en
// GitHub y desde las que se generan los PDF): se incorporan al build tal cual,
// asi que editar el .md actualiza este apartado en el proximo build.
import manualOperador from "../../../guias/manual-operador.md?raw";
import restaurarRespaldo from "../../../guias/restaurar-respaldo.md?raw";

// Mismo formato de ancla que GitHub ("5. Entregar (acta)" -> "5-entregar-acta"),
// para que los indices escritos en los .md funcionen igual aqui que en GitHub.
function ancla(texto) {
  return texto.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-");
}

const markdown = new Marked({
  gfm: true,
  renderer: {
    heading({ tokens, depth, text }) {
      return `<h${depth} id="${ancla(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
  },
});

// Se convierten una sola vez, al cargar el modulo: el contenido es fijo
const GUIAS = [
  { id: "manual", titulo: "Manual de uso", html: markdown.parse(manualOperador), soloAdmin: false },
  { id: "restaurar", titulo: "Restaurar un respaldo", html: markdown.parse(restaurarRespaldo), soloAdmin: true },
];

export default function Ayuda() {
  const { esAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const [contacto, setContacto] = useState(null);

  const guias = GUIAS.filter((g) => !g.soloAdmin || esAdmin);
  const guia = guias.find((g) => g.id === params.get("guia")) ?? guias[0];

  useEffect(() => {
    obtenerContactoSoporte().then((r) => setContacto(r.contacto)).catch(() => {});
  }, []);

  return (
    <div className="ayuda">
      <div className="spread ayuda-barra">
        <h2>Ayuda</h2>
        <button className="btn-light" type="button" onClick={() => window.print()}>Imprimir / guardar PDF</button>
      </div>

      {contacto && (
        <div className="card ayuda-contacto">
          <b>Contacto del equipo administrador:</b> {contacto}
        </div>
      )}

      {guias.length > 1 && (
        <div className="row ayuda-tabs">
          {guias.map((g) => (
            <button
              key={g.id}
              type="button"
              className={g.id === guia.id ? "btn-primary" : "btn"}
              onClick={() => setParams({ guia: g.id })}
            >
              {g.titulo}
            </button>
          ))}
        </div>
      )}

      {/* Contenido propio del repositorio (guias/*.md), no ingresado por usuarios */}
      <article className="card ayuda-doc" dangerouslySetInnerHTML={{ __html: guia.html }} />
    </div>
  );
}
