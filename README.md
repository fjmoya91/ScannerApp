# Scanner App

Editor de documentos **totalmente offline**: abre un documento, trabájalo con todas las
herramientas y guárdalo cuando esté listo.

La app gira alrededor de un **documento de trabajo**. Abres uno (o varios archivos que se
unen en el orden que tú elijas) y a partir de ahí encadenas operaciones sobre él —
reordenar páginas, editar el texto, mover imágenes, firmar, añadir el DNI, exportar — sin
tener que guardar y volver a cargar entre paso y paso. Cada cambio crea una versión, así
que siempre puedes **deshacer**.

Todas las operaciones son **sin pérdida**: las páginas se copian como objetos PDF, nunca se
vuelven a dibujar. Un documento puede pasar por unir → editar páginas → editar texto →
firmar y seguir teniendo su texto vectorial intacto. Sólo se rasteriza si tú lo pides
expresamente con «Aspecto escaneado».

## ✨ Herramientas

### 📂 Abrir y unir
- Arrastra PDF, Word e imágenes; **arrastra las filas para decidir el orden** en que se unen.
- «Añadir archivos» incorpora más documentos al que ya tienes abierto.
- Las imágenes se ajustan a una página A4 (vertical u horizontal según la foto).

### 📑 Páginas
- Miniaturas de todo el documento: **arrastra para reordenar**, clic para seleccionar
  varias, gira 90° o elimina.
- Los cambios se acumulan y se aplican de una vez, en una sola versión.

### ✏️ Editar (texto e imágenes)
- Detecta **todas las líneas de texto** de la página con su posición, fuente, tamaño,
  color, negrita y cursiva reales.
- Clic para reescribir, arrastrar para mover, laterales para cambiar el ancho de la
  caja, y barra de herramientas para cambiar **fuente, tamaño, color, negrita y cursiva**.
- **Añadir texto** nuevo en cualquier punto de la página.
- **Mover, redimensionar o borrar imágenes** (logos, sellos, fotos).
- El texto original se elimina de verdad (redacción del PDF), no se tapa con un parche.
- **Nunca desborda**: el texto se mide con las métricas reales de la fuente y se reparte en
  líneas o se reduce hasta caber en su caja o en la página, avisándote de lo que ha hecho.

#### El cuadro de texto
Funciona como el de PowerPoint:
- **Los laterales cambian el ancho.** Toda la altura de cada lado es tirador (14 px de
  franja, con su pastilla en medio), así que no hay que apuntar a un punto. Al ensanchar,
  el texto se reparte solo; se puede hacer mientras se escribe, sin perder el cursor.
- **El alto lo pone el texto**: la caja abraza siempre lo escrito. Antes el alto era fijo y,
  al ensanchar o escribir de más, quedaban renglones fuera del marco.
- **Un párrafo de varios renglones tiene ancho fijo** y el texto fluye dentro. **Un renglón
  suelto** (un título, una celda, un texto nuevo) crece al escribir y sólo baja con Intro;
  en cuanto se estira por un lateral pasa a ancho fijo. El motor recibe ese mismo modo
  (`wrap`), así que el PDF se corta exactamente donde se ve en pantalla.
- **«Texto seguido»** quita los saltos de renglón de un párrafo que los traía puestos a
  mano, para que vaya seguido y se reparta al ancho de la caja.
- **Teclado** con la caja seleccionada (sin estar escribiendo): Supr la quita, Intro entra a
  escribir, las flechas la mueven 1 px (10 con Mayús) y Esc la suelta. Escribiendo, Esc o
  Ctrl+Intro terminan.
- **Se ve lo que va a salir**: el texto original se tapa con la propia página **sin texto**
  (`background`, que el motor rasteriza sobre una copia redactada), no con un parche blanco.
  Al reescribir sólo se van las letras: las líneas de una tabla o el naranja de una celda
  siguen en el PDF, y antes desaparecían en pantalla mientras se editaba.
- **La barra tiene dos filas fijas**: arriba el documento (Aplicar, PDF, Escaneado), abajo el
  formato. En una sola fila se partía al seleccionar un texto y empujaba la página justo
  cuando se iba a pinchar en ella.
- El texto nuevo nace con la letra del **cuerpo** del documento (la que más letras lleva),
  no con la del primer texto de la página, que suele ser el título.

