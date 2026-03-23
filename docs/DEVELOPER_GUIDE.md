# Developer Guide: Scanner App

This document provides a technical overview of the Scanner App's internals to help future developers (or agents) maintain and extend the project.

## 1. Project Overview
The Scanner App is an Electron application that uses a Python engine for document processing. It features two main modes:
- **Scanner**: Converts various document formats into non-editable (rasterized) PDFs.
- **Signer (Anexo)**: Allows interactive signature placement and automatic DNI attachment to documents.

## 2. Python Engine (`engine/`)

### Core Components
- `app.py`: CLI entry point that parses arguments and delegates to the appropriate engine.
- `converter.py`: Contains `ScannerEngine` and `SignerEngine` classes.
- `utils.py`: IPC communication helpers (JSON logging to stdout).

### Features
#### Signature Colorization
Signatures are automatically colorized to a professional dark blue (`#003399`) using PIL. If the signature has a white background instead of transparency, the engine intelligently creates an alpha channel from the grayscale values.

#### Smart Positioning
The `SignerEngine` uses `pdfminer.six` to detect text anchors in the PDF.
- If it finds "EL CEDENTE", it places the signature in a predefined box near that text.
- If it finds "FDO.:", it adjusts accordingly.
- If no anchors are found, it falls back to a standard "Anexo I" position.

#### Interactive Positioning
The engine supports `--x` and `--y` arguments (0.0 to 1.0) which override automatic positioning. These are passed from the React frontend after a user clicks on the `PdfPreview`.

#### DNI Auto-Cropping (OpenCV)
Using the `_crop_card` method:
1. **Preprocessing**: Grayscale conversion, Bilateral filtering for noise reduction, and Canny edge detection.
2. **Contour Detection**: Finds the largest 4-point polygon or rectangular shape.
3. **Perspective Transform**: Straightens and crops the DNI from the photo.
4. **Auto-Rotation**: Ensures the DNI is always horizontal.

## 3. Frontend Architecture (`src/renderer/`)

### Key Components
- `App.tsx`: Main state orchestrator and transition logic between modes.
- `PdfPreview.tsx`: Renders base64 page images and handles click events to capture signature coordinates.
- `DropZone.tsx`: Handle file drag-and-drop.

### IPC Communication
Communication flows via `window.ipcRenderer` (defined in `preload.ts`):
1. **Request**: Renderer sends a command (e.g., `signFile`).
2. **Execution**: Main process spawns `python engine/app.py`.
3. **Internal Feedback**: Python logs JSON to `stdout`.
4. **UI Update**: Main process forwards JSON to Renderer to update progress bars or completion states.

## 4. Build and Deployment
- **Python**: Use PyInstaller to bundle the engine into a single `.exe`.
- **Electron**: Use `electron-builder` to package the app.
- **Vendor Dependencies**: Poppler (for `pdf2image`) must be included in `engine/vendor/poppler` to ensure offline functionality.
