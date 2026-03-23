# Plan de Implementación: Scanner App

Este plan detalla los pasos para construir la aplicación bajo la arquitectura Electron + Python recomendada.

## Fase 1: Setup del Entorno y Prototipo del Motor (Python)
**Objetivo**: Validar la conversión de DOCX/PDF/IMG a PDF Rasterizado.

1.  **Entorno Python**:
    *   Iniciar entorno virtual `venv`.
    *   Instalar dependencias: `pip install pdf2image img2pdf docx2pdf Pillow`.
    *   Descargar binarios de **Poppler for Windows** y colocar en `engine/vendor/poppler`.
2.  **Script de Conversión (`engine/converter.py`)**:
    *   Implementar clase `Rasterizer`:
        *   `process_docx(path)`: Usa `docx2pdf` para crear PDF temporal.
        *   `process_images(paths)`: Normaliza y convierte lista de imagenes a un solo PDF.
        *   `rasterize_pdf(path)`: Usa `pdf2image` para convertir PDF a lista de `PIL.Image` y luego `img2pdf` para re-ensamblar.
    *   Crear CLI wrapper con `argparse` para testear desde consola:
        *   `python app.py input.docx output_folder`
3.  **Validación**:
    *   Probar con PDF multipágina.
    *   Probar con DOCX con formato complejo.
    *   Verificar que el PDF resultante NO tiene texto seleccionable (ocr off).

## Fase 2: Desarrollo del Frontend (Electron)
**Objetivo**: Crear la UI funcional y sistema de Drag & Drop.

1.  **Scaffold**:
    *   `npm init electron-app@latest my-app -- --template=react-typescript`
2.  **UI Components**:
    *   **DropZone**: Area grande con eventos `onDragOver`, `onDrop`.
    *   **FileList**: Lista mapeando el estado de archivos (Pendiente, Procesando, Completado, Error).
    *   **ProgressBar**: Componente visual simple.
3.  **Lógica Main Process (Node)**:
    *   Implementar `ipcMain` handlers.
    *   Función `selectDestinationFolder()` usando `dialog.showOpenDialog`.

## Fase 3: Integración y Cola
**Objetivo**: Conectar UI con el Motor Python y manejar múltiples archivos.

1.  **Spawn Python**:
    *   Desde Electron Main, usar `child_process.spawn` apuntando al python del sistema (en dev via ruta absoluta) o al ejecutable (en prod).
    *   Definir protocolo JSON para stdout: `{ "file": "doc1.pdf", "status": "processing", "progress": 50 }`.
2.  **Gestión de Cola**:
    *   Implementar `QueueManager` en React o Main process para procesar archivos uno a uno (o max 2 paralelos).
3.  **Manejo de Errores**:
    *   Capturar stderr de Python.
    *   Mostrar alertas visuales en UI si falla la conversión.

## Fase 4: Empaquetado y Distribución (Offline)
**Objetivo**: Generar instalador .exe autocontenido.

1.  **Build Python**:
    *   Usar `pyinstaller --onefile --add-data "vendor/poppler;poppler" app.py` para generar `engine.exe`.
2.  **Build Electron**:
    *   Configurar `electron-builder`.
    *   Incluir `engine.exe` en `extraResources`.
    *   Ajustar lógica de path en runtime:
        ```javascript
        const enginePath = isDev 
          ? 'engine/app.py' 
          : path.join(process.resourcesPath, 'engine.exe');
        ```
3.  **Installer**:
    *   Generar NSIS installer o portable exe.
    *   Probar en una VM limpia de Windows (sin Python ni Node instalados).

## Cronograma Estimado
*   **Día 1**: Prototipo script Python + Pruebas Poppler.
*   **Día 2**: Setup Electron + UI Básica + Drag&Drop.
*   **Día 3**: Integración Node-Python + Cola de procesos.
*   **Día 4**: Empaquetado, pruebas en limpio y corrección de bugs.
