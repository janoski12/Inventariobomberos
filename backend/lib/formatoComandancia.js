// Inventario anual en el formato de la Comandancia (Tesorería General del Cuerpo):
// arma el Excel con los ítems del sistema y lee el informe del año anterior, de
// donde salen los valores unitarios y las cantidades del año pasado. Qué ítem va en
// qué línea se decide en lib/clasificacionComandancia.js.
//
// Las otras tres hojas del formato no salen del inventario: INMUEBLES y MATERIAL MAYOR
// se copian del informe anterior, y CUENTAS se entrega en blanco para llenarla a mano.
// CUENTAS nunca se lee: trae datos bancarios que el sistema no debe guardar.
const path = require("path");
const ExcelJS = require("exceljs");
const { cleanText, normalizarComparable } = require("./helpers");
const { MOBILIARIO, UNIFORMES, RADIO, MENOR, TRABAJO, PARADA, OTROS, claveLinea, agruparEnLineas } = require("./clasificacionComandancia");

const LOGO_PATH = path.join(__dirname, "..", "assets", "logo_cbt.png");

// Las hojas que no salen del inventario
const INMUEBLES = "INMUEBLES";
const CUENTAS   = "CUENTAS";
const MAYOR     = "MATERIAL MAYOR";

const TITULOS = {
    cantidad:    "CANTIDAD",
    unidad:      "UNIDAD DESTINO",
    fecha:       "FECHA ADQUISICION",
    valor:       "VALOR UNITARIO",
    bajas:       "BAJAS",
    oficio:      "No. Oficio baja",
    anterior:    "CANTIDAD",
    total:       "TOTAL CANT.",
    valor_total: "TOTAL VALOR",
};

// Columnas [dato, ancho] de cada hoja (null = columna separadora), fila donde
// empieza su primera tabla y cuántas filas trae como mínimo cada tabla.
// El formato trae además una columna de ubicación en RADIOCOMUNICACION y MAT. MENOR:
// se omite a propósito, a pedido de la compañía.
const COLUMNAS_CON_UNIDAD = [
    ["nombre", 48], ["cantidad", 13.3], ["unidad", 12.9], ["fecha", 13.1], ["valor", 13], ["bajas", 8.7],
    ["oficio", 10.7], [null, 1.7], ["anterior", 12.3], [null, 2.7], ["total", 11.4], ["valor_total", 13],
];
const HOJAS = [
    {
        nombre: MOBILIARIO, primeraFila: 8, letra: "Calibri", altoTitulos: 45,
        columnas: [
            ["nombre", 30], ["cantidad", 10.7], ["fecha", 13], ["valor", 11.7], ["bajas", 12.7], ["oficio", 16.3],
            ["anterior", 15.7], ["total", 12.7], ["valor_total", 19.6],
        ],
        tablas: [{ clave: MOBILIARIO, titulo: "MUEBLES Y ENSERES", filas: 1 }],
        subtotales: ["valor_total"],
        subtotalUnido: true, // una sola celda a todo el ancho
    },
    {
        nombre: UNIFORMES, primeraFila: 6, letra: "Arial", altoTitulos: 45,
        columnas: [
            ["nombre", 42], ["cantidad", 13.3], ["fecha", 12.9], ["valor", 14], ["bajas", 7], ["oficio", 14],
            [null, 2.4], ["anterior", 10.7], [null, 3.3], ["total", 12.6], ["valor_total", 13],
        ],
        tablas: [
            { clave: TRABAJO, titulo: TRABAJO, filas: 9 },
            { clave: PARADA,  titulo: PARADA,  filas: 8 },
            { clave: OTROS,   titulo: OTROS,   filas: 8 },
        ],
        subtotales: ["cantidad", "valor", "bajas", "anterior", "total", "valor_total"],
    },
    {
        nombre: RADIO, primeraFila: 6, letra: "Arial", altoTitulos: 31.5,
        columnas: COLUMNAS_CON_UNIDAD,
        tablas: [{ clave: RADIO, titulo: "EQUIPOS COMUNICACIÓN", filas: 8 }],
        subtotales: ["cantidad", "valor", "bajas", "anterior", "total", "valor_total"],
    },
    {
        nombre: MENOR, primeraFila: 7, letra: "Calibri", altoTitulos: 45,
        columnas: COLUMNAS_CON_UNIDAD,
        tablas: [{ clave: MENOR, titulo: "MATERIAL MENOR", filas: 1 }],
        subtotales: ["valor", "total", "valor_total"],
    },
];