**Saltos de renglón del original.** Al leer un párrafo, cada corte de renglón se decide entre
espacio (se puede refluir) y salto fijo. Un renglón que se quedó corto no es por eso un
salto a mano —con texto en bandera casi ninguno llega al borde—: lo que lo dice es si la
**primera palabra del renglón siguiente cabía** al final de este. «aerotermia Panasonic 12
KW con» se cortó porque «aerotermo» no entraba; tomarlo por un salto fijo dejaba ese renglón
suelto por mucho que se ensanchara la caja. En columnas estrechas (menos del 25 % de la
página: direcciones, celdas) los saltos se siguen respetando siempre.

#### Fuentes
La app indexa **todas las fuentes instaladas en el equipo** leyendo la tabla `name` de cada
archivo `.ttf`, `.otf` y `.ttc` de `C:\Windows\Fonts` y de las fuentes del usuario (unas
200 familias en un Windows normal), incluyendo las de Office: Calibri, Cambria, Aptos,
Candara, Corbel, Constantia, Segoe UI, Consolas… El estilo (negrita/cursiva) se deduce de
los bits de la tabla `head`, así que funciona igual en un Windows en español, inglés o
francés. Orden de resolución al reescribir un texto:

1. La **misma familia y estilo** instalados en el equipo.
2. La fuente **incrustada en el propio PDF**, si cubre todos los caracteres escritos.
3. Una **equivalente métrica** conocida (Calibri↔Carlito, Cambria↔Caladea, Aptos→Calibri…)
   o, en último caso, una del mismo tipo (serif / paloseco / monoespaciada), avisando del
   cambio.

### 🧽 Borrar zonas
Lo que antes era pasar la página a imagen, borrar en Paint y volver a montar el PDF:
- **Arrastra** sobre la página para marcar un recuadro, **pulsa Supr** y queda en blanco.
  El recuadro se puede mover y estirar por sus tiradores antes de borrar.
- **Mayús + arrastrar** marca varias zonas, que se borran de una vez. Esc suelta la
  selección y **Ctrl+Z** deshace el último borrado (cada Supr es una versión).
- **Zoom** hasta el 300 % para afinar el recuadro en letra pequeña.
- **Relleno «color del papel»** (por defecto): un escaneo casi nunca es blanco puro y un
  parche #ffffff se ve como un agujero. Se toma la mediana de un anillo fino alrededor del
  recuadro — las letras que cruce son minoría y no la mueven, y dentro de una celda
  sombreada sale el sombreado. «Blanco» es la goma de Paint de siempre.
- Al terminar, «Descargar como escaneado» desde el mismo panel.

**Se borra de verdad, no se tapa.** Es una redacción de PyMuPDF: los píxeles de la imagen
quedan en blanco, el texto de debajo (una capa OCR también) desaparece y las líneas que
caen enteras dentro se quitan. Un parche blanco encima se vería igual, pero el NIF seguiría
dentro del fichero para quien levante el parche o copie el texto.

Tres cosas que no conviene deshacer:
- **Las líneas sólo se quitan si quedan dentro entera** (`REMOVE_IF_COVERED`). Con «si se
  tocan», borrar dentro de una celda se llevaba la tabla ENTERA: todos sus bordes suelen ser
  un único trazado.
- **La imagen vuelve a JPEG con las tablas del escáner.** Al borrar píxeles MuPDF reescribe
  la imagen sin pérdida y una página de 200 KB pasaba a casi 1 MB. Se recodifica con la
  MISMA cuantización y submuestreo que traía: mismo tamaño, y los bloques que no se tocaron
  salen prácticamente idénticos, así que borrar varias veces en la misma página no la
  degrada. Si la imagen no es RGB o gris de 8 bits sin máscara, se queda la copia sin
  pérdida: más grande, pero correcta.
- **Con un relleno que no es blanco, el parche se pinta medio punto más grande.** MuPDF
  deja en blanco todo píxel que la zona TOCA, y ese blanco asomaba como un marco finísimo
  alrededor del color del papel.

El motor devuelve la página ya borrada en la misma operación (sin lanzar Python otra vez) y
sólo la miniatura de esa página; mientras tanto la zona se pinta en pantalla con su relleno,
porque si borrar tardara dos segundos en verse, se volvería a pulsar. Para probarlo sin
Electron: `npx vite --mode browser` y `http://localhost:5175/?erase`.

### ✍️ Firmar
- **Firmar a mano**: se abre una hoja en blanco y firmas ahí mismo, con el ratón, el dedo o
  el lápiz. No hace falta ni escáner ni una foto de la firma.
