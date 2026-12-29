import { useId, useState } from "react";

// Dibujos a escala de los carros (1 unidad del SVG = 1 cm). Aquí solo se dibuja:
// qué lugares existen y dónde se tocan está en utils/lugaresCarro.js, en estas
// mismas coordenadas.
//
// B-10:  plano lateral acotado del Iveco Magirus 160E30 (voladizos, distancia entre
//        ejes, anchos de persiana) y fotos de la unidad.
// BX-10: no hay plano; proporciones tomadas de sus fotos y de carros Renault
//        Midliner con la misma carrocería. Su vista trasera es aproximada.

const ROJO = "#b9191f";
const ROJO_OSCURO = "#8d1117";
const JUNTA = "#6f0c11"; // línea entre las piezas de la cabina
const BLANCO = "#eceeed";
const ALUMINIO = "#c3c9cc";
const ALUMINIO_OSCURO = "#8e969b";
const NEGRO = "#17191c";
const CHASIS = "#101214";
const VIDRIO = "#2c363d";
const INTERIOR = "#1b1f22";
const EQUIPO = "#4a5359";
const AMBAR = "#f3a32b";
const VERDE_MARCA = "#1fd0b4"; // con el que la compañía marca su material
const AGUA = "#8ccfec";
const AGUA_CLARA = "#c9ecf8";
const ESPUMA = "#f4fcff";

// ── Piezas comunes ──

function Rueda({ cx, cy, r }) {
  const pernos = Array.from({ length: 10 }, (_, i) => {
    const a = (i * Math.PI) / 5;
    return <circle key={i} cx={cx + Math.cos(a) * r * 0.4} cy={cy + Math.sin(a) * r * 0.4} r={r * 0.045} fill={NEGRO} />;
  });
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={NEGRO} />
      <circle cx={cx} cy={cy} r={r * 0.86} fill="none" stroke="#33383c" className="trazo" />
      <circle cx={cx} cy={cy} r={r * 0.6} fill={ALUMINIO} />
      <circle cx={cx} cy={cy} r={r * 0.5} fill={ALUMINIO_OSCURO} />
      {pernos}
      <circle cx={cx} cy={cy} r={r * 0.24} fill={BLANCO} />
    </g>
  );
}

function RuedaDoble({ x, y, ancho, alto }) {
  const surcos = Array.from({ length: Math.floor(alto / 9) }, (_, i) => `M${x} ${y + 6 + i * 9}h${ancho}`).join("");
  return (
    <g>
      <rect x={x} y={y} width={ancho} height={alto} rx="7" fill={NEGRO} />
      <path d={surcos} stroke="#2e3337" className="trazo" />
      <rect x={x + ancho / 2 - 2} y={y} width="4" height={alto} fill="#050606" />
    </g>
  );
}

// Escala vista de costado: dos largueros con los peldaños entre medio
function EscalaTendida({ x, y, largo, puntas }) {
  const peldanos = Array.from({ length: Math.floor(largo / 30) }, (_, i) => `M${x + 15 + i * 30} ${y + 4}v10`).join("");
  return (
    <g>
      <path d={peldanos} stroke={ALUMINIO_OSCURO} strokeWidth="4" />
      <rect x={x} y={y} width={largo} height="6" fill={ALUMINIO} />
      <rect x={x} y={y + 12} width={largo} height="6" fill={ALUMINIO} />
      {puntas && [x, x + largo - 16].map((px) => (
        <path key={px} d={`M${px} ${y}h16v6h-16zM${px} ${y + 12}h16v6h-16z`} fill={puntas} />
      ))}
    </g>
  );
}

function EscalaTrepar({ x, y, ancho, alto }) {
  const peldanos = Array.from({ length: Math.floor(alto / 26) }, (_, i) => `M${x} ${y + 20 + i * 26}h${ancho}`).join("");
  return (
    <path
      d={`M${x} ${y}v${alto}M${x + ancho} ${y}v${alto}${peldanos}`}
      stroke={ALUMINIO} strokeWidth="5" strokeLinecap="round" fill="none"
    />
  );
}

