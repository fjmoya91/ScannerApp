"""Font library: every font actually installed on this machine.

Instead of a hand written table of file names, this reads the `name` table of
every font file in the Windows font folders, so any family the user has (all the
Office ones included: Calibri, Cambria, Aptos, Segoe UI, Consolas, Corbel...)
can be used to rewrite text with the same look it had.

Resolution order for a span of text:
  1. The very same family installed here, in the right weight/style.
  2. The font embedded in the PDF, if it carries every glyph needed.
  3. A metric-compatible or same-category substitute (and we say so).
"""

import json
import os
import re
import struct
import sys
import tempfile

import fitz

FONT_DIRS = [
    os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts"),
    os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "Windows", "Fonts"),
]
FONT_EXTS = (".ttf", ".otf", ".ttc", ".TTF", ".OTF", ".TTC")

CACHE_FILE = os.path.join(tempfile.gettempdir(), "scannerapp_fontindex.json")
CACHE_VERSION = 5

# PDF base fonts and common families that may not be installed, mapped to a
# metric compatible (or at least visually close) replacement.
ALIASES = {
    "helvetica": ["arial", "liberationsans", "helveticaneue", "segoeui"],
    "arialmt": ["arial"],
    "arial": ["arial", "liberationsans", "helvetica", "segoeui"],
    "times": ["timesnewroman", "liberationserif", "georgia"],
    "timesnewroman": ["timesnewroman", "liberationserif", "georgia"],
    "timesnewromanps": ["timesnewroman"],
    "courier": ["couriernew", "consolas", "lucidaconsole"],
    "couriernew": ["couriernew", "consolas", "lucidaconsole"],
    # Office families and their metric compatible clones
    "calibri": ["calibri", "carlito", "segoeui", "arial"],
    "carlito": ["carlito", "calibri"],
    "cambria": ["cambria", "caladea", "timesnewroman", "georgia"],
    "caladea": ["caladea", "cambria"],
    "aptos": ["aptos", "aptosdisplay", "calibri", "carlito", "segoeui"],
    "aptosdisplay": ["aptosdisplay", "aptos", "calibri"],
    "aptosnarrow": ["aptosnarrow", "aptos", "calibri"],
    "candara": ["candara", "corbel", "calibri"],
    "constantia": ["constantia", "cambria", "georgia"],
    "corbel": ["corbel", "candara", "calibri"],
    "segoeui": ["segoeui", "selawik", "arial"],
    "franklingothicbook": ["franklingothicbook", "arial"],
    "centurygothic": ["centurygothic", "questrial", "arial"],
    "bookantiqua": ["bookantiqua", "palatinolinotype", "georgia"],
    "palatinolinotype": ["palatinolinotype", "bookantiqua", "georgia"],
    "symbol": ["symbol"],
    "wingdings": ["wingdings"],
    "zapfdingbats": ["wingdings", "webdings"],
}

SERIF_HINTS = ("times", "serif", "roman", "georgia", "garamond", "cambria",
               "book", "minion", "baskerville", "palatino", "constantia",
               "caladea", "cambo", "slab", "bodoni", "didot")
MONO_HINTS = ("courier", "mono", "consol", "menlo", "cascadia", "typewriter")

BASE14 = {"serif": "tiro", "mono": "cour", "sans": "helv"}


def normalize_full(name):
    """'ABCDEF+Arial-BoldMT' -> 'arialboldmt' (keeps the style, identifies a face)"""
    name = re.sub(r"^[A-Z]{6}\+", "", name or "")
    return re.sub(r"[^a-z0-9]", "", name.lower())


def normalize(name):
    """'ABCDEF+Arial-BoldMT' / 'Times New Roman,Bold' -> 'arial' / 'timesnewroman'"""
    name = re.sub(r"^[A-Z]{6}\+", "", name or "")
    name = re.split(r"[-,]", name)[0]
    name = re.sub(r"[^a-z0-9]", "", name.lower())
    for suffix in ("psmt", "ps", "mt", "std", "pro", "regular", "roman"):
        if name.endswith(suffix) and len(name) > len(suffix) + 3:
            name = name[:-len(suffix)]
            break
    return name


def category(name, serif_flag=False):
    fam = normalize(name)
    if any(h in fam for h in MONO_HINTS):
        return "mono"
    if any(h in fam for h in SERIF_HINTS) or serif_flag:
        return "serif"
    return "sans"


# --------------------------------------------------------------------------
# Reading the `name` table of a font file
# --------------------------------------------------------------------------
def _decode(raw, platform_id):
    try:
        if platform_id == 3:
            return raw.decode("utf-16-be", "ignore")
        return raw.decode("latin-1", "ignore")
    except Exception:
        return ""