const CARTA = 1, OFICIO = 5; // tamaños de papel de Excel
const PESOS = '"$"#,##0';
const FORMATO_NUMERO = { valor: PESOS, valor_total: PESOS, bajas: "0_ ;[Red]\\-0\\ ", total: "0_ ;[Red]\\-0\\ ", fecha: "dd-mm-yyyy" };
const MEDIO = { style: "medium", color: { argb: "FF000000" } };
const FINO  = { style: "thin",   color: { argb: "FF000000" } };
const AMARILLO = { type: "pattern", pattern: "solid", bgColor: { argb: "FFFFFF00" } };

// Hojas que se copian del informe anterior: solo los valores, en sus mismas celdas,
// desde la fila de encabezados. `base` es lo que sale si no hay informe cargado.
const PRIMERA_COPIADA = 7;
const COPIADAS = {
    [INMUEBLES]: {
        titulos: FINO,
        anchos: [25.1, 10.7, 18, 12.7, 16.3, 16.3, 15.7, 12.7, 19.6],
        base: [
            ["BIENES RAICES Y EDIFICIOS", null, "Dirección", "Terreno Mts2", "Construcción Mts", "Cantidad de pisos", "Rol Avalúo Fiscal", "Saneamiento", "Capacidad Bomberos"],
            ["Cuartel Décima Compañía"], [], ["OTROS INMUEBLES"], ["OTROS INMUEBLES"],
        ],
    },
    [MAYOR]: {
        titulos: MEDIO,
        anchos: [25.3, 16, 14, 10.7, 20.1, 10.7, 10.7, 10.7, 10.7, 10.7], // las últimas son para que quepa el título
        base: [["MATERIAL RODANTE", "MARCA", "MODELO", "AÑO", "VALOR ADQUISICION / ESTIMADO"], [], [], [], [], [], ["TOTALES"]],
    },
};

// Aviso que muestra el formato al pararse en una celda de BAJAS
const AVISO_BAJA = {
    type: "decimal", operator: "greaterThan", formulae: [-1], allowBlank: true, showInputMessage: true,
    prompt: "INFORMAR BAJA - DEBE INGRESAR NUMERO DE OFICIO DE BAJA",
};

const recuadro = (izquierda, derecha, alto = MEDIO) => ({ top: alto, bottom: alto, left: izquierda, right: derecha });
const letraColumna = (n) => String.fromCharCode("A".charCodeAt(0) + n - 1);

// ─────────────────────────────────────────────────────────────────────────────
// Líneas del informe
// ─────────────────────────────────────────────────────────────────────────────

// Líneas del informe anterior por clave. Una línea repetida con valores distintos
// queda sin valor: no hay cómo saber cuál de los dos corresponde.
function indexar(lineas) {
    const sumar = (a, b) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
    const indice = new Map();
    lineas.forEach((linea, posicion) => {
        const clave = claveLinea(linea.hoja, linea.nombre);
        const previa = indice.get(clave);
        if (!previa) { indice.set(clave, { ...linea, posicion }); return; }
        if (previa.valor !== linea.valor) previa.valor = null;
        previa.cantidad = sumar(previa.cantidad, linea.cantidad);
        previa.anterior = sumar(previa.anterior, linea.anterior);
    });
    return indice;
}