// Siluetas genéricas para que un compartimiento abierto no parezca vacío
function Carga({ ancho, alto }) {
  const r = Math.min(ancho / 7, alto / 6.5);
  const repisa = alto * 0.46;
  return (
    <g fill={EQUIPO}>
      <rect y={repisa} width={ancho} height="3" fill={ALUMINIO_OSCURO} />
      {[0.2, 0.4, 0.6].map((p) => (
        <g key={p}>
          <circle cx={ancho * p} cy={alto - r - 3} r={r} />
          <circle cx={ancho * p} cy={alto - r - 3} r={r * 0.35} fill={INTERIOR} />
        </g>
      ))}
      <rect x={ancho * 0.74} y={alto - r * 2 - 3} width={ancho * 0.2} height={r * 2} rx="2" />
      {[0.1, 0.27, 0.44].map((p) => (
        <rect key={p} x={ancho * p} y={repisa - r * 1.7} width={ancho * 0.12} height={r * 1.7} rx={ancho * 0.05} />
      ))}
      <rect x={ancho * 0.64} y={repisa - r * 1.3} width={ancho * 0.28} height={r * 1.3} rx="2" />
    </g>
  );
}

// El <svg> anidado recorta la persiana cuando sube, sin necesitar clipPath
function Persiana({ rect: [x, y, ancho, alto], abierta }) {
  const lamas = Array.from({ length: Math.floor((alto - 8) / 6) }, (_, i) => `M0 ${(i + 1) * 6}h${ancho}`).join("");
  return (
    <svg x={x} y={y} width={ancho} height={alto} viewBox={`0 0 ${ancho} ${alto}`}>
      <rect width={ancho} height={alto} fill={INTERIOR} />
      <Carga ancho={ancho} alto={alto} />
      <g className="persiana" style={abierta ? { transform: `translateY(${10 - alto}px)` } : undefined}>
        <rect width={ancho} height={alto} fill={ALUMINIO} />
        <path d={lamas} stroke="#98a0a5" className="trazo" />
        <rect y={alto - 8} width={ancho} height="8" fill={ALUMINIO_OSCURO} />
        <rect x={ancho / 2 - 15} y={alto - 6} width="30" height="4" rx="2" fill={NEGRO} />
      </g>
    </svg>
  );
}

// Tapa abatible de las cajoneras: se abre hacia abajo
function Tapa({ rect: [x, y, ancho, alto], abierta }) {
  return (
    <g>
      <rect x={x} y={y} width={ancho} height={alto} rx="3" fill={INTERIOR} />
      <path d={`M${x + 6} ${y + alto - 8}h${ancho - 12}`} stroke={EQUIPO} strokeWidth="12" strokeDasharray="9 3" />
      <g
        className="tapa"
        style={{ transformOrigin: `${x}px ${y + alto}px`, transform: abierta ? "scaleY(0.16)" : undefined }}
      >
        <rect x={x} y={y} width={ancho} height={alto} rx="3" fill={ROJO} stroke={ROJO_OSCURO} className="trazo" />
        <rect x={x + ancho / 2 - 9} y={y + 6} width="18" height="6" rx="2" fill={NEGRO} />
      </g>
    </g>
  );
}

// Una puerta de la cabina. Gira hacia afuera sobre su borde delantero (bisagra):
// vista de costado se angosta hacia él y deja ver el interior (children). La
// puerta es la misma cabina ya pintada, recortada con su forma, así que se lleva
// su ventana, su franja y su manilla.
function Puerta({ forma, bisagra, cabina, abierta, children }) {
  const recorte = useId();
  return (
    <g>
      <clipPath id={recorte}><path d={forma} /></clipPath>
      <g clipPath={`url(#${recorte})`}>
        <path d={forma} fill={INTERIOR} />
        {children}
      </g>
      <g className="puerta" style={{ transformOrigin: `${bisagra}px 0`, transform: abierta ? "scaleX(0.22)" : undefined }}>
        <g clipPath={`url(#${recorte})`}>{cabina}</g>
        <path d={forma} fill="none" stroke={JUNTA} className="trazo" />
      </g>
    </g>
  );
}