def _tables_at(data, offset):
    """{tag: (offset, length)} of the font starting at `offset`."""
    tables = {}
    num_tables = struct.unpack_from(">H", data, offset + 4)[0]
    for i in range(num_tables):
        entry = offset + 12 + i * 16
        if entry + 16 > len(data):
            break
        tag, _checksum, table_offset, table_length = struct.unpack_from(">4sIII", data, entry)
        tables[tag] = (table_offset, table_length)
    return tables


def _name_score(platform, language):
    """English names win: font name tables are localized (Bold / Gras / Negrita)."""
    if platform == 3 and language == 0x409:
        return 3
    if platform == 3 and language in (0, 0x409):
        return 2
    if platform == 1 and language == 0:
        return 2
    if platform == 3:
        return 1
    return 0


def _names_at(data, tables):
    """{nameID: text}, preferring the English record of each name."""
    if b"name" not in tables:
        return {}
    name_offset = tables[b"name"][0]
    if name_offset + 6 > len(data):
        return {}

    count, string_offset = struct.unpack_from(">HH", data, name_offset + 2)
    strings_base = name_offset + string_offset
    found = {}
    scores = {}
    for i in range(count):
        rec = name_offset + 6 + i * 12
        if rec + 12 > len(data):
            break
        platform, _encoding, language, name_id, length, str_off = \
            struct.unpack_from(">HHHHHH", data, rec)
        if name_id not in (1, 2, 4, 6, 16, 17):
            continue
        score = _name_score(platform, language)
        if name_id in scores and scores[name_id] >= score:
            continue
        start = strings_base + str_off
        text = _decode(data[start:start + length], platform).strip()
        if text:
            found[name_id] = text
            scores[name_id] = score
    return found


def _mac_style(data, tables):
    """(bold, italic) from the `head` table — the same in every language."""
    if b"head" not in tables:
        return None
    head_offset = tables[b"head"][0]
    if head_offset + 46 > len(data):
        return None
    try:
        style = struct.unpack_from(">H", data, head_offset + 44)[0]
        return bool(style & 1), bool(style & 2)
    except Exception:
        return None


def read_font_names(path):
    """[(family, subfamily, postscript)] for every face in the file (.ttc = many)."""
    try:
        with open(path, "rb") as fh:
            data = fh.read()
    except OSError:
        return []

    if len(data) < 12:
        return []

    offsets = [0]
    if data[:4] == b"ttcf":
        try:
            num_fonts = struct.unpack_from(">I", data, 8)[0]
            offsets = list(struct.unpack_from(f">{num_fonts}I", data, 12))
        except Exception:
            offsets = [0]

    faces = []
    for offset in offsets:
        try:
            tables = _tables_at(data, offset)
        except Exception:
            continue
        names = _names_at(data, tables)
        if not names:
            continue
        # nameID 1 is the primary family: it keeps 'Arial Narrow' and
        # 'Arial Black' apart from 'Arial', which nameID 16 merges together.
        family = names.get(1) or names.get(16) or ""
        subfamily = names.get(2) or names.get(17) or "Regular"
        typographic = names.get(16) or ""
        postscript = names.get(6) or names.get(4) or family
        if not family:
            continue

        style = _mac_style(data, tables)
        if style is None:
            style = _style_of(subfamily) if subfamily else (False, False)
            # A localized subfamily ('Gras', 'Negrita') tells us nothing, so
            # the postscript name is the last resort.
            if not any(style):
                style = _style_of(postscript)
        faces.append((family, subfamily, postscript, typographic, style[0], style[1]))
    return faces


# --------------------------------------------------------------------------
# The index
# --------------------------------------------------------------------------
def _style_of(subfamily):
    text = (subfamily or "").lower()
    bold = "bold" in text or "black" in text or "heavy" in text or "semibold" in text
    italic = "italic" in text or "oblique" in text
    return bold, italic


def _scan_font_dirs():
    files = []
    for directory in FONT_DIRS:
        if not directory or not os.path.isdir(directory):
            continue
        try:
            for name in os.listdir(directory):
                if name.endswith(FONT_EXTS):
                    files.append(os.path.join(directory, name))
        except OSError:
            continue
    return sorted(files)