// Líneas del informe del año `anio`. `informe` es el anterior (lo que devuelve
// leerInforme()), o null si no se ha cargado ninguno: de ahí salen el valor, la
// cantidad del año pasado y el orden de las líneas.
//
// Las que estaban en ese informe y no tienen ningún ítem en el sistema se conservan
// con cantidad null (en blanco en el Excel): puede que nunca se hayan cargado, y si
// se omitieran esos bienes desaparecerían del informe sin que nadie lo note.
//
// También se puede cargar el informe del mismo año, ya completado a mano, para volver
// a exportarlo: entonces el año pasado es su otra columna y las cantidades escritas a
// mano en esas líneas se respetan.
function armarLineas(items, informe, anio) {
    const previas = informe?.lineas ?? [];
    const indice = indexar(previas);
    const mismoAnio = informe?.anio === anio;
    const columna = mismoAnio ? "anterior" : informe?.anio === anio - 1 ? "cantidad" : null;
    const delAnioPasado = (previa) => (previa && columna ? previa[columna] : null);

    const lineas = agruparEnLineas(items, indice).map((linea) => {
        const previa = indice.get(linea.clave);
        return {
            ...linea,
            nombre: previa?.nombre ?? linea.nombre,
            unidad: [...linea.carros].map((c) => c.replace(/-/g, "")).sort().join("-") || null, // "B10-BX10"
            // Fecha de adquisición: solo si todas las unidades de la línea tienen la misma
            fecha: linea.fechas.size === 1 ? [...linea.fechas][0] : null,
            valor: previa?.valor ?? null,
            anterior: delAnioPasado(previa),
            posicion: previa?.posicion ?? previas.length,
        };
    });

    const conItems = new Set(lineas.map((l) => l.clave));
    previas.forEach((previa, posicion) => {
        if (previa.cantidad === 0 || conItems.has(claveLinea(previa.hoja, previa.nombre))) return;
        lineas.push({ ...previa, posicion, cantidad: mismoAnio ? previa.cantidad : null, bajas: 0, fecha: null, anterior: delAnioPasado(previa) });
    });
    return lineas.sort((a, b) => a.posicion - b.posicion);
}

// ─────────────────────────────────────────────────────────────────────────────
// Escritura del Excel
// ─────────────────────────────────────────────────────────────────────────────

// Resultado de las columnas con fórmula: se escribe junto a ella para que se vea
// también donde no se recalcula (vista previa del correo o del teléfono)
const calcular = {
    total: (l) => (l.cantidad ?? 0) - l.bajas,
    valor_total: (l) => calcular.total(l) * (l.valor ?? 0),
};

function escribirTitulos(ws, hoja, col, titulo, fila, anio) {
    const negrita = { name: "Calibri", size: 11, bold: true };

    // Año del informe, año anterior y totales, cada uno sobre su grupo de columnas
    const grupos = [[anio, "cantidad", "oficio"], [anio - 1, "anterior", "anterior"], ["TOTALES", "total", "valor_total"]];
    for (const [texto, desde, hasta] of grupos) {
        if (desde !== hasta) ws.mergeCells(fila, col[desde], fila, col[hasta]);
        const celda = ws.getCell(fila, col[desde]);
        celda.value = texto;
        celda.font = negrita;
        celda.alignment = { horizontal: "center" };
        celda.border = recuadro(MEDIO, MEDIO);
    }

    const encabezados = ws.getRow(fila + 1);
    encabezados.height = hoja.altoTitulos;
    hoja.columnas.forEach(([dato], i) => {
        const celda = encabezados.getCell(i + 1);
        const interior = dato && dato !== "nombre";
        celda.value = dato === "nombre" ? titulo : TITULOS[dato] ?? null;
        celda.font = dato === "nombre" ? { name: "Arial", size: 12, bold: true } : negrita;
        celda.alignment = dato === "nombre" ? { vertical: "bottom", wrapText: true } : { horizontal: "center", vertical: "middle", wrapText: true };
        celda.border = recuadro(
            interior && !grupos.some(([, desde]) => desde === dato) ? FINO : MEDIO,
            interior && !grupos.some(([, , hasta]) => hasta === dato) ? FINO : MEDIO,
        );
    });
}

