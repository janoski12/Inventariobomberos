// Lugares que se pueden revisar en cada carro y dónde quedan en su dibujo
// (components/DibujoCarro.jsx). Un lugar se enlaza con sus ítems por el texto de
// la gaveta/compartimiento (item.ubicacion_detalle), sin importar mayúsculas,
// tildes ni espacios de más.

const sinTildes = (texto) => String(texto).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export const claveLugar = (texto) => sinTildes(texto).trim().replace(/\s+/g, " ");

// Numeración de la compañía: impares al lado conductor, pares al lado copiloto;
// 1 y 2 van junto a la cabina, 3 y 4 en la parte de atrás. Cada cajonera queda
// debajo de la gaveta de su mismo número.
export const LUGARES = {
  "cabina":       { rotulo: "Cabina" },
  "techo":        { rotulo: "Techo" },
  "cuerpo bomba": { rotulo: "Bomba", posicion: "Parte trasera del carro" },
  "gaveta 1":     { rotulo: "G-1", posicion: "Lado conductor, adelante" },
  "gaveta 2":     { rotulo: "G-2", posicion: "Lado copiloto, adelante" },
  "gaveta 3":     { rotulo: "G-3", posicion: "Lado conductor, atrás" },
  "gaveta 4":     { rotulo: "G-4", posicion: "Lado copiloto, atrás" },
  "cajonera 1":   { rotulo: "C-1", posicion: "Lado conductor, adelante, bajo la gaveta 1" },
  "cajonera 2":   { rotulo: "C-2", posicion: "Lado copiloto, adelante, bajo la gaveta 2" },
  "cajonera 3":   { rotulo: "C-3", posicion: "Lado conductor, atrás, bajo la gaveta 3" },
  "cajonera 4":   { rotulo: "C-4", posicion: "Lado copiloto, atrás, bajo la gaveta 4" },
};

const AL_OTRO_LADO = {
  "gaveta 1": "gaveta 2",
  "gaveta 3": "gaveta 4",
  "cajonera 1": "cajonera 2",
  "cajonera 3": "cajonera 4",
};

// El lado copiloto es el reflejo del lado conductor, con los lugares pares
function reflejar(lateral) {
  const espejo = ([x, y, ancho, alto]) => [lateral.ancho - x - ancho, y, ancho, alto];
  return {
    ...lateral,
    zonas: lateral.zonas.map((z) => ({
      ...z,
      lugar: AL_OTRO_LADO[z.lugar] ?? z.lugar,
      ver: espejo(z.ver),
      tocar: espejo(z.tocar),
      placa: z.placa && [lateral.ancho - z.placa[0], z.placa[1]],
    })),
  };
}

function unidad(id, lateral, trasera) {
  return {
    id,
    vistas: [
      { ...lateral, id: "conductor", titulo: "Lado conductor" },
      { ...reflejar(lateral), id: "copiloto", titulo: "Lado copiloto" },
      { ...trasera, id: "trasera", titulo: "Atrás" },
    ],
  };
}

// Medidas en centímetros reales, en las coordenadas del dibujo: [x, y, ancho, alto].
//   ver:   lo que se ve del lugar (persiana, tapa...).
//   tocar: el área que responde al dedo, más grande que lo dibujado para que en
//          un celular ninguna baje de unos 44 px.
//   placa: centro del rótulo [x, y], si no va al centro de "ver".
//   tipo:  lo que pasa al tocarlo: se abre una "persiana", una "tapa" o las
//          "puertas", o sale el "chorro" del pitón monitor. El techo de la BX-10 no
//          tiene nada de eso, así que no lleva.
const UNIDADES = {
  b10: unidad(
    "b10",
    {
      ancho: 802, alto: 396,
      zonas: [
        { lugar: "techo",      ver: [342, 36, 422, 45],   tocar: [338, 0, 464, 110], placa: [564, 54], tipo: "chorro" },
        { lugar: "cabina",     ver: [15, 93, 328, 234],   tocar: [0, 88, 338, 308], placa: [198, 150], tipo: "puertas" },
        { lugar: "gaveta 1",   ver: [371, 119, 111, 153], tocar: [362, 112, 128, 163], tipo: "persiana" },
        { lugar: "gaveta 3",   ver: [656, 119, 102, 153], tocar: [648, 112, 130, 163], tipo: "persiana" },
        { lugar: "cajonera 1", ver: [374, 279, 106, 46],  tocar: [362, 277, 146, 119], tipo: "tapa" },
        { lugar: "cajonera 3", ver: [656, 279, 66, 44],   tocar: [632, 277, 146, 119], tipo: "tapa" },
      ],
    },
    {
      ancho: 270, alto: 396,
      zonas: [
        { lugar: "techo",        ver: [22, 42, 226, 39],   tocar: [0, 0, 270, 110], placa: [135, 54], tipo: "chorro" },
        { lugar: "cuerpo bomba", ver: [90, 116, 96, 146],  tocar: [80, 112, 116, 200], tipo: "persiana" },
      ],
    }
  ),
  bx10: unidad(
    "bx10",
    {
      ancho: 648, alto: 354,
      zonas: [
        { lugar: "techo",      ver: [292, 36, 326, 28],   tocar: [280, 0, 368, 98], placa: [452, 42] },
        { lugar: "cabina",     ver: [18, 80, 254, 157],   tocar: [0, 66, 280, 288], placa: [156, 123], tipo: "puertas" },
        { lugar: "gaveta 1",   ver: [297, 102, 145, 104], tocar: [284, 99, 162, 112], tipo: "persiana" },
        { lugar: "gaveta 3",   ver: [451, 102, 145, 104], tocar: [447, 99, 180, 112], tipo: "persiana" },
        { lugar: "cajonera 1", ver: [302, 219, 112, 57],  tocar: [284, 213, 138, 141], tipo: "tapa" },
        { lugar: "cajonera 3", ver: [549, 219, 62, 57],   tocar: [542, 213, 106, 141], tipo: "tapa" },
      ],
    },
    {
      ancho: 260, alto: 354,
      zonas: [
        { lugar: "techo",        ver: [18, 36, 224, 28],   tocar: [0, 0, 260, 98], placa: [130, 40] },
        { lugar: "cuerpo bomba", ver: [56, 108, 142, 142], tocar: [44, 100, 160, 190], tipo: "persiana" },
      ],
    }
  ),
};

// Dibujo de un carro según su nombre ("B-10", "BX-10"), o null si no tiene
export function dibujoDe(nombreCarro) {
  return UNIDADES[sinTildes(nombreCarro).replace(/[^a-z0-9]/g, "")] ?? null;
}

// Reparte las gavetas en uso entre las que tienen lugar en el dibujo
// (clave -> texto tal como está guardado) y las que hay que ofrecer aparte. Si dos
// textos distintos apuntan al mismo lugar ("Gaveta 1" y "gaveta 1"), el segundo
// va aparte: cada revisión se registra contra el texto exacto.
export function ubicarEnDibujo(dibujo, gavetas) {
  const conZona = new Set(dibujo.vistas.flatMap((v) => v.zonas.map((z) => z.lugar)));
  const enDibujo = new Map();
  const aparte = [];
  for (const gaveta of gavetas) {
    const clave = claveLugar(gaveta);
    if (conZona.has(clave) && !enDibujo.has(clave)) enDibujo.set(clave, gaveta);
    else aparte.push(gaveta);
  }
  return { enDibujo, aparte };
}