- O **arrastra una imagen** de tu firma al panel (o haz clic para buscarla). Las dos vías
  valen y se pueden alternar. La imagen soltada viaja por su data URL y no por `File.path`:
  `path` sólo existe dentro de Electron —en el navegador, donde se prueba esto, no hay— y
  las versiones nuevas de Electron lo han retirado.
- Coloca la firma con un clic en la página y ajústala **sobre ella misma**: arrastrar para
  moverla, las esquinas para el tamaño y el tirador de arriba para girarla (se imanta a la
  horizontal). Colocar una firma es una decisión visual —que caiga sobre la línea del
  «Fdo.» y no la tape—, y con deslizadores en el panel de al lado hay que mirar a un sitio
  y juzgar en otro.
- Colorización a **azul bolígrafo** con fondo transparente, aunque la firma sea una foto.
- Se estampa **sin rasterizar** el documento.
- **Varios firmantes**: al estampar, la firma colocada se suelta —ya forma parte del
  documento— pero la imagen se conserva, para repetirla en otras páginas. «Añadir otra
  firma» vacía el panel para el siguiente firmante.
- **Descargar digitalizado**, sin salir de la pantalla de firma: el documento pasa a JPG y
  vuelve a PDF, como salido del escáner. Es una COPIA: a diferencia de «Aspecto escaneado»
  de la pestaña Exportar, no toca el documento de trabajo, que sigue editable.
- **Firmar desde el móvil**: la app enseña un QR, el firmante lo escanea con su teléfono y
  firma con el dedo o con el lápiz. Ver abajo.
- **Anexo DNI**: añade una página final con el anverso y el reverso, recortados y
  enderezados automáticamente con visión artificial (OpenCV).

#### «Firmar PDF»: firmar con certificado en un paso
Un acceso directo aparte en el escritorio, **«Firmar PDF»** (`Ctrl+Alt+F`), lanza la app con
`--firmar`. Sustituye a abrir el PDF en Adobe y firmar a mano:

- Pregunta el PDF nada más abrir (o se suelta el PDF **encima del icono** y no pregunta) y
  entra directa en **Firmar → Certificado digital**, en la página donde se firmó la última vez.
  Mientras el motor abre el documento (unos 3 s) se ve «Firmar PDF · Abriendo el documento…»,
  nunca la pantalla de inicio: la ventana nace con `?firmar=1` en la URL (`createWindow`).
- **La primera vez** se dibuja el recuadro y se pulsa «Firmar». Ese recuadro (posición,
  página, o «la última» si era la última de un documento de varias) queda guardado
  (`scannerapp.digital.recuadro` en el `localStorage`).
- **Desde la segunda**, con el recuadro guardado, el certificado y el estilo ya cargados,
  **firma sola** al abrir, una vez por documento, y guarda **sin preguntar** junto al
  original como `<nombre>_fdo.pdf` (la convención de la casa); si ya existe, `_fdo (2).pdf`,
  nunca pisa. Al acabar: «Abrir» o «Ver en la carpeta». Para cambiar el sitio de la firma
  basta moverla y firmar a mano: se recuerda la nueva.
- La firma lleva la **hora real** del equipo (y el sello de tiempo, si está activado). La
  app no admite antedatar.
- **Una sola instancia**: si la app ya está abierta, el acceso directo reutiliza esa ventana
  (`second-instance`). Dos procesos a la vez compartirían el `localStorage` y uno perdería lo
  que guarda el otro.
- También en el **botón derecho de cualquier PDF** del Explorador: «Firmar con certificado».
  En este PC sale al primer clic porque el 03/12/2026 se puso el **menú clásico** de Windows
  (a petición de Fran: el menú moderno de Windows 11 solo admite extensiones empaquetadas y
  firmadas, y lo demás lo esconde en «Mostrar más opciones»). Es la clave vacía
  `HKCU\Software\Classes\CLSID\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\InprocServer32`; se
  deshace borrando `…\CLSID\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}` y reiniciando el
  Explorador. Sin ella, la opción sigue en «Mostrar más opciones». La opción de firmar es
  una entrada en `HKCU\Software\Classes\SystemFileAssociations\.pdf\shell\ScannerAppFirmar` que deja
  `create_shortcut.ps1`: solo para este usuario y sin cambiar qué programa abre los PDF. Con
  varios PDF seleccionados no aparece (se firman de uno en uno).