// Asiento visto de costado, mirando hacia adelante. (x, y): donde se juntan el
// respaldo y el cojín.
function Asiento({ x, y, piso }) {
  return (
    <g>
      <rect x={x - 36} y={y} width="26" height={piso - y} fill={EQUIPO} />
      <path
        d={`M${x - 42} ${y - 3} ${x - 2} ${y}M${x - 4} ${y - 10} ${x + 4} ${y - 66}M${x + 6} ${y - 84}v-6`}
        stroke={EQUIPO} strokeWidth="14" strokeLinecap="round" fill="none"
      />
    </g>
  );
}

function Volante({ x, y, piso }) {
  return (
    <path
      d={`M${x - 10} ${y - 9} ${x + 10} ${y + 7}M${x} ${y - 1} ${x - 14} ${piso}`}
      stroke={EQUIPO} strokeWidth="5" strokeLinecap="round" fill="none"
    />
  );
}

// ── Chorro del pitón monitor ──

// Cada línea de agua es un tren de guiones seguido de un vacío más largo que su
// trayectoria (que mide 100, ver pathLength). Lo que se anima es la posición del
// tren, y siempre avanza: al abrir sale por el pitón y al cerrar se corta y la cola
// se aleja. Por eso se cuentan las veces que se ha abierto, en vez de ir y volver
// entre dos posiciones, que metería el agua de vuelta en el pitón.
const TREN = 300;
const VACIO = 120;

// El patrón (guion, espacio, guion...) debe sumar un divisor de TREN. Un guion de
// largo 0 es una gota.
function guiones(patron) {
  const largo = patron.reduce((suma, n) => suma + n);
  const tren = Array.from({ length: TREN / largo }, () => patron).flat();
  tren[tren.length - 1] += VACIO;
  return tren.join(" ");
}

const MACIZO = guiones([300, 0]);
const BRILLOS = guiones([34, 7, 22, 5, 26, 6]);
const TIRAS = guiones([14, 9, 22, 12, 10, 8]);
const TIRAS_CORTAS = guiones([9, 11, 16, 8, 6, 10]);
const GOTAS = guiones([0, 13, 0, 19, 0, 18]);

function Chorro({ lineas, abierto }) {
  const [antes, setAntes] = useState(abierto);
  const [veces, setVeces] = useState(0);
  if (abierto !== antes) {
    setAntes(abierto);
    if (abierto) setVeces(veces + 1);
  }
  const avance = veces * (TREN + VACIO) + (abierto ? 0 : VACIO - 10);
  return (
    <g className={`chorro${abierto ? " chorro--abierto" : ""}`} fill="none" strokeLinecap="round">
      {lineas.map(([d, color, grosor, tren], i) => (
        <path
          key={i} d={d} pathLength="100" stroke={color} strokeWidth={grosor}
          strokeDasharray={tren} style={{ strokeDashoffset: -avance }}
        />
      ))}
    </g>
  );
}

// ── B-10 ──

