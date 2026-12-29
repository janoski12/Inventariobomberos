import { useEffect, useRef } from "react";

// Título de cada paso de la revisión: al entrar vuelve arriba y recibe el foco, para
// que un lector de pantalla anuncie el cambio.
export default function TituloPaso({ children }) {
  const ref = useRef(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    ref.current.focus({ preventScroll: true });
  }, []);
  return <h1 ref={ref} tabIndex={-1} className="revision-titulo">{children}</h1>;
}
