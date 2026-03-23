# Pseudocódigo: Lógica del Motor de Conversión

Este documento outlinea la lógica principal del script de Python (`converter.py`).

## Estructura Principal

```python
class ScannerEngine:
    def __init__(self, output_dir, quality=200):
        self.output_dir = output_dir
        self.dpi = quality
        self.temp_dir = create_temp_dir()

    def process_file(self, input_path):
        """
        Punto de entrada principal. Determina tipo y delega.
        """
        filename = get_filename(input_path)
        ext = get_extension(input_path).lower()
        
        # Nombre salida: ORIGINAL_SCAN.pdf
        output_filename = f"{filename}_SCAN.pdf"
        final_path = join(self.output_dir, output_filename)

        try:
            emit_progress("Iniciando...", 0)
            
            pdf_path_to_rasterize = None

            if ext == ".docx":
                emit_progress("Convirtiendo Word a PDF...", 10)
                pdf_path_to_rasterize = self.convert_docx_to_pdf(input_path)
            
            elif ext == ".pdf":
                pdf_path_to_rasterize = input_path
            
            elif ext in [".jpg", ".png", ".jpeg"]:
                emit_progress("Procesando imagen...", 10)
                # Las imágenes se tratan directo o se hacen PDF primero
                pdf_path_to_rasterize = self.convert_images_to_pdf([input_path])
            
            else:
                raise Error("Formato no soportado")

            # Paso Crítico: Rasterización (Hacer 'Flat')
            emit_progress("Rasterizando (Renderizando páginas)...", 30)
            self.rasterize_pdf_to_final(pdf_path_to_rasterize, final_path)

            emit_success(final_path)

        except Exception as e:
            emit_error(str(e))
        finally:
            self.cleanup_temp()

    def convert_docx_to_pdf(self, docx_path):
        """
        Usa COM Automation o docx2pdf
        """
        temp_pdf = join(self.temp_dir, random_name() + ".pdf")
        if HAS_WORD_INSTALLED:
            docx2pdf.convert(docx_path, temp_pdf)
        else:
            raise Error("Se requiere Microsoft Word para procesar .docx")
        return temp_pdf

    def rasterize_pdf_to_final(self, input_pdf, output_path):
        """
        1. PDF -> Lista de Imagenes (en memoria o temp)
        2. Lista de Imagenes -> PDF final
        """
        # Step 1: Convertir PDF a Imagenes (poppler)
        # thread_count=4 para velocidad
        pages = convert_from_path(input_pdf, dpi=self.dpi, fmt='jpeg')
        
        total_pages = len(pages)
        image_bytes_list = []

        for i, page in enumerate(pages):
            pct = 30 + ( (i / total_pages) * 60 ) # 30% a 90%
            emit_progress(f"Procesando página {i+1}/{total_pages}", pct)
            
            # Convertir PIL Image a bytes JPEG
            img_byte_arr = io.BytesIO()
            page.save(img_byte_arr, format='JPEG', quality=85)
            image_bytes_list.append(img_byte_arr.getvalue())

        # Step 2: Re-ensamblar a PDF (img2pdf es muy rápido)
        emit_progress("Guardando archivo final...", 95)
        with open(output_path, "wb") as f:
            f.write(img2pdf.convert(image_bytes_list))

```

## Interfaz CLI (app.py)

```python
import sys
import json

# Escucha stdin para comandos si se desea modo persistente
# O simplemente argumentos: python app.py <input_file> <output_dir>

if __name__ == "__main__":
    input_file = sys.argv[1]
    output_dir = sys.argv[2]
    
    engine = ScannerEngine(output_dir)
    engine.process_file(input_file)
```
