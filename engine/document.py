"""Operations on the *working document*.

The app keeps one PDF open for the whole session and every tool (merge, pages,
signature, text) reads it and writes a new version of it. This module holds
those operations, all of them lossless: pages are copied as PDF objects, never
re-rendered, so a document can go through merge -> page edit -> signature ->
text edit and still keep its vector text.

PyMuPDF does all the work, which also means no Poppler dependency here.
"""

import base64
import io
import json
import os
import shutil
import sys
import tempfile

import fitz  # PyMuPDF

A4 = (595.276, 841.89)
IMAGE_EXTS = ('.jpg', '.jpeg', '.png', '.bmp', '.tiff', '.tif', '.gif', '.webp')
# Blue ballpoint ink used for signatures. Same value as INK in
# frontend lib/ballpoint.ts: a scanned signature and a hand-drawn one have to
# come out in the same blue.
INK_COLOR = (17, 53, 148)


def _emit(event, data):
    print(json.dumps({"event": event, "data": data}), flush=True)


def _progress(message, percentage):
    _emit("progress", {"message": message, "percentage": int(percentage)})


class DocumentEngine:
    THUMB_WIDTH = 260

    # ------------------------------------------------------------- sources
    def _pdf_from_image(self, path):
        """One A4 page (portrait or landscape) with the image fitted inside."""
        with fitz.open(path) as img:
            rect = img[0].rect
        landscape = rect.width > rect.height
        width, height = (A4[1], A4[0]) if landscape else A4

        doc = fitz.open()
        page = doc.new_page(width=width, height=height)
        page.insert_image(page.rect, filename=path, keep_proportion=True)
        return doc

    def _pdf_from_docx(self, path):
        try:
            from docx2pdf import convert as convert_docx
        except ImportError:
            raise Exception(
                "Para abrir archivos Word hace falta Microsoft Word instalado "
                "y el paquete docx2pdf.")
        # In the system temp folder, NOT next to the user's file: there it would
        # overwrite whatever had that name, fail on a read-only or network
        # folder, and leave the leftover behind whenever the conversion raised.
        workdir = tempfile.mkdtemp(prefix="scannerapp-docx-")
        temp_pdf = os.path.join(
            workdir, os.path.splitext(os.path.basename(path))[0] + ".pdf")
        try:
            convert_docx(path, temp_pdf)
            with open(temp_pdf, "rb") as fh:
                data = fh.read()
        finally:
            shutil.rmtree(workdir, ignore_errors=True)
        return fitz.open("pdf", data)

    def open_source(self, path):
        """Any supported file as an in-memory PDF document."""
        if not os.path.exists(path):
            raise Exception(f"No se encuentra el archivo: {os.path.basename(path)}")

        lower = path.lower()
        if lower.endswith(IMAGE_EXTS):
            return self._pdf_from_image(path)
        if lower.endswith('.docx') or lower.endswith('.doc'):
            return self._pdf_from_docx(path)
        if lower.endswith('.pdf'):
            return fitz.open(path)
        # Anything else PyMuPDF understands (xps, epub, svg...)
        return fitz.open(path)

    # ---------------------------------------------------------------- load
    def load(self, sources, output_file, thumb_width=None):
        """Build the working document out of one or more files, in order."""
        if not sources:
            raise Exception("No hay archivos que abrir.")

        out = fitz.open()
        total = len(sources)
        for i, source in enumerate(sources):
            _progress(f"Cargando {os.path.basename(source)}...",
                      5 + (i / total) * 70)
            doc = self.open_source(source)
            try:
                if doc.page_count == 0:
                    continue
                out.insert_pdf(doc)
            finally:
                doc.close()

        if out.page_count == 0:
            raise Exception("Los archivos seleccionados no tienen páginas.")

        _progress("Guardando documento de trabajo...", 80)
        out.save(output_file, garbage=3, deflate=True)
        out.close()
        self.info(output_file, thumb_width)

    def append(self, source, extra_sources, output_file, at_end=True, thumb_width=None):
        """Add more files to the working document."""
        order = [source] + list(extra_sources) if at_end else list(extra_sources) + [source]
        self.load(order, output_file, thumb_width)

    # ---------------------------------------------------------------- info
    def _page_thumb(self, page, width):
        zoom = width / page.rect.width if page.rect.width else 1
        pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
        raw = base64.b64encode(pix.tobytes("jpeg", jpg_quality=72)).decode("utf-8")
        return f"data:image/jpeg;base64,{raw}"

    def info(self, pdf_path, thumb_width=None, with_thumbs=True, only=None, base=None):
        """Emit the page list of a document, with thumbnails.

        `only` limits the thumbnails to those pages: the rest go out as None and
        the app keeps the ones it already had. It is for operations that touch a
        single page (erasing) — redrawing fifty untouched thumbnails after every
        erased box made each one wait for all of them. `base` is the version
        those kept thumbnails belong to, so the app can tell whether it still
        has them.
        """
        width = thumb_width or self.THUMB_WIDTH
        doc = fitz.open(pdf_path)
        try:
            pages = []
            characters = 0
            total = max(1, doc.page_count)
            for index in range(doc.page_count):
                page = doc[index]
                characters += len(page.get_text("text").strip())
                draw = with_thumbs and (only is None or index in only)
                pages.append({
                    "index": index,
                    "width": page.rect.width,
                    "height": page.rect.height,
                    "rotation": page.rotation,
                    "thumb": self._page_thumb(page, width) if draw else None,
                })
                _progress(f"Preparando página {index + 1} de {doc.page_count}",
                          80 + (index + 1) / total * 18)

            data = {
                "path": pdf_path,
                "pageCount": doc.page_count,
                "pages": pages,
                # A scanned document has (almost) no real text to edit
                "hasText": characters > 20,
                "size": os.path.getsize(pdf_path),
            }
            if only is not None:
                data["partial"] = True
                data["base"] = base
            _emit("doc-ready", data)
        finally:
            doc.close()

    def page_preview(self, pdf_path, index, width=1400):
        """Full size render of a single page, for the editors.

        It says which version it was drawn from (`path`): the eraser keeps
        showing the previous render while a new one is on its way, and needs to
        know whether the one on screen is already the current one.
        """
        doc = fitz.open(pdf_path)
        try:
            if index < 0 or index >= doc.page_count:
                raise Exception(f"La página {index + 1} no existe.")
            page = doc[index]
            _emit("page-preview", {
                "index": index,
                "path": pdf_path,
                "width": page.rect.width,
                "height": page.rect.height,
                "image": self._page_thumb(page, width),
            })
        finally:
            doc.close()

    # --------------------------------------------------------------- pages
    def apply_pages(self, source, pages, output_file, thumb_width=None):
        """Rebuild the document with the given page order / rotations.

        `pages` is a list of {"index": original page, "rotate": extra degrees}.
        """
        if not pages:
            raise Exception("El documento se quedaría sin páginas.")

        src = fitz.open(source)
        out = fitz.open()
        try:
            total = len(pages)
            for i, spec in enumerate(pages):
                index = int(spec.get("index", 0))
                if index < 0 or index >= src.page_count:
                    raise Exception(f"La página {index + 1} ya no existe en el documento.")
                out.insert_pdf(src, from_page=index, to_page=index)

                rotate = int(spec.get("rotate", 0)) % 360
                if rotate:
                    page = out[-1]
                    page.set_rotation((page.rotation + rotate) % 360)

                _progress(f"Página {i + 1} de {total}", 10 + (i + 1) / total * 70)

            out.save(output_file, garbage=3, deflate=True)
        finally:
            out.close()
            src.close()

        self.info(output_file, thumb_width)

    # ----------------------------------------------------------- signature
    @staticmethod
    def _signature_source(image):
        """A signature arrives as a file path or inlined as a data URL.

        The inline form is the fallback for when the app could not leave a copy
        in the temp folder: it costs a bigger spec file, but a signature the
        user already drew must not be lost to a file it could not write.
        """
        if isinstance(image, str) and image.startswith("data:"):
            payload = image.split(",", 1)[1] if "," in image else ""
            return io.BytesIO(base64.b64decode(payload))
        return image

    def _ink_bytes(self, image_path, rotation=0.0, as_ink=True):
        """Signature PNG: transparent background, blue ink, optional rotation."""
        from PIL import Image, ImageOps

        signature = Image.open(self._signature_source(image_path)).convert("RGBA")
        flat_width = signature.width
        alpha = signature.split()[3]

        if as_ink:
            # A photo/scan of a signature has no alpha: build one from the
            # luminance so the paper turns transparent and the stroke opaque.
            if alpha.getextrema()[0] == 255:
                alpha = ImageOps.invert(signature.convert("L"))
            colored = Image.new("RGBA", signature.size, INK_COLOR + (255,))
            colored.putalpha(alpha)
            signature = colored

        if rotation:
            # The UI reports clockwise degrees; PIL rotates counter-clockwise.
            signature = signature.rotate(-rotation, expand=True,
                                         resample=Image.Resampling.BICUBIC)

        buf = io.BytesIO()
        signature.save(buf, format="PNG")
        # Third value: how much the bounding box grew when rotating. The UI sizes
        # the UNROTATED signature and spins it with CSS, so without this the
        # stamp comes out at a different size than the one on screen — three
        # times as wide for a 3:1 signature turned 90 degrees.
        return (buf.getvalue(),
                signature.width / max(1, signature.height),
                signature.width / max(1, flat_width))

    def stamp(self, source, stamps, output_file, thumb_width=None):
        """Place images (signatures, logos) on top of pages, without rasterizing.

        Each stamp: {page, image, x, y, width, rotation, ink} with x/y the centre
        and width relative to the page (0-1).
        """
        if not stamps:
            raise Exception("No hay nada que estampar.")

        doc = fitz.open(source)
        try:
            for i, stamp in enumerate(stamps):
                index = int(stamp.get("page", 0))
                if index < 0 or index >= doc.page_count:
                    # Saltarlo en silencio guardaba una versión idéntica y la app
                    # anunciaba una firma que no está en ninguna parte. Pasa si se
                    # borran páginas entre colocar la firma y estamparla.
                    raise Exception(
                        f"La página {index + 1} ya no existe: el documento tiene "
                        f"{doc.page_count}. Vuelve a colocar la firma.")
                path = stamp.get("image")
                inline = isinstance(path, str) and path.startswith("data:")
                if not path or (not inline and not os.path.exists(path)):
                    raise Exception("No se encuentra la imagen de la firma.")

                data, aspect, grow = self._ink_bytes(
                    path,
                    rotation=float(stamp.get("rotation", 0) or 0),
                    as_ink=bool(stamp.get("ink", True)))

                page = doc[index]
                view = page.rect            # what the user sees (rotation applied)
                width = float(stamp.get("width", 0.3)) * view.width * grow
                height = width / max(0.01, aspect)
                cx = float(stamp.get("x", 0.5)) * view.width
                cy = float(stamp.get("y", 0.5)) * view.height
                rect = fitz.Rect(cx - width / 2, cy - height / 2,
                                 cx + width / 2, cy + height / 2)

                if page.rotation:
                    # Draw in the unrotated frame, then spin the image back so
                    # it looks upright on a rotated page.
                    rect = rect * page.derotation_matrix
                    page.insert_image(rect, stream=data, overlay=True,
                                      keep_proportion=True,
                                      rotate=(360 - page.rotation) % 360)
                else:
                    page.insert_image(rect, stream=data, overlay=True,
                                      keep_proportion=True)

                _progress(f"Estampando {i + 1} de {len(stamps)}",
                          20 + (i + 1) / len(stamps) * 60)

            doc.save(output_file, garbage=3, deflate=True)
        finally:
            doc.close()

        self.info(output_file, thumb_width)

    # --------------------------------------------------------------- erase
    @staticmethod
    def _fill_color(value):
        """'#rrggbb' (or [r, g, b] 0-255) as the 0-1 floats PyMuPDF wants."""
        try:
            if isinstance(value, str) and len(value.lstrip("#")) == 6:
                raw = value.lstrip("#")
                return tuple(int(raw[i:i + 2], 16) / 255 for i in (0, 2, 4))
            if isinstance(value, (list, tuple)) and len(value) == 3:
                return tuple(max(0, min(255, float(c))) / 255 for c in value)
        except ValueError:
            pass
        return (1.0, 1.0, 1.0)

    @staticmethod
    def _back_to_jpeg(doc, xref, original_raw):
        """Store a redacted image as JPEG again, with the scanner's own tables.

        Blanking pixels makes MuPDF decode the image and write it back
        losslessly: a 200 DPI scan went from 200 KB to almost 1 MB per page, for
        every page with an erased box. Re-encoding with the ORIGINAL quantization
        tables and subsampling keeps the size, and the blocks that were not
        touched come out practically identical — same tables, same 8x8 grid —
        so erasing twice on the same page does not wear the scan down.

        Only plain 8-bit gray or RGB images. Anything else (alpha, CMYK, a
        /Decode array) keeps MuPDF's lossless copy: bigger, but right.
        """
        from PIL import Image
        from PIL.JpegImagePlugin import get_sampling

        if doc.xref_get_key(xref, "Decode")[0] != "null":
            return
        if doc.xref_get_key(xref, "SMask")[0] != "null":
            return
        pix = fitz.Pixmap(doc, xref)
        if pix.alpha or pix.n not in (1, 3):
            return
        mode = "L" if pix.n == 1 else "RGB"
        image = Image.frombytes(mode, (pix.width, pix.height), pix.samples)

        options = {"quality": 90}
        try:
            original = Image.open(io.BytesIO(original_raw))
            if original.format == "JPEG" and original.mode == mode:
                options = {"qtables": original.quantization}
                sampling = get_sampling(original)
                if mode == "RGB" and sampling != -1:
                    options["subsampling"] = sampling
        except Exception:
            pass

        buf = io.BytesIO()
        image.save(buf, format="JPEG", optimize=True, **options)
        doc.update_stream(xref, buf.getvalue(), compress=False)
        doc.xref_set_key(xref, "Filter", "/DCTDecode")
        doc.xref_set_key(xref, "DecodeParms", "null")

    def erase(self, source, index, rects, output_file, preview_width=1600,
              thumb_width=None):
        """Leave boxes of a page blank — for real, not covered with a patch.

        What a scanned page is made of goes away inside each box: the image
        pixels are blanked, the text (an OCR layer too) is removed and the
        vector lines that fall entirely inside are dropped. Then the box is
        painted with its fill colour. A white patch on top would look the same,
        but whatever was under it would still be in the file: anyone could lift
        the patch, or copy the "erased" NIF out of the text layer.

        Each rect: {x0, y0, x1, y1, fill} with coordinates relative (0-1) to the
        page as the user sees it (rotation applied) and fill as '#rrggbb'.
        """
        if not rects:
            raise Exception("No hay ninguna zona que borrar.")

        doc = fitz.open(source)
        try:
            if index < 0 or index >= doc.page_count:
                raise Exception(
                    f"La página {index + 1} ya no existe: el documento tiene "
                    f"{doc.page_count}.")
            page = doc[index]
            view = page.rect

            zones = []
            for spec in rects:
                x0, x1 = sorted(min(1.0, max(0.0, float(spec.get(k, 0)))) for k in ("x0", "x1"))
                y0, y1 = sorted(min(1.0, max(0.0, float(spec.get(k, 0)))) for k in ("y0", "y1"))
                rect = fitz.Rect(x0 * view.width, y0 * view.height,
                                 x1 * view.width, y1 * view.height)
                if rect.width < 0.5 or rect.height < 0.5:
                    continue
                if page.rotation:
                    # Redactions and drawings go in the unrotated frame.
                    rect = (rect * page.derotation_matrix).normalize()
                zones.append((rect, self._fill_color(spec.get("fill"))))

            if not zones:
                raise Exception("Las zonas marcadas son demasiado pequeñas.")

            _progress("Borrando...", 20)
            # Which images the page shows BEFORE: blanking pixels swaps each
            # touched image for a new, lossless copy, and the JPEG has to be
            # recovered from the original.
            before = {img[0]: img for img in page.get_images(full=True)}

            for rect, _ in zones:
                # No fill here: it is painted below, with a margin.
                page.add_redact_annot(rect, fill=False, cross_out=False)
            pixels = getattr(fitz, "PDF_REDACT_IMAGE_PIXELS", 2)
            try:
                page.apply_redactions(
                    images=pixels,
                    # Only the lines that disappear entirely. With «if touched»,
                    # a box inside a table cell took the WHOLE table with it —
                    # all its borders are usually one single path.
                    graphics=getattr(fitz, "PDF_REDACT_LINE_ART_REMOVE_IF_COVERED", 1),
                    text=getattr(fitz, "PDF_REDACT_TEXT_REMOVE", 0),
                )
            except TypeError:
                # PyMuPDF before 1.24.2 has no `graphics` / `text`: it removes
                # the text and leaves the lines, which is also right here.
                page.apply_redactions(images=pixels)

            for rect, color in zones:
                # MuPDF blanks every image pixel the box TOUCHES, so the white
                # can stick out up to a pixel past the box. With a white fill it
                # is invisible; with the paper colour it left a hairline frame.
                margin = 0 if min(color) >= 0.999 else 0.5
                page.draw_rect(rect + (-margin, -margin, margin, margin),
                               color=None, fill=color, width=0, overlay=True)

            _progress("Guardando...", 50)
            after = {img[0]: img for img in page.get_images(full=True)}
            # The copies keep size but not name, so they are matched by size.
            gone = [img for xref, img in before.items()
                    if xref not in after and img[8] == "DCTDecode"]
            for xref, img in after.items():
                if xref in before:
                    continue
                match = next((old for old in gone
                              if old[2] == img[2] and old[3] == img[3]), None)
                if match is None:
                    continue
                gone.remove(match)
                try:
                    self._back_to_jpeg(doc, xref, doc.xref_stream_raw(match[0]))
                except Exception:
                    pass  # MuPDF's lossless copy stays: bigger, but correct

            doc.save(output_file, garbage=3, deflate=True)
        finally:
            doc.close()

        # The page goes out BEFORE the page list: by the time the app hears the
        # erase is done, the render that shows it is already on screen.
        self.page_preview(output_file, index, preview_width)
        self.info(output_file, thumb_width, only={index}, base=source)

    # ----------------------------------------------------------------- DNI
    def add_dni(self, source, front, back, output_file, thumb_width=None):
        """Append a page with the ID card photos, auto-cropped and centred."""
        from PIL import Image

        try:
            from converter import SignerEngine
            cropper = SignerEngine()._crop_card
        except Exception:
            cropper = lambda path: Image.open(path)  # noqa: E731

        cards = []
        for path in (front, back):
            if path and os.path.exists(path):
                _progress("Recortando el documento de identidad...", 30)
                try:
                    card = cropper(path)
                except Exception:
                    card = Image.open(path)
                if card is not None:
                    cards.append(card.convert("RGB"))

        if not cards:
            raise Exception("No se pudo leer ninguna de las fotos del DNI.")

        doc = fitz.open(source)
        try:
            reference = doc[0].rect if doc.page_count else fitz.Rect(0, 0, *A4)
            page = doc.new_page(width=reference.width, height=reference.height)

            target_width = page.rect.width * 0.62
            x = (page.rect.width - target_width) / 2
            tops = [page.rect.height * 0.13, page.rect.height * 0.53]

            for card, top in zip(cards, tops):
                height = target_width * card.height / max(1, card.width)
                buf = io.BytesIO()
                card.save(buf, format="JPEG", quality=92)
                page.insert_image(fitz.Rect(x, top, x + target_width, top + height),
                                  stream=buf.getvalue(), keep_proportion=True)

            _progress("Guardando...", 85)
            doc.save(output_file, garbage=3, deflate=True)
        finally:
            doc.close()

        self.info(output_file, thumb_width)

    # -------------------------------------------------------------- output
    def rasterize(self, source, output_file, dpi=200, thumb_width=None):
        """Flatten every page into an image ('scanned' look, nothing selectable)."""
        doc = fitz.open(source)
        out = fitz.open()
        try:
            total = max(1, doc.page_count)
            for index in range(doc.page_count):
                page = doc[index]
                pix = page.get_pixmap(dpi=dpi, alpha=False)
                new = out.new_page(width=page.rect.width, height=page.rect.height)
                new.insert_image(new.rect, pixmap=pix)
                _progress(f"Digitalizando página {index + 1} de {doc.page_count}",
                          10 + (index + 1) / total * 70)
            out.save(output_file, garbage=3, deflate=True)
        finally:
            out.close()
            doc.close()

        self.info(output_file, thumb_width)

    def export_scanned(self, source, output_file, dpi=200, quality=88):
        """A copy that has been through the scanner: PDF -> JPEG -> PDF.

        NOT the same as `rasterize`, which replaces the working document and
        leaves the session without selectable text from then on. This one only
        writes the copy, so the document you keep working on stays editable.

        The pages go in as JPEG (not as a raw pixmap) because that is what a
        scanner produces: it is the compression that gives the look, and it
        keeps the file a fraction of the size.
        """
        doc = fitz.open(source)
        out = fitz.open()
        try:
            total = max(1, doc.page_count)
            for index in range(doc.page_count):
                page = doc[index]
                pix = page.get_pixmap(dpi=dpi, alpha=False)
                new = out.new_page(width=page.rect.width, height=page.rect.height)
                new.insert_image(new.rect, stream=pix.tobytes("jpeg", jpg_quality=quality))
                _progress(f"Digitalizando página {index + 1} de {doc.page_count}",
                          10 + (index + 1) / total * 80)
            out.save(output_file, garbage=3, deflate=True)
        finally:
            out.close()
            doc.close()

        _emit("complete", {"path": output_file})

    def export_images(self, source, output_folder, dpi=200, image_format="jpg",
                      base_name="documento"):
        """One image file per page, inside its own folder."""
        ext = "png" if str(image_format).lower() == "png" else "jpg"
        target = os.path.join(output_folder, f"{base_name}_{ext.upper()}")
        counter = 1
        while os.path.exists(target):
            target = os.path.join(output_folder, f"{base_name}_{ext.upper()}_{counter}")
            counter += 1
        os.makedirs(target)

        doc = fitz.open(source)
        try:
            total = max(1, doc.page_count)
            pad = max(2, len(str(doc.page_count)))
            for index in range(doc.page_count):
                pix = doc[index].get_pixmap(dpi=dpi, alpha=False)
                name = f"{base_name}_pag{str(index + 1).zfill(pad)}.{ext}"
                path = os.path.join(target, name)
                if ext == "png":
                    pix.save(path)
                else:
                    with open(path, "wb") as fh:
                        fh.write(pix.tobytes("jpeg", jpg_quality=92))
                _progress(f"Página {index + 1} de {doc.page_count}",
                          10 + (index + 1) / total * 85)
        finally:
            doc.close()

        _emit("complete", {"path": target})

    def save_as(self, source, output_file):
        """Copy the working document to its final destination."""
        doc = fitz.open(source)
        try:
            doc.save(output_file, garbage=4, deflate=True)
        finally:
            doc.close()
        _emit("complete", {"path": output_file})