// Las líneas salen juntas de la boquilla y se separan al alejarse. De costado pasan
// sobre la cabina y caen delante del carro; desde atrás se ve subir el agua y caer
// al otro lado del techo.
const CHORRO_LATERAL_B10 = [
  ["M344 43Q152 -18 -40 146", AGUA_CLARA, 6, GOTAS],
  ["M344 43Q152 -33 -40 48", AGUA_CLARA, 5, GOTAS],
  ["M344 43Q152 -22 -40 115", AGUA, 6, TIRAS_CORTAS],
  ["M344 43Q152 -30 -40 60", AGUA, 6, TIRAS],
  ["M344 43Q152 -26 -40 85", AGUA, 11, MACIZO],
  ["M344 43Q152 -28 -40 80", ESPUMA, 3.5, BRILLOS],
];
const CHORRO_TRASERO_B10 = [
  ["M155 50Q169 -18 192 84", AGUA_CLARA, 6, GOTAS],
  ["M155 50Q143 -44 120 84", AGUA_CLARA, 5, GOTAS],
  ["M155 50Q148 -24 136 84", AGUA, 6, TIRAS_CORTAS],
  ["M155 50Q162 -40 174 84", AGUA, 6, TIRAS],
  ["M155 50Q155 -32 155 84", AGUA, 11, MACIZO],
  ["M154 50Q154 -32 154 84", ESPUMA, 3.5, BRILLOS],
];

function CabinaB10() {
  return (
    <g>
      <path d="M16 268 15 222 22 183 50 104 62 93H326L334 102 343 172V268H331L319 327H217A66.5 66.5 0 0 0 84 320V268Z" fill={ROJO} />
      <path d="M230 236H343V268H331L319 327H230Z" fill={ROJO_OSCURO} opacity="0.45" />
      <path d="M15 222 22 186H34V268H16Z" fill={NEGRO} />
      <path d="M25 180 52 105H62L40 180Z" fill={VIDRIO} />
      <g fill={VIDRIO} stroke={VIDRIO} strokeWidth="5" strokeLinejoin="round">
        <path d="M76 113H147V173L67 190Z" />
        <rect x="165" y="113" width="53" height="73" />
        <rect x="241" y="113" width="68" height="73" />
      </g>
      <path d="M118 111h16l-20 70-16 3zM184 111h14l-18 77h-14zM268 111h18l-20 77h-18z" fill="#fff" opacity="0.09" />
      <path d="M90 111 84 188" stroke={NEGRO} strokeWidth="3" />
      <path d="M34 221H343" stroke={JUNTA} className="trazo" />
      <path d="M36 249H92V257H36ZM214 249H343V257H214Z" fill={BLANCO} />
      <rect x="131" y="225" width="23" height="12" rx="3" fill={NEGRO} />
      <rect x="293" y="225" width="23" height="12" rx="3" fill={NEGRO} />
    </g>
  );
}

