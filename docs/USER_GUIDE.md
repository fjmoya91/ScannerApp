# Guía de Uso: Scanner App v1.0

## Instalación
1.  Descomprimir el archivo `ScannerApp_v1.0.zip` en cualquier carpeta de su PC (ej. Escritorio).
2.  No se requiere instalación (versión Portable) o ejecutar `ScannerApp-Setup.exe` si es instalador.
3.  **Requisito previo**: Para convertir archivos Word (.docx), debe tener instalado Microsoft Word en el equipo.

## Cómo Usar la Aplicación

### Paso 1: Abrir la App
Haga doble clic en el icono "Scanner App". Se abrirá una ventana pequeña con una zona central.

### Paso 2: Cargar Archivos
Tiene dos opciones:
*   **Arrastrar y Soltar**: Seleccione sus archivos (PDF, Word o Imagen) y suéltelos dentro del recuadro punteado de la aplicación.
*   **Botón Explorar**: Haga clic en el área central para abrir el explorador de archivos y seleccionar los documentos.

### Paso 3: Configurar Destino
Al cargar los archivos, aparecerá el botón **"Convertir"**. Púlselo.
Se abrirá una ventana pidiéndole dónde quiere guardar los archivos resultantes. Seleccione una carpeta y pulse "Aceptar".

### Paso 4: Esperar Conversión
La aplicación procesará uno a uno los archivos.
*   Verá una barra de progreso azul avanzando.
*   **Nota**: Los archivos Word pueden tardar unos segundos extra en iniciar mientras se abre el proceso en segundo plano.

### Paso 5: Finalización
Al terminar, verá un mensaje de "Completado".
Puede hacer clic en **"Abrir Carpeta"** para ver sus nuevos archivos PDF escaneados.

## Preguntas Frecuentes

**¿Por qué el texto se ve un poco borroso?**
Para simular un escáner real y evitar que el texto sea editable, convertimos todo a imagen. La calidad está ajustada a 200 DPI para equilibrar legibilidad y tamaño de archivo.

**¿Puedo convertir un Excel?**
No, actualmente solo soportamos PDF, DOCX (Word) e Imágenes (JPG/PNG).

**Me sale "Error de Conversión" en un Word.**
Asegúrese de que el archivo Word no esté protegido con contraseña y que tenga Microsoft Word instalado y activado en su equipo.

## Novedades 2.3

### Editar (como en Acrobat Pro)
- **Varios a la vez**: arrastra sobre una zona vacía de la página para seleccionar todo lo que toque el recuadro, o usa Mayús/Ctrl + clic para añadir o quitar. Lo seleccionado se mueve junto (arrastrando o con las flechas; Mayús = 10 px).
- **Guías de alineación**: al mover, los bordes y el centro se pegan a los de los demás objetos y al centro de la página, y aparece una línea magenta. Mantén **Alt** para moverlo sin que se pegue.
- **Alinear y distribuir**: con varios seleccionados, la barra ofrece alinear a la izquierda, centro, derecha, arriba, medio y abajo, y repartir con el mismo hueco (3 o más).
- **Formato en bloque**: con varios textos seleccionados, la letra, el tamaño, el color, la negrita y la alineación se cambian en todos.
- **Copiar, cortar, pegar y duplicar**: Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+D (también con el botón derecho, que pega donde se hizo clic). Se puede pegar en otra página.
- **Deshacer lo que aún no se ha aplicado**: Ctrl+Z / Ctrl+Y (y los botones de arriba) deshacen primero los cambios del editor y, cuando no queda ninguno, los del documento.
- **Añadir imagen**: botón «Imagen» o soltar un PNG/JPG sobre la página. Las imágenes se estiran por cualquiera de sus cuatro esquinas sin deformarse.
- **Zoom** (− / % / +, o Ctrl + rueda) y **contornos** para ver todas las cajas editables.

### Firmar con certificado digital
En «Firmar», pestaña **Certificado digital**:
1. Elige el certificado: los instalados en Windows (FNMT, representación, DNIe…) o un archivo .pfx/.p12 con su contraseña.
2. Arrastra sobre la página el recuadro de la firma (o un clic para ponerlo de tamaño normal), o marca «Firma invisible».
3. Elige la apariencia (nombre, «Firmado digitalmente por…» con la fecha, o tu firma manuscrita), motivo y ubicación, y si quieres bloquear el documento o añadir sello de tiempo (necesita Internet).
4. «Firmar y guardar…» crea un PDF firmado aparte (PAdES, SHA-256). El documento abierto sigue siendo editable; el firmado no debe modificarse o la firma dejará de ser válida.

Con un certificado instalado la clave nunca sale de Windows: si está protegido con PIN (DNIe, tarjeta), Windows lo pedirá en su propia ventana.