- El código: `parseLaunch`/`resolveLaunch` y el IPC `launch-request`/`signed-path` en
  [main.ts](src/main/main.ts); la firma automática, en [SignTool.tsx](src/renderer/components/SignTool.tsx).

#### Firmar desde el móvil
El PC levanta un servidor mínimo **mientras dura el enlace** ([signServer.ts](src/main/signServer.ts)),
enseña un QR, y el teléfono abre la hoja de firma en su navegador.

El recorrido en el móvil es **ajustes → girar → hoja a pantalla completa**:
- **Se elige antes con qué se firma** (por defecto **pluma** y **punta fina**), en su propia
  pantalla y con una **muestra del trazo real** al lado ([MuestraTrazo](src/renderer/components/MuestraTrazo.tsx)):
  en la hoja ya no hay selectores, así que sin ver el trazo la elección sería a ciegas. La
  muestra usa el motor de verdad y dibuja **siempre el mismo recorrido**, para que comparar
  dos instrumentos compare el instrumento y no dos garabatos distintos.
- **Se pide girar** si la pantalla es más alta que ancha — se mira la FORMA, no la
  orientación del aparato: un iPad de pie es más ancho que muchos móviles tumbados. Hay
  salida discreta («firmar así igualmente»): con el bloqueo de rotación puesto, encerrar al
  firmante sería peor. No se intenta forzar la rotación: `screen.orientation.lock()` no
  existe en Safari de iOS.
- **La hoja es la pantalla entera** y los controles flotan en las esquinas, donde nadie
  firma. Una barra de 60 px se llevaría el 15 % del alto útil en horizontal.

⚠️ En la hoja del móvil, `relative` y `absolute` **no pueden convivir** en la misma clase:
son la misma propiedad y en la hoja de Tailwind gana `.relative` por orden de declaración,
no por cómo se escriban. Costó una hoja de altura CERO, sin sitio donde firmar. Es el MISMO `SignaturePad`
del ordenador, así que la tinta y los instrumentos son idénticos — y en un móvil sale
ganando: un Apple Pencil o un S Pen entregan **presión de verdad**, que el ratón no puede dar.

**El documento no viaja.** Al teléfono solo se le manda la hoja en blanco; de vuelta llega
el PNG de la firma. Ni el PDF ni ningún dato del cliente salen del equipo, que es lo que
hace esto razonable sobre una Wi-Fi cualquiera. De paso evita pedirle a nadie que busque
el «Fdo.» haciendo zoom en una pantalla de seis pulgadas.

Los frenos no son decorativos — esto escucha en la red local:
- **Token de 16 bytes en la ruta**, de **un solo uso** y con **10 minutos** de vida.
- El servidor **se apaga** al recibir la firma, al caducar o al cerrar la ventana: no queda
  nada escuchando entre firma y firma.
- Los estáticos se sirven **confinados a `build/renderer`** con la ruta normalizada; sin
  eso, un `/../../` serviría cualquier fichero del equipo a quien esté en la red.
- Cuerpo máximo de 8 MB y la firma se valida como PNG antes de aceptarla.

Dos cosas que hay que saber al empaquetar:
- **Vite compila con rutas relativas** (`./assets/…`). Servidas en `/f/<token>` el navegador
  las pide a `/f/assets/…` y la página sale EN BLANCO en el móvil: `paginaMovil()` las pasa
  a absolutas y de paso fija el zoom, porque un doble toque al firmar desviaba el trazo.
- Se elige la IP **más probable** (se penalizan VirtualBox, VMware, Docker, WSL, VPN) pero
  acertar siempre es imposible: el diálogo ofrece las demás. La primera vez Windows pregunta
  si permitir la app en la red — hay que decir que sí.

El transporte está aislado detrás de `abrir()` / `onFirma()`: el día que haga falta un
firmante **remoto**, se cambia por un relé en internet sin tocar ni la pantalla del móvil
ni la del PC. Eso sí, rompería el «todo offline», así que es una decisión, no un ajuste.

#### El trazo: bolígrafo, pluma o rotulador
Una firma hecha con el ratón es una mala imitación de un boli: una polilínea de ancho
constante a la que le faltan justo las cosas por las que el ojo distingue la tinta de una
línea de ordenador. `src/renderer/lib/ink.ts` dibuja los mismos puntos como los deja una
punta de verdad sobre el papel:

- **adelgaza y aclara con la velocidad**, y se empasta donde la mano frena;
- el **papel tiene grano**: la bola pinta las crestas de la fibra y se salta los valles, así
  que el relleno está picado y el borde sale mellado. Es lo que más se nota: sin ello, por
  bien que varíe el grosor, la línea sigue teniendo los dos bordes paralelos;
- el **caudal de tinta sube y baja** a lo largo del rasgo — pasajes cargados y otros
  pálidos. Esto es lo que se aprecia a tamaño real, porque el grano el ojo lo promedia;
- la **punta se levanta** al terminar y el rasgo muere afilado, no cortado en seco;
- en una **esquina cerrada** la mano frena y la tinta se empasta;
- un boli que llevaba un rato levantado **arranca seco** y tarda un centímetro en soltar;
- el **borde va difuminado** (la tinta se mete en la fibra) y los **bordes del trazo van más
  cargados que el centro**, que es el rasgo más reconocible de un bolígrafo;
- **microtemblor** de décimas de píxel: sin él la curva es demasiado perfecta;
- de vez en cuando, en una curva rápida, **la bola patina**.

Todo se pinta como huellas solapadas con mezcla `darken` sobre una hoja blanca opaca:
mínimo por canal, así que una huella que pasa dos veces por el mismo punto **no** lo
oscurece el doble, que es lo que hace que un trazo translúcido parezca un rotulador. Al
aceptar, la hoja se convierte en un PNG con transparencia invirtiendo esa mezcla, así que
se conserva la variación de densidad en vez de aplanarse a un azul plano.

Cuánto de cada cosa lo dice el **instrumento**, y no es un cambio de color — cada uno tiene
su física (`INSTRUMENTS`):

| | Bolígrafo | Pluma | Rotulador |
|---|---|---|---|
| Qué lo define | viscoso: deposita poco y patina | **plumín PLANO: el grosor lo manda la DIRECCIÓN del rasgo**, no la velocidad | ancho, plano de densidad, borde blando |
| Raíles en el borde | sí — hay una bola que empuja | no | no |
| Grano del papel | mucho | poco: la tinta líquida inunda la fibra | poco |
| Empastado al frenar | normal | **mucho** | poco |
| Final del rasgo | muere afilado | muere afilado | **corte a escuadra** (el fieltro no se levanta en punta) |
| Arranque seco / patinazos | sí | casi no | nunca |

El grano se pasa como una capa de `lighten` (máximo por canal) con una trama anclada al
lienzo: sobre el blanco no hace nada y sobre la tinta abre los poros. Al ser un máximo
contra una trama que no se mueve, **repasar dos veces la misma zona da el mismo
resultado** — por eso en vivo se aplica tramo a tramo (hay que verlo mientras se firma) y
al repintar entero se pasa una sola vez (`applyPaperGrain`), que costaba 300 ms por tramos
y el tirón se notaba al deshacer.

Tres cosas que no conviene deshacer:
- **El grosor de la punta se mide en fracción del ancho de la hoja, no en píxeles.** Se
  firma en una hoja de mil y pico píxeles y eso se estampa a un cuarto de un A4: con un
  radio absoluto, al documento llegaba un pelo de medio píxel. Los factores salen de la
  medida real: al 28 % de un A4 la firma ocupa **59 mm**, y un bolígrafo deja entre 0,35 y
  0,7 mm de tinta según la punta.
- **Por el centro de un trazo NO se ve el papel.** Lo claro está en los bordes, en el grano
  y en los saltos; el relleno va casi opaco (mediana de alfa **0,85**, con la mitad del
  trazo por encima). La variación de la tinta vive en el quinto superior de opacidad, no
  entre 0,3 y 0,9 — con eso último la firma se ve descolorida por muy bien que varíe.
  Ojo con las modulaciones: **multiplican**, así que un vaivén amplio no oscila alrededor
  del valor, lo baja de media y agua el trazo entero.
- **Los puntos se guardan en crudo y es el pincel quien los suaviza**, con la semilla del
  grano viajando con cada trazo. Así deshacer, cambiar de punta o redimensionar la ventana
  repintan exactamente el mismo trazo.
- **El lienzo se mide con `ResizeObserver`, no al montar.** La primera medida buena puede
  llegar después del primer render: midiendo una vez, la caja daba 0 y el lienzo se quedaba
  en el mínimo sin cubrir la hoja.

Para probarlo sin abrir Electron: `npx vite --mode browser` y entrar en
`http://localhost:5173/?pad` — sale el bloc, la tinta ya recortada y la herramienta
«Firmar» entera con el motor simulado.