function escribirFila(ws, hoja, col, linea, fila) {
    const ref = (dato) => `${letraColumna(col[dato])}${fila}`;
    const datos = {
        ...linea,
        fecha: linea.fecha ? new Date(`${linea.fecha}T00:00:00Z`) : null,
        total: { formula: `${ref("cantidad")}-${ref("bajas")}`, result: calcular.total(linea) },
        valor_total: { formula: `${ref("total")}*${ref("valor")}`, result: calcular.valor_total(linea) },
    };

    hoja.columnas.forEach(([dato], i) => {
        const celda = ws.getCell(fila, i + 1);
        const esTexto = ["nombre", "unidad"].includes(dato);
        celda.value = datos[dato] ?? null;
        celda.font = { name: dato === "nombre" ? hoja.letra : "Calibri", size: 11 };
        celda.alignment = esTexto
            ? { vertical: "middle", wrapText: true }
            : { vertical: "middle", horizontal: hoja.nombre === MENOR && ["cantidad", "anterior"].includes(dato) ? "center" : "right" };
        celda.border = recuadro(FINO, FINO, FINO);
        if (FORMATO_NUMERO[dato]) celda.numFmt = FORMATO_NUMERO[dato];
        if (dato === "bajas") celda.dataValidation = AVISO_BAJA;
    });
}

function escribirSubtotal(ws, hoja, col, lineas, desde, fila) {
    const total = (dato) => {
        const c = letraColumna(col[dato]);
        const valorDe = calcular[dato] ?? ((l) => l[dato] ?? 0);
        return { formula: `SUM(${c}${desde}:${c}${fila - 1})`, result: lineas.reduce((s, l) => s + valorDe(l), 0) };
    };

    const ultima = hoja.columnas.length;
    hoja.columnas.forEach(([dato], i) => {
        const celda = ws.getCell(fila, i + 1);
        celda.border = recuadro(i <= 1 ? MEDIO : FINO, i === 0 || i === ultima - 1 ? MEDIO : FINO);
        celda.font = { name: "Calibri", size: 11 };
        celda.alignment = { horizontal: "right" };
        if (FORMATO_NUMERO[dato]) celda.numFmt = FORMATO_NUMERO[dato];
        if (hoja.subtotales.includes(dato) && !hoja.subtotalUnido) celda.value = total(dato);
    });
    const nombre = ws.getCell(fila, 1);
    nombre.value = "SUB TOTAL";
    nombre.font = { name: "Arial", size: 12, bold: true };
    nombre.alignment = {};

    if (hoja.subtotalUnido) {
        ws.mergeCells(fila, 2, fila, ultima);
        const celda = ws.getCell(fila, 2);
        celda.value = total(hoja.subtotales[0]);
        celda.numFmt = PESOS;
        celda.border = recuadro(MEDIO, MEDIO);
    }
}

// Hoja con lo que tienen todas: título, logo e impresión horizontal ajustada al ancho
// de la página
function crearHoja(wb, nombre, anchos, papel, logo) {
    const ws = wb.addWorksheet(nombre, { views: [{ showGridLines: false }] });
    anchos.forEach((ancho, i) => { ws.getColumn(i + 1).width = ancho; });
    Object.assign(ws.pageSetup, {
        paperSize: papel, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        margins: { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 },
    });

    ws.mergeCells(3, 1, 4, anchos.length);
    const titulo = ws.getCell(3, 1);
    titulo.value = "INVENTARIO GENERAL CUERPO DE BOMBEROS DE TEMUCO";
    titulo.font = { name: "Calibri", size: 20 };
    titulo.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF00B050" } };
    titulo.alignment = { horizontal: "center", vertical: "middle" };
    ws.getCell(5, 1).value = "TESORERIA GENERAL";
    ws.getCell(5, 1).font = { name: "Calibri", size: 11, bold: true };
    ws.getCell(5, 1).alignment = { horizontal: "center" };
    ws.addImage(logo, {
        tl: { nativeCol: 0, nativeColOff: 590550, nativeRow: 0, nativeRowOff: 95250 },
        ext: { width: 61, height: 78 },
        editAs: "oneCell",
    });
    return ws;
}

// Pinta de amarillo las celdas vacías por completar: el color se va solo al llenarlas
function marcarPorCompletar(ws, rango, condicion) {
    ws.addConditionalFormatting({ ref: rango, rules: [{ type: "expression", formulae: [condicion], style: { fill: AMARILLO } }] });
}