function LateralB10({ copiloto, abierto }) {
  return (
    <g>
      <rect x="92" y="290" width="640" height="32" fill={CHASIS} />

      {/* Techo: escalas al lado copiloto, piscina al lado conductor, monitor adelante */}
      <path d="M404 66v18M700 66v18" stroke={ALUMINIO_OSCURO} strokeWidth="8" />
      <EscalaTendida x={232} y={58} largo={558} />
      <Chorro lineas={CHORRO_LATERAL_B10} abierto={abierto === "techo"} />
      <circle cx="393" cy="53" r="6" stroke={NEGRO} strokeWidth="3" fill="none" />
      <path d="M384 82V58L360 49" stroke={ROJO} strokeWidth="9" strokeLinejoin="round" fill="none" />
      <path d="M361 49.4 346 43.8" stroke={ALUMINIO} strokeWidth="11" />
      <path d="M376 65H392M375 81H393" stroke={ROJO_OSCURO} strokeWidth="5" />
      {!copiloto && (
        <g>
          <path d="M404 82q-6-34 20-34h262q24 0 20 34z" fill="#8a2f2c" />
          <path d="M424 56q120 10 270 2M416 68q140 8 286 0" stroke="#6b2220" className="trazo" fill="none" />
        </g>
      )}

      {/* Entre cabina y carrocería */}
      <rect x="338" y="104" width="30" height="196" fill={CHASIS} />
      <rect x="341" y="74" width="13" height="196" rx="4" fill="#363d42" />

      {/* Cabina */}
      <CabinaB10 />
      <Puerta
        forma="M69 101H155V255.6A71.5 71.5 0 0 0 110 268H56V185Z"
        bisagra={56} cabina={<CabinaB10 />} abierta={abierto === "cabina"}
      >
        <path d="M76 113H147V173L67 190Z" fill={VIDRIO} />
        <Asiento x={144} y={208} piso={252} />
        {!copiloto && <Volante x={92} y={194} piso={252} />}
        <path d="M56 252H155" stroke={ALUMINIO_OSCURO} strokeWidth="3" />
      </Puerta>
      <Puerta forma="M230 101H319V327H230Z" bisagra={230} cabina={<CabinaB10 />} abierta={abierto === "cabina"}>
        <rect x="241" y="113" width="68" height="73" fill={VIDRIO} />
        <Asiento x={306} y={208} piso={262} />
        <path d="M230 262H319M230 284H319M230 306H319" stroke={ALUMINIO_OSCURO} strokeWidth="3" />
      </Puerta>
      <path d="M58 108h8v24h-8z" fill={NEGRO} />
      <rect x="53" y="128" width="19" height="58" rx="5" fill={NEGRO} />
      <rect x="74" y="80" width="42" height="13" rx="5" fill="#d8382e" />
      <rect x="102" y="80" width="14" height="13" rx="5" fill={AMBAR} />
      <path d="M60 94V72" stroke={ALUMINIO_OSCURO} strokeWidth="4" />
      <path d="M52 56h14v20H52q-8-10 0-20z" fill={ALUMINIO} />

      {/* Parachoques y pisadera */}
      <path d="M14 268H92V327H32Q16 327 14 311Z" fill={BLANCO} />
      <path d="M52 282H90M52 296H88M52 310H86" stroke={ALUMINIO_OSCURO} className="trazo" />
      <rect x="15" y="278" width="28" height="23" rx="4" fill="#30363a" />
      <rect x="18" y="282" width="15" height="15" rx="3" fill="#f6f1cf" />
      <rect x="35" y="282" width="5" height="15" rx="2" fill={AMBAR} />
      <path d="M88 327A62.5 62.5 0 0 1 213 327Z" fill={CHASIS} />
      <path d="M84 327A66.5 66.5 0 0 1 217 327" stroke={BLANCO} strokeWidth="10" fill="none" />
      <Rueda cx={150.5} cy={320} r={52} />

      {/* Carrocería */}
      <rect x="364" y="81" width="404" height="192" fill={ROJO} />
      <rect x="364" y="81" width="404" height="24" fill={ALUMINIO} />
      <path d="M364 105H768" stroke={ALUMINIO_OSCURO} className="trazo" />
      <path d="M364 105h126v168H364zM649 105h119v168H649z" fill={ALUMINIO_OSCURO} />
      <g fill={ROJO_OSCURO}>
        {[132, 163, 194, 225].map((y) => <rect key={y} x="500" y={y} width="140" height="12" rx="6" />)}
      </g>
      <path d="M364 273H490V250H649V273H768V300L738 322 722 331H632V292Q632 264 604 264H536Q508 264 508 292V331H364Z" fill={BLANCO} />
      <path d="M508 331V292Q508 264 536 264H604Q632 264 632 292V331Z" fill={CHASIS} />
      <Rueda cx={569} cy={320} r={52} />
      <g fill={AMBAR}>
        <rect x="366" y="297" width="5" height="11" rx="1.5" />
        <rect x="484" y="297" width="5" height="11" rx="1.5" />
        <rect x="726" y="297" width="5" height="11" rx="1.5" />
      </g>
      <circle cx="748" cy="290" r="9" fill={ROJO_OSCURO} />
      <circle cx="748" cy="290" r="5" fill={ROJO} />

      {/* Columna trasera con las luces */}
      <rect x="764" y="81" width="16" height="211" rx="8" fill={BLANCO} />
      <g fill="#d8382e">
        {[108, 122, 230, 244, 258, 272].map((y) => <circle key={y} cx="779" cy={y} r="4.5" />)}
      </g>
    </g>
  );
}