def run(spec_path, output_file=None):
    """Entry point used by app.py: everything travels in a JSON spec file."""
    with open(spec_path, "r", encoding="utf-8") as fh:
        spec = json.load(fh)

    engine = DocumentEngine()
    op = spec.get("op")
    thumbs = spec.get("thumbWidth")
    out = output_file or spec.get("output")

    if op == "load":
        engine.load(spec["sources"], out, thumbs)
    elif op == "append":
        engine.append(spec["source"], spec["sources"], out,
                      at_end=spec.get("atEnd", True), thumb_width=thumbs)
    elif op == "info":
        engine.info(spec["source"], thumbs)
    elif op == "page-preview":
        engine.page_preview(spec["source"], int(spec.get("index", 0)),
                            int(spec.get("width", 1400)))
    elif op == "pages":
        engine.apply_pages(spec["source"], spec["pages"], out, thumbs)
    elif op == "stamp":
        engine.stamp(spec["source"], spec["stamps"], out, thumbs)
    elif op == "erase":
        engine.erase(spec["source"], int(spec.get("page", 0)), spec.get("rects", []), out,
                     int(spec.get("previewWidth", 1600)), thumbs)
    elif op == "dni":
        engine.add_dni(spec["source"], spec.get("front"), spec.get("back"), out, thumbs)
    elif op == "rasterize":
        engine.rasterize(spec["source"], out, int(spec.get("dpi", 200)), thumbs)
    elif op == "export-scanned":
        engine.export_scanned(spec["source"], out, int(spec.get("dpi", 200)),
                              int(spec.get("quality", 88)))
    elif op == "export-images":
        engine.export_images(spec["source"], spec["folder"],
                             int(spec.get("dpi", 200)), spec.get("format", "jpg"),
                             spec.get("name", "documento"))
    elif op == "save-as":
        engine.save_as(spec["source"], out)
    elif op == "digital-sign":
        import digital_sign  # pyHanko solo se carga si hace falta
        digital_sign.sign(spec, out)
    elif op == "cert-info":
        import digital_sign
        digital_sign.cert_info(spec)
    else:
        raise Exception(f"Operación de documento desconocida: {op}")
