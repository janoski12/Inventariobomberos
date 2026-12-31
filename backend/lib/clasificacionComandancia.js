// A qué hoja y a qué línea del inventario anual de la Comandancia corresponde cada
// ítem (ver lib/formatoComandancia.js, que arma el Excel con el resultado).
//
// El sistema guarda ítem por ítem; el formato agrupa por tipo, con una cantidad.
const { cleanText, normalizarComparable } = require("./helpers");

const MOBILIARIO = "MOBILIARIO Y ENSERES";
const UNIFORMES  = "UNIFORMES";
const RADIO      = "RADIOCOMUNICACION";
const MENOR      = "MAT. MENOR";

// Tablas de la hoja UNIFORMES (las demás hojas tienen una sola)
const TRABAJO = "UNIFORMES DE TRABAJO";
const PARADA  = "UNIFORMES DE PARADA";
const OTROS   = "OTROS UNIFORMES";

// Equivalencias entre cómo está escrito un ítem y cómo se llama su línea:
// [nombre de la línea, descripción, marca y modelo (opcional)], sin tildes y en
// mayúsculas. Van en el orden del formato, que es también el orden de salida.
//
// Los nombres son los del formato, porque con ese nombre se busca el valor en el
// informe del año anterior. No conviene agregar una equivalencia dudosa: le pondría a
// un ítem el valor de otro. Sin equivalencia, el ítem sale igual, en una línea con su
// propio nombre.
const LINEAS_MENOR = [
    ["Máscara de aire Scott",          /^MASCARA/, /SCOTT/],
    ["Máscara de aire FireHawk M7",    /^MASCARA/, /\bM7\b/],
    ["Máscara de aire G1",             /^MASCARA/, /\bG1\b/],
    ["Chaleco Reflectante Amarillo",   /^CHALECOS? REFLECTANTE/],
    ["Linterna Streamlight Vulcan",    /^LINTERNA/, /STREAMLIGHT|VULCAN/],
    ["Pulaski",                        /^PULASKI/],
    ["Halligan",                       /^HALLIGAN/],
    ["Hacha americana",                /^HACHA AMERICANA/],
    ["Hacha de golpe",                 /^HACHA (DE )?GOLPE/],
    ["Hacha multifuncional TNT",       /\bTNT\b/],
    ["Combo",                          /^COMBO/],
    ["Palas",                          /^PALAS?\b(?!.*10-0-0)/],
    ['Napoleon 24"',                   /^NAPOLEON/],
    ["Bolso mortuorio",                /^BOLS[AO] MORTU/],
    ["Barretilla",                     /^BARR?ETILLA/],
    ["Escala techera",                 /^ESCALA TECHERA/],
    ["Escala de dos cuerpos",          /^ESCALA (DOBLE|DE DOS CUERPOS)/],
    ["Escala simple",                  /^ESCALA SIMPLE/],
    ["Bicheros JNB",                   /^BICHERO.*(JUNTA|JNB)/],
    ["Bichero NY Pole",                /^BICHERO.*(NEW YORK|\bNY\b)/],
    ['Reducción 110/70"',              /^REDUCCION(ES)?\b.*\b110\D+7[05]/],
    ["Mangueras rígidas de 110mm",     /^MANGU?ERAS? RIGIDAS?.*110|^CHORIZO/],
    ["Lona Azul",                      /^LONAS? AZUL/],
    ["Tripode",                        /^TRIPODE/],
    ["Focos Meister",                  /^FOCO/, /MEISTER/],
    ["Motosierra Stihl Ms381",         /^MOTOSIERRA/, /381/],
    ["Motosierra Stihl Ms361",         /^MOTOSIERRA/, /361/],
    ["Motosierra Milwaukee",           /^MOTOSIERRA/, /MILWAUKEE/],
    ["Motoamoladora Milwaukee",        /^MOTOAMOLADORA/, /MILWAUKEE/],
    ["Sierra Sable Milwaukee",         /^SIERRA SABLE/],
    ["Mangueras 38 mm",                /^MANGU?ERAS?\b(?!.*RIGIDA).*\b38/],
    ["Conos",                          /^CONOS?$/],
    ["Conos retractil",                /^CONOS? (PLEGABLE|RETRACTIL)/],
    ["Pasatiras",                      /PASA ?TIRAS/],
    ["Manguera 75 mm",                 /^MANGU?ERAS?\b(?!.*RIGIDA).*\b75/],
    ["Manguera 70 mm",                 /^MANGU?ERAS?\b(?!.*RIGIDA).*\b70/],
    ["Manguera 52 mm",                 /^MANGU?ERAS?\b(?!.*RIGIDA).*\b5[02]/],
    ["Piton AWG 400 LPM",              /^PITON.*\b5[02]/, /AWG/],
    ["Piton Protek 125 GPM",           /^PITON(?!.*MONITOR)/, /PROTE[CK]/],
    ["Piton AWG 750 LPM",              /^PITON.*\b7[05]/, /AWG/],
    ["Piton TaskForce Forestal",       /^PITON.*FORESTAL/, /TFT|TASK ?FORCE/],
    ["Reduccion 125 - 70 mm",          /^REDUCCION(ES)?\b.*\b12[05]\D+7[05]/],
    ['Gemelo 3"/2"/2"',                /^GEMELO/],
    ["Copla grifo 70 mm",              /^COPLAS? (DE )?GRIFO/],
    ["Siamesa 125 - 70 mm",            /^SIAMESA.*\b12[05]\D+7[05]/],
    ["Filtro Plano 110 mm",            /^FILTRO PLANO/],
    ["Bomba espalda 19 Litros",        /^BOMBAS? (DE )?ESPALDA/],
    ["Flotador Protect",               /^FLOTADOR/, /PROTE/],
    ["Enrolla Mangueras",              /^ENRR?OLLA/],
    ["Detector de electricidad Hotstick", /HOTSTICK/],
    ["Rozon",                          /^RO[SZ]ON/],
    ["McLeod",                         /^MC ?LEOD|^MACLOUD/],
    ["Mangueras rígidas de 52mm",      /^MANGU?ERAS? RIGIDAS?.*\b5[02]/],
    ["Flotador metalico",              /^FLOTADOR/],
    ["Carrete transporte de mangueras", /^CARRETE/],
    ["Reduccion 125 - 110 mm",         /^REDUCCION(ES)?\b.*\b12[05]\D+110/],
    ["Reduccion 70 - 52mm",            /^REDUCCION(ES)?\b.*\b7[05]\D+5[02]/],
    ["Llave de grifo",                 /^LLAVES? DE GRIFO/],
    ["Llave de copla",                 /^LLAVES? (DE )?(COPLA|ACOPLA|ACOPLE)/],
    ["Grasera",                        /^GRASERA/],
    ["Maleta SCI",                     /^MALETA SCI/],
    ["Oximetro de pulso",              /^OXIMETRO/],
    ["Piton Monitor Protek 622",       /^(PITON )?MONITOR/],
    ["Ventilador a combustión 550 HP", /^VENTILADOR/, /HONDA|GX ?160/],
    ["Collar cervical",                /^COLLAR(IN)?\b(?!.*(NINO|PEDIATRIC))/],
    ["Mochila de trauma",              /^MOCHILA DE TRAUMA/],
    ["Kit manejo quemaduras",          /^(BOLSO|KIT).*QUEMADURA/],
    ["Destornillador Makita",          /^DESTORNILLADOR/, /MAKITA/],
    ["Tabla Espinal + Inmovilizadores Laterales", /^TABLA ESPINAL/],
    ["Siamesa de 125 a 110mm",         /^SIAMESA.*\b12[05]\D+110/],
    ["Piscina de abastecimiento 13.000 litros", /^PISCINA/],
    ["Camara termica",                 /^CAMARA TERM/],
    ["collar cervical pediatrico",     /^COLLAR/],
    ["Linterna Nightstick",            /^LINTERNA/, /NIGHTSTIC/],
    ["Cilindro de oxígeno",            /^CILINDRO.*OXIGENO/],
];

