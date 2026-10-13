"""Editing the contents of a PDF page: text lines and images.

The page is exposed to the UI as a list of *objects* with their position, so it
can draw them on top of the rendered page and let the user click, retype, move
and resize them — the way Acrobat does it.

  scan(pdf)   -> every text line and every image of every page, with the exact
                 font, size, colour and box each one uses.
  apply(spec) -> erases the originals with a redaction and draws the new
                 content, using the real font metrics so nothing overflows.

Coordinates travel as fractions of the page (0-1) so they survive any zoom.
"""

import base64
import io
import json
import os
import sys

import fitz  # PyMuPDF

import fonts

# Images covering most of the page are the scanned background, not an object
# the user wants to drag around.
BACKGROUND_AREA = 0.72
LINE_SPACING = 1.16

# Two consecutive lines belong to the same paragraph while their size matches
# within SAME_SIZE points and they sit no further apart than MAX_LEADING sizes.
# Un interlineado normal ronda 1.2-1.6; por encima de esto ya no son renglones
# del mismo párrafo sino filas de una tabla o de una lista.
SAME_SIZE = 0.6
MAX_LEADING = 1.9

# Por debajo de esta parte del ancho de la página, una columna es un bloque
# apilado (una dirección, una celda, un rótulo) y no prosa que fluye: sus saltos
# de línea se pusieron a mano y hay que respetarlos.
FLOWING_WIDTH = 0.25

# Tope de lo que se manda a la interfaz de una fuente incrustada en el PDF.
MAX_WEBFONT = 8 * 1024 * 1024


def _emit(event, data):
    print(json.dumps({"event": event, "data": data}), flush=True)


def _progress(message, percentage):
    _emit("progress", {"message": message, "percentage": int(percentage)})


def clean_text(text):
    """Invisible characters that would confuse someone editing the text."""
    return (text.replace(" ", " ")
                .replace("­", "-")
                .replace(" ", " ")
                .replace("ﬁ", "fi")
                .replace("ﬂ", "fl"))


def _hex_color(value):
    return "#%06x" % (int(value) & 0xFFFFFF)


def _pdf_color(text):
    """'#rrggbb' -> (r, g, b) floats"""
    try:
        raw = (text or "#000000").lstrip("#")
        return tuple(int(raw[i:i + 2], 16) / 255 for i in (0, 2, 4))
    except Exception:
        return (0, 0, 0)