function TraseraB10({ abierto }) {
  return (
    <g>
      <rect x="40" y="290" width="190" height="34" fill={CHASIS} />
      <RuedaDoble x={24} y={270} ancho={52} alto={102} />
      <RuedaDoble x={194} y={270} ancho={52} alto={102} />

      {/* Techo: piscina a la izquierda (lado conductor), monitor al medio, escalas a la derecha */}
      <Chorro lineas={CHORRO_TRASERO_B10} abierto={abierto === "techo"} />
      <path d="M24 82q-4-34 18-34h74q20 0 16 34z" fill="#8a2f2c" />
      <path d="M40 58q40 8 80 0" stroke="#6b2220" className="trazo" fill="none" />
      <path d="M180 58h64v6h-64zM180 70h64v6h-64z" fill={ALUMINIO} />
      <path d="M186 58v24M238 58v24" stroke={ALUMINIO_OSCURO} strokeWidth="5" />
      <circle cx="166" cy="55" r="6" stroke={NEGRO} strokeWidth="3" fill="none" />
      <path d="M155 82V54" stroke={ROJO} strokeWidth="9" />
      <circle cx="155" cy="52" r="8" fill={ROJO} />
      <path d="M147 65H163" stroke={ROJO_OSCURO} strokeWidth="5" />

      <rect x="21" y="81" width="228" height="214" fill={ROJO} />
      <rect x="30" y="81" width="210" height="24" fill={ALUMINIO} />
      <rect x="84" y="108" width="108" height="158" fill={ALUMINIO_OSCURO} />
      <rect x="30" y="266" width="210" height="29" fill={BLANCO} />
      <rect x="10" y="81" width="26" height="214" rx="11" fill={BLANCO} />
      <rect x="234" y="81" width="26" height="214" rx="11" fill={BLANCO} />
      <g fill="#d8382e">
        {[112, 128, 214, 230, 246, 262].map((y) => (
          <g key={y}>
            <circle cx="23" cy={y} r="6.5" />
            <circle cx="247" cy={y} r="6.5" />
          </g>
        ))}
      </g>
      <EscalaTrepar x={46} y={66} ancho={28} alto={206} />
      <rect x="14" y="300" width="242" height="17" rx="3" fill={BLANCO} />
      <rect x="20" y="304" width="24" height="9" rx="2" fill="#d8382e" />
      <rect x="226" y="304" width="24" height="9" rx="2" fill="#d8382e" />
      <circle cx="52" cy="281" r="10" fill={ROJO_OSCURO} />
      <circle cx="218" cy="281" r="10" fill={ROJO_OSCURO} />
    </g>
  );
}

// ── BX-10 ──

function CabinaBX10() {
  return (
    <g>
      <path d="M18 237 22 167 28 146 45 86 55 80H264Q272 80 272 88V237H173A60 60 0 0 0 101 237Z" fill={ROJO} />
      <path d="M45 87 55 80H264Q272 80 272 88Z" fill={BLANCO} />
      <path d="M176 192H272V237H176Z" fill={ROJO_OSCURO} opacity="0.4" />
      <path d="M29 145 46 90H55L42 145Z" fill={VIDRIO} />
      <g fill={VIDRIO} stroke={VIDRIO} strokeWidth="5" strokeLinejoin="round">
        <path d="M62 100H118V144H51Z" />
        <rect x="136" y="100" width="33" height="44" />
        <rect x="187" y="100" width="70" height="44" />
      </g>
      <path d="M94 98h14l-14 48H80zM148 98h9l-13 48h-9zM214 98h18l-14 48h-18z" fill="#fff" opacity="0.09" />
      <path d="M22 167H272V178H22ZM22 183H272V186H22Z" fill={BLANCO} />
      <rect x="104" y="168" width="19" height="8" rx="3" fill={NEGRO} />
      <rect x="241" y="168" width="19" height="8" rx="3" fill={NEGRO} />
    </g>
  );
}

