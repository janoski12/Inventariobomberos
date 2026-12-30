# Manual de uso — Inventario CBT10

Guía para quienes operan el sistema de inventario de la 10ª Compañía en el día
a día. No hace falta saber nada técnico. La administración del sistema
(servidor, respaldos, cuentas de administrador y cambios al programa) sigue a
cargo del equipo que lo desarrolló. Ante cualquier problema que esta guía no
resuelva, contáctalo.

## Contenido

1. [Ingresar al sistema](#1-ingresar-al-sistema)
2. [Conceptos básicos](#2-conceptos-básicos)
3. [Buscar y consultar ítems](#3-buscar-y-consultar-ítems)
4. [Agregar un ítem nuevo](#4-agregar-un-ítem-nuevo)
5. [Entregar equipo a un bombero (acta de recepción)](#5-entregar-equipo-a-un-bombero-acta-de-recepción)
6. [Recibir equipo de vuelta (acta de devolución)](#6-recibir-equipo-de-vuelta-acta-de-devolución)
7. [Mover un ítem y cambiar su estado](#7-mover-un-ítem-y-cambiar-su-estado)
8. [Controles e inspecciones](#8-controles-e-inspecciones)
9. [Material de trauma](#9-material-de-trauma)
10. [Carros y revisión con QR](#10-carros-y-revisión-con-qr)
11. [Bomberos y ubicaciones](#11-bomberos-y-ubicaciones)
12. [Reportes: qué revisar cada semana](#12-reportes-qué-revisar-cada-semana)
13. [Excel: exportar e importar](#13-excel-exportar-e-importar)
14. [Problemas frecuentes](#14-problemas-frecuentes)

---

## 1. Ingresar al sistema

- Abre en el navegador (PC o teléfono conectado a la red del cuartel) la
  dirección del sistema, por ejemplo `http://192.168.1.10:3001`.
- Ingresa tu **usuario** y **contraseña**. Las cuentas las crea un
  administrador.
- **Primer ingreso:** la contraseña que te entregan es temporal. El sistema te
  pedirá elegir una nueva (mínimo 6 caracteres) antes de continuar.
- **Cambiar tu contraseña:** haz clic en tu nombre, arriba a la derecha.
- **¿Olvidaste tu contraseña?** En la pantalla de ingreso, si aparece el
  enlace, escribe el correo de tu cuenta y te llegará una contraseña temporal
  (válida 60 minutos). Si no aparece el enlace, o tu cuenta no tiene correo,
  pide a un administrador que te la restablezca.
- Tras **10 intentos fallidos**, la cuenta queda bloqueada **15 minutos**.
  Basta con esperar.
- **Salir:** botón *Salir*, arriba a la derecha. Hazlo siempre en equipos
  compartidos.

### Roles

| | Operador | Administrador |
|---|---|---|
| Ver, crear y editar inventario, bomberos, ubicaciones | ✔ | ✔ |
| Entregas y devoluciones con acta | ✔ | ✔ |
| Importación parcial desde Excel | ✔ | ✔ |
| Eliminar registros | — | ✔ |
| Gestionar cuentas de usuario | — | ✔ |
| Carga completa desde Excel y descarga del respaldo | — | ✔ |

## 2. Conceptos básicos

- **Ítem:** cada equipo o elemento físico (un casco, una radio, una mochila de
  trauma). Tiene un **código** que asigna el sistema según la categoría:
  `EPP-0001`, `TRM-0001` (trauma), `HRR-0001` (herramienta), `COM-0001`
  (comunicaciones), `OTR-0001` (otro).
- **Dónde está un ítem:** siempre en una de tres situaciones:
  - **Asignado a un bombero:** está bajo su custodia. Solo se llega aquí con
    un **acta de recepción firmada**.
  - **Ubicado en una ubicación:** bodega, sala, carro, casillero…
  - **Sin ubicar:** aparece en *Reportes → Items sin ubicar*.
- **Estado:** `OPERATIVO`, `MANTENCION`, `FUERA_SERVICIO` o `BAJA`.
- **Criticidad:** `BAJA`, `MEDIA` o `ALTA`. Indica qué tan grave es que falte o
  falle.
- **Historial:** todo cambio de ubicación, asignación o estado queda registrado
  en la ficha del ítem, con fecha y nombre de quien lo hizo.

> **Regla de oro:** un equipo en manos de un bombero **solo entra y sale de su
> custodia con un acta firmada**. El sistema no permite saltarse ese paso.

## 3. Buscar y consultar ítems

Menú **Inventario**:

- Escribe en el buscador parte del **código** o de la **descripción**.
- Filtra por estado, categoría, criticidad, bombero o ubicación. Al elegir un
  carro, aparece además un filtro por gaveta.
- Haz clic en un ítem para abrir su **ficha**: datos, dónde está, historial de
  movimientos, controles y, si la hay, el acta pendiente.

## 4. Agregar un ítem nuevo

Menú **Nuevo Ítem**:

1. Elige la **categoría**. El código se muestra solo y no se puede escribir.
2. Completa la **descripción** (obligatoria) y lo que sepas: subcategoría,
   marca, modelo, serie, talla y fecha de fabricación.
   - Al escribir marca, modelo, subcategoría o talla, el sistema sugiere las ya
     usadas. **Elige la sugerencia** en vez de escribirla de nuevo, para no
     crear variantes ("MSA" / "msa").
3. En **Asignación / Ubicación inicial**, indica dónde queda:
   - en una **ubicación** (si es un carro, también la gaveta o compartimiento), o
   - para un **bombero**: se genera el acta de recepción y el ítem queda
     asignado recién al subir el acta firmada (ver sección 5).

## 5. Entregar equipo a un bombero (acta de recepción)

Sirve para un ítem suelto o un **kit completo** (uniforme + botas + casco…) en
una sola acta.

1. Desde la **ficha del bombero** → *Entregar equipo*, o desde la **ficha del
   ítem** → *Asignar a bombero*.
2. Elige el bombero (si no viene ya elegido) y agrega los ítems con el
   buscador. Puedes agregar varios.
3. *Generar acta de entrega*. Se abre el **PDF del acta**: imprímelo.
4. Lo firma el voluntario que recibe. La firma del Capitán viene impresa.
5. Mientras tanto, los ítems aparecen como **pendientes de firma**. **Todavía
   no cambian de dueño.**
6. Con el acta firmada, desde la ficha del ítem o del bombero →
   *Subir documento firmado* → sube una **foto o escaneo** (PDF, JPG o PNG) →
   *Confirmar entrega*.
7. Recién ahí **todos** los ítems del acta quedan asignados. El documento
   firmado queda guardado y se puede ver desde el historial de cada ítem.

**¿Te equivocaste?** Mientras esté pendiente, usa *Cancelar solicitud* en el
aviso de acta pendiente, en la ficha del ítem o del bombero. Ningún ítem cambió de dueño.

Las actas pendientes de todos los bomberos se ven en **Reportes → Actas
pendientes de firma**. Revísalas seguido: un acta impresa y no subida deja el
equipo "en el aire".

## 6. Recibir equipo de vuelta (acta de devolución)

Cuando un bombero devuelve equipo (egreso, cambio de talla, reposición…):

1. Desde la **ficha del bombero** → *Devolver ítems*, o desde la **ficha del
   ítem** → *Iniciar devolución*.
2. Elige los ítems que devuelve y la **ubicación a la que vuelven** (p. ej.
   Bodega). Si es un carro, indica también la gaveta.
3. *Generar acta de devolución* → imprime, firma, y *Subir documento firmado*,
   igual que en la entrega.
4. Al confirmar, los ítems quedan en la ubicación indicada.

> Un ítem asignado a un bombero **no se puede mover directamente** a una
> ubicación: el botón *Mover a ubicación* no aparece hasta que se complete la
> devolución.

**Pasar un equipo de un bombero a otro:** se hace con *Asignar a bombero*
eligiendo al nuevo bombero. El acta la firma quien recibe.

## 7. Mover un ítem y cambiar su estado

En la ficha del ítem:

- **Mover a ubicación:** para ítems que **no** están en manos de un bombero
  (p. ej. de la bodega al Carro B-10, gaveta 3). Es inmediato y no requiere
  acta. Agrega una observación si ayuda a entender el motivo.
- **Cambiar estado:** p. ej. a `MANTENCION` cuando sale a reparación, o a
  `FUERA_SERVICIO` si está dañado. Indica el motivo en la observación.
- **Dar de baja:** cambia el estado a `BAJA`. **No elimines** ítems que
  existieron: al eliminar se borra todo su historial. Eliminar (solo admin) es
  para registros creados por error.
- **Editar datos:** corrige descripción, marca, modelo, serie, talla, etc. El
  código **no debería cambiarse**, porque el sistema lo asigna.

## 8. Controles e inspecciones

Para equipos que requieren revisión periódica (inspección, mantención,
certificación):

1. En la ficha del ítem, sección **Controles / Revisiones** → *Agregar control*:
   elige el tipo y la **fecha en que debe hacerse**.
2. Cuando se realice → *Registrar resultado*: fecha real y resultado
   (`APROBADO`, `RECHAZADO` o `PENDIENTE`).
3. Los controles **vencidos** y los de los **próximos 30 días** aparecen en
   **Reportes**.

## 9. Material de trauma

Menú **Trauma**: todos los ítems de categoría TRAUMA, ordenados por fecha de
vencimiento, con su estado (vigente, **por vencer** en 30 días, **vencido**).

- *Editar fechas:* fecha de recepción y de vencimiento.
- *Registrar uso:* cada vez que se ocupa material (emergencia, capacitación),
  anota la cantidad, el motivo y quién lo usó. Sirve para saber qué reponer.
- Botón para **exportar a Excel** el material de trauma con su historial de
  usos.

## 10. Carros y revisión con QR

Menú **Carros**: cada carro con sus ítems por gaveta, los ítems no operativos y
la última revisión.

### Revisión física (sin cuenta)

En **Carros** o en la ficha del carro → *QR de revisión* → imprime la etiqueta y
pégala dentro del carro. Es distinto del QR de la ficha.

Cualquier bombero lo escanea con su teléfono **conectado a la red del cuartel**
y elige cómo revisar:

- **Individual:** revisa por su cuenta.
- **En grupo:** recibe un **código** (por ejemplo, *KMR 482*) para dárselo a los
  demás.
- **Unirme a una revisión:** escribe el código que le dieron.

En los tres casos escribe primero su **N° de registro**, toca *Buscar* y confirma
que el nombre que aparece es el suyo. Se pregunta una sola vez, antes de empezar.

Luego, para revisar:

1. En el **dibujo del carro** (lado conductor, lado copiloto y atrás), toca un
   lugar: una gaveta (**G-1** a **G-4**), una cajonera (**C-1** a **C-4**), la
   cabina, el techo o el cuerpo bomba. Los números impares van al lado conductor
   y los pares al copiloto; 1 y 2 quedan junto a la cabina, 3 y 4 atrás. También
   se puede revisar **todo el carro** en una sola lista.
2. Marca los ítems con **Falla** o **Faltante**, con una observación si hace
   falta. Los demás quedan en **OK**. Luego, *Guardar revisión*.
3. Vuelve al dibujo para seguir con otro lugar, sin escanear de nuevo.

En el dibujo, un lugar en **verde agua** ya se revisó y está sin problemas; en
**naranjo**, ya se revisó y tiene ítems con falla o faltantes (el número dice
cuántos). En una revisión individual, las marcas son de las últimas 12 horas, de
cualquier persona.

**En grupo**, las marcas son las de ese grupo y se actualizan solas en todos los
teléfonos. Al abrir un lugar ya revisado se ve quién lo hizo. Cuando no queda
ninguno aparece **Revisión completa**: no hay que cerrarla. El código sirve por
12 horas; si alguien cierra la página o vuelve a escanear el QR, puede *Seguir
en la revisión* sin escribirlo de nuevo.

Solo pueden revisar los bomberos **activos** con su N° de registro cargado en
**Bomberos**. Si a alguien no lo encuentra, revisa ahí su ficha.

En la ficha del carro, el **historial** muestra cada revisión en grupo como una
sola, con su código, quiénes participaron y cuántos lugares alcanzaron a revisar.
Al tocarla se ve qué revisó cada persona.

Si se guardó una revisión **de prueba o por error**, un administrador puede
borrarla: la abre en el historial y toca *Eliminar revisión*. Una en grupo se
elimina completa. Los ítems no se borran: cada uno vuelve a mostrar el resultado
de su revisión anterior. No elimines las reales, son el registro de lo que se
encontró; para corregir un lugar basta con revisarlo de nuevo, porque vale la
última.

La revisión **no cambia el estado oficial** del ítem. El encargado de material
revisa los hallazgos en **Reportes → Fallas o faltantes en revisiones de
carros** (o en la ficha del carro) y, si corresponde, cambia el estado del ítem
como en la sección 7.

## 11. Bomberos y ubicaciones

- **Bomberos:** *Agregar bombero* con nombre, cargo, RUT y N° de registro (RUT
  y N° de registro no pueden repetirse). La **ficha del bombero** muestra todo
  lo que tiene asignado: es lo que hay que revisar cuando alguien deja la
  compañía, para hacer la devolución.
  - Cuando un bombero deja la compañía, cámbialo a **INACTIVO** en vez de
    eliminarlo, así se conserva su historial de actas.
- **Ubicaciones:** *Agregar ubicación* con nombre y tipo (BODEGA, SALA, CARRO,
  CASILLERO…). El tipo **CARRO** es el que aparece en el módulo Carros.
  - Botón *QR*: descarga una etiqueta que abre la ficha de esa ubicación (lo
    que contiene). Requiere iniciar sesión.
  - Una ubicación que ya no se usa se marca **inactiva**. No la elimines si
    tiene QR pegados: el QR dejaría de funcionar.

## 12. Reportes: qué revisar cada semana

Menú **Reportes**. Una rutina sugerida:

| Revisar | Qué hacer |
|---|---|
| **Actas pendientes de firma** | Conseguir la firma y subirla, o cancelar la solicitud si no corresponde. |
| **Fallas o faltantes en revisiones de carros** | Verificar el ítem y, si aplica, cambiar su estado o reponerlo. |
| **Controles vencidos / próximos** | Programar la inspección o mantención y registrar el resultado. |
| **Items sin ubicar** | Asignarles una ubicación. |
| **Trauma → por vencer / vencido** | Gestionar la reposición. |

## 13. Excel: exportar e importar

- **Exportar:** en **Inventario** → *Exportar reporte completo*. Descarga un
  Excel con varias hojas: inventario completo, trauma, asignados a bomberos y
  una por ubicación, listo para imprimir.
- **Inventario anual para la Comandancia:** en **Inventario** → *Exportar formato
  Comandancia*. Es el formato que se envía cada año, con sus siete hojas.
  - *Mobiliario y enseres*, *Uniformes*, *Radiocomunicación* y *Mat. menor* salen del
    inventario, con los ítems agrupados por tipo. Una chaqueta y un pantalón
    cuentan como **un** uniforme, y un arnés con su cilindro, como **un** ERA. Si la
    descripción dice la cantidad ("6 mangueras de 50 mm"), se cuentan las 6.
  - **Valor unitario:** se toma del informe del año anterior, que se carga una vez
    en esa misma ventana y queda guardado. Lo que no aparecía en ese informe sale
    en blanco. Cuando envíes el informe terminado, cárgalo ahí: el próximo año
    saldrá con esos valores.
  - *Inmuebles* y *Material mayor* se copian de ese mismo informe. Si algo cambió,
    corrígelo en el Excel.
  - *Cuentas* sale en blanco: los bancos, números de cuenta y montos se escriben a
    mano en el Excel. El sistema no los guarda.
  - **En amarillo** va lo que falta completar; el color se quita al escribir. Si es una
    cantidad, esa línea estaba en el informe anterior pero no tiene ítems en el
    sistema: escríbela o borra la fila.
  - En *BAJAS* van los ítems que pasaron a estado **Baja** en los últimos 12 meses.
    El N° de oficio se escribe a mano.
  - Antes de enviarlo, compara las cantidades con las del año anterior, que van en
    la misma fila.
- **Importar** (menú **Importar**): para cargar o actualizar muchos registros
  de una vez.
  - Descarga siempre la **plantilla** y usa sus encabezados exactos. Un Excel
    exportado **no sirve** para importar: tiene otros encabezados.
  - **Importación parcial** (ubicaciones, bomberos o ítems): crea los nuevos y
    actualiza los existentes. Una celda vacía **no borra** el dato actual.
  - Si hay un error (p. ej. un estado mal escrito o una fecha inválida), **no se
    importa nada** y se indica la hoja y la fila. Corrige y vuelve a subirlo.
  - Fechas: formato fecha de Excel, `AAAA-MM-DD` o `DD/MM/AAAA`.
  - **Carga completa** (solo admin): **reemplaza todo** y borra el historial.
    No se usa en la operación normal.

## 14. Problemas frecuentes

| Problema | Qué hacer |
|---|---|
| "Sesión inválida o expirada" | Vuelve a ingresar. Las sesiones duran 12 horas. |
| No puedo ingresar: "Demasiados intentos fallidos" | Espera 15 minutos. |
| No aparece *Mover a ubicación* | El ítem está asignado a un bombero o tiene un acta pendiente. Usa *Iniciar devolución*, o resuelve el acta pendiente. |
| "Ya hay una entrega pendiente de firma con…" | Ese ítem ya está en otra acta sin firmar. Súbela firmada o cancélala. |
| El QR del carro no abre en el teléfono | El teléfono debe estar en la **red WiFi del cuartel**. El sistema no es accesible desde internet. |
| No puedo eliminar un bombero o una ubicación | Tiene ítems asignados o está vinculado a una cuenta. Primero haz la devolución o mueve los ítems. |
| La importación dice que falta una columna | Usa los encabezados de la plantilla descargada desde el sistema. |
| El sistema no carga en ninguna parte | Contacta al equipo administrador (puede estar apagado el servidor). |

---

**Contacto del equipo administrador:** aparece al inicio del apartado
**Ayuda** del sistema (menú superior).