def _build_index():
    families = {}       # family key -> {"name": pretty, "faces": {"ri"/"bi"...: path}}
    postscripts = {}    # face key -> [family key, bold, italic]
    typographic = []    # (typographic family, family key) resolved in a 2nd pass

    for path in _scan_font_dirs():
        for family, _subfamily, postscript, typo, bold, italic in read_font_names(path):
            key = normalize(family)
            if not key:
                continue
            slot = ("b" if bold else "r") + ("i" if italic else "")
            entry = families.setdefault(key, {"name": family, "faces": {}})
            entry["faces"].setdefault(slot, path)
            postscripts.setdefault(normalize_full(postscript), [key, bold, italic])
            if typo and normalize(typo) != key:
                typographic.append((normalize(typo), key, bold, italic))

    # 'Segoe UI Semibold' also answers to 'Segoe UI', but only if no real
    # family claimed that name first.
    for typo_key, family_key, bold, italic in typographic:
        if typo_key and typo_key not in families:
            postscripts.setdefault(typo_key, [family_key, bold, italic])

    return {"version": CACHE_VERSION, "families": families, "postscripts": postscripts}


def _cache_stamp():
    files = _scan_font_dirs()
    newest = 0
    for path in files:
        try:
            newest = max(newest, int(os.path.getmtime(path)))
        except OSError:
            pass
    return f"{len(files)}:{newest}"


_INDEX = None


def index():
    """The font index, cached on disk (rebuilt when the font folder changes)."""
    global _INDEX
    if _INDEX is not None:
        return _INDEX

    stamp = _cache_stamp()
    try:
        with open(CACHE_FILE, "r", encoding="utf-8") as fh:
            cached = json.load(fh)
        if cached.get("version") == CACHE_VERSION and cached.get("stamp") == stamp:
            _INDEX = cached
            return _INDEX
    except Exception:
        pass

    built = _build_index()
    built["stamp"] = stamp
    _INDEX = built
    try:
        with open(CACHE_FILE, "w", encoding="utf-8") as fh:
            json.dump(built, fh)
    except OSError:
        pass
    return _INDEX


def available_families():
    """Sorted list for the font picker: [{key, name, category, faces}]

    `faces` carries the file of every weight/style of the family ("r", "b",
    "ri", "bi") so the UI can declare a real @font-face for each one and draw
    the text on screen with the very same file the PDF will be written with.
    """
    data = index()["families"]
    out = [{"key": key, "name": value["name"], "category": category(key),
            "faces": dict(value["faces"])}
           for key, value in data.items()]
    out.sort(key=lambda f: f["name"].lower())
    return out


def _face_path(family_key, bold, italic):
    entry = index()["families"].get(family_key)
    if not entry:
        return None
    faces = entry["faces"]
    wanted = ("b" if bold else "r") + ("i" if italic else "")
    # Exact style, then the same weight, then anything from the family
    for slot in (wanted, "b" if bold else "r", "ri" if italic else "r", "r", "b", "ri", "bi"):
        if slot in faces:
            return faces[slot]
    return next(iter(faces.values()), None)


def find_file(font_name, bold=False, italic=False):
    """Path of the best installed file for a font name, plus whether it is exact."""
    data = index()
    key = normalize(font_name)
    if not key:
        return None, False, None

    # The PDF names the postscript face ('ArialMT', 'Calibri-Bold'), which is
    # the most precise match we can get.
    ps = data["postscripts"].get(normalize_full(font_name))
    if ps:
        family_key, ps_bold, ps_italic = ps
        path = _face_path(family_key, bold or ps_bold, italic or ps_italic)
        if path:
            return path, True, data["families"][family_key]["name"]

    if key in data["families"]:
        path = _face_path(key, bold, italic)
        if path:
            return path, True, data["families"][key]["name"]

    # Prefix match: 'segoeuisemilight' -> 'segoeui'
    for family_key in data["families"]:
        if len(family_key) >= 5 and key.startswith(family_key):
            path = _face_path(family_key, bold, italic)
            if path:
                return path, True, data["families"][family_key]["name"]

    for candidate in ALIASES.get(key, []):
        path = _face_path(candidate, bold, italic)
        if path:
            return path, False, data["families"][candidate]["name"]

    fallback = {"serif": ["timesnewroman", "georgia", "liberationserif"],
                "mono": ["couriernew", "consolas", "lucidaconsole"],
                "sans": ["arial", "segoeui", "calibri", "liberationsans"]}[category(font_name)]
    for candidate in fallback:
        path = _face_path(candidate, bold, italic)
        if path:
            return path, False, data["families"][candidate]["name"]

    return None, False, None


