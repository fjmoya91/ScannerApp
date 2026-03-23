# Checklist de Aceptación y QA

Antes de dar el proyecto por finalizado, verificar cada uno de los siguientes puntos:

## Funcionalidad Core
- [ ] **PDF a PDF Rasterizado**:
    - [ ] El texto del PDF de salida **NO** se puede seleccionar con el cursor.
    - [ ] La calidad es legible (200 DPI).
    - [ ] Se mantienen los colores originales.
- [ ] **DOCX a PDF Rasterizado**:
    - [ ] El formato se mantiene fiel al original (tablas, fuentes).
    - [ ] Resultado no editable.
- [ ] **Imagen a PDF**:
    - [ ] La imagen se centra y escala correctamente a una página A4/Letter.
- [ ] **Drag & Drop**:
    - [ ] Se pueden arrastrar múltiples archivos a la vez.
    - [ ] Se combinan tipos de archivos en la misma carga (ej. 1 docx + 1 jpg).

## Sistema / Entorno
- [ ] **100% Offline**:
    - [ ] Desconectar cable de red / Wifi.
    - [ ] Ejecutar conversión completa. Debe funcionar.
- [ ] **Sin Instalaciones Externas**:
    - [ ] Probar en un PC que no tenga Python instalado.
    - [ ] Probar en un PC que no tenga Node.js instalado.
    - [ ] (Nota: Confirmar si se asume MS Word instalado para los DOCX).
- [ ] **Gestión de Archivos**:
    - [ ] 1 Entrada = 1 Salida.
    - [ ] Nombre de salida respeta formato: `[NombreOriginal]_SCAN.pdf`.
    - [ ] Si existe archivo destino, ¿Sobrescribe o renombra? (Definir comportamiento, ideal: alertar o auto-renombrar).

## Interfaz de Usuario (UI/UX)
- [ ] **Feedback de Progreso**:
    - [ ] La barra de progreso avanza suavemente.
    - [ ] Se muestra qué archivo se está procesando actualmente.
- [ ] **Estados de Error**:
    - [ ] Cargar un archivo corrupto no cierra la app. Muestra icono de error rojo.
    - [ ] Error de permisos en carpeta destino se notifica al usuario.
- [ ] **Estética**:
    - [ ] Diseño limpio, minimalista.

## Performance
- [ ] **Archivos Grandes**:
    - [ ] Probar con un PDF de 50+ páginas. No debe colgar la UI (Application Not Responding).
    - [ ] Probar con imágenes de alta resolución (4k).
- [ ] **Limpieza**:
    - [ ] Verificar que la carpeta `%TEMP%` no se llena de archivos basura tras cerrar la app.