class EditorEngine:
    PREVIEW_WIDTH = 1100

    # ------------------------------------------------------------------ scan
    def _run(self, span, baseline):
        """El estilo de un trozo de texto: lo que hay que conservar tal cual."""
        flags = span.get("flags", 0)
        name = span.get("font", "")
        _path, _exact, pretty = fonts.find_file(
            name, bool(flags & 16), bool(flags & 2))
        return {
            "text": clean_text(span.get("text", "")),
            "font": name,
            "fontLabel": pretty or name,
            "size": round(span.get("size", 11), 2),
            "color": _hex_color(span.get("color", 0)),
            "bold": bool(flags & 16),
            "italic": bool(flags & 2),
            # Un superíndice o un subíndice se escribe en el mismo renglón pero
            # con la base subida o bajada. Sin esto, «W/m²K» quedaría «W/m2K».
            "rise": round(baseline - span["origin"][1], 2),
        }

    def _line_style(self, line):
        """Everything we need to know about one visual line, or None if empty."""
        spans = [s for s in line.get("spans", []) if s.get("text", "")]
        # Un espacio suele venir en un span propio. Cuenta para el texto —sin él
        # las palabras salen pegadas— pero no para decidir el estilo del renglón.
        solid = [s for s in spans if s["text"].strip()]
        if not solid:
            return None

        # The longest span decides the look of the line
        main = max(solid, key=lambda s: len(s.get("text", "")))
        flags = main.get("flags", 0)
        baseline = main["origin"][1]
        return {
            "text": clean_text("".join(s.get("text", "") for s in spans)),
            # Un renglón puede mezclar estilos («Uw ≥ 0,8 (W/m²K)»): se guardan
            # todos, o al reescribirlo se perdería el que no fuera dominante.
            "runs": [self._run(span, baseline) for span in spans],
            "bbox": fitz.Rect(line["bbox"]),
            "font": main.get("font", ""),
            "size": round(main.get("size", 11), 2),
            "color": main.get("color", 0),
            "bold": bool(flags & 16),
            "italic": bool(flags & 2),
            "baseline": baseline,
            "originX": main["origin"][0],
            "upright": abs(line.get("dir", (1, 0))[1]) < 0.01,
        }

    def _same_row(self, a, b):
        """¿Son el mismo renglón, partido en dos por un superíndice?

        Un superíndice o un subíndice pronunciado hace que MuPDF corte la
        línea: «Uw ≥ 0,8 » queda a un lado y «(W/m²K)» al otro. Comparten la
        línea base y van pegados, así que son un solo renglón. La distancia
        entre ambos es lo que separa este caso de dos celdas de una tabla, que
        también comparten base pero con medio dedo de por medio.
        """
        if not (a["upright"] and b["upright"]):
            return False
        if abs(a["baseline"] - b["baseline"]) > max(0.5, a["size"] * 0.06):
            return False
        # Empieza después (van en orden de lectura) y sin hueco apreciable. Las
        # cajas de los dos trozos pueden solaparse un poco: al medirlas cuenta
        # el espacio final, y el superíndice se dibuja casi encima.
        return (b["bbox"].x0 >= a["bbox"].x0
                and (b["bbox"].x0 - a["bbox"].x1) <= a["size"] * 0.6)

    def _weld(self, a, b):
        """Las dos mitades de un renglón, en uno solo."""
        dominant = a if len(a["text"]) >= len(b["text"]) else b
        return {
            **dominant,
            "text": a["text"] + b["text"],
            "runs": a["runs"] + b["runs"],
            "bbox": a["bbox"] | b["bbox"],
            "originX": a["originX"],
        }

    def _continues(self, paragraph, line):
        """Is `line` the next line of `paragraph`, or the start of another one?

        Editing feels like Acrobat only when a paragraph is one object: if every
        visual line were its own box, retyping a sentence would mean fighting
        with the line breaks the original layout happened to have.
        """
        last = paragraph[-1]
        if not (last["upright"] and line["upright"]):
            return False
        if fonts.normalize(last["font"]) != fonts.normalize(line["font"]):
            return False
        if abs(last["size"] - line["size"]) > SAME_SIZE:
            return False
        if (last["bold"], last["italic"], last["color"]) != \
           (line["bold"], line["italic"], line["color"]):
            return False

        gap = line["baseline"] - last["baseline"]
        if gap <= 0 or gap > line["size"] * MAX_LEADING:
            return False

        # Once the paragraph has a rhythm, a line that breaks it starts a new
        # one: that is what separates a paragraph from the heading below it.
        if len(paragraph) > 1:
            established = paragraph[-1]["baseline"] - paragraph[-2]["baseline"]
            if established > 0 and abs(gap - established) > established * 0.35:
                return False

        # Two cells of the same table row sit side by side, not one under the
        # other, even though they share the font.
        left = max(last["bbox"].x0, line["bbox"].x0)
        right = min(last["bbox"].x1, line["bbox"].x1)
        narrow = min(last["bbox"].width, line["bbox"].width) or 1
        return (right - left) > narrow * 0.35

    def _separators(self, lines, page_width):
        """Qué va entre cada renglón y el siguiente: un espacio o un salto.

        Una línea que llega al borde derecho de una columna ANCHA se cortó
        porque no cabía más: al reescribirla, sus palabras tienen que poder
        pasar a la siguiente, así que van unidas por un espacio. En una columna
        estrecha —una dirección, una celda con dos valores— los saltos se
        pusieron a mano y se respetan: que dos renglones midan lo mismo no dice
        nada ahí, porque cualquier palabra que siguiera se habría salido igual.
        """
        right = max(line["bbox"].x1 for line in lines)
        width = right - min(line["bbox"].x0 for line in lines)
        flowing = width >= page_width * FLOWING_WIDTH
        margin = max(2.0, width * 0.04)

        separators = []
        for previous, following in zip(lines, lines[1:]):
            room = right - previous["bbox"].x1
            if not flowing:
                separators.append("\n")
            elif room <= margin:
                separators.append(" ")
            else:
                # El renglón se quedó corto, pero eso no lo hace un salto puesto
                # a mano: con texto en bandera casi ningún renglón llega al
                # borde. Lo que lo dice es si la primera palabra del siguiente
                # CABÍA al final de este. «aerotermia Panasonic 12 KW con» se
                # cortó porque «aerotermo» no entraba; tratarlo como un salto
                # fijo dejaba ese renglón suelto por mucho que se ensanchara la
                # caja, y no había forma de escribir el concepto seguido.
                gap = following["size"] * 0.28
                fits = gap + self._first_word_width(following) <= room
                separators.append("\n" if fits else " ")
        return separators

    @staticmethod
    def _first_word_width(line):
        """Lo que ocupa la primera palabra de un renglón, en puntos.

        Se reparte el ancho medido del renglón por letras: no es exacto con una
        letra proporcional, pero aquí sólo hace falta saber si cabía o no, y el
        margen entre un caso y otro suele ser de una palabra entera.
        """
        text = line["text"].strip()
        if not text:
            return 0.0
        first = text.split(" ", 1)[0]
        return line["bbox"].width * len(first) / len(text)

    def _paragraph_runs(self, lines, separators):
        """Los tramos de estilo del párrafo entero, con sus saltos de renglón."""
        runs = list(lines[0]["runs"])
        for separator, line in zip(separators, lines[1:]):
            # El separador se escribe con el estilo del trozo que lo precede
            runs.append({**runs[-1], "text": separator})
            runs.extend(line["runs"])

        # Dos tramos seguidos con el mismo estilo son uno solo: así la barra de
        # herramientas no ve divisiones que al usuario no le dicen nada.
        merged = []
        for run in runs:
            same = (merged and all(merged[-1][key] == run[key] for key in
                                   ("font", "size", "color", "bold", "italic", "rise")))
            if same:
                merged[-1] = {**merged[-1], "text": merged[-1]["text"] + run["text"]}
            else:
                merged.append(dict(run))
        return merged

    def _alignment(self, lines):
        """0 left, 1 centred, 2 right — how the lines line up with each other."""
        if len(lines) < 2:
            return 0
        lefts = [l["bbox"].x0 for l in lines]
        rights = [l["bbox"].x1 for l in lines]
        centres = [(l["bbox"].x0 + l["bbox"].x1) / 2 for l in lines]
        spread = lambda values: max(values) - min(values)

        # The last line of a paragraph is short by nature: it says nothing
        # about the alignment of the block.
        if spread(lefts[:-1] or lefts) <= 1.0:
            return 0
        if spread(centres) <= 2.0:
            return 1
        if spread(rights) <= 1.5:
            return 2
        return 0

    def _text_items(self, page, index):
        """One item per paragraph, with the style of its dominant span."""
        items = []
        rect = page.rect
        width = rect.width or 1
        height = rect.height or 1
        order = 0

        # Los párrafos se buscan a lo largo de TODA la página, no bloque a
        # bloque: al reescribir un párrafo cada renglón acaba en un trozo
        # distinto del PDF, y si el corte de bloque contara, al volver a abrirlo
        # el párrafo aparecería otra vez partido en renglones sueltos.
        raw = page.get_text("dict", flags=fitz.TEXTFLAGS_TEXT)

        rows = []
        for block in raw.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                info = self._line_style(line)
                if not info:
                    continue
                if rows and self._same_row(rows[-1], info):
                    rows[-1] = self._weld(rows[-1], info)
                else:
                    rows.append(info)

        paragraphs = []
        for row in rows:
            if paragraphs and self._continues(paragraphs[-1], row):
                paragraphs[-1].append(row)
            else:
                paragraphs.append([row])

        for lines in paragraphs:
            first = lines[0]
            bbox = fitz.Rect(lines[0]["bbox"])
            for line in lines[1:]:
                bbox |= line["bbox"]

            gaps = [b["baseline"] - a["baseline"]
                    for a, b in zip(lines, lines[1:]) if b["baseline"] > a["baseline"]]
            leading = (sum(gaps) / len(gaps)) if gaps else first["size"] * LINE_SPACING

            font_name = first["font"]
            _path, exact, pretty = fonts.find_file(
                font_name, first["bold"], first["italic"])

            separators = self._separators(lines, width)
            runs = self._paragraph_runs(lines, separators)
            text = "".join(run["text"] for run in runs)

            items.append({
                "id": f"p{index}t{order}",
                "kind": "text",
                "page": index,
                "order": order,
                "x0": bbox.x0 / width,
                "y0": bbox.y0 / height,
                "x1": bbox.x1 / width,
                "y1": bbox.y1 / height,
                "text": text,
                "runs": runs,
                "font": font_name,
                "fontKey": fonts.normalize(font_name),
                "fontLabel": pretty or font_name,
                "fontExact": bool(exact),
                "size": first["size"],
                "color": _hex_color(first["color"]),
                "bold": first["bold"],
                "italic": first["italic"],
                "baseline": first["baseline"] / height,
                "originX": first["originX"] / width,
                "leading": round(leading, 2),
                "lineCount": len(lines),
                "align": self._alignment(lines),
                "upright": first["upright"],
            })
            order += 1

        return items

    def _image_items(self, doc, page, index, with_thumbs=True):
        items = []
        rect = page.rect
        width = rect.width or 1
        height = rect.height or 1
        page_area = max(1.0, rect.get_area())

        try:
            infos = page.get_image_info(xrefs=True)
        except Exception:
            infos = []

        for order, info in enumerate(infos):
            bbox = fitz.Rect(info.get("bbox", (0, 0, 0, 0)))
            if bbox.is_empty or bbox.is_infinite:
                continue
            area = bbox.get_area() / page_area
            xref = int(info.get("xref", 0))

            thumb = None
            if with_thumbs and xref and area < BACKGROUND_AREA:
                thumb = self._image_thumb(doc, xref)

            items.append({
                "id": f"p{index}i{order}",
                "kind": "image",
                "page": index,
                "order": order,
                "xref": xref,
                "x0": bbox.x0 / width,
                "y0": bbox.y0 / height,
                "x1": bbox.x1 / width,
                "y1": bbox.y1 / height,
                "area": round(area, 4),
                "background": area >= BACKGROUND_AREA,
                "thumb": thumb,
            })
        return items

    def _image_thumb(self, doc, xref, box=140):
        try:
            from PIL import Image
            data = doc.extract_image(xref)
            if not data or not data.get("image"):
                return None
            img = Image.open(io.BytesIO(data["image"]))
            img.thumbnail((box, box))
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGBA")
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
        except Exception:
            return None

    def _embedded_faces(self, doc, page, items):
        """Las fuentes que el PDF trae dentro, para que la UI pinte con ellas.

        Un documento puede llevar una letra que no está instalada aquí y que
        además no tiene nombre de familia real («CIDFont+F4» y parecidos). Al
        reescribir se usa esa misma —es la única que conserva el aspecto—, así
        que la pantalla necesita una copia o lo que se ve mientras se escribe
        no sería lo que acaba en el papel.
        """
        # El navegador sólo sabe leer estos dos. Un CFF o un Type1 sueltos se
        # quedan sin vista previa, aunque el PDF sí se escriba con ellos.
        readable = {"ttf": "font/ttf", "otf": "font/otf"}

        try:
            catalogue = page.get_fonts(full=True)
        except Exception:
            catalogue = []

        # Un párrafo puede usar varias: la del cuerpo y la de una palabra suelta
        # en otro tipo. Se miran todas, no sólo la dominante.
        missing = {}
        for item in items:
            if item.get("kind") != "text":
                continue
            for run in item.get("runs") or [item]:
                name = run.get("font") or ""
                path, exact, pretty = fonts.find_file(
                    name, run.get("bold"), run.get("italic"))
                if name and not (exact and path):
                    missing.setdefault(name, pretty or name)

        faces = {}
        for name in missing:
            faces[name] = None
            # El nombre COMPLETO antes que la familia: «Montserrat-Bold» y
            # «Montserrat-Regular» comparten familia pero no subconjunto.
            for wanted, shorten in ((fonts.normalize_full(name), fonts.normalize_full),
                                    (fonts.normalize(name), fonts.normalize)):
                for info in catalogue:
                    xref, ext, basefont, refname = info[0], info[1], info[3], info[4]
                    if wanted not in (shorten(basefont), shorten(refname)):
                        continue
                    mime = readable.get(ext)
                    if not mime:
                        continue
                    try:
                        extracted = doc.extract_font(xref)
                    except Exception:
                        continue
                    # Una fuente enorme (las de chino y japonés pasan de 15 MB)
                    # no se manda: sólo serviría para atascar el análisis.
                    if (extracted and len(extracted) >= 4 and extracted[3]
                            and len(extracted[3]) <= MAX_WEBFONT):
                        faces[name] = (f"data:{mime};base64,"
                                       + base64.b64encode(extracted[3]).decode())
                        break
                if faces[name]:
                    break

        # La caja de la fuente enseña el nombre del documento, no el de la
        # sustituta: es la que se está usando de verdad.
        for item in items:
            if item.get("kind") != "text":
                continue
            if faces.get(item.get("font")):
                item["fontLabel"] = item["font"]
            for run in item.get("runs") or []:
                if faces.get(run.get("font")):
                    run["fontLabel"] = run["font"]

        # Lo que la interfaz necesita decirle al usuario: qué letras de este
        # documento no tiene el equipo, y si en pantalla se ven de verdad.
        notes = [{"font": name, "using": pretty, "onScreen": bool(faces.get(name))}
                 for name, pretty in missing.items()]

        return [{"family": name, "url": url} for name, url in faces.items() if url], notes

    @staticmethod
    def _textless(doc, index, zoom):
        """La página tal como queda al quitarle el texto: líneas, fondos, imágenes.

        Al reescribir un párrafo sólo desaparecen sus letras; la tabla que lo
        cruza y el color de la celda siguen en el PDF. La interfaz tapaba el
        original con un parche BLANCO, así que mientras se editaba las líneas
        desaparecían y una celda naranja se veía blanca: lo de la pantalla no
        era lo que iba a salir. Con esto tapa con la propia página sin texto.

        Se hace sobre una copia: el documento de trabajo no se toca.
        """
        try:
            copy = fitz.open()
            copy.insert_pdf(doc, from_page=index, to_page=index)
            page = copy[0]
            page.add_redact_annot(page.rect, fill=None)
            page.apply_redactions(
                images=fitz.PDF_REDACT_IMAGE_NONE,
                graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                text=fitz.PDF_REDACT_TEXT_REMOVE)
            pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
            data = base64.b64encode(pix.tobytes("jpeg", jpg_quality=78)).decode()
            copy.close()
            return f"data:image/jpeg;base64,{data}"
        except Exception:
            # Sin ella, la interfaz vuelve al parche blanco de siempre.
            return None

    def scan(self, pdf_path, preview_width=None, pages=None):
        preview_width = preview_width or self.PREVIEW_WIDTH
        _progress("Abriendo documento...", 8)

        doc = fitz.open(pdf_path)
        try:
            wanted = pages if pages else list(range(doc.page_count))
            result = []
            total_text = 0

            for position, index in enumerate(wanted):
                if index < 0 or index >= doc.page_count:
                    continue
                page = doc[index]
                zoom = preview_width / page.rect.width if page.rect.width else 1
                pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
                preview = base64.b64encode(pix.tobytes("jpeg", jpg_quality=78)).decode()

                text_items = self._text_items(page, index) if page.rotation == 0 else []
                image_items = self._image_items(doc, page, index)
                total_text += len(text_items)
                embedded, notes = self._embedded_faces(doc, page, text_items)
                background = self._textless(doc, index, zoom) if text_items else None

                result.append({
                    "index": index,
                    "width": page.rect.width,
                    "height": page.rect.height,
                    "rotation": page.rotation,
                    "preview": f"data:image/jpeg;base64,{preview}",
                    "background": background,
                    "items": text_items + image_items,
                    "embedded": embedded,
                    "missingFonts": notes,
                })

                _progress(f"Analizando página {index + 1} de {len(wanted)}",
                          8 + (position + 1) / max(1, len(wanted)) * 85)

            _emit("editor-ready", {
                "path": pdf_path,
                "pageCount": doc.page_count,
                "pages": result,
                "totalText": total_text,
                "hasText": total_text > 0,
                "fonts": fonts.available_families(),
            })
        finally:
            doc.close()

    # ----------------------------------------------------------------- apply
    def _op_runs(self, op):
        """Los tramos de estilo de una orden, o uno solo si no los trae.

        El texto nuevo y el que nunca tuvo mezcla viajan sin `runs`: se les
        fabrica uno con el estilo de la propia orden y a partir de ahí todo
        sigue el mismo camino.
        """
        runs = [run for run in (op.get("runs") or []) if run.get("text")]
        if runs:
            return runs
        return [{
            "text": op.get("text", ""),
            "font": op.get("font") or "helvetica",
            "size": float(op.get("size") or 11),
            "color": op.get("color") or "#000000",
            "bold": bool(op.get("bold")),
            "italic": bool(op.get("italic")),
            "rise": 0,
        }]

    def _pieces(self, runs):
        """El párrafo partido en palabras, espacios y saltos, con su estilo.

        Una palabra puede cambiar de estilo por dentro —la «w» de «Uw» va en
        subíndice—, así que cada una es una lista de trozos, no una cadena.
        """
        kinds = []          # [(clase, [(texto, estilo), ...])]
        for run in runs:
            style = {key: run.get(key) for key in
                     ("font", "size", "color", "bold", "italic", "rise")}
            for character in run.get("text", ""):
                kind = ("break" if character == "\n"
                        else "space" if character == " " else "word")
                # Se sigue la misma palabra aunque cambie el estilo a mitad
                if kinds and kinds[-1][0] == kind and kind != "break":
                    pieces = kinds[-1][1]
                    if pieces[-1][1] == style:
                        pieces[-1] = (pieces[-1][0] + character, style)
                    else:
                        pieces.append((character, style))
                else:
                    kinds.append((kind, [(character, style)]))
        return kinds

    def _measure(self, page, resolver, pieces):
        """Ancho en puntos de una lista de trozos."""
        total = 0.0
        for text, style in pieces:
            size = float(style.get("size") or 11)
            _alias, font = resolver.resolve(page, style.get("font") or "helvetica",
                                            style.get("bold"), style.get("italic"), text)
            total += resolver.measure(font, text, size)
        return total

    def _fold(self, page, resolver, tokens, room):
        """Reparte las palabras en renglones sin tocar el cuerpo de la letra.

        Encoger la letra por su cuenta es lo último que se espera: si en la
        barra pone 8, el PDF sale a 8 aunque el párrafo ocupe un renglón más.
        Cuando no cabe se avisa y decide el usuario, que para eso puede
        agrandar la caja o acortar el texto.
        """
        lines = [[]]
        widths = [0.0]
        pending = None      # el espacio que separa de la palabra siguiente

        for kind, pieces in tokens:
            if kind == "break":
                lines.append([])
                widths.append(0.0)
                pending = None
                continue
            if kind == "space":
                if lines[-1]:
                    pending = pieces
                continue

            word = self._measure(page, resolver, pieces)
            gap = self._measure(page, resolver, pending) if pending else 0.0
            if lines[-1] and widths[-1] + gap + word > room:
                # Una palabra más ancha que la caja se sale por la derecha: es
                # mejor verla asomar que partirla por donde no toca.
                lines.append([])
                widths.append(0.0)
            elif pending:
                lines[-1].extend(pending)
                widths[-1] += gap
            pending = None
            lines[-1].extend(pieces)
            widths[-1] += word

        return lines, widths

    def _draw_text(self, page, resolver, op, warnings):
        text = op.get("text", "")
        if not text.strip():
            return

        runs = self._op_runs(op)
        rect = self._rect(page, op.get("rect") or op.get("origRect"))
        size = float(op.get("size") or 11)
        align = int(op.get("align") or 0)
        moved = bool(op.get("moved"))

        baseline = op.get("baseline")
        # Still in its place: the new text starts on the very same baseline the
        # original had, so a corrected word does not shift the page around it.
        keeps_place = baseline is not None and not moved

        original_lines = max(1, int(op.get("lineCount") or 1))
        leading = float(op.get("leading") or 0) or size * LINE_SPACING
        # Los saltos que el usuario ha puesto a mano no se negocian: si escribió
        # tres renglones, caben tres, aunque antes hubiera uno solo.
        hard_lines = text.count("\n") + 1

        # La interfaz dice cómo se ve la caja: `wrap` es una caja con ancho
        # fijo, donde el texto baja de renglón al llegar al borde; sin él, la
        # caja crece con lo que se escribe y sólo hay renglón nuevo con Intro.
        # Sin esto, una caja estrechada a mano salía en el PDF en una sola
        # línea, y una que crecía con el texto se partía por el ancho que tenía
        # antes de escribir. Las órdenes que no lo traen siguen como siempre.
        wrap = op.get("wrap")
        if wrap is None:
            wrap = not (original_lines == 1 and keeps_place and hard_lines == 1)

        if not wrap:
            # A one-line paragraph (a heading, a table cell) may spill into the
            # page margin rather than shrink: that is what the eye expects when
            # a word is added to it.
            room = max(20.0, max(rect.width + 0.75, page.rect.width - 20 - rect.x0))
            allowed = hard_lines
        else:
            # Medio punto de holgura: el ancho de la caja es el de la línea más
            # larga que había, y sin margen el redondeo la haría saltar sola.
            room = max(20.0, rect.width + 0.75)
            allowed = max(original_lines if keeps_place else 1, hard_lines,
                          int(round(rect.height / leading)))

        lines, widths = self._fold(page, resolver, self._pieces(runs), room)

        if len(lines) > allowed or (widths and max(widths) > room + 0.5):
            warnings.append(
                f"Página {page.number + 1}: «{text[:20]}...» ocupa más sitio que "
                f"antes; comprueba que no pisa lo que tiene debajo")

        if keeps_place:
            y = float(baseline) * page.rect.height
        else:
            ascender = 0.8
            try:
                _alias, first = resolver.resolve(
                    page, runs[0].get("font") or "helvetica",
                    runs[0].get("bold"), runs[0].get("italic"), text[:1])
                ascender = first.ascender or 0.8
            except Exception:
                pass
            y = rect.y0 + ascender * size

        for pieces, width in zip(lines, widths):
            if align == 1:
                x = rect.x0 + (rect.width - width) / 2
            elif align == 2:
                x = rect.x1 - width
            else:
                x = rect.x0

            for chunk, style in pieces:
                chunk_size = float(style.get("size") or 11)
                alias, font = resolver.resolve(
                    page, style.get("font") or "helvetica",
                    style.get("bold"), style.get("italic"), chunk)
                try:
                    # `rise` sube el superíndice y baja el subíndice sobre la
                    # misma línea base que el resto del renglón.
                    page.insert_text(
                        fitz.Point(x, y - float(style.get("rise") or 0)), chunk,
                        fontname=alias, fontsize=chunk_size,
                        color=_pdf_color(style.get("color")))
                except Exception as exc:
                    warnings.append(f"No se pudo escribir «{chunk[:24]}»: {exc}")
                x += resolver.measure(font, chunk, chunk_size)

            y += leading
            if y > page.rect.y1:
                break

    def _rect(self, page, relative):
        if not relative:
            return fitz.Rect(0, 0, page.rect.width, page.rect.height)
        x0, y0, x1, y1 = [float(v) for v in relative]
        return fitz.Rect(x0 * page.rect.width, y0 * page.rect.height,
                         x1 * page.rect.width, y1 * page.rect.height)

    @staticmethod
    def _new_image_bytes(doc, op):
        """What an added image is made of: a file, a data URL, or a copy of one
        already in the page (by xref) when the user duplicated it."""
        src = op.get("src")
        if src:
            if src.startswith("data:"):
                return base64.b64decode(src.split(",", 1)[1])
            with open(src, "rb") as fh:
                return fh.read()
        xref = int(op.get("xref") or 0)
        if not xref:
            return None
        info = doc.extract_image(xref) or {}
        # With its transparency: extract_image() hands back the colour data
        # alone, and a logo copied that way comes out on a black square.
        if info.get("smask"):
            try:
                pix = fitz.Pixmap(doc, xref)
                if pix.alpha:
                    pix = fitz.Pixmap(pix, 0)
                return fitz.Pixmap(pix, fitz.Pixmap(doc, info["smask"])).tobytes("png")
            except Exception:
                pass
        return info.get("image")

    def apply(self, source, ops, output_file):
        _progress("Preparando cambios...", 8)

        doc = fitz.open(source)
        resolver = fonts.FontResolver(doc)
        warnings = []

        try:
            by_page = {}
            for op in ops:
                by_page.setdefault(int(op.get("page", 0)), []).append(op)

            done = 0
            total = max(1, len(ops))

            for page_index, page_ops in sorted(by_page.items()):
                if page_index < 0 or page_index >= doc.page_count:
                    continue
                page = doc[page_index]

                # 1. Keep a copy of every image we are about to move (or copy:
                # a duplicated image travels as the xref of its original)
                image_payloads = {}
                for op in page_ops:
                    # Read now, before any redaction below can touch the image
                    # that is being copied.
                    if op.get("kind") == "newimage" and not op.get("delete"):
                        try:
                            op["_stream"] = self._new_image_bytes(doc, op)
                        except Exception as exc:
                            warnings.append(f"No se pudo leer una imagen añadida: {exc}")
                    if op.get("kind") == "image" and not op.get("delete"):
                        xref = int(op.get("xref", 0))
                        if xref:
                            try:
                                data = doc.extract_image(xref)
                                if data and data.get("image"):
                                    image_payloads[xref] = data["image"]
                            except Exception:
                                pass

                # 2. Erase the originals
                text_ops = [o for o in page_ops if o.get("kind") in ("text", "newtext")]
                image_ops = [o for o in page_ops if o.get("kind") == "image"]

                # Applying a redaction rewrites the page, so the object in hand
                # becomes stale: it has to be reloaded before touching it again
                # or everything drawn on it is silently dropped.
                def reload(current):
                    fresh = doc.reload_page(current)
                    resolver.forget_page(fresh.number)
                    return fresh

                text_rects = [
                    self._rect(page, op["origRect"]) + (-0.2, -0.2, 0.2, 0.2)
                    for op in text_ops
                    if op.get("kind") != "newtext" and op.get("origRect")
                ]
                if text_rects:
                    for rect in text_rects:
                        page.add_redact_annot(rect, fill=None)
                    page.apply_redactions(
                        images=fitz.PDF_REDACT_IMAGE_NONE,
                        graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                        text=fitz.PDF_REDACT_TEXT_REMOVE)
                    page = reload(page)

                image_rects = [self._rect(page, op["origRect"])
                               for op in image_ops if op.get("origRect")]
                if image_rects:
                    for rect in image_rects:
                        page.add_redact_annot(rect, fill=None)
                    # Only the pixels under the box are cleared, so a logo can be
                    # moved without wiping the rest of the artwork.
                    page.apply_redactions(
                        images=getattr(fitz, "PDF_REDACT_IMAGE_PIXELS",
                                       fitz.PDF_REDACT_IMAGE_REMOVE),
                        graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                        text=fitz.PDF_REDACT_TEXT_NONE)
                    page = reload(page)

                # 3. Draw the new content
                for op in page_ops:
                    if op.get("kind") == "newimage":
                        if not op.get("delete"):
                            try:
                                stream = op.get("_stream")
                                if stream:
                                    page.insert_image(self._rect(page, op.get("rect")),
                                                      stream=stream, overlay=True,
                                                      keep_proportion=True)
                                else:
                                    warnings.append("No se encontró una de las imágenes añadidas.")
                            except Exception as exc:
                                warnings.append(f"No se pudo añadir una imagen: {exc}")
                    elif op.get("kind") == "image":
                        if not op.get("delete"):
                            payload = image_payloads.get(int(op.get("xref", 0)))
                            if payload:
                                try:
                                    page.insert_image(self._rect(page, op.get("rect")),
                                                      stream=payload, overlay=True,
                                                      keep_proportion=True)
                                except Exception as exc:
                                    warnings.append(f"No se pudo mover una imagen: {exc}")
                    elif not op.get("delete"):
                        self._draw_text(page, resolver, op, warnings)

                    done += 1
                    _progress(f"Aplicando cambio {done} de {total}",
                              10 + done / total * 78)

            _progress("Guardando...", 92)
            doc.save(output_file, garbage=3, deflate=True)
        finally:
            doc.close()

        notes = warnings + sorted(resolver.notes)
        _emit("complete", {"path": output_file, "warnings": notes[:10]})


def run(spec_path, output_file=None):
    with open(spec_path, "r", encoding="utf-8") as fh:
        spec = json.load(fh)

    engine = EditorEngine()
    op = spec.get("op", "scan")

    if op == "scan":
        engine.scan(spec["source"], spec.get("previewWidth"), spec.get("pages"))
    elif op == "apply":
        engine.apply(spec["source"], spec.get("ops", []),
                     output_file or spec.get("output"))
    else:
        raise Exception(f"Operación de edición desconocida: {op}")


# Backwards compatible name used by older builds
TextEngine = EditorEngine