function LateralBX10({ copiloto, abierto }) {
  return (
    <g>
      <rect x="66" y="252" width="544" height="28" fill={CHASIS} />

      {/* Techo: escalas al lado conductor (sobresalen atrás), cajón metálico al copiloto */}
      <path d="M296 56H614M304 56v9M400 56v9M508 56v9M606 56v9" stroke={ALUMINIO_OSCURO} strokeWidth="3" fill="none" />
      {copiloto ? (
        <g>
          <rect x="316" y="38" width="262" height="26" rx="2" fill={ALUMINIO} />
          <path d="M316 47H578M446 38V64" stroke={ALUMINIO_OSCURO} className="trazo" />
        </g>
      ) : (
        <g>
          <path d="M336 46v18M566 46v18" stroke={ALUMINIO_OSCURO} strokeWidth="8" />
          <EscalaTendida x={262} y={36} largo={378} puntas={VERDE_MARCA} />
        </g>
      )}

      {/* Cabina */}
      <CabinaBX10 />
      <Puerta
        forma="M57 90H128V216.6A64 64 0 0 0 89.6 237H45V146Z"
        bisagra={45} cabina={<CabinaBX10 />} abierta={abierto === "cabina"}
      >
        <path d="M62 100H118V144H51Z" fill={VIDRIO} />
        <Asiento x={118} y={190} piso={226} />
        {!copiloto && <Volante x={76} y={174} piso={226} />}
        <path d="M45 226H128" stroke={ALUMINIO_OSCURO} strokeWidth="3" />
      </Puerta>
      <Puerta forma="M177 90H265V237H177Z" bisagra={177} cabina={<CabinaBX10 />} abierta={abierto === "cabina"}>
        <rect x="187" y="100" width="70" height="44" fill={VIDRIO} />
        <Asiento x={253} y={190} piso={226} />
        <path d="M177 226H265" stroke={ALUMINIO_OSCURO} strokeWidth="3" />
      </Puerta>
      <rect x="37" y="94" width="15" height="17" rx="4" fill={NEGRO} />
      <rect x="37" y="115" width="15" height="33" rx="4" fill={NEGRO} />
      <path d="M54 90V152" stroke={ALUMINIO} strokeWidth="2.5" />
      <rect x="60" y="63" width="36" height="15" rx="6" fill="#2a8fe6" />
      <rect x="74" y="63" width="9" height="15" fill={BLANCO} />
      <rect x="17" y="196" width="6" height="13" rx="2" fill={AMBAR} />

      {/* Parachoques, pisaderas y rueda delantera */}
      <path d="M10 246H60V256H42V284H14Q10 284 10 280Z" fill={BLANCO} />
      <path d="M46 262H72M46 274H70" stroke={ALUMINIO} strokeWidth="4" />
      <path d="M206 243H262V250H206ZM206 262H262V269H206Z" fill={ROJO_OSCURO} />
      <path d="M80 280A57 57 0 0 1 194 280Z" fill={CHASIS} />
      <path d="M77 280A60 60 0 0 1 197 280" stroke={BLANCO} strokeWidth="8" fill="none" />
      <Rueda cx={137} cy={285} r={47} />

      {/* Carrocería */}
      <path d="M285 74 292 64H622V288H540V284A58 58 0 0 0 424 284V288H285Z" fill={ROJO} />
      <path d="M285 211H622V288H540V284A58 58 0 0 0 424 284V288H285Z" fill={ROJO_OSCURO} opacity="0.3" />
      <path d="M424 288V284A58 58 0 0 1 540 284V288Z" fill={CHASIS} />
      <Rueda cx={482} cy={285} r={47} />
      <path d="M292 98H601V210H292Z" fill={NEGRO} />
      <text
        x="452" y="89" textAnchor="middle" fontSize="21" letterSpacing="3" fill={BLANCO} className="rotulo-carro"
        transform={copiloto ? "translate(904 0) scale(-1 1)" : undefined}
      >
        CUERPO DE BOMBEROS
      </text>
      <rect x="616" y="64" width="6" height="224" fill={ALUMINIO} />
      <rect x="613" y="262" width="25" height="24" rx="3" fill={BLANCO} />
      <rect x="632" y="266" width="6" height="15" rx="2" fill="#d8382e" />
    </g>
  );
}