const LINEAS_MOBILIARIO = [
    ["Calefactor",             /^CALEFACTOR/],
    ["Cobertores 1 plaza",     /^CO[BV]ERTOR/],
    ["Colchones de 1 plaza",   /^COLCHON(ES)?\b(?!.*1\/2)/],
    ["Frazadas",               /^FRAZADA/],
    ["Cortinas roller",        /^(CORTINAS? )?ROLLER/],
    ["Literas de 1 plaza",     /^(LITERA|CAMAROTE)/],
    ["Cubre camas nuevos",     /^CUBRE ?CAMA/],
];

const LINEAS_TRABAJO = [
    ["CASCO F1",                   /^CASCO(?!.*FORESTAL)/, /\bF1\b/],
    ["CASCO BULLARD USTM RETRACK", /^CASCO(?!.*FORESTAL)/, /BULLAR|\bUSTM?\b/],
    ["CASCO FORESTAL",             /^CASCO.*FORESTAL/],
    ["CHAQUETILLA CONDUCTOR",      /^CHAQUETILLA/],
    ["CUBRE NUCA FORESTAL",        /^CUBRE ?NUCA/],
];

// Las cámaras del cuartel con su pantalla y su grabador: en el formato son un solo
// bien con un solo valor, así que la línea cuenta 1 sin importar cuántas piezas haya.
const KIT_CAMARAS = {
    nombre: "Kit Camaras de vigilancia",
    pieza: /^(LCD )?CAMARAS?( (DE )?VIGILANCIA)?$|^DVR\b/,
};

