import os
import sys
import io
import json
from pdf2image import convert_from_path
import img2pdf
from PIL import Image

# pdfminer for text detection
from pdfminer.high_level import extract_pages
from pdfminer.layout import LTTextContainer

# docx2pdf (optional)
try:
    from docx2pdf import convert as convert_docx
    HAS_WORD = True
except ImportError:
    HAS_WORD = False


class ScannerEngine:
    def __init__(self, poppler_path=None):
        self.poppler_path = poppler_path

    def process_file(self, file_path, output_folder):
        print(json.dumps({"event": "progress", "data": {"message": f"Processing {os.path.basename(file_path)}", "percentage": 10}}))
        try:
            # 1. Convert to images
            if file_path.lower().endswith(('.jpg', '.jpeg', '.png')):
                images = [Image.open(file_path)]
            elif file_path.lower().endswith('.docx'):
                print(json.dumps({"event": "progress", "data": {"message": "Converting DOCX...", "percentage": 20}}))
                pdf_path = self._docx_to_pdf(file_path)
                images = convert_from_path(pdf_path, poppler_path=self.poppler_path)
                try: 
                    os.remove(pdf_path)
                except: 
                    pass
            else:
                # PDF
                images = convert_from_path(file_path, poppler_path=self.poppler_path)
            
            print(json.dumps({"event": "progress", "data": {"message": "Rasterizing...", "percentage": 50}}))
            
            # 2. Save images to PDF (Rasterize)
            output_path = os.path.join(output_folder, os.path.splitext(os.path.basename(file_path))[0] + "_scanned.pdf")
            
            # Convert images to bytes
            pdf_bytes = img2pdf.convert([self._img_to_bytes(img) for img in images])
            
            with open(output_path, "wb") as f:
                f.write(pdf_bytes)
                
            print(json.dumps({"event": "complete", "data": {"path": output_path}}))
            
        except Exception as e:
            raise e

    def get_previews(self, file_path, max_width=1200):
        """Generate base64 images of all pages in the document"""
        try:
            if file_path.lower().endswith(('.jpg', '.jpeg', '.png')):
                images = [Image.open(file_path)]
            elif file_path.lower().endswith('.docx'):
                pdf_path = self._docx_to_pdf(file_path)
                images = convert_from_path(pdf_path, poppler_path=self.poppler_path)
                try: os.remove(pdf_path)
                except: pass
            else:
                images = convert_from_path(file_path, poppler_path=self.poppler_path)
            
            previews = []
            import base64
            for img in images:
                buf = io.BytesIO()
                # Resize if page is too large for preview
                if img.width > max_width:
                    ratio = max_width / img.width
                    img = img.resize((max_width, int(img.height * ratio)), Image.Resampling.LANCZOS)

                if img.mode != 'RGB':
                    img = img.convert('RGB')
                img.save(buf, format='JPEG', quality=70)
                base64_img = base64.b64encode(buf.getvalue()).decode('utf-8')
                previews.append(f"data:image/jpeg;base64,{base64_img}")
            
            print(json.dumps({"event": "preview-ready", "data": {"previews": previews}}))
            
        except Exception as e:
            raise e

    def _docx_to_pdf(self, docx_path):
        if not HAS_WORD:
            raise Exception("Microsoft Word not available for DOCX conversion.")
        temp_pdf = os.path.splitext(docx_path)[0] + "_temp.pdf"
        convert_docx(docx_path, temp_pdf)
        return temp_pdf

    def pdf_to_images(self, file_path, output_folder, dpi=200, image_format="jpg"):
        """Export every page of a PDF/DOCX as an individual JPG/PNG file."""
        base_name = os.path.splitext(os.path.basename(file_path))[0]
        print(json.dumps({"event": "progress", "data": {"message": f"Leyendo {base_name}...", "percentage": 10}}))

        temp_pdf = None
        try:
            if file_path.lower().endswith('.docx'):
                temp_pdf = self._docx_to_pdf(file_path)
                source_pdf = temp_pdf
            else:
                source_pdf = file_path

            images = convert_from_path(source_pdf, dpi=dpi, poppler_path=self.poppler_path)
            if not images:
                raise Exception("El documento no tiene páginas.")

            # Dedicated folder per document so pages never overwrite each other
            target_dir = os.path.join(output_folder, f"{base_name}_{image_format.upper()}")
            counter = 1
            while os.path.exists(target_dir):
                target_dir = os.path.join(output_folder, f"{base_name}_{image_format.upper()}_{counter}")
                counter += 1
            os.makedirs(target_dir)

            total = len(images)
            pad = max(2, len(str(total)))
            ext = "png" if image_format.lower() == "png" else "jpg"

            for i, img in enumerate(images):
                page_no = str(i + 1).zfill(pad)
                out_path = os.path.join(target_dir, f"{base_name}_pag{page_no}.{ext}")

                if ext == "png":
                    img.save(out_path, format="PNG")
                else:
                    if img.mode != 'RGB':
                        img = img.convert('RGB')
                    img.save(out_path, format="JPEG", quality=92, subsampling=0)

                pct = 10 + int((i + 1) / total * 85)
                print(json.dumps({"event": "progress", "data": {
                    "message": f"Página {i + 1} de {total}", "percentage": pct}}))

            print(json.dumps({"event": "complete", "data": {"path": target_dir}}))

        finally:
            if temp_pdf and os.path.exists(temp_pdf):
                try:
                    os.remove(temp_pdf)
                except OSError:
                    pass

    def build_pdf(self, pages, output_file):
        """Build a PDF from an explicit list of {source, index} pages.

        PDF pages are copied as-is (no rasterizing, no quality loss); images are
        wrapped into a single-page PDF on the fly.
        """
        from pypdf import PdfReader, PdfWriter

        if not pages:
            raise Exception("No hay páginas seleccionadas.")

        print(json.dumps({"event": "progress", "data": {"message": "Montando documento...", "percentage": 15}}))

        IMAGE_EXTS = ('.jpg', '.jpeg', '.png', '.bmp', '.tiff', '.tif')
        writer = PdfWriter()
        readers = {}   # source path -> PdfReader (opened once)
        total = len(pages)

        for i, page in enumerate(pages):
            source = page.get("source")
            index = int(page.get("index", 0))

            if not source or not os.path.exists(source):
                raise Exception(f"No se encuentra el archivo: {source}")

            if source not in readers:
                if source.lower().endswith(IMAGE_EXTS):
                    img = Image.open(source)
                    # Fit the image into an A4 page so it matches the rest of
                    # the document instead of inheriting the photo's own size.
                    a4 = (img2pdf.mm_to_pt(210), img2pdf.mm_to_pt(297))
                    layout = img2pdf.get_layout_fun(a4)
                    pdf_bytes = img2pdf.convert(self._img_to_bytes(img), layout_fun=layout)
                    readers[source] = PdfReader(io.BytesIO(pdf_bytes))
                elif source.lower().endswith('.docx'):
                    temp_pdf = self._docx_to_pdf(source)
                    with open(temp_pdf, "rb") as fh:
                        readers[source] = PdfReader(io.BytesIO(fh.read()))
                    try:
                        os.remove(temp_pdf)
                    except OSError:
                        pass
                else:
                    readers[source] = PdfReader(source)

            reader = readers[source]
            if index < 0 or index >= len(reader.pages):
                raise Exception(f"Página {index + 1} inexistente en {os.path.basename(source)}")

            writer.add_page(reader.pages[index])

            pct = 15 + int((i + 1) / total * 70)
            print(json.dumps({"event": "progress", "data": {
                "message": f"Añadiendo página {i + 1} de {total}", "percentage": pct}}))

        print(json.dumps({"event": "progress", "data": {"message": "Guardando...", "percentage": 92}}))

        with open(output_file, "wb") as f:
            writer.write(f)
        writer.close()

        print(json.dumps({"event": "complete", "data": {"path": output_file}}))

    def merge_pdfs(self, file_paths, output_folder):
        print(json.dumps({"event": "progress", "data": {"message": "Merging PDFs...", "percentage": 20}}))
        from pypdf import PdfWriter
        try:
            merger = PdfWriter()
            IMAGE_EXTS = ('.jpg', '.jpeg', '.png', '.bmp', '.tiff', '.tif')

            for path in file_paths:
                if not os.path.exists(path):
                    continue

                if path.lower().endswith(IMAGE_EXTS):
                    # Convert image to in-memory PDF first
                    img = Image.open(path)
                    if img.mode != 'RGB':
                        img = img.convert('RGB')
                    pdf_bytes = img2pdf.convert(self._img_to_bytes(img))
                    merger.append(io.BytesIO(pdf_bytes))
                else:
                    merger.append(path)

            output_path = os.path.join(output_folder, "merged_document.pdf")

            # Ensure unique name
            counter = 1
            base = "merged_document"
            while os.path.exists(output_path):
                output_path = os.path.join(output_folder, f"{base}_{counter}.pdf")
                counter += 1

            with open(output_path, "wb") as f:
                merger.write(f)

            merger.close()
            print(json.dumps({"event": "complete", "data": {"path": output_path}}))

        except Exception as e:
            raise e

    def _img_to_bytes(self, img):
        # Ensure RGB
        if img.mode != 'RGB':
            img = img.convert('RGB')
        
        buf = io.BytesIO()
        img.save(buf, format='JPEG', quality=85)
        return buf.getvalue()


