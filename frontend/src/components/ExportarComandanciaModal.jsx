import { useEffect, useState } from "react";
import Modal from "./Modal";
import { cargarInformeAnterior, exportarComandancia, obtenerResumenComandancia } from "../api/comandancia";
import { useDialog } from "../context/DialogContext";

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// Exporta el inventario en el formato que se envía cada año a la Comandancia. El
// informe del año anterior se carga una vez y queda guardado en el sistema: de ahí
// salen los valores unitarios, las cantidades del año pasado y las hojas que se copian.
export default function ExportarComandanciaModal({ open, onClose }) {
  const { toast } = useDialog();
  const [resumen, setResumen] = useState(null);
  const [anio, setAnio] = useState("");
  const [cargando, setCargando] = useState(false);
  const [exportando, setExportando] = useState(false);

  function mostrar(datos) {
    setResumen(datos);
    setAnio(String(datos.anio));
  }

  useEffect(() => {
    if (!open) return;
    obtenerResumenComandancia().then(mostrar).catch((e) => toast(e.message || "No se pudo preparar el informe."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function handleCargar(e) {
    const archivo = e.target.files[0];
    e.target.value = ""; // permite volver a elegir el mismo archivo
    if (!archivo) return;
    try {
      setCargando(true);
      mostrar(await cargarInformeAnterior(archivo));
      toast("Informe cargado: sus valores quedaron guardados", "success");
    } catch (err) {
      toast(err.message || "No se pudo cargar el informe.");
    } finally {
      setCargando(false);
    }
  }

  async function handleExportar() {
    try {
      setExportando(true);
      await exportarComandancia(anio);
      onClose();
    } catch {
      toast("No se pudo exportar. Revisa el año del informe.");
    } finally {
      setExportando(false);
    }
  }

  const informe = resumen?.informe;

  return (
    <Modal open={open} title="Inventario anual para la Comandancia" onClose={onClose}>
      {!resumen ? (
        <p className="muted">Preparando...</p>
      ) : (
        <div className="stack">
          <p className="muted" style={{ margin: 0 }}>
            Excel con las siete hojas del formato. Mobiliario, Uniformes, Radiocomunicación y Mat. menor
            salen del inventario, con los ítems agrupados por tipo. Cuentas va en blanco, para llenarla a mano.
          </p>

          <label className="label">
            Año del informe
            <input className="input" type="number" min="2000" max="2100" value={anio} onChange={(e) => setAnio(e.target.value)} />
          </label>

          <div>
            <div className="label">Informe del año anterior</div>
            <p className="muted" style={{ margin: "4px 0 10px" }}>
              {informe
                ? <>Se usa el de {informe.anio}: <b>{informe.archivo}</b>, cargado por {informe.cargado_por} el {informe.fecha.slice(0, 10)}. De ahí salen los valores unitarios, las cantidades de ese año y las hojas Inmuebles y Material mayor.</>
                : "Todavía no hay ninguno cargado, así que los valores unitarios saldrán en blanco. De él se toman esos valores, las cantidades de ese año y las hojas Inmuebles y Material mayor. De Cuentas no se guarda nada."}
            </p>
            <label className="importar-label" htmlFor="input-informe-anterior">
              {cargando ? "Cargando..." : informe ? "Cargar otro informe (.xlsx)" : "Cargar informe del año anterior (.xlsx)"}
            </label>
            <input id="input-informe-anterior" type="file" accept=".xlsx,.xls" className="importar-input" disabled={cargando} onChange={handleCargar} />
          </div>

          <p className="muted" style={{ margin: 0 }}>
            {plural(resumen.lineas, "línea", "líneas")} con ítems del sistema
            {resumen.sin_valor > 0 && `, ${resumen.sin_valor} sin valor unitario (queda en blanco)`}.
            {resumen.sin_items > 0 && ` Además, ${plural(resumen.sin_items, "línea", "líneas")} del informe ${informe.anio} no ${resumen.sin_items === 1 ? "tiene" : "tienen"} ítems en el sistema: en el Excel van con la cantidad en blanco, marcada en amarillo, para completarla o borrar la fila.`}
          </p>

          <div className="row row--end">
            <button type="button" className="btn-light" onClick={onClose}>Cancelar</button>
            <button type="button" className="btn-primary" disabled={!anio || exportando || cargando} onClick={handleExportar}>
              {exportando ? "Generando..." : "Descargar Excel"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