// Cantidad escrita dentro de la descripción ("6 Mangueras de 50mm", "Llaves de
// acopla (4)"): un ítem así vale por varias unidades. Un número seguido de una
// medida ("50 mm", "2 x 4") no es una cantidad.
const CANTIDAD_INICIAL = /^(\d{1,3})(?:\s*['’]\s*|\s+)(?!(?:mm|cms?|mts?|m|kg|grs?|g|lts?|l|litros?|ml|cc|psi|gpm|lpm|hp|v|volts?|w|watts?|x|pulgadas?|pies?)\b)(?=\p{L})/iu;
const CANTIDAD_FINAL   = /\s*\((\d{1,3})\)\s*$/;

function separarCantidad(descripcion) {
    const texto = String(descripcion ?? "").trim();
    for (const patron of [CANTIDAD_INICIAL, CANTIDAD_FINAL]) {
        const m = texto.match(patron);
        if (m && Number(m[1]) > 0) return { unidades: Number(m[1]), texto: texto.replace(patron, "").trim() };
    }
    return { unidades: 1, texto };
}

// Mismo nombre aunque cambien tildes, mayúsculas, espacios, signos o el plural
// ("PRO TECH" = "Protech", "Frazada" = "FRAZADAS")
function claveNombre(nombre) {
    return normalizarComparable(nombre).split(/[^A-Z0-9]+/)
        .map((palabra) => (palabra.length > 3 ? palabra.replace(/(ES|S|E)$/, "") : palabra)).join("");
}

const claveLinea = (hoja, nombre) => `${hoja}|${claveNombre(nombre)}`;

// Marca o modelo, salvo "Genérico"
const propio = (valor) => (/^GENERIC[OA]$/.test(normalizarComparable(valor ?? "")) ? null : cleanText(valor));

// "CAMA DE PLAZA" y "cama de  plaza" → "Cama de plaza"; "Taladro UBERMANN" queda igual
function comoFrase(texto) {
    const base = (texto === texto.toUpperCase() ? texto.toLowerCase() : texto).replace(/\s+/g, " ");
    return base.charAt(0).toUpperCase() + base.slice(1);
}

// La hoja UNIFORMES va en mayúsculas y sin tildes (la Ñ se conserva)
const enMayusculas = (texto) => texto.toUpperCase().normalize("NFD").replace(/[\u0300-\u0302\u0304-\u036f]/g, "").normalize("NFC");

// Nombres posibles para un ítem sin equivalencia, del más completo (descripción,
// marca y modelo) al más simple, sin repetir lo que la descripción ya dice.
function nombresPropios(item, descripcion) {
    const contiene = (a, b) => claveNombre(a).includes(claveNombre(b));
    const marca = propio(item.marca);
    const modelo = propio(item.modelo);

    const base = comoFrase(modelo && contiene(modelo, descripcion) ? modelo : descripcion);
    const conMarca = marca && !contiene(base, marca) ? `${base} ${marca}` : base;
    let completo = conMarca;
    if (modelo && !contiene(conMarca, modelo)) {
        completo = marca && contiene(modelo, marca) ? `${base} ${modelo}` : `${conMarca} ${modelo}`;
    }
    return [...new Set([completo, conMarca, base])];
}

// ── Conjuntos ──
// Un uniforme (chaqueta y pantalón) o un ERA (arnés y cilindro) es una sola línea
// del formato, con un solo valor, pero en el sistema cada pieza es un ítem. Se
// cuentan de a pares; la pieza que queda sin par sale en su propia línea.

function conjuntoUniforme(d, m, sub, marca) {
    const superior = /^CHAQUETA/.test(d);
    // TTRU es el código de los pantalones de Veridian (el de las chaquetas es CTRU)
    if (!superior && !/^(PANTALO|JARDINERA)/.test(d) && !/\bTTRU/.test(m)) return null;
    if (/CADETE|ASPIRANTE|CUARTEL|CONDUCTOR|GALA|PARADA/.test(d)) return null;

    const tipo = /FORESTAL/.test(d) || /VERIDIAN|\bRNX\b|RHINOX/.test(m) ? "FORESTAL"
        : /MULTIROL/.test(`${d} ${sub}`) ? "MULTIROL" : "ESTRUCTURAL";
    const apellido = marca ? ` ${enMayusculas(marca)}` : "";
    let nombre = `UNIFORME ${tipo}${apellido}`;
    if (tipo === "ESTRUCTURAL" && /\bL[IY]ON\b/.test(m)) nombre = "UNIFORMES DE TRABAJO LYON";
    if (/\bRNX\b|RHINOX/.test(m)) nombre = "UNIFORMES FORESTALES RHINOX";

    const pieza = superior ? "CHAQUETA" : /^JARDINERA/.test(d) ? "JARDINERA" : "PANTALON";
    return { nombre, lado: superior ? 0 : 1, suelta: `${pieza} ${tipo}${apellido}` };
}

function conjuntoEra(d, m) {
    const arnes = /^ARNES/.test(d);
    if (!arnes && !/^CILINDRO/.test(d)) return null;

    // TC-13F-80 es la aprobación NIOSH del Scott de 2216 PSI
    const psi = /2216|TC-13F-80/.test(m) ? "2216 PSI" : /4500|\b4\.5\b|\bG1\b/.test(m) ? "4500 PSI" : null;
    const marca = /SCOTT/.test(m) ? "Scott" : /\bMSA\b/.test(m) ? "MSA" : null;
    if (!psi || !marca) return null;

    const modelo = marca === "Scott" ? "Scott" : /\bG1\b/.test(m) ? "MSA G1" : "MSA FireHawk M7";
    return {
        nombre: `ERA ${modelo} ${psi}`,
        lado: arnes ? 0 : 1,
        suelta: arnes ? `Arnés ERA ${modelo} ${psi}` : `Cilindros ${marca} ${psi} (recambio)`,
    };
}

// Orden de las líneas dentro de su tabla: primero los conjuntos y las líneas del
// formato (su posición en las listas de arriba), después las que solo existen en el
// sistema y al final los insumos (trauma y contenido de bolsos).
const ORDEN = { CONJUNTO: -1, PRENDA: 100, SIN_EQUIVALENCIA: 1000, INSUMO: 2000 };

// Hoja, tabla y nombre(s) de línea que le tocan a un ítem
function clasificar(item) {
    const { texto } = separarCantidad(item.descripcion);
    const d   = normalizarComparable(texto);
    const m   = normalizarComparable(`${item.marca ?? ""} ${item.modelo ?? ""}`);
    const sub = normalizarComparable(item.subcategoria ?? "");
    const enCarro = item.ubicacion_tipo === "CARRO";
    const nombres = nombresPropios(item, texto);

    const buscar = (lineas, hoja, tabla = hoja) => {
        const orden = lineas.findIndex(([, porDescripcion, porMarca]) => porDescripcion.test(d) && (!porMarca || porMarca.test(m)));
        return orden < 0 ? null : { hoja, tabla, orden, nombres: [lineas[orden][0]] };
    };

    // Lo de categoría OTRO que no está en un carro es del cuartel: así el monitor de
    // un computador no se confunde con el pitón monitor
    if (item.categoria !== "OTRO" || enCarro) {
        const era = conjuntoEra(d, m);
        if (era) return { hoja: MENOR, tabla: MENOR, orden: ORDEN.CONJUNTO, conjunto: era };
        const linea = buscar(LINEAS_MENOR, MENOR);
        if (linea) return linea;
    }

    if (item.categoria === "COMUNICACION" || /^RADIOS?\b/.test(d)) {
        return { hoja: RADIO, tabla: RADIO, orden: ORDEN.SIN_EQUIVALENCIA, nombres };
    }

    const delCuartel = !enCarro && ["OTRO", "EPP"].includes(item.categoria);
    if (delCuartel) {
        if (KIT_CAMARAS.pieza.test(d)) return { hoja: MOBILIARIO, tabla: MOBILIARIO, orden: ORDEN.SIN_EQUIVALENCIA, nombres: [KIT_CAMARAS.nombre], esKit: true };
        const linea = buscar(LINEAS_MOBILIARIO, MOBILIARIO);
        if (linea) return linea;
        if (/^(SILLA|SILLON|MESA|ESCRITORIO|CAMA|VELADOR)/.test(d)) return { hoja: MOBILIARIO, tabla: MOBILIARIO, orden: ORDEN.SIN_EQUIVALENCIA, nombres };
    }

    if (item.categoria === "EPP" || /UNIFORME|DESFILE|^CINTURON BLANCO|^POLER(A|ON)|^ZAPATO/.test(d)) {
        const prenda = clasificarPrenda({ d, m, sub, marca: propio(item.marca), nombres: nombres.map(enMayusculas), buscar });
        if (prenda) return { hoja: UNIFORMES, ...prenda };
        if (!enCarro) return { hoja: UNIFORMES, tabla: TRABAJO, orden: ORDEN.SIN_EQUIVALENCIA, nombres: nombres.map(enMayusculas) };
    }

    if (delCuartel) return { hoja: MOBILIARIO, tabla: MOBILIARIO, orden: ORDEN.SIN_EQUIVALENCIA, nombres };
    const esInsumo = item.categoria === "TRAUMA" || /^(BOLSO|MOCHILA)/.test(sub);
    return { hoja: MENOR, tabla: MENOR, orden: esInsumo ? ORDEN.INSUMO : ORDEN.SIN_EQUIVALENCIA, nombres };
}

// Tabla y línea de una prenda, o null si no se reconoce como tal
function clasificarPrenda({ d, m, sub, marca, nombres, buscar }) {
    if (/DESFILE|PARADA|\bGALA\b|^CINTURON BLANCO/.test(d)) return { tabla: PARADA, orden: ORDEN.SIN_EQUIVALENCIA, nombres };
    if (/CUARTEL/.test(d)) {
        const esPolera = /POLERA/.test(`${d} ${sub}`);
        return { tabla: OTROS, orden: esPolera ? 0 : 1, nombres: [esPolera ? "POLERA CUARTEL" : "PANTALON CUARTEL"] };
    }
    if (/CADETE|ASPIRANTE|^POLER(A|ON)|^OVEROL|^ZAPATO/.test(d)) return { tabla: OTROS, orden: ORDEN.SIN_EQUIVALENCIA, nombres };

    const uniforme = conjuntoUniforme(d, m, sub, marca);
    if (uniforme) return { tabla: TRABAJO, orden: ORDEN.CONJUNTO, conjunto: uniforme };

    const linea = buscar(LINEAS_TRABAJO, UNIFORMES, TRABAJO);
    if (linea) return linea;

    // Una línea por marca, como los uniformes del formato
    const porMarca = (tipo, i) => ({ tabla: TRABAJO, orden: ORDEN.PRENDA + i, nombres: [enMayusculas(marca ? `${tipo} ${marca}` : tipo)] });
    if (/^BOTAS?.*FORESTAL/.test(d)) return porMarca("BOTAS FORESTALES", 1);
    if (/^BOTAS?($|.*ESTRU)/.test(d)) return porMarca("BOTAS ESTRUCTURALES", 0);
    if (/^GUANTES?($|.*ESTRU)/.test(d)) return porMarca("GUANTES ESTRUCTURALES", 2);
    if (/^ESCLAVINA/.test(d)) return porMarca("ESCLAVINA", 3);
    if (/^ANTIPARRA/.test(d)) return porMarca("ANTIPARRAS", 4);
    return null;
}

// Junta de a dos las piezas de un conjunto: primero las que están en el mismo lugar
// y después las que queden
function emparejar(primeras, segundas) {
    const libres = [...segundas];
    const pares = [];
    const juntar = (piezas, mismoLugar) => piezas.filter((a) => {
        const i = libres.findIndex((b) => !mismoLugar || a.lugar === b.lugar);
        if (i >= 0) pares.push([a, libres.splice(i, 1)[0]]);
        return i < 0;
    });
    const sinPar = juntar(juntar(primeras, true), false);
    return { pares, sueltas: [...sinPar, ...libres] };
}

// Agrupa los ítems en las líneas del formato. `anterior` son las líneas del informe
// del año anterior (Map por claveLinea): entre los nombres posibles de un ítem sin
// equivalencia se prefiere el que ya se usó.
function agruparEnLineas(items, anterior = new Map()) {
    const lineas = new Map();

    const sumar = ({ hoja, tabla, orden, nombres, esKit = false }, piezas, unidades = 1) => {
        const nombre = nombres.find((n) => anterior.has(claveLinea(hoja, n))) ?? nombres[0];
        const id = `${tabla}|${claveLinea(hoja, nombre)}`;
        if (!lineas.has(id)) {
            lineas.set(id, {
                clave: claveLinea(hoja, nombre), hoja, tabla, orden, esKit, escritos: new Map(),
                cantidad: 0, bajas: 0, carros: new Set(), fechas: new Set(),
            });
        }
        const linea = lineas.get(id);
        linea.escritos.set(nombre, (linea.escritos.get(nombre) ?? 0) + 1);
        linea.cantidad += unidades;
        if (piezas[0].estado === "BAJA") linea.bajas += unidades;
        for (const p of piezas) {
            if (p.ubicacion_tipo === "CARRO") linea.carros.add(p.ubicacion);
            linea.fechas.add(p.fecha_recepcion ?? null);
        }
    };

    const conjuntos = new Map();
    for (const item of items) {
        const destino = clasificar(item);
        const { unidades } = separarCantidad(item.descripcion);
        if (!destino.conjunto) { sumar(destino, [item], unidades); continue; }

        // Una pieza dada de baja solo hace par con otra dada de baja
        const id = `${destino.conjunto.nombre}|${item.estado === "BAJA"}`;
        if (!conjuntos.has(id)) conjuntos.set(id, { destino, lados: [[], []] });
        const pieza = { item, suelta: destino.conjunto.suelta, lugar: `${item.ubicacion_actual_id ?? ""}|${item.asignado_bombero_id ?? ""}` };
        for (let i = 0; i < unidades; i++) conjuntos.get(id).lados[destino.conjunto.lado].push(pieza);
    }
    for (const { destino, lados } of conjuntos.values()) {
        const { pares, sueltas } = emparejar(...lados);
        for (const par of pares) sumar({ ...destino, nombres: [destino.conjunto.nombre] }, par.map((p) => p.item));
        for (const p of sueltas) sumar({ ...destino, nombres: [p.suelta] }, [p.item]);
    }

    // Un kit cuenta 1, y solo está de baja si lo están todas sus piezas
    for (const linea of lineas.values()) {
        if (!linea.esKit) continue;
        linea.bajas = linea.bajas === linea.cantidad ? 1 : 0;
        linea.cantidad = 1;
    }

    return [...lineas.values()]
        // Si un nombre está escrito de varias formas, queda la más usada
        .map(({ escritos, esKit, ...linea }) => ({ ...linea, nombre: [...escritos].sort((a, b) => b[1] - a[1])[0][0] }))
        .sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, "es"));
}

module.exports = { MOBILIARIO, UNIFORMES, RADIO, MENOR, TRABAJO, PARADA, OTROS, separarCantidad, claveLinea, agruparEnLineas };