// ── Hojas del inventario ──
function escribirHoja(wb, hoja, lineas, anio, logo) {
    const ws = crearHoja(wb, hoja.nombre, hoja.columnas.map(([, ancho]) => ancho), OFICIO, logo);
    const col = {};
    hoja.columnas.forEach(([dato], i) => { if (dato) col[dato] = i + 1; });

    let fila = hoja.primeraFila;
    for (const tabla of hoja.tablas) {
        const propias = lineas.filter((l) => l.hoja === hoja.nombre && l.tabla === tabla.clave);
        // Las filas que sobran quedan en cero, listas para completar a mano
        while (propias.length < tabla.filas) {
            propias.push({ nombre: null, cantidad: 0, bajas: 0, valor: 0, anterior: 0 });
        }
        escribirTitulos(ws, hoja, col, tabla.titulo, fila, anio);
        const desde = fila + 2;
        propias.forEach((linea, i) => escribirFila(ws, hoja, col, linea, desde + i));
        fila = desde + propias.length;
        escribirSubtotal(ws, hoja, col, propias, desde, fila);

        const c = letraColumna(col.cantidad);
        marcarPorCompletar(ws, `${c}${desde}:${c}${fila - 1}`, `AND($A${desde}<>"",ISBLANK(${c}${desde}))`);
        fila += 3;
    }
    // Con una sola tabla, sus títulos se repiten en cada página impresa
    if (hoja.tablas.length === 1) ws.pageSetup.printTitlesRow = `${hoja.primeraFila}:${hoja.primeraFila + 1}`;
}

// ── INMUEBLES y MATERIAL MAYOR ──
function escribirCopiada(wb, nombre, filas, logo) {
    const { anchos, base, titulos } = COPIADAS[nombre];
    const ws = crearHoja(wb, nombre, anchos, CARTA, logo);
    const columnas = filas[0].length;

    filas.forEach((valores, i) => {
        // En INMUEBLES una fila vacía separa el cuartel de los otros inmuebles
        if (nombre === INMUEBLES && !valores.length) return;
        for (let c = 1; c <= Math.max(columnas, valores.length); c++) {
            const celda = ws.getCell(PRIMERA_COPIADA + i, c);
            celda.value = valores[c - 1] ?? null;
            celda.font = { name: c === 1 ? "Arial" : "Calibri", size: c === 1 && i === 0 ? 12 : 11, bold: i === 0 };
            celda.alignment = { vertical: "middle", wrapText: true, ...(i === 0 && c > 1 && { horizontal: "center" }) };
            if (c <= columnas) celda.border = i === 0 ? recuadro(titulos, titulos, titulos) : recuadro(FINO, FINO, FINO);
        }
        // El nombre del inmueble ocupa dos columnas
        if (nombre === INMUEBLES) ws.mergeCells(PRIMERA_COPIADA + i, 1, PRIMERA_COPIADA + i, 2);
    });

    if (nombre === MAYOR) {
        const col = base[0].length;
        for (let i = 1; i < filas.length; i++) {
            const valor = ws.getCell(PRIMERA_COPIADA + i, col);
            valor.numFmt = "#,##0";
            valor.value = numero(valor.value) ?? valor.value; // "$80.000" como texto no se sumaría
        }
        // El total se vuelve a sumar completo: el del formato se salta dos filas
        const total = filas.findIndex((f) => /^TOTAL/.test(normalizarComparable(f[0] ?? "")));
        if (total > 1) {
            const fila = PRIMERA_COPIADA + total, c = letraColumna(col);
            ws.getCell(fila, col).value = {
                formula: `SUM(${c}${PRIMERA_COPIADA + 1}:${c}${fila - 1})`,
                result: filas.slice(1, total).reduce((s, f) => s + (numero(f[col - 1]) ?? 0), 0),
            };
            ws.mergeCells(fila, 1, fila, col - 1);
        }
    }
}

