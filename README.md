# Scanner App

Digitalizador de documentos robusto, seguro y **totalmente offline**.

Esta aplicación permite rasterizar documentos (PDF, DOCX, Imágenes) convirtiéndolos en PDFs no editables, ideal para asegurar la integridad de documentos compartidos. Además, incluye un avanzado sistema de generación de anexos con firma digital y procesamiento de DNI.

## ✨ Características Principales

### 📤 Escáner de Documentos
- **Multiformato**: Soporta PDF, DOCX, JPG, PNG.
- **Rasterización**: Convierte cualquier documento en una serie de imágenes ensambladas en un PDF final sin texto seleccionable.
- **Procesamiento por Lotes**: Cola de trabajo para procesar múltiples archivos secuencialmente.

### ✍️ Generador de Anexos (Signer Mode)
- **Vista Previa Interactiva**: Visualiza el documento antes de procesarlo.
- **Posicionamiento de Firma**: Elige exactamente dónde colocar la firma haciendo clic en la vista previa.
- **Detección Inteligente**: Posiciona automáticamente la firma detectando palabras clave como "EL CEDENTE".
- **Colorización de Firma**: Convierte firmas escaneadas a un tono azul bolígrafo profesional.
- **Procesado de DNI**:
    - Carga fotos del anverso y reverso del DNI.
    - **Auto-Cropping**: Recorte y enderezado automático del DNI mediante visión artificial (OpenCV).
    - Generación automática de página de anexo con el DNI.

## 🛠️ Stack Tecnológico
- **Frontend**: Electron + React + TypeScript + TailwindCSS.
- **Backend (Engine)**: Python 3.11+.
- **Librerías Clave**:
    - Python: `pdf2image`, `img2pdf`, `OpenCV`, `pdfminer.six`, `Pillow`.
    - UI: `Lucide React`, `Vite`.

## 🚀 Desarrollo

### Requisitos
- Node.js 18+
- Python 3.11+
- Poppler (instalar o colocar en `engine/vendor/poppler`)

### Instalación
1. Clonar el repositorio.
2. Instalar dependencias de Node:
   ```bash
   npm install
   ```
3. Instalar dependencias de Python:
   ```bash
   pip install -r engine/requirements.txt
   ```

### Ejecutar en Desarrollo
```bash
npm run dev
```

### Construcción (Build)
```bash
npm run build
```

## 📖 Documentación Adicional
- [Guía para Desarrolladores](docs/DEVELOPER_GUIDE.md): Detalles técnicos sobre el motor de procesamiento y arquitectura.
- [Arquitectura Técnica](docs/ARCHITECTURE.md): Visión general del sistema.

---
Desarrollado con ❤️ para máxima privacidad y seguridad offline.
