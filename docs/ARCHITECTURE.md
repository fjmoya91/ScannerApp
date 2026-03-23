# Arquitectura: Scanner App

## 1. Visión General
La **Scanner App** es una aplicación de escritorio para Windows diseñada para "rasterizar" documentos (PDF, DOCX, Imágenes) convirtiéndolos en parias de imágenes no editables (PDF de solo imagen). La arquitectura prioriza la facilidad de uso (Drag & Drop), la robustez del procesamiento de archivos, y la autonomía total (Offline).

## 2. Arquitectura Recomendada: Electron + Python Engine
Esta arquitectura híbrida aprovecha lo mejor de dos mundos: la moderna y flexible interfaz de usuario de las tecnologías web y la potencia de procesamiento de documentos del ecosistema Python.

### Componentes Principales

1.  **Frontend (UI Player)**:
    *   **Tecnología**: Electron (framework), React (librería UI), TailwindCSS (estilos).
    *   **Responsabilidad**: Gestión de la ventana, Drag & Drop, feedback visual (barras de progreso), selección de carpetas y orquestación de comandos.
    *   **Justificación**: Facilita una UI "mínima" y moderna con animaciones y UX superior.

2.  **Conversion Engine (Background Service)**:
    *   **Tecnología**: Python 3.11+, empaquetado como ejecutable independiente (.exe) usando PyInstaller.
    *   **Responsabilidad**: Recepción de rutas de archivos, ejecución de la lógica de conversión (DOCX->PDF, PDF->IMG, IMG->PDF), manejo de errores.
    *   **Justificación**: Las librerías de Python para manipulación de documentos son superiores en facilidad de implementación y capacidades Open Source en comparación con .NET (donde muchas son de pago como Aspose).

3.  **Comunicación**:
    *   IPC (Inter-Process Communication) vía `stdin`/`stdout`. Electron lanza el ejecutable de Python como un `child_process`, enviando argumentos (rutas, config) y escuchando eventos de progreso/resultado en formato JSON.

### Stack Tecnológico
*   **Runtime UI**: Electron 28+
*   **Lenguaje UI**: TypeScript / React
*   **Motor Lógico**: Python
*   **Librerías Python Clave**:
    *   `pdf2image`: Renderizado de PDF a bitmaps (Wrapper de Poppler).
    *   `img2pdf`: Ensamblado de imágenes a PDF sin re-compresión destructiva.
    *   `docx2pdf` / `comtypes`: Automatización de MS Word para conversión fiel de .docx.
    *   `Pillow (PIL)`: Normalización y procesado de imágenes.
*   **Binarios Externos**:
    *   `Poppler`: Necesario para `pdf2image`. Se debe incluir ("vendorizar") dentro de la build de la app.

### Estructura de Proyecto Sugerida
```text
ScannerApp/
├── src/                  # Código fuente UI (Electron/React)
│   ├── main/             # Proceso principal de Electron
│   ├── renderer/         # UI React
│   └── shared/           # Tipos compartidos
├── engine/               # Código fuente Python
│   ├── app.py            # Entrypoint CLI
│   ├── converter.py      # Lógica de conversión
│   ├── requirements.txt
│   └── vendor/           # Binarios de Poppler (Windows)
├── dist/                 # Builds finales
└── package.json
```

## 3. Arquitectura Alternativa: .NET 8 (WPF / WinUI 3)
Una aproximación nativa pura.
*   **Tecnología**: C# con .NET 8 usando WPF para la UI.
*   **Librerías**: `PdfiumViewer` (Open source, wrapper de PDFium de Google) para rasterizar, `Microsoft.Office.Interop.Word` para DOCX.
*   **Pros**: Ejecutable único más pequeño, menor consumo de RAM (sin Chromium), integración nativa perfecta.
*   **Contras**: Desarrollo de UI moderna es más costoso que en HTML/CSS. Manejo de dependencias (PDFium DLLs) puede ser tedioso.
*   **Decisión**: Se mantiene Electron+Python como recomendada por la flexibilidad en el procesamiento de imágenes y la rapidez de desarrollo de la UI.

## 4. Gestión de Cola y Progreso
Para evitar congelar la UI durante procesos pesados (conversión de documentos grandes):
1.  **Frontend**: Mantiene una `state queue` de archivos.
2.  **Worker**: El proceso de Node.js (Main Process) gestiona una "pool" limitada de subprocesos de Python (ej. 1 o 2 concurrentes) para no saturar la CPU.
3.  **Feedback**: Python reporta progreso (ej. "Página 5/20") vía stdout. Electron captura esto y actualiza la barra de progreso de la UI en tiempo real.

## 5. Estrategia de Archivos Salida
*   Se crea un archivo temporal para pasos intermedios en `%TEMP%` que se limpia automáticamente.
*   El archivo final se escribe atómicamente en la carpeta destino con el sufijo `_SCAN.pdf`.