// ── CUENTAS ──
// Solo los rótulos y las fórmulas: bancos, números de cuenta y montos se escriben a
// mano en el Excel. Las fechas son del año que cierra (el informe se envía en enero).
function escribirCuentas(wb, anio, logo) {
    const ws = crearHoja(wb, CUENTAS, [19.7, 10.7, 13.6, 10.7, 10.7, 10.7, 10.7, 10.7, 10.7, 10.7, 10.7], CARTA, logo);
    const cierre = anio - 1;
    const escribir = (rango, valor = null, { titulo = false, negrita = false, centrado = false, formato } = {}) => {
        if (rango.includes(":")) ws.mergeCells(rango);
        const celda = ws.getCell(rango.split(":")[0]);
        celda.value = valor;
        celda.font = { name: "Calibri", size: 11, bold: negrita };
        celda.alignment = { vertical: "middle", ...(centrado && { horizontal: "center" }) };
        celda.border = titulo ? recuadro(MEDIO, MEDIO) : recuadro(FINO, FINO, FINO);
        if (formato) celda.numFmt = formato;
    };

    const bloque = (fila, titulo, rotulos) => {
        escribir(`A${fila}:B${fila}`, titulo, { titulo: true, negrita: true });
        escribir(`C${fila}`, null, { titulo: true });
        rotulos.forEach((rotulo, i) => {
            escribir(`A${fila + 1 + i}:B${fila + 1 + i}`, rotulo);
            escribir(`C${fila + 1 + i}`, null, { formato: PESOS });
        });
    };
    const movimientos = [`SALDO AL 31/12/${cierre}`, "INGRESOS TOTALES", "EGRESOS TOTALES", `SALDO AL 01/01/${cierre}`];
    bloque(7, "CUENTA CORRIENTE (BANCO)", movimientos);
    bloque(13, "CUENTA CORRIENTE (BANCO)", movimientos);
    bloque(21, "INVERSIONES", [`SALDO AL 31/12/${cierre}`, `SALDO AL 30/06/${cierre}`, "UTILIDAD ACUMULADA"]);
    // El formato resta al revés (junio menos diciembre)
    ws.getCell("C24").value = { formula: "C22-C23", result: 0 };

    // Cuota social
    escribir("A27:C27", `VALOR CUOTA SOCIAL 01/01/${cierre}`, { titulo: true });
    escribir("A28:C28", "MONTO FIJADO");
    escribir("A29:C29", "CANTIDAD BOMBEROS");
    escribir("A30:C30", "TOTALES");
    ["TARIFA 1", "TARIFA 2", "EXENTOS"].forEach((tarifa, i) => {
        const c = letraColumna(4 + i);
        escribir(`${c}27`, tarifa, { titulo: true });
        escribir(`${c}28`, null, { formato: PESOS });
        escribir(`${c}29`, null, { formato: "#,##0" });
        escribir(`${c}30`, { formula: `${c}28*${c}29`, result: 0 }, { formato: PESOS });
    });
    escribir("A31:C31", `TOTAL A RECAUDAR ${cierre}`, { titulo: true, centrado: true });
    escribir("D31:F31", null, { titulo: true, negrita: true, centrado: true, formato: PESOS });
    escribir("H27:K27", `DESTINO DE CUOTA SOCIAL ${cierre}`, { titulo: true, centrado: true });
    escribir("H28:K29", null, { centrado: true });
    escribir("H30:J30", "APROBADO EN ASAMBLEA DE FECHA", { centrado: true });
    escribir("K30", null, { formato: FORMATO_NUMERO.fecha });

    for (const [rango, celda] of [["C7:C11", "C7"], ["C13:C17", "C13"], ["C21:C23", "C21"], ["D28:F29", "D28"], ["D31:F31", "$D$31"]]) {
        marcarPorCompletar(ws, rango, `ISBLANK(${celda})`);
    }
}

// `copiadas` son las hojas del informe anterior que devuelve leerInforme()
async function generarInforme(lineas, anio, copiadas = {}) {
    const wb = new ExcelJS.Workbook();
    wb.calcProperties.fullCalcOnLoad = true;
    const logo = wb.addImage({ filename: LOGO_PATH, extension: "png" });

    // En el orden del formato
    for (const nombre of [INMUEBLES, MOBILIARIO, CUENTAS, UNIFORMES, RADIO, MENOR, MAYOR]) {
        const hoja = HOJAS.find((h) => h.nombre === nombre);
        if (hoja) escribirHoja(wb, hoja, lineas, anio, logo);
        else if (COPIADAS[nombre]) escribirCopiada(wb, nombre, copiadas[nombre] ?? COPIADAS[nombre].base, logo);
        else escribirCuentas(wb, anio, logo);
    }
    return wb.xlsx.writeBuffer();
}

// ─────────────────────────────────────────────────────────────────────────────
// Lectura del informe del año anterior
// ─────────────────────────────────────────────────────────────────────────────