class SignerEngine(ScannerEngine):
    # Default fallback (Anexo Cesión left block area)
    SIGNATURE_BOX = {
        "rel_x": 0.12,
        "rel_y": 0.76,
        "rel_width": 0.30,
        "rel_height": 0.10
    }
    
    # Blue ballpoint pen color
    SIGNATURE_COLOR = (0, 51, 153)  # Dark blue RGB
    
    def _colorize_signature(self, signature):
        """Convert signature to blue ballpoint pen color"""
        signature = signature.convert("RGBA")
        r, g, b, a = signature.split()
        
        # Check if alpha is fully opaque (min value is 255)
        # This means no transparency, likely white background
        if a.getextrema()[0] == 255:
            # Create alpha from grayscale
            # White (255) -> 0 (Transparent)
            # Black/Dark (0) -> 255 (Opaque)
            gray = signature.convert("L")
            from PIL import ImageOps
            a = ImageOps.invert(gray)
        
        # Create solid blue layer
        blue_layer = Image.new('RGBA', signature.size, self.SIGNATURE_COLOR + (255,))
        blue_layer.putalpha(a)
        
        return blue_layer
    
    def _find_anchors_on_page(self, pdf_path, page_idx):
        """Find coordinates of keywords on a specific page"""
        anchors = [] # list of (type, rel_x, rel_y)
        try:
            pages = list(extract_pages(pdf_path))
            if page_idx >= len(pages): return anchors
            
            page_layout = pages[page_idx]
            for element in page_layout:
                if isinstance(element, LTTextContainer):
                    text = element.get_text().upper()
                    if "EL CEDENTE" in text:
                        # Signature goes BELOW "EL CEDENTE"
                        # element.bbox is [x0, y0, x1, y1]
                        rel_x = element.bbox[0] / page_layout.width
                        rel_y_bottom = element.bbox[1] / page_layout.height
                        anchors.append(("cedente", rel_x, rel_y_bottom))
                    elif "FDO.:" in text or "JOSE LUIS MARTINEZ CARRASCO" in text:
                        # Signature goes ABOVE
                        rel_x = element.bbox[0] / page_layout.width
                        rel_y_top = element.bbox[3] / page_layout.height
                        anchors.append(("fdo", rel_x, rel_y_top))
        except Exception as e:
            print(f"Extraction error: {e}")
        return anchors

    def _crop_card(self, image_path):
        """Auto-crop card from image using OpenCV with improved robustness"""
        try:
            import cv2
            import numpy as np
        except ImportError:
            # Si no hay OpenCV, devolver imagen sin recortar
            return Image.open(image_path)
        
        # Usar PIL para abrir (maneja rutas Unicode en Windows)
        try:
            pil_img = Image.open(image_path)
            # Convertir a RGB si es necesario (RGBA -> RGB, etc)
            if pil_img.mode != 'RGB':
                pil_img = pil_img.convert('RGB')
            # Convertir a numpy array para OpenCV
            img = np.array(pil_img)
            # OpenCV usa BGR, PIL usa RGB
            img = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
        except Exception as e:
            print(f"DEBUG: Error opening image with PIL: {e}", file=sys.stderr)
            return None
        
        if img is None: 
            return None
        
        # Resize if huge to speed up
        scale = 1.0
        if img.shape[0] > 1500:
             scale = 1500 / img.shape[0]
             width = int(img.shape[1] * scale)
             height = int(img.shape[0] * scale)
             img = cv2.resize(img, (width, height))
        
        # Create a copy for processing
        orig = img.copy()
        
        # 1. Preprocessing
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        # Use Bilateral filter to keep edges sharp but remove noise
        gray = cv2.bilateralFilter(gray, 11, 17, 17)
        # Canny edge detection
        edged = cv2.Canny(gray, 30, 200)
        
        # Dilate to close gaps in the edge (important for text/rounded corners)
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
        closed = cv2.morphologyEx(edged, cv2.MORPH_CLOSE, kernel)
        
        # 2. Find Contours
        cnts, _ = cv2.findContours(closed.copy(), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        cnts = sorted(cnts, key=cv2.contourArea, reverse=True)[:5]
        
        screenCnt = None
        min_area = (img.shape[0] * img.shape[1]) * 0.05  # At least 5% of image
        
        found_rect = False
        
        for c in cnts:
            if cv2.contourArea(c) < min_area:
                continue
                
            peri = cv2.arcLength(c, True)
            # Try to approximate polygon
            approx = cv2.approxPolyDP(c, 0.02 * peri, True)
            
            # If it has 4 points, great
            if len(approx) == 4:
                screenCnt = approx
                found_rect = True
                break
                
            # If not 4 points (maybe rounded corners), check bounding rect
            # If the convex hull is roughly rectangular?
            if len(approx) > 4:
                 # Check if it looks like a card (aspect ratio ~1.58 or ~0.63)
                 x, y, w, h = cv2.boundingRect(c)
                 ar = w / float(h)
                 
                 # Accepts landscape (1.58) or portrait (0.63) with tolerance
                 if (1.2 < ar < 2.0) or (0.5 < ar < 0.8):
                     # Construct a 4-point rect from the bounding box
                     screenCnt = np.array([
                         [[x, y]], 
                         [[x, y + h]], 
                         [[x + w, y + h]], 
                         [[x + w, y]]
                     ], dtype="int32")
                     # We need to order them correctly for the perspective transform later
                     # But boundingRect always returns top-left, but points need to be ordered 
                     # TL, TR, BR, BL for the transform logic below? 
                     # Actually our transform logic expects a generic order and sorts them.
                     # Let's just use these 4 points.
                     # CAREFUL: approxPolyDP returns shape (N, 1, 2)
                     
                     # Using minAreaRect might be better to handle rotation
                     rect = cv2.minAreaRect(c)
                     box = cv2.boxPoints(rect)
                     box = np.int0(box)
                     screenCnt = box.reshape(4, 1, 2)
                     found_rect = True
                     break
        
        if not found_rect:
            # Fallback: Find largest contour > min_area and just crop its bounding box
            if len(cnts) > 0 and cv2.contourArea(cnts[0]) > min_area:
                 c = cnts[0]
                 x, y, w, h = cv2.boundingRect(c)
                 cropped = orig[y:y+h, x:x+w]
                 result = Image.fromarray(cv2.cvtColor(cropped, cv2.COLOR_BGR2RGB))
                 # Rotar si está en vertical
                 if result.height > result.width:
                     result = result.rotate(-90, expand=True)
                 return result
            else:
                 # Return original
                 result = Image.fromarray(cv2.cvtColor(orig, cv2.COLOR_BGR2RGB))
                 # Rotar si está en vertical
                 if result.height > result.width:
                     result = result.rotate(-90, expand=True)
                 return result
            
        # 3. Perspective Warping
        pts = screenCnt.reshape(4, 2)
        rect = np.zeros((4, 2), dtype="float32")
        
        # Sort points: TL, TR, BR, BL
        s = pts.sum(axis=1)
        rect[0] = pts[np.argmin(s)] # TL
        rect[2] = pts[np.argmax(s)] # BR
        
        diff = np.diff(pts, axis=1)
        rect[1] = pts[np.argmin(diff)] # TR
        rect[3] = pts[np.argmax(diff)] # BL
        
        (tl, tr, br, bl) = rect
        widthA = np.sqrt(((br[0] - bl[0]) ** 2) + ((br[1] - bl[1]) ** 2))
        widthB = np.sqrt(((tr[0] - tl[0]) ** 2) + ((tr[1] - tl[1]) ** 2))
        maxWidth = max(int(widthA), int(widthB))
        
        heightA = np.sqrt(((tr[0] - br[0]) ** 2) + ((tr[1] - br[1]) ** 2))
        heightB = np.sqrt(((tl[0] - bl[0]) ** 2) + ((tl[1] - bl[1]) ** 2))
        maxHeight = max(int(heightA), int(heightB))
        
        dst = np.array([
            [0, 0],
            [maxWidth - 1, 0],
            [maxWidth - 1, maxHeight - 1],
            [0, maxHeight - 1]], dtype="float32")
            
        M = cv2.getPerspectiveTransform(rect, dst)
        warped = cv2.warpPerspective(orig, M, (maxWidth, maxHeight))
        
        # Convertir a PIL
        result = Image.fromarray(cv2.cvtColor(warped, cv2.COLOR_BGR2RGB))
        
        # Si la imagen está en vertical (height > width), rotarla 90° para ponerla horizontal
        if result.height > result.width:
            result = result.rotate(-90, expand=True)
        
        return result

    def sign_and_rasterize(self, pdf_path, signature_path, output_folder, dni_front=None, dni_back=None, custom_coords=None, attachment_path=None, output_file=None, extra_files=None, signature_page=None, signature_width=None, signature_rotation=None):
        print(json.dumps({"event": "progress", "data": {"message": "Analyzing document...", "percentage": 10}}))

        IMAGE_EXTS = ('.jpg', '.jpeg', '.png', '.bmp', '.tiff', '.tif')
        is_no_doc = os.path.isdir(pdf_path)          # '.' sentinel → no main document
        is_image_input = not is_no_doc and pdf_path.lower().endswith(IMAGE_EXTS)

        temp_pdf = None
        if not is_no_doc and not is_image_input and pdf_path.lower().endswith('.docx'):
            print(json.dumps({"event": "progress", "data": {"message": "Converting DOCX...", "percentage": 15}}))
            temp_pdf = self._docx_to_pdf(pdf_path)
            pdf_path = temp_pdf

        try:
            # 1. Load/convert main document to images
            print(json.dumps({"event": "progress", "data": {"message": "Rasterizing...", "percentage": 30}}))

            if is_no_doc:
                # No main document: start with a blank A4 page (will be discarded if not needed)
                images = [Image.new("RGB", (2480, 3508), (255, 255, 255))]
            elif is_image_input:
                img = Image.open(pdf_path)
                if img.mode != 'RGB':
                    img = img.convert('RGB')
                images = [img]
            else:
                images = convert_from_path(pdf_path, poppler_path=self.poppler_path)

            if not images:
                raise Exception("No se pudo convertir el documento.")

            # Append extra files (additional image pages)
            if extra_files:
                for ef in extra_files:
                    if not os.path.exists(ef):
                        continue
                    if ef.lower().endswith(IMAGE_EXTS):
                        extra_img = Image.open(ef)
                        if extra_img.mode != 'RGB':
                            extra_img = extra_img.convert('RGB')
                        images.append(extra_img)
                    else:
                        extra_pages = convert_from_path(ef, poppler_path=self.poppler_path)
                        images.extend(extra_pages)

            # 2. Decide target page for signature
            last_page_idx = len(images) - 1
            if signature_page is not None and 0 <= signature_page < len(images):
                sig_page_idx = signature_page
            else:
                sig_page_idx = last_page_idx

            # Anchors only meaningful for PDF inputs AND when no custom position was given
            anchors = []
            if not is_image_input and not is_no_doc and custom_coords is None:
                anchors = self._find_anchors_on_page(pdf_path, sig_page_idx)

            # 3. Load signature and colorize (optional)
            signature = None
            if signature_path and os.path.exists(signature_path):
                signature = Image.open(signature_path).convert("RGBA")
                signature = self._colorize_signature(signature)

            # 4. Composite Signature (only when provided)
            img = images[sig_page_idx]
            if signature:
                from PIL import ImageChops

                # Determine placement: (rel_x, rel_y, center_on_point)
                # custom_coords: user explicitly clicked → signature is CENTERED on that point.
                # anchors / fallback: top-left positioning (legacy behaviour).
                placements = []
                if custom_coords:
                    placements.append((custom_coords[0], custom_coords[1], True))
                elif anchors:
                    for a_type, rel_x, rel_y in anchors:
                        if a_type == "cedente":
                            placements.append((0.12, 0.76, False))
                            break
                        else:
                            placements.append((0.10, 0.64, False))
                            break
                else:
                    placements.append((self.SIGNATURE_BOX["rel_x"], self.SIGNATURE_BOX["rel_y"], False))

                sig_page = Image.new("RGB", img.size, (255, 255, 255))

                for rel_x, rel_y, center_on_point in placements:
                    sig_aspect = signature.width / signature.height

                    if signature_width:
                        # User resized the signature in the preview: honour that width
                        # (relative to page width) and derive the height from the aspect.
                        sig_w = max(1, int(signature_width * img.width))
                        sig_h = max(1, int(sig_w / sig_aspect))
                    else:
                        box_w = int(0.30 * img.width)
                        box_h = int(0.12 * img.height)

                        sig_w = box_w
                        sig_h = int(sig_w / sig_aspect)
                        if sig_h > box_h:
                            sig_h = box_h
                            sig_w = int(sig_h * sig_aspect)

                    temp_sig = signature.resize((sig_w, sig_h), Image.Resampling.LANCZOS)

                    if signature_rotation:
                        # The UI reports clockwise degrees; PIL rotates counter-clockwise.
                        # expand=True grows the canvas so no corner gets cut off.
                        temp_sig = temp_sig.rotate(
                            -signature_rotation, expand=True,
                            resample=Image.Resampling.BICUBIC)
                        sig_w, sig_h = temp_sig.size

                    if center_on_point:
                        # Center signature on the user-clicked point. No clamping
                        # here: the preview allows the edges to overflow and PIL
                        # clips them the same way, so the PDF matches the preview.
                        px_x = int(rel_x * img.width) - sig_w // 2
                        px_y = int(rel_y * img.height) - sig_h // 2
                    else:
                        # Top-left at the anchor point, kept inside the page
                        px_x = int(rel_x * img.width)
                        px_y = int(rel_y * img.height)
                        px_x = max(0, min(px_x, img.width - sig_w))
                        px_y = max(0, min(px_y, img.height - sig_h))

                    sig_page.paste(temp_sig, (px_x, px_y), temp_sig)

                images[sig_page_idx] = ImageChops.multiply(img.convert("RGB"), sig_page)

            # 5. Handle DNI (always when provided)
            print(f"DEBUG DNI: dni_front={dni_front}, dni_back={dni_back}", file=sys.stderr)
            if dni_front or dni_back:
                 print(json.dumps({"event": "progress", "data": {"message": "Processing DNI...", "percentage": 70}}))
                 dni_page = Image.new("RGB", images[0].size, (255, 255, 255)) # A4 White
                 
                 # Prepare positions
                 # Top Center
                 y_top_center = int(dni_page.height * 0.15)
                 y_bottom_center = int(dni_page.height * 0.55)
                 
                 target_w = int(dni_page.width * 0.6) # 60% width of page
                 
                 dni_added = False
                 
                 if dni_front:
                     print(f"DEBUG: dni_front path={dni_front}, exists={os.path.exists(dni_front)}", file=sys.stderr)
                     if os.path.exists(dni_front):
                         try:
                             img_f = self._crop_card(dni_front)
                             print(f"DEBUG: img_f result={img_f}", file=sys.stderr)
                             if img_f:
                                 ratio = img_f.height / img_f.width
                                 new_h = int(target_w * ratio)
                                 img_f = img_f.resize((target_w, new_h), Image.Resampling.LANCZOS)
                                 
                                 x_pos = (dni_page.width - target_w) // 2
                                 dni_page.paste(img_f, (x_pos, y_top_center))
                                 dni_added = True
                         except Exception as e:
                             print(f"DEBUG: Error processing dni_front: {e}", file=sys.stderr)
                         
                 if dni_back:
                     print(f"DEBUG: dni_back path={dni_back}, exists={os.path.exists(dni_back)}", file=sys.stderr)
                     if os.path.exists(dni_back):
                         try:
                             img_b = self._crop_card(dni_back)
                             print(f"DEBUG: img_b result={img_b}", file=sys.stderr)
                             if img_b:
                                 ratio = img_b.height / img_b.width
                                 new_h = int(target_w * ratio)
                                 img_b = img_b.resize((target_w, new_h), Image.Resampling.LANCZOS)
                                 
                                 x_pos = (dni_page.width - target_w) // 2
                                 dni_page.paste(img_b, (x_pos, y_bottom_center))
                                 dni_added = True
                         except Exception as e:
                             print(f"DEBUG: Error processing dni_back: {e}", file=sys.stderr)
                 
                 if dni_added:
                     images.append(dni_page)
                     print(f"DEBUG: DNI page added. Total pages now: {len(images)}", file=sys.stderr)
                 else:
                     print(f"DEBUG: No DNI images were successfully added", file=sys.stderr)

            # 6. Handle Extra Attachment
            if attachment_path and os.path.exists(attachment_path):
                 print(json.dumps({"event": "progress", "data": {"message": "Appending attachment...", "percentage": 85}}))
                 try:
                     extra_pages = convert_from_path(attachment_path, poppler_path=self.poppler_path)
                     images.extend(extra_pages)
                 except Exception as e:
                     print(f"DEBUG: Error processing attachment: {e}", file=sys.stderr)
 
            # If no main document, drop the blank placeholder now that DNI/attachment have been added
            if is_no_doc and len(images) > 1:
                images = images[1:]

            if not images:
                raise Exception("No hay contenido para generar el PDF. Añade un documento, DNI o adjunto.")

            print(json.dumps({"event": "progress", "data": {"message": "Saving...", "percentage": 90}}))

            # 7. Save as PDF
            if output_file:
                output_full_path = output_file
            else:
                base_name = os.path.splitext(os.path.basename(pdf_path))[0] + "_signed"
                output_full_path = os.path.join(output_folder, base_name + ".pdf")

                counter = 1
                while os.path.exists(output_full_path):
                    output_full_path = os.path.join(output_folder, f"{base_name}_{counter}.pdf")
                    counter += 1
            
            pdf_bytes = img2pdf.convert([self._img_to_bytes(img) for img in images])
            with open(output_full_path, "wb") as f:
                f.write(pdf_bytes)
 
            print(json.dumps({"event": "complete", "data": {"path": output_full_path}}))
 
        finally:
            if temp_pdf and os.path.exists(temp_pdf):
                os.remove(temp_pdf)