function TraseraBX10() {
  return (
    <g>
      <rect x="40" y="262" width="180" height="26" fill={CHASIS} />
      <RuedaDoble x={24} y={244} ancho={48} alto={88} />
      <RuedaDoble x={188} y={244} ancho={48} alto={88} />

      {/* Techo: escalas a la izquierda (lado conductor), cajón metálico a la derecha */}
      <path d="M20 36h62v6H20zM20 48h62v6H20z" fill={VERDE_MARCA} />
      <path d="M28 36v28M74 36v28" stroke={ALUMINIO_OSCURO} strokeWidth="5" />
      <rect x="112" y="38" width="112" height="26" rx="2" fill={ALUMINIO} />
      <rect x="118" y="43" width="100" height="17" fill={INTERIOR} />

      <rect x="10" y="64" width="240" height="206" rx="4" fill={ROJO} />
      <text x="122" y="93" textAnchor="middle" fontSize="25" letterSpacing="3" fill={BLANCO} className="rotulo-carro">
        BOMBEROS
      </text>
      <rect x="50" y="102" width="154" height="154" fill={NEGRO} />
      <g fill="#d8382e">
        <rect x="18" y="206" width="15" height="24" rx="3" />
        <rect x="227" y="206" width="15" height="24" rx="3" />
      </g>
      <g fill={AMBAR}>
        <rect x="18" y="190" width="15" height="14" rx="3" />
        <rect x="227" y="190" width="15" height="14" rx="3" />
        <circle cx="24" cy="80" r="7" />
        <circle cx="236" cy="80" r="7" />
      </g>
      <EscalaTrepar x={211} y={58} ancho={26} alto={200} />
      <rect x="6" y="262" width="248" height="25" rx="3" fill={BLANCO} />
      <circle cx="130" cy="280" r="7" fill={NEGRO} />
    </g>
  );
}

const DIBUJOS = {
  b10: { lateral: LateralB10, trasera: TraseraB10 },
  bx10: { lateral: LateralBX10, trasera: TraseraBX10 },
};

// Las puertas de la cabina y el chorro del monitor no están aquí: van dentro de cada
// vista, porque quedan detrás de otras partes del carro.
const PIEZAS = { persiana: Persiana, tapa: Tapa };

// Una vista del carro. "abierto" es la clave del lugar que se dibuja abierto. Es
// decorativo: lo que se toca son los botones de DiagramaCarro.
export default function DibujoCarro({ dibujo, vista, abierto }) {
  const copiloto = vista.id === "copiloto";
  const Fondo = DIBUJOS[dibujo.id][vista.id === "trasera" ? "trasera" : "lateral"];
  return (
    <svg className="dibujo-carro" viewBox={`0 0 ${vista.ancho} ${vista.alto}`} aria-hidden="true" focusable="false">
      <g transform={copiloto ? `translate(${vista.ancho} 0) scale(-1 1)` : undefined}>
        <Fondo copiloto={copiloto} abierto={abierto} />
      </g>
      {vista.zonas.map((z) => {
        const Pieza = PIEZAS[z.tipo];
        return Pieza && <Pieza key={z.lugar} rect={z.ver} abierta={abierto === z.lugar} />;
      })}
    </svg>
  );
}