// Número de una celda, también si está escrito como texto ("$25.000"), o null
function numero(valor) {
    if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
    const texto = String(valor ?? "").replace(/[$.\s]/g, "").replace(",", ".");
    return texto && Number.isFinite(Number(texto)) ? Number(texto) : null;
}

// Valores de una hoja que se copia, desde sus encabezados (los reconoce por el
// primero) hasta la última fila con datos, o null si no los tiene
function leerCopiada(filas, encabezado) {
    const inicio = filas.findIndex((f) => normalizarComparable(f[0] ?? "") === encabezado);
    if (inicio < 0) return null;
    const sinVacios = (lista, vacio) => lista.slice(0, lista.findLastIndex((x) => !vacio(x)) + 1);
    const valores = filas.slice(inicio).map((f) => sinVacios(f.map((v) => (typeof v === "string" ? cleanText(v) : v)), (v) => v === null));
    return sinVacios(valores, (f) => f.length === 0);
}

// Líneas que el formato 2026 trae mal escritas y que el sistema también escribe: se
// corrigen al leerlas, para que calcen con el nombre bien escrito
const ERRATAS = {
    "Chaleco Reflectante Amarilo": "Chaleco Reflectante Amarillo",
    "Sierra SableMilwaukeee": "Sierra Sable Milwaukee",
};

// Lee un informe con este mismo formato, o devuelve null si el libro no lo tiene:
// { anio, lineas: [{ hoja, tabla, nombre, unidad, valor, cantidad, anterior }],
//   copiadas: { INMUEBLES: [[valores de la fila]...], "MATERIAL MAYOR": ... } }
// De todo el libro solo se toma eso; CUENTAS no se mira.
function leerInforme(buffer) {
    const xlsx = require("xlsx");
    const wb = xlsx.read(buffer, { type: "buffer" });
    const filasDe = (hoja) => {
        const real = wb.SheetNames.find((n) => normalizarComparable(n) === hoja);
        return real ? xlsx.utils.sheet_to_json(wb.Sheets[real], { header: 1, defval: null }) : [];
    };
    const lineas = [];
    let anio = null;

    for (const { nombre: hoja, tablas } of HOJAS) {
        const filas = filasDe(hoja);
        let col = null, tabla = null;
        filas.forEach((fila, i) => {
            const textos = fila.map((c) => normalizarComparable(c ?? ""));
            if (textos.includes(TITULOS.valor)) {
                // Encabezado de una tabla: la primera CANTIDAD es la del año del
                // informe (el año está justo arriba) y la segunda, la del anterior
                const en = (dato, desde) => textos.indexOf(normalizarComparable(TITULOS[dato]), desde);
                col = { cantidad: en("cantidad"), anterior: en("cantidad", en("cantidad") + 1), valor: en("valor"), bajas: en("bajas"), unidad: en("unidad") };
                tabla = (tablas.find((t) => normalizarComparable(t.titulo) === textos[0]) ?? tablas[0]).clave;
                anio = Math.max(anio ?? 0, numero(filas[i - 1]?.[col.cantidad]) ?? 0) || null;
                return;
            }
            const nombre = cleanText(fila[0]);
            if (!col || !nombre) return;
            if (/^SUB ?TOTAL/.test(textos[0])) { col = null; return; }
            const cantidad = numero(fila[col.cantidad]);
            lineas.push({
                hoja, tabla, nombre: ERRATAS[nombre] ?? nombre,
                unidad: cleanText(fila[col.unidad]), valor: numero(fila[col.valor]),
                // Lo que quedó al cierre: descontadas las bajas de ese año
                cantidad: cantidad === null ? null : cantidad - (numero(fila[col.bajas]) ?? 0),
                anterior: numero(fila[col.anterior]),
            });
        });
    }
    if (!lineas.length || !Number.isInteger(anio) || anio < 2000 || anio > 2100) return null;

    const copiadas = {};
    for (const [hoja, { base }] of Object.entries(COPIADAS)) copiadas[hoja] = leerCopiada(filasDe(hoja), base[0][0]);
    return { anio, lineas, copiadas };
}

module.exports = { armarLineas, generarInforme, leerInforme };