### 💾 Nada se pierde por cerrar sin querer

La sesión vive en un temporal: cerrar el documento o la ventana lo borra, y con él las
firmas estampadas que no se hayan guardado. Ahora la app lo sabe — `savedCursor` en
`main.ts` recuerda qué versión llegó a un fichero del usuario— y **avisa antes de tirar el
trabajo**, tanto desde la ✕ del documento como desde la de la ventana, con el mismo
diálogo nativo. La cabecera lo dice antes de llegar ahí: «· sin guardar».

El aviso cuenta también **el trabajo en vuelo**: entre pulsar «Estampar» y el primer aviso
del motor, la versión con la firma todavía no existe, y cerrar ahí la borraba sin decir
nada. Y `savedCursor` se sella con la versión que se ESTABA guardando, no con la que haya
al terminar — si no, deshacer durante el guardado marcaba como guardada una versión
distinta de la que fue al fichero, y el aviso callaba.

Deliberadamente **no hay «guardar y salir»**: obliga a encadenar el diálogo de guardado con
una operación del motor que es asíncrona, y una app que no se deja cerrar es peor que la
que avisa. Y **«Descargar digitalizado» NO cuenta como guardar**: es una copia aplanada, el
documento editable sigue sin estar en ningún sitio.

## 📤 Exportar
- **Guardar como PDF** con todo intacto.
- **Exportar a JPG/PNG**, una imagen por página, de 100 a 400 DPI.
- **Aspecto escaneado**: convierte cada página en imagen para que nada sea seleccionable ni
  copiable. Hazlo al final, porque después ya no se puede editar el texto.

## 🛠️ Stack

- **Frontend**: Electron + React + TypeScript + TailwindCSS.
- **Motor**: Python 3.11+, con **PyMuPDF** como núcleo (lectura, redacción, composición y
  render), más `Pillow`, `OpenCV`, `pypdf`, `img2pdf` y `docx2pdf`.
- El proceso principal de Electron gestiona la sesión: carpeta temporal, versiones
  `v1…vN`, cola de operaciones y deshacer/rehacer.

### Arquitectura del motor
| Archivo | Cometido |
|---|---|
| `engine/document.py` | Documento de trabajo: cargar/unir, miniaturas, plan de páginas, borrar zonas, estampar firma, DNI, rasterizar, exportar. |
| `engine/text_editor.py` | Contenido de la página: detectar líneas y imágenes, y volver a escribirlas con auto-ajuste. |
| `engine/fonts.py` | Índice de las fuentes del sistema y resolución de la fuente de cada texto. |
| `engine/converter.py` | Funciones heredadas (rasterizado, recorte de DNI). |
| `engine/app.py` | Punto de entrada: `--command doc` y `--command edit`, ambos con un JSON de órdenes. |

## 🚀 Desarrollo

### Requisitos
- Node.js 18+
- Python 3.11+ accesible como `python` en el PATH
- Microsoft Word sólo si vas a abrir archivos `.docx`

> Poppler ya **no** es necesario para el flujo principal: todo el render pasa por PyMuPDF.

### Instalación
```bash
npm install
```
```bash
pip install -r engine/requirements.txt
```

### Ejecutar en desarrollo
```bash
npm run dev
```

### Construir e instalar
```bash
npm run build
```
Genera `dist/win-unpacked/Scanner App.exe` (portable) y `dist/Scanner App Setup X.Y.Z.exe`
(instalador). Para dejar los accesos directos en el escritorio («ScannerApp» y «Firmar PDF»,
`Ctrl+Alt+F`) y el «Firmar con certificado» del botón derecho, **después de cada compilación**:
```bash
powershell -ExecutionPolicy Bypass -File create_shortcut.ps1
```
Desde la app de escritorio de Claude, que es un paquete MSIX, lo que escribe en el registro
(`HKCU`) puede quedarse en el registro privado de Claude, que el Explorador no ve. Por eso se
lanza fuera de ella: desde una PowerShell normal, o con
`Invoke-CimMethod Win32_Process Create`, como se hizo el 02/12/2026.

## 📖 Documentación adicional
- [Guía para Desarrolladores](docs/DEVELOPER_GUIDE.md)
- [Arquitectura Técnica](docs/ARCHITECTURE.md)

---
Desarrollado con ❤️ para máxima privacidad y seguridad offline.