class FontResolver:
    """Picks, measures and registers the fonts used to rewrite a document."""

    def __init__(self, doc):
        self.doc = doc
        self._fonts = {}        # alias -> fitz.Font
        self._registered = set()
        self._embedded = {}
        self.notes = set()

    # ---- embedded fonts of the PDF ----
    def _embedded_buffer(self, page, font_name):
        """Los bytes que el PDF lleva dentro para ESA cara.

        Se compara el nombre completo antes que la familia: «Montserrat-Bold» y
        «Montserrat-Regular» son la misma familia pero subconjuntos distintos, y
        coger el que no es engorda medio documento o deja letras sin dibujar.
        """
        key = (page.number, normalize_full(font_name))
        if key in self._embedded:
            return self._embedded[key]

        buffer = None
        try:
            catalogue = page.get_fonts(full=True)
            for wanted, shorten in ((normalize_full(font_name), normalize_full),
                                    (normalize(font_name), normalize)):
                for info in catalogue:
                    xref, ext, basefont, refname = info[0], info[1], info[3], info[4]
                    if ext in ("n/a", ""):
                        continue
                    if wanted not in (shorten(basefont), shorten(refname)):
                        continue
                    extracted = self.doc.extract_font(xref)
                    if extracted and len(extracted) >= 4 and extracted[3]:
                        buffer = extracted[3]
                        break
                if buffer:
                    break
        except Exception as exc:
            print(f"DEBUG embedded font {font_name}: {exc}", file=sys.stderr)

        self._embedded[key] = buffer
        return buffer

    def _load(self, alias, fontfile=None, fontbuffer=None):
        if alias not in self._fonts:
            try:
                self._fonts[alias] = fitz.Font(fontfile=fontfile, fontbuffer=fontbuffer) \
                    if (fontfile or fontbuffer) else fitz.Font(fontname=alias)
            except Exception:
                self._fonts[alias] = None
        return self._fonts[alias]

    def _covers(self, font, text):
        if not font:
            return False
        needed = {ord(c) for c in text if c not in "\n\r\t "}
        if not needed:
            return True
        try:
            supported = set(font.valid_codepoints())
            if supported:
                return needed <= supported
        except Exception:
            pass
        try:
            return all(font.has_glyph(c) for c in needed)
        except Exception:
            return False

    def forget_page(self, number):
        """After a redaction the page is rebuilt, so its fonts are gone."""
        self._registered = {key for key in self._registered if key[0] != number}

    def _register(self, page, alias, fontfile=None, fontbuffer=None):
        key = (page.number, alias)
        if key in self._registered:
            return True
        try:
            page.insert_font(fontname=alias, fontfile=fontfile, fontbuffer=fontbuffer)
            self._registered.add(key)
            return True
        except Exception as exc:
            print(f"DEBUG register {alias}: {exc}", file=sys.stderr)
            return False

    def resolve(self, page, font_name, bold, italic, text):
        """(alias, fitz.Font) ready to draw `text` on `page`."""
        path, exact, pretty = find_file(font_name, bold, italic)

        def installed():
            if not path:
                return None
            alias = "f" + re.sub(r"\W", "", os.path.basename(path))[:20]
            font = self._load(alias, fontfile=path)
            if self._covers(font, text) and self._register(page, alias, fontfile=path):
                return alias, font
            return None

        # 1. La misma familia, instalada aquí. Es la mejor para editar: tiene
        #    todos sus glifos, no sólo los que el documento usaba.
        if exact:
            found = installed()
            if found:
                return found

        # 2. La que el PDF lleva dentro. Cuando el nombre no identifica ninguna
        #    familia real —'CIDFont+F4', 'ABCDEF+F1', los que ponen algunos
        #    generadores— es la ÚNICA que conserva el aspecto original, y no hay
        #    nada que instalar: viene en el propio fichero.
        buffer = self._embedded_buffer(page, font_name)
        if buffer:
            alias = "e" + re.sub(r"\W", "", font_name)[-20:]
            font = self._load(alias, fontbuffer=buffer)
            if self._covers(font, text) and self._register(page, alias, fontbuffer=buffer):
                return alias, font

        # 3. Una parecida. Ya no es la del documento, así que se avisa.
        found = installed()
        if found:
            if not exact and pretty:
                self.notes.add(
                    f"De «{font_name}» no hay copia utilizable (ni dentro del PDF "
                    f"ni instalada): se escribe con {pretty}")
            return found

        alias = BASE14[category(font_name)]
        return alias, self._load(alias)

    def measure(self, font, text, size):
        """Width in points of a single line."""
        if not font:
            return len(text) * size * 0.5
        try:
            return font.text_length(text, fontsize=size)
        except Exception:
            return len(text) * size * 0.5
