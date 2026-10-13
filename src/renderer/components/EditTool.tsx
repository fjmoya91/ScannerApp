import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
    Bold, Italic, Trash2, Undo2, Type, Check, Loader2, ChevronLeft, ChevronRight,
    MousePointer2, Image as ImageIcon, AlertTriangle, Move,
    AlignLeft, AlignCenter, AlignRight, Download, ScanLine, FolderOpen, X, Info,
    Superscript, Subscript, MoveHorizontal, WrapText, ImagePlus, ZoomIn, ZoomOut, BoxSelect,
    Copy, CopyPlus, Scissors, ClipboardPaste,
    AlignStartVertical, AlignCenterVertical, AlignEndVertical,
    AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal,
    AlignHorizontalDistributeCenter, AlignVerticalDistributeCenter,
} from 'lucide-react';
import clsx from 'clsx';
import { EditorPage, FontFamily, ItemDraft, TextRun } from '../types';
import { baselineOffset, declareEmbedded, declareFonts, preloadFonts } from '../lib/fonts';
import { merge as mergeRuns, restyle, runsOf, styleIn, textOf } from '../lib/runs';

interface EditToolProps {
    page: EditorPage | null;
    fonts: FontFamily[];
    pageCount: number;
    pageIndex: number;
    loading: boolean;
    busy: boolean;
    onPageChange: (index: number) => void;
    onApply: (ops: any[]) => void;
    /** Guardar una copia del documento tal y como está. */
    onSave: () => void;
    /** La misma copia, pero pasada por el escáner. */
    onScan: () => void;
    /** Lo último que se descargó, para poder ir a verlo. */
    lastOutput: string | null;
    onOpenOutput: (path: string) => void;
    /**
     * Deshacer lo que todavía no se ha aplicado. Lo usa la barra de arriba:
     * mientras haya algo de esto, Ctrl+Z deshace aquí antes que en el documento.
     */
    historyRef?: React.MutableRefObject<EditHistory | null>;
    onHistoryChange?: (state: { canUndo: boolean; canRedo: boolean }) => void;
}

export interface EditHistory {
    undo: () => void;
    redo: () => void;
}

/**
 * Mover la caja (o todo lo seleccionado), estirar una imagen por una de sus
 * esquinas, o el ancho de un texto por su lateral derecho (`e`) o izquierdo (`w`).
 */
type DragMode = 'move' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

/** Ancho en píxeles del marco por el que se arrastra una caja seleccionada. */
const FRAME = 7;

/** Ancho de la franja lateral por la que se estira un texto. */
const SIDE = 14;

/** Lo más estrecha que puede quedar una caja de texto, en píxeles. */
const MIN_BOX = 24;

/**
 * ¿El texto se ajusta al ancho de la caja, o la caja crece con el texto?
 *
 * Como en PowerPoint: un párrafo de varios renglones tiene su ancho y el texto
 * fluye dentro; un renglón suelto (un título, una celda) crece al escribir y
 * sólo baja con Intro. Estirar la caja por un lateral la deja de ancho fijo.
 */
const wrapsOf = (item: ItemDraft) => item.wrap ?? (item.lineCount ?? 1) > 1;

/**
 * Píxeles que hay que recorrer para que pulsar sobre un texto pase de ser un
 * clic (escribir) a un arrastre (mover la caja). Bastante holgado: al hacer
 * clic la mano se mueve sola, y mover un párrafo sin querer se nota tarde.
 */
const MOVE_THRESHOLD = 6;

// Proporciones de un super o un subíndice respecto al cuerpo del que salen.
// Son las que usa la imprenta y las que traía la ficha de la que se copian.
const SCRIPT_SIZE = 0.58;
const SUPER_RISE = 0.33;
const SUB_RISE = -0.15;

const round = (value: number) => Number(value.toFixed(2));
const clamp = (value: number, low: number, high: number) =>
    (value < low ? low : value > high ? high : value);

/** El nombre del fichero, con la ruta de Windows o la de cualquier otro. */
const fileName = (path: string) =>
    path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

const rectOf = (item: ItemDraft) => [item.x0, item.y0, item.x1, item.y1];
const originOf = (item: ItemDraft) => (item.origin
    ? [item.origin.x0, item.origin.y0, item.origin.x1, item.origin.y1]
    : rectOf(item));

// ---------------------------------------------------------------------------
// El texto que se escribe encima del PDF
//
// Es un `contentEditable`, no un `textarea`: el cursor se coloca solo donde se
// hace clic, el texto crece hacia abajo en vez de recortarse, y no hay barras
// de desplazamiento que escondan lo que se acaba de escribir.

/** Cuántas letras hay entre el principio de `root` y el punto (node, offset). */
function offsetAt(root: HTMLElement, node: Node, offset: number) {
    let total = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let text = walker.nextNode();
    while (text) {
        if (text === node) return total + offset;
        total += (text.textContent ?? '').length;
        text = walker.nextNode();
    }
    return total;
}

/** El trozo seleccionado dentro del texto, en número de letras. */
export function selectedRange(root: HTMLElement) {
    const selection = window.getSelection();
    if (!selection || !selection.anchorNode || !root.contains(selection.anchorNode)) return null;
    const a = offsetAt(root, selection.anchorNode, selection.anchorOffset);
    const b = offsetAt(root, selection.focusNode!, selection.focusOffset);
    return { start: Math.min(a, b), end: Math.max(a, b) };
}

/** Deja el cursor —o la selección— entre esas dos letras. */
function selectRange(root: HTMLElement, start: number, end: number) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let total = 0;
    let placedStart = false;
    let text = walker.nextNode();

    while (text) {
        const length = (text.textContent ?? '').length;
        if (!placedStart && total + length >= start) {
            range.setStart(text, start - total);
            placedStart = true;
        }
        if (placedStart && total + length >= end) {
            range.setEnd(text, end - total);
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
            return;
        }
        total += length;
        text = walker.nextNode();
    }

    const fallback = document.createRange();
    fallback.selectNodeContents(root);
    fallback.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(fallback);
}

interface InlineTextProps {
    runs: TextRun[];
    /** Cómo se dibuja cada tramo: lo decide el editor, que sabe la escala. */
    runStyle: (run: TextRun) => React.CSSProperties;
    style: React.CSSProperties;
    /** Punto de la pantalla donde se pinchó, para dejar ahí el cursor. */
    caret: { x: number; y: number } | null;
    /** Trozo que hay que volver a marcar tras cambiarle el formato. */
    reselect: { start: number; end: number } | null;
    /** Lo comparte con el editor, que necesita leer de ahí la selección. */
    nodeRef: React.MutableRefObject<HTMLDivElement | null>;
    /** El párrafo al que pertenece, para que el editor mida lo que ocupa. */
    layer: string;
    onInput: (runs: TextRun[]) => void;
    onDone: () => void;
}

const InlineText: React.FC<InlineTextProps> = ({
    runs, runStyle, style, caret, reselect, nodeRef, layer, onInput, onDone,
}) => {
    const ref = nodeRef;
    // Los tramos con los que se montó: son los que dicen de qué formato es cada
    // letra que el navegador tenga ahí dentro.
    const mounted = useRef(runs);

    // El contenido se escribe UNA sola vez. A partir de ahí manda el navegador:
    // si React lo reescribiera en cada tecla, el cursor saltaría al principio.
    useEffect(() => {
        const node = ref.current;
        if (!node) return;

        node.textContent = '';
        runs.forEach((run, index) => {
            const span = document.createElement('span');
            span.dataset.run = String(index);
            Object.assign(span.style, runStyle(run));
            span.textContent = run.text;
            node.appendChild(span);
        });
        node.focus({ preventScroll: true });

        if (reselect) {
            selectRange(node, reselect.start, reselect.end);
            return;
        }

        const selection = window.getSelection();
        if (!selection) return;
        let range: Range | null = null;
        if (caret) {
            const at = document.caretRangeFromPoint(caret.x, caret.y);
            if (at && node.contains(at.startContainer)) range = at;
        }
        if (!range) {
            range = document.createRange();
            range.selectNodeContents(node);
            range.collapse(false);
        }
        selection.removeAllRanges();
        selection.addRange(range);
        // Sólo al montar: el resto de cambios los lleva el propio navegador.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /** Vuelve a leer los tramos del DOM: cada letra hereda el de su `span`. */
    const readBack = (node: HTMLElement) => {
        const styles = mounted.current;
        const out: TextRun[] = [];
        let last = styles[0];

        const push = (text: string, run: TextRun) => {
            if (!text) return;
            last = run;
            out.push({ ...run, text });
        };

        const walk = (parent: Node) => {
            parent.childNodes.forEach((child) => {
                if (child.nodeType === Node.TEXT_NODE) {
                    const holder = (child.parentElement?.closest('[data-run]') ?? null) as HTMLElement | null;
                    const index = holder ? Number(holder.dataset.run) : NaN;
                    // Lo que el navegador cree de nuevo va sin marca: se queda
                    // con el formato de lo que había justo antes.
                    push(child.textContent ?? '', styles[index] ?? last);
                } else if (child.nodeName === 'BR') {
                    push('\n', last);
                } else {
                    walk(child);
                }
            });
        };

        walk(node);
        return mergeRuns(out);
    };

    return (
        <div
            ref={ref}
            contentEditable="plaintext-only"
            suppressContentEditableWarning
            spellCheck={false}
            className="outline-none cursor-text"
            style={style}
            data-layer={layer}
            onPointerDown={(e) => e.stopPropagation()}
            onInput={(e) => onInput(readBack(e.currentTarget))}
            onKeyDown={(e) => {
                e.stopPropagation();
                // Esc o Ctrl+Intro: terminar de escribir. Intro a secas es un
                // renglón nuevo, como en cualquier editor.
                if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
                    e.preventDefault();
                    onDone();
                }
            }}
        />
    );
};

// ---------------------------------------------------------------------------
// Guías de alineación
//
// Como las «guías inteligentes» de Acrobat: al arrastrar, los bordes y el
// centro de lo que se mueve se pegan a los de los demás objetos —y al centro de
// la página— cuando pasan cerca, y se pinta una línea entre los que quedan
// alineados. Así dos importes quedan en la misma columna o dos renglones a la
// misma altura sin tener que medir. Con Alt pulsado no se pega a nada.

type Rect = { x0: number; y0: number; x1: number; y1: number };

/** Una línea de alineación: dónde está y el tramo que cubre. */
interface Guide { axis: 'x' | 'y'; at: number; from: number; to: number }

/** Un borde o un centro al que algo se puede pegar, y el objeto que lo pone. */
interface Target { at: number; from: number; to: number }

/** Píxeles a los que un borde se pega al de otro objeto. */
const SNAP = 5;

const boxOf = (item: ItemDraft): Rect => ({ x0: item.x0, y0: item.y0, x1: item.x1, y1: item.y1 });

const union = (rects: Rect[]): Rect => ({
    x0: Math.min(...rects.map(r => r.x0)), y0: Math.min(...rects.map(r => r.y0)),
    x1: Math.max(...rects.map(r => r.x1)), y1: Math.max(...rects.map(r => r.y1)),
});

const stopsX = (r: Rect) => [r.x0, (r.x0 + r.x1) / 2, r.x1];
const stopsY = (r: Rect) => [r.y0, (r.y0 + r.y1) / 2, r.y1];

/** Los bordes y el centro de lo que se queda quieto, más el centro de la página. */
function targetsOf(rects: Rect[]) {
    const x: Target[] = [{ at: 0.5, from: 0, to: 1 }];
    const y: Target[] = [{ at: 0.5, from: 0, to: 1 }];
    rects.forEach(r => {
        stopsX(r).forEach(at => x.push({ at, from: r.y0, to: r.y1 }));
        stopsY(r).forEach(at => y.push({ at, from: r.x0, to: r.x1 }));
    });
    return { x, y };
}

/** Lo que hay que corregir para que alguno de `mine` caiga sobre una guía cercana. */
function snapAxis(mine: number[], targets: Target[], tolerance: number) {
    let best = 0;
    let found = false;
    for (const m of mine) {
        for (const t of targets) {
            const d = t.at - m;
            if (Math.abs(d) <= tolerance && (!found || Math.abs(d) < Math.abs(best))) {
                best = d;
                found = true;
            }
        }
    }
    return best;
}

/** Las guías sobre las que ha quedado `mine`, cada una de punta a punta de lo que alinea. */
function guidesOn(axis: 'x' | 'y', mine: number[], span: [number, number],
    targets: Target[], epsilon: number): Guide[] {
    const out = new Map<number, Guide>();
    for (const m of mine) {
        for (const t of targets) {
            if (Math.abs(t.at - m) > epsilon) continue;
            const key = Math.round(t.at * 1e4);
            const guide = out.get(key) ?? { axis, at: t.at, from: span[0], to: span[1] };
            guide.from = Math.min(guide.from, t.from);
            guide.to = Math.max(guide.to, t.to);
            out.set(key, guide);
        }
    }
    return [...out.values()];
}

/** Escalones del zoom, como los del desplegable de Acrobat. */
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

/** Píxeles por punto a zoom 100 %: la página a su tamaño de papel. */
const PX_PER_PT = 96 / 72;

/** Cuánto se separa lo pegado o duplicado de su original, en puntos. */
const PASTE_STEP = 10;

/** Cambios seguidos del mismo tipo (flechas, tamaño, color) son un solo «deshacer». */
const MERGE_MS = 800;

/** Lo que compara dos estados del editor para saber si deshacer cambiaría algo. */
const fingerprint = (list: ItemDraft[]) => JSON.stringify(list.map(i => [
    i.id, i.text, i.runs, !!i.deleted, i.align, i.wrap, i.leading,
    ...[i.x0, i.y0, i.x1, i.y1].map(v => Math.round(v * 1e4)),
]));

const readImage = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
});

const naturalSize = (url: string) => new Promise<{ w: number; h: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
    img.onerror = () => resolve({ w: 1, h: 1 });
    img.src = url;
});

// ---------------------------------------------------------------------------

export const EditTool: React.FC<EditToolProps> = ({
    page, fonts, pageCount, pageIndex, loading, busy, onPageChange, onApply,
    onSave, onScan, lastOutput, onOpenOutput, historyRef, onHistoryChange,
}) => {
    const [items, setItems] = useState<ItemDraft[]>([]);
    // Lo seleccionado. Puede ser más de uno, como en Acrobat: con Mayús o Ctrl
    // al hacer clic, o arrastrando un recuadro sobre la página.
    const [selection, setSelection] = useState<string[]>([]);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [caret, setCaret] = useState<{ x: number; y: number } | null>(null);
    const [adding, setAdding] = useState(false);
    const [box, setBox] = useState({ width: 0, height: 0 });
    // Sube cada vez que el formato cambia por la barra: hay que rehacer el DOM
    // del texto, y sólo remontándolo se rehace sin pelearse con el navegador.
    const [revision, setRevision] = useState(0);
    const [reselect, setReselect] = useState<{ start: number; end: number } | null>(null);
    // Lo que hay marcado ahora mismo. En estado, no sólo en la referencia, para
    // que la barra de herramientas refleje el formato de lo que se selecciona.
    const [marks, setMarks] = useState<{ start: number; end: number } | null>(null);
    const [guides, setGuides] = useState<Guide[]>([]);
    const [marquee, setMarquee] = useState<Rect | null>(null);
    /** null: la página se ajusta al ancho. Si no, el zoom (1 = tamaño real). */
    const [zoom, setZoom] = useState<number | null>(null);
    const [outlines, setOutlines] = useState(false);
    const [menu, setMenu] = useState<{ x: number; y: number; at: { x: number; y: number } } | null>(null);
    const [historyTick, setHistoryTick] = useState(0);

    const canvasRef = useRef<HTMLDivElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<HTMLDivElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    /** Lo último que estuvo seleccionado dentro del texto que se edita. */
    const marked = useRef<{ start: number; end: number } | null>(null);
    /**
     * El arrastre en curso. Se guarda dónde empezó y cómo era cada caja
     * entonces: cada movimiento se calcula desde ahí, no sumando pasitos, para
     * que al chocar con el borde de la página la caja no se despegue del cursor.
     */
    const drag = useRef<{
        mode: DragMode; id: string; x: number; y: number;
        tentative: boolean; toggle: boolean; recorded: boolean;
        origins: Record<string, Rect>;
    } | null>(null);
    /** El recuadro de selección mientras se arrastra sobre la página vacía. */
    const lasso = useRef<{
        x: number; y: number; additive: boolean; base: string[];
        clicked: string | null; moved: boolean; clientX: number; clientY: number;
    } | null>(null);
    const newCount = useRef(0);
    const itemsRef = useRef(items);
    itemsRef.current = items;
    /** Deshacer y rehacer lo que todavía no se ha aplicado al documento. */
    const history = useRef<{ undo: ItemDraft[][]; redo: ItemDraft[][]; key: string; at: number }>(
        { undo: [], redo: [], key: '', at: 0 });
    /** Lo copiado con Ctrl+C. Sobrevive al cambio de página: se puede pegar en otra. */
    const clip = useRef<ItemDraft[] | null>(null);
    const pasteCount = useRef(0);

    // Todas las fuentes del equipo, listas para dibujar con ellas
    useEffect(() => { declareFonts(fonts); }, [fonts]);

    useEffect(() => {
        // Las que trae el propio PDF: sin esto, un documento con una letra sin
        // instalar se editaría viendo una sustituta y saldría con la de verdad.
        declareEmbedded(page?.embedded ?? []);

        setItems((page?.items ?? []).map(item => ({
            ...item,
            origin: { x0: item.x0, y0: item.y0, x1: item.x1, y1: item.y1 },
        })));
        setSelection([]);
        setEditingId(null);
        setAdding(false);
        setGuides([]);
        setMenu(null);
        // Lo que se deshacía era de la página de antes, o de antes de aplicar.
        history.current = { undo: [], redo: [], key: '', at: 0 };
        pasteCount.current = 0;
        setHistoryTick(n => n + 1);

        // Que estén cargadas ANTES de escribir encima: si no, la primera
        // pulsación se dibuja con una sustituta y el texto baila.
        preloadFonts((page?.items ?? [])
            .filter(i => i.kind === 'text')
            .map(i => ({
                family: i.fontLabel || i.font || 'Arial',
                bold: i.bold, italic: i.italic,
            })));
    }, [page]);

    // Qué hay marcado dentro del texto. Se sigue aparte porque pulsar un botón
    // de la barra puede llevarse el foco, y para entonces ya no habría selección
    // que consultar: la que vale es la última que hubo.
    useEffect(() => {
        if (!editingId) {
            marked.current = null;
            setMarks(null);
            setReselect(null);
            return;
        }
        const remember = () => {
            const node = editorRef.current;
            const at = node && selectedRange(node);
            if (!at) return;
            marked.current = at;
            setMarks(current => (current && current.start === at.start
                && current.end === at.end) ? current : at);
        };
        remember();
        document.addEventListener('selectionchange', remember);
        return () => document.removeEventListener('selectionchange', remember);
    }, [editingId]);

    // El lienzo es fluido, así que cada medida en puntos necesita el tamaño real
    useLayoutEffect(() => {
        const node = canvasRef.current;
        if (!node) return;
        const measure = () => setBox({ width: node.clientWidth, height: node.clientHeight });
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
    }, [page]);

    const scale = page && page.width ? box.width / page.width : 1;

    /**
     * La caja abraza el texto. El alto, siempre: que nunca quede un renglón
     * fuera del marco, como pasaba al ensanchar o al escribir de más. El ancho,
     * en las cajas que crecen al escribir. Se mide lo que ocupa de verdad en
     * pantalla, con la letra de verdad, y eso mismo es lo que va al motor.
     *
     * Sin dependencias a propósito: corre tras cada pintado, y sólo cambia algo
     * cuando la diferencia pasa de medio píxel, así que se asienta solo.
     */
    useLayoutEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !box.width || !box.height) return;
        const updates = new Map<string, Partial<ItemDraft>>();

        canvas.querySelectorAll<HTMLElement>('[data-layer]').forEach((node) => {
            const item = items.find(i => i.id === node.dataset.layer);
            if (!item || item.kind !== 'text') return;
            const next: Partial<ItemDraft> = {};

            const line = (item.leading ?? (item.size ?? 11) * 1.16) * scale;
            const bottom = Math.max(line, node.offsetTop + node.offsetHeight);
            const y1 = item.y0 + bottom / box.height;
            if (Math.abs(y1 - item.y1) * box.height > 0.5) next.y1 = y1;

            if (!wrapsOf(item)) {
                // Crece hacia donde se escribe: un texto a la derecha, hacia la
                // izquierda; uno centrado, hacia los dos lados.
                const width = Math.max(MIN_BOX, node.offsetWidth) / box.width;
                let { x0, x1 } = item;
                if (item.align === 2) x0 = x1 - width;
                else if (item.align === 1) {
                    const centre = (x0 + x1) / 2;
                    x0 = centre - width / 2;
                    x1 = centre + width / 2;
                } else x1 = x0 + width;
                if (Math.abs(x0 - item.x0) * box.width > 0.5
                    || Math.abs(x1 - item.x1) * box.width > 0.5) {
                    next.x0 = x0;
                    next.x1 = x1;
                }
            }
            if (Object.keys(next).length) updates.set(item.id, next);
        });

        if (updates.size) {
            setItems(prev => prev.map(i => (updates.has(i.id) ? { ...i, ...updates.get(i.id) } : i)));
        }
    });

    const selectedId = selection.length === 1 ? selection[0] : null;
    const selected = items.find(i => i.id === selectedId) ?? null;
    const picked = items.filter(i => selection.includes(i.id));
    const pickedTexts = picked.filter(i => i.kind === 'text' && !i.deleted);
    const changed = items.filter(i => i.dirty && !(i.isNew && !(i.text ?? '').trim() && i.kind === 'text'));

    const patch = useCallback((id: string, values: Partial<ItemDraft>) => {
        setItems(prev => prev.map(item =>
            item.id === id ? { ...item, ...values, dirty: true } : item));
    }, []);

    // ------------------------------------------------------------ deshacer
    /**
     * Apunta el estado de ahora para poder volver a él. Con `key`, los cambios
     * seguidos del mismo tipo —una ristra de flechas, arrastrar el color— van
     * juntos: deshacer los quita todos de una vez, no píxel a píxel.
     */
    const record = useCallback((key = '') => {
        const h = history.current;
        const now = Date.now();
        if (key && key === h.key && now - h.at < MERGE_MS) {
            h.at = now;
            return;
        }
        h.undo.push(itemsRef.current);
        if (h.undo.length > 100) h.undo.shift();
        h.redo = [];
        h.key = key;
        h.at = now;
        setHistoryTick(n => n + 1);
    }, []);

    const travel = useCallback((from: 'undo' | 'redo') => {
        const h = history.current;
        const stack = h[from];
        const other = from === 'undo' ? h.redo : h.undo;
        const now = fingerprint(itemsRef.current);
        // Se saltan los estados iguales al de ahora (entrar a escribir y salir
        // sin tocar nada apunta uno): deshacer tiene que verse siempre.
        while (stack.length) {
            const snapshot = stack.pop()!;
            if (fingerprint(snapshot) === now) continue;
            other.push(itemsRef.current);
            setItems(snapshot);
            setEditingId(null);
            setSelection(sel => sel.filter(id => snapshot.some(i => i.id === id)));
            break;
        }
        h.key = '';
        setHistoryTick(n => n + 1);
    }, []);

    useEffect(() => {
        const h = history.current;
        onHistoryChange?.({ canUndo: h.undo.length > 0, canRedo: h.redo.length > 0 });
        // Sólo cuando cambia la historia.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [historyTick]);

    useEffect(() => {
        if (historyRef) historyRef.current = { undo: () => travel('undo'), redo: () => travel('redo') };
        return () => {
            if (historyRef) historyRef.current = null;
        };
    }, [historyRef, travel]);

    // Al salir del editor, la barra de arriba vuelve a deshacer el documento.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => onHistoryChange?.({ canUndo: false, canRedo: false }), []);

    // El formato que enseña la barra: el de lo seleccionado, no el del párrafo
    // entero. Con dos negritas y un texto normal marcados, la B no se ve activa.
    const runs = selected ? runsOf(selected) : [];
    const range = editingId === selectedId ? marks : null;
    const shown = selected
        ? styleIn(runs, range?.start ?? 0, range?.end ?? textOf(runs).length)
        : {};

    /** Con varios textos marcados: lo que tienen en común, y en blanco lo que no. */
    const common: Partial<TextRun> = (() => {
        if (!pickedTexts.length) return {};
        const styles = pickedTexts.map(i => {
            const r = runsOf(i);
            return styleIn(r, 0, textOf(r).length);
        });
        const out: Partial<TextRun> = { ...styles[0] };
        for (const style of styles.slice(1)) {
            (['fontLabel', 'size', 'color', 'bold', 'italic'] as const).forEach((key) => {
                if (style[key] !== out[key]) (out as any)[key] = undefined;
            });
        }
        return out;
    })();

    /**
     * Cambia el formato de lo que haya seleccionado dentro del párrafo, o del
     * párrafo entero si no hay nada marcado. Es la diferencia entre poner en
     * negrita una palabra y ponerla toda la línea.
     */
    const format = (change: Partial<TextRun> | ((run: TextRun) => Partial<TextRun>), key = '') => {
        if (!selected) return;
        record(key);
        const live = editorRef.current;
        const at = (live && selectedRange(live)) || marked.current;
        const whole = { start: 0, end: 0 };
        const target = at && at.end > at.start ? at : whole;

        const next = restyle(runsOf(selected), target.start, target.end, change);
        patch(selected.id, { runs: next, text: textOf(next) });

        // El texto se vuelve a montar con el formato nuevo, así que hay que
        // devolver la marca a donde estaba o el usuario pierde el sitio.
        if (at) {
            marked.current = at;
            setReselect(at);
        }
        setRevision(n => n + 1);
    };

    /** El mismo cambio, a todos los textos seleccionados y enteros. */
    const formatAll = (change: Partial<TextRun> | ((run: TextRun) => Partial<TextRun>), key = '') => {
        const ids = pickedTexts.map(i => i.id);
        if (!ids.length) return;
        record(key);
        setItems(prev => prev.map(item => {
            if (!ids.includes(item.id)) return item;
            const next = restyle(runsOf(item), 0, 0, change);
            return { ...item, runs: next, text: textOf(next), dirty: true };
        }));
    };

    /**
     * Todos a un cuerpo. Cada tramo crece en la misma proporción que el
     * párrafo, así que un superíndice sigue siendo superíndice.
     */
    const resizeAll = (size: number) => {
        if (!size || size < 1) return;
        const ids = pickedTexts.map(i => i.id);
        record('size');
        setItems(prev => prev.map(item => {
            if (!ids.includes(item.id)) return item;
            const current = item.size || runsOf(item)[0]?.size || 11;
            const ratio = size / current;
            const next = restyle(runsOf(item), 0, 0, run => ({
                size: round(run.size * ratio),
                rise: run.rise ? round(run.rise * ratio) : run.rise,
                base: run.base ? round(run.base * ratio) : undefined,
            }));
            return {
                ...item, runs: next, text: textOf(next), dirty: true, size,
                leading: item.leading ? round(item.leading * ratio) : undefined,
            };
        }));
    };

    /**
     * Sube o baja lo seleccionado, encogiéndolo, como el «²» de W/m² o la «w»
     * de Uw. Pulsado otra vez lo devuelve a su sitio y a su cuerpo de antes.
     */
    const script = (kind: 'super' | 'sub') => {
        const already = kind === 'super' ? (shown.rise ?? 0) > 0 : (shown.rise ?? 0) < 0;
        format((run) => {
            if (already) {
                return {
                    rise: 0,
                    size: run.base ?? round(run.size / SCRIPT_SIZE),
                    base: undefined,
                };
            }
            const base = run.base ?? run.size;
            return {
                base,
                size: round(base * SCRIPT_SIZE),
                rise: round(base * (kind === 'super' ? SUPER_RISE : SUB_RISE)),
            };
        });
    };

    /**
     * Quita los saltos de renglón: el párrafo pasa a ir seguido y se reparte
     * solo al ancho de la caja. Es lo que hace falta cuando el original traía
     * los renglones partidos a mano y, por mucho que se ensanche la caja, cada
     * uno se queda en su sitio.
     */
    const joinLines = (item: ItemDraft) => {
        record();
        const joined = runsOf(item).map(run => ({ ...run, text: run.text.replace(/ *\n+ */g, ' ') }));
        const next = mergeRuns(joined);
        patch(item.id, { runs: next, text: textOf(next) });
        // Si se está escribiendo dentro, hay que volver a montarlo con el
        // texto nuevo; el cursor queda al final.
        setReselect(null);
        setRevision(n => n + 1);
    };

    /** Cambiar el cuerpo estira el interlineado con él, o el párrafo se apelmaza. */
    const resize = (item: ItemDraft, size: number) => {
        const previous = shown.size || item.size || 11;
        const ratio = previous > 0 ? size / previous : 1;
        format({ size }, 'size');
        patch(item.id, {
            leading: item.leading ? Number((item.leading * ratio).toFixed(2)) : undefined,
        });
    };

    /** Alinear el párrafo a la izquierda, al centro o a la derecha. */
    const alignText = (value: number) => {
        const ids = selection.length > 1 ? pickedTexts.map(i => i.id) : selected ? [selected.id] : [];
        if (!ids.length) return;
        record();
        setItems(prev => prev.map(item => (ids.includes(item.id)
            ? { ...item, align: value, dirty: true } : item)));
    };

    // ------------------------------------------------- varios a la vez
    const moveTo = (item: ItemDraft, x0: number, y0: number): ItemDraft => ({
        ...item, dirty: true, moved: true,
        x0, x1: x0 + (item.x1 - item.x0), y0, y1: y0 + (item.y1 - item.y0),
    });

    /**
     * Antes de alinear, cada texto tiene que tener su caja de verdad. Uno que
     * no se ha tocado trae la que midió el motor; en cuanto cambia se vuelve a
     * medir en pantalla y puede quedar un pelo más estrecho, así que alinear
     * con la caja vieja dejaba los bordes desparejos. Se marcan, se deja que
     * se midan, y entonces se alinea.
     */
    const settle = (ids: string[], then: () => void) => {
        // También como movido: sin su línea base de origen el alto cambia un
        // poco, y alinear abajo o al centro se haría con el alto de antes.
        const fresh = itemsRef.current.some(i => ids.includes(i.id) && i.kind === 'text'
            && !(i.dirty && i.moved));
        if (!fresh) {
            then();
            return;
        }
        setItems(prev => prev.map(i => (ids.includes(i.id) && i.kind === 'text'
            ? { ...i, dirty: true, moved: true } : i)));
        // Medir es un efecto de layout, que corre al confirmar el cambio y no
        // espera a que se pinte: un temporizador basta, y no se queda parado
        // como un requestAnimationFrame con la ventana tapada.
        window.setTimeout(then, 30);
    };

    /**
     * «Alinear objetos» de Acrobat: todos al borde (o al centro) del que más
     * sale por ese lado. A la izquierda, al que está más a la izquierda.
     */
    const alignObjects = (how: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') => {
        const ids = picked.filter(i => !i.deleted).map(i => i.id);
        if (ids.length < 2) return;
        record();
        settle(ids, () => {
            const all = union(itemsRef.current.filter(i => ids.includes(i.id)).map(boxOf));
            setItems(prev => prev.map(item => {
                if (!ids.includes(item.id)) return item;
                const w = item.x1 - item.x0;
                const h = item.y1 - item.y0;
                switch (how) {
                    case 'left': return moveTo(item, all.x0, item.y0);
                    case 'right': return moveTo(item, all.x1 - w, item.y0);
                    case 'hcenter': return moveTo(item, (all.x0 + all.x1) / 2 - w / 2, item.y0);
                    case 'top': return moveTo(item, item.x0, all.y0);
                    case 'bottom': return moveTo(item, item.x0, all.y1 - h);
                    default: return moveTo(item, item.x0, (all.y0 + all.y1) / 2 - h / 2);
                }
            }));
        });
    };

    /** «Distribuir»: el primero y el último se quedan, y los huecos entre todos se igualan. */
    const distribute = (axis: 'x' | 'y') => {
        const ids = picked.filter(i => !i.deleted).map(i => i.id);
        if (ids.length < 3) return;
        record();
        settle(ids, () => {
            const start = (r: Rect) => (axis === 'x' ? r.x0 : r.y0);
            const length = (r: Rect) => (axis === 'x' ? r.x1 - r.x0 : r.y1 - r.y0);
            const sorted = itemsRef.current.filter(i => ids.includes(i.id))
                .sort((a, b) => (start(a) + length(a) / 2) - (start(b) + length(b) / 2));
            const first = sorted[0];
            const last = sorted[sorted.length - 1];
            const room = (start(last) + length(last)) - start(first);
            const gap = (room - sorted.reduce((sum, i) => sum + length(i), 0)) / (sorted.length - 1);
            const places = new Map<string, number>();
            let at = start(first);
            sorted.forEach(i => {
                places.set(i.id, at);
                at += length(i) + gap;
            });
            setItems(prev => prev.map(item => {
                const place = places.get(item.id);
                if (place === undefined) return item;
                return axis === 'x' ? moveTo(item, place, item.y0) : moveTo(item, item.x0, place);
            }));
        });
    };

    /** Lo nuevo y lo vacío se va sin más; lo del documento queda marcado para borrar. */
    const removeSelected = () => {
        if (!selection.length) return;
        const ids = selection;
        record();
        setEditingId(null);
        setItems(prev => prev
            .filter(i => !(i.isNew && ids.includes(i.id)))
            .map(i => (ids.includes(i.id) ? { ...i, deleted: true, dirty: true } : i)));
        setSelection(sel => sel.filter(id => itemsRef.current.some(i => i.id === id && !i.isNew)));
    };

    /** La papelera de la barra: borra, o recupera si ya estaba todo borrado. */
    const toggleDelete = () => {
        const kept = picked.filter(i => !i.isNew);
        if (kept.length && kept.every(i => i.deleted) && picked.every(i => !i.isNew)) {
            record();
            const ids = kept.map(i => i.id);
            setItems(prev => prev.map(i => (ids.includes(i.id) ? { ...i, deleted: false } : i)));
        } else {
            removeSelected();
        }
    };

    const restoreSelected = () => {
        const ids = selection;
        if (!ids.length) return;
        record();
        setEditingId(null);
        setItems(prev => prev
            .filter(i => !(i.isNew && ids.includes(i.id)))
            .map(i => {
                if (!ids.includes(i.id)) return i;
                const source = page?.items.find(s => s.id === i.id);
                return source
                    ? { ...source, origin: { x0: source.x0, y0: source.y0, x1: source.x1, y1: source.y1 } }
                    : i;
            }));
        setSelection(sel => sel.filter(id => !id.startsWith('new')));
    };

    /** Una copia de un objeto, como objeto NUEVO de esta página. */
    const cloneItem = (item: ItemDraft, dx: number, dy: number): ItemDraft => {
        newCount.current += 1;
        const copied = item.kind === 'text' ? runsOf(item).map(run => ({ ...run })) : undefined;
        return {
            ...item,
            id: `new${newCount.current}`,
            page: page?.index ?? item.page,
            order: -1,
            x0: item.x0 + dx, x1: item.x1 + dx, y0: item.y0 + dy, y1: item.y1 + dy,
            runs: copied,
            text: copied ? textOf(copied) : item.text,
            // Se escribe como texto nuevo, sin la línea base del original.
            baseline: undefined,
            origin: undefined,
            wrap: item.kind === 'text' ? wrapsOf(item) : undefined,
            background: false,
            isNew: true, dirty: true, moved: true, deleted: false,
        };
    };

    const copy = () => {
        const list = picked.filter(i => !i.deleted);
        if (!list.length) return;
        clip.current = list.map(i => ({ ...i, runs: i.kind === 'text' ? runsOf(i).map(r => ({ ...r })) : i.runs }));
        pasteCount.current = 0;
    };

    const cut = () => {
        copy();
        removeSelected();
    };

    /** Pega lo copiado: donde se hizo clic derecho, o un poco desplazado. */
    const paste = (at?: { x: number; y: number }) => {
        const source = clip.current;
        if (!source?.length || !page) return;
        pasteCount.current += 1;
        let dx: number;
        let dy: number;
        if (at) {
            const group = union(source.map(boxOf));
            dx = at.x - group.x0;
            dy = at.y - group.y0;
        } else {
            dx = (PASTE_STEP * pasteCount.current) / page.width;
            dy = (PASTE_STEP * pasteCount.current) / page.height;
        }
        const clones = source.map(i => cloneItem(i, dx, dy));
        record();
        setEditingId(null);
        setItems(prev => [...prev, ...clones]);
        setSelection(clones.map(c => c.id));
    };

    const duplicate = () => {
        const list = picked.filter(i => !i.deleted);
        if (!list.length || !page) return;
        const clones = list.map(i => cloneItem(i, PASTE_STEP / page.width, PASTE_STEP / page.height));
        record();
        setEditingId(null);
        setItems(prev => [...prev, ...clones]);
        setSelection(clones.map(c => c.id));
    };

    const selectAll = () => {
        setEditingId(null);
        setSelection(items.filter(i => !i.background).map(i => i.id));
    };

    // ------------------------------------------------------------ arrastrar
    const pointAt = (e: { clientX: number; clientY: number }) => {
        const bounds = canvasRef.current!.getBoundingClientRect();
        return {
            x: (e.clientX - bounds.left) / bounds.width,
            y: (e.clientY - bounds.top) / bounds.height,
        };
    };

    const beginEdit = (id: string, at: { x: number; y: number } | null) => {
        record();
        setSelection([id]);
        setEditingId(id);
        setCaret(at);
    };

    /**
     * `tentative` es el gesto que todavía no ha decidido qué es: se pulsa sobre
     * un objeto y hasta que el puntero no recorre unos píxeles puede acabar
     * siendo un clic (escribir, o quedarse sólo con ese) o un arrastre.
     *
     * Con Mayús o Ctrl el clic suma o resta de la selección, y arrastrar mueve
     * todo lo seleccionado junto.
     */
    const startDrag = (e: React.PointerEvent, id: string, mode: DragMode,
        tentative = false) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        e.preventDefault();
        setMenu(null);
        const item = items.find(i => i.id === id);
        if (!item) return;

        const toggle = mode === 'move' && (e.shiftKey || e.ctrlKey || e.metaKey);
        let group = selection;
        if (toggle) {
            group = selection.includes(id) ? selection.filter(s => s !== id) : [...selection, id];
            setSelection(group);
            setEditingId(null);
            if (!group.includes(id)) return;
        } else if (mode !== 'move' || !selection.includes(id)) {
            group = [id];
            setSelection(group);
        }

        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        const origins: Record<string, Rect> = {};
        const moving = mode === 'move' ? group : [id];
        items.forEach(i => {
            if (moving.includes(i.id) && !i.deleted) origins[i.id] = boxOf(i);
        });
        drag.current = {
            mode, id, x: e.clientX, y: e.clientY,
            tentative: tentative || toggle, toggle, recorded: false, origins,
        };
        // Ensanchar mientras se escribe no interrumpe: se sigue escribiendo
        // con el cursor donde estaba, viendo cómo se reparte el texto.
        if (!(mode === 'e' || mode === 'w') || editingId !== id) setEditingId(null);
    };

    const onPointerMove = (e: React.PointerEvent) => {
        const area = lasso.current;
        if (area) {
            if (!area.moved && Math.abs(e.clientX - area.clientX) + Math.abs(e.clientY - area.clientY) < 4) return;
            area.moved = true;
            const p = pointAt(e);
            const rect = {
                x0: Math.min(area.x, p.x), y0: Math.min(area.y, p.y),
                x1: Math.max(area.x, p.x), y1: Math.max(area.y, p.y),
            };
            setMarquee(rect);
            // Como en Acrobat: entra todo lo que toque el recuadro, no sólo lo
            // que quede dentro entero. El fondo de una página escaneada no.
            const hits = items
                .filter(i => !i.background && i.x0 < rect.x1 && i.x1 > rect.x0
                    && i.y0 < rect.y1 && i.y1 > rect.y0)
                .map(i => i.id);
            setSelection(area.additive ? [...new Set([...area.base, ...hits])] : hits);
            return;
        }

        let state = drag.current;
        if (!state || !box.width || !box.height) return;

        if (state.tentative) {
            const travelled = Math.abs(e.clientX - state.x) + Math.abs(e.clientY - state.y);
            if (travelled < MOVE_THRESHOLD) return;
            // Ya es un arrastre. El punto de partida sigue siendo donde se
            // pulsó, así que la caja no pega un salto bajo el cursor.
            state = { ...state, tentative: false };
            drag.current = state;
        }
        if (!state.recorded) {
            record();
            state.recorded = true;
        }

        const rawDx = (e.clientX - state.x) / box.width;
        const rawDy = (e.clientY - state.y) / box.height;
        const { mode, origins, id } = state;
        const ids = Object.keys(origins);
        const snapping = !e.altKey;
        const tolerance = { x: SNAP / box.width, y: SNAP / box.height };
        const epsilon = { x: 0.5 / box.width, y: 0.5 / box.height };
        const targets = targetsOf(items
            .filter(i => !ids.includes(i.id) && !i.deleted && !i.background)
            .map(boxOf));
        const now = (iid: string) => items.find(i => i.id === iid);

        if (mode === 'move') {
            // Se desplaza con el tamaño que tenga AHORA: el alto lo va
            // ajustando el texto, no el que tenía al empezar a arrastrar.
            const proposed = (dx: number, dy: number) => union(ids.map((iid) => {
                const o = origins[iid];
                const current = now(iid) ?? { x0: o.x0, x1: o.x1, y0: o.y0, y1: o.y1 };
                return {
                    x0: o.x0 + dx, y0: o.y0 + dy,
                    x1: o.x0 + dx + (current.x1 - current.x0),
                    y1: o.y0 + dy + (current.y1 - current.y0),
                };
            }));
            let dx = rawDx;
            let dy = rawDy;
            let lines: Guide[] = [];
            if (snapping && ids.length) {
                const r = proposed(dx, dy);
                dx += snapAxis(stopsX(r), targets.x, tolerance.x);
                dy += snapAxis(stopsY(r), targets.y, tolerance.y);
                const s = proposed(dx, dy);
                lines = [
                    ...guidesOn('x', stopsX(s), [s.y0, s.y1], targets.x, epsilon.x),
                    ...guidesOn('y', stopsY(s), [s.x0, s.x1], targets.y, epsilon.y),
                ];
            }
            setGuides(lines);
            setItems(prev => prev.map(item => {
                const o = origins[item.id];
                return o ? moveTo(item, o.x0 + dx, o.y0 + dy) : item;
            }));
            return;
        }

        const o = origins[id];
        if (!o) return;

        if (mode === 'e' || mode === 'w') {
            // El ancho de un texto: hasta el borde de la página, sin tope
            // propio. El alto no se toca, lo pone el texto al repartirse.
            const narrowest = MIN_BOX / box.width;
            let edge = mode === 'e'
                ? clamp(o.x1 + rawDx, o.x0 + narrowest, 1)
                : clamp(o.x0 + rawDx, 0, o.x1 - narrowest);
            let lines: Guide[] = [];
            if (snapping) {
                edge += snapAxis([edge], targets.x, tolerance.x);
                const current = now(id);
                lines = guidesOn('x', [edge], [current?.y0 ?? o.y0, current?.y1 ?? o.y1],
                    targets.x, epsilon.x);
            }
            setGuides(lines);
            setItems(prev => prev.map(item => (item.id !== id ? item : mode === 'e'
                ? { ...item, dirty: true, wrap: true, x1: edge }
                : { ...item, dirty: true, wrap: true, x0: edge })));
            return;
        }

        // Una esquina de imagen: sin deformarla. El motor la coloca siempre
        // proporcionada, así que estirarla en pantalla mentiría.
        const W = box.width;
        const H = box.height;
        const ow = (o.x1 - o.x0) * W;
        const oh = (o.y1 - o.y0) * H;
        const ratio = ow / Math.max(1, oh);
        const sx = mode.includes('e') ? 1 : -1;
        const sy = mode.includes('s') ? 1 : -1;
        const byX = ow + sx * (e.clientX - state.x);
        const byY = (oh + sy * (e.clientY - state.y)) * ratio;
        const w = Math.max(12, Math.abs(byX - ow) >= Math.abs(byY - ow) ? byX : byY);
        const h = w / ratio;
        const x0 = sx > 0 ? o.x0 : o.x1 - w / W;
        const y0 = sy > 0 ? o.y0 : o.y1 - h / H;
        setItems(prev => prev.map(item => (item.id !== id ? item : {
            ...item, dirty: true, moved: true, x0, y0, x1: x0 + w / W, y1: y0 + h / H,
        })));
    };

    const endDrag = (e: React.PointerEvent) => {
        const area = lasso.current;
        if (area) {
            lasso.current = null;
            setMarquee(null);
            try { canvasRef.current?.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
            // Un clic sin arrastrar sobre el fondo de una página escaneada: se
            // selecciona la imagen, que es lo que hay debajo.
            if (!area.moved && area.clicked) {
                const id = area.clicked;
                setSelection(area.additive
                    ? (area.base.includes(id) ? area.base.filter(s => s !== id) : [...area.base, id])
                    : [id]);
            }
            return;
        }

        const state = drag.current;
        if (state) {
            try { (e.target as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
            // Se soltó sin llegar a mover: era un clic. Sobre un texto, a
            // escribir con el cursor donde se pulsó; sobre algo que estaba en
            // un grupo, quedarse sólo con eso.
            if (state.tentative && !state.toggle) {
                const item = items.find(i => i.id === state.id);
                if (item?.kind === 'text' && !item.deleted) {
                    beginEdit(state.id, { x: state.x, y: state.y });
                } else {
                    setSelection([state.id]);
                }
            }
        }
        drag.current = null;
        setGuides([]);
    };

    /**
     * El teclado sobre lo seleccionado, cuando NO se está escribiendo dentro
     * (ahí cada tecla es del texto): Supr lo quita, Intro entra a escribir, las
     * flechas lo mueven un píxel —diez con Mayús—, Esc lo suelta, y los atajos
     * de siempre para copiar, cortar, pegar, duplicar y seleccionar todo.
     *
     * Sin dependencias: se vuelve a enganchar en cada pintado con lo de ahora.
     */
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (editingId) return;
            const focused = document.activeElement as HTMLElement | null;
            if (focused && (focused.isContentEditable
                || ['INPUT', 'TEXTAREA', 'SELECT'].includes(focused.tagName))) return;
            const key = event.key.toLowerCase();

            if ((event.ctrlKey || event.metaKey) && !event.altKey) {
                const actions: Record<string, () => void> = {
                    a: selectAll, c: copy, x: cut, d: duplicate, v: () => paste(),
                };
                if (actions[key]) {
                    event.preventDefault();
                    actions[key]();
                }
                return;
            }
            if (event.altKey) return;

            if (event.key === 'Escape') {
                if (menu) setMenu(null);
                else if (adding) setAdding(false);
                else setSelection([]);
                return;
            }
            if (!picked.length) return;

            if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault();
                removeSelected();
            } else if (event.key === 'Enter' && selected?.kind === 'text' && !selected.deleted) {
                event.preventDefault();
                beginEdit(selected.id, null);
            } else if (event.key.startsWith('Arrow') && box.width && box.height) {
                event.preventDefault();
                const step = event.shiftKey ? 10 : 1;
                const dx = (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0) / box.width;
                const dy = (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0) / box.height;
                record('nudge');
                setItems(prev => prev.map(item => (selection.includes(item.id) && !item.deleted
                    ? moveTo(item, item.x0 + dx, item.y0 + dy) : item)));
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    // El menú contextual se cierra al pulsar en cualquier otro sitio.
    useEffect(() => {
        if (!menu) return;
        const close = (event: PointerEvent) => {
            if (!menuRef.current?.contains(event.target as Node)) setMenu(null);
        };
        window.addEventListener('pointerdown', close, true);
        return () => window.removeEventListener('pointerdown', close, true);
    }, [menu]);

    // ------------------------------------------------------------ zoom
    const fitZoom = page && box.width ? box.width / (page.width * PX_PER_PT) : 1;
    const zoomBy = (direction: number) => {
        const current = zoom ?? fitZoom;
        const next = direction > 0
            ? ZOOMS.find(z => z > current + 0.01) ?? ZOOMS[ZOOMS.length - 1]
            : [...ZOOMS].reverse().find(z => z < current - 0.01) ?? ZOOMS[0];
        setZoom(next);
    };
    const zoomByRef = useRef(zoomBy);
    zoomByRef.current = zoomBy;

    // Ctrl + rueda acerca y aleja, como en cualquier visor de PDF. Escuchado a
    // mano porque React engancha la rueda como pasiva y no deja frenar el zoom
    // de la ventana entera.
    useEffect(() => {
        const node = stageRef.current;
        if (!node) return;
        const onWheel = (event: WheelEvent) => {
            if (!event.ctrlKey) return;
            event.preventDefault();
            zoomByRef.current(event.deltaY < 0 ? 1 : -1);
        };
        node.addEventListener('wheel', onWheel, { passive: false });
        return () => node.removeEventListener('wheel', onWheel);
    }, [page]);

    // ------------------------------------------------------------ texto nuevo
    const onCanvasPointerDown = (e: React.PointerEvent) => {
        setMenu(null);
        if (e.button !== 0 || !canvasRef.current) return;
        if (!adding) {
            // Sobre la página vacía (o el fondo de un escaneado): se empieza un
            // recuadro de selección. Con Mayús o Ctrl, suma a lo que ya había.
            setEditingId(null);
            const additive = e.shiftKey || e.ctrlKey || e.metaKey;
            const start = pointAt(e);
            const holder = (e.target as HTMLElement).closest<HTMLElement>('[data-item]');
            lasso.current = {
                ...start, additive, base: additive ? selection : [],
                clicked: holder?.dataset.item ?? null, moved: false,
                clientX: e.clientX, clientY: e.clientY,
            };
            canvasRef.current.setPointerCapture(e.pointerId);
            if (!additive) setSelection([]);
            return;
        }
        if (!page) return;
        // La caja nueva se enfoca al montarse, pero DESPUÉS el navegador hace lo
        // suyo con la pulsación —llevar el foco a lo pinchado— y se lo quitaba:
        // se escribía y no aparecía nada.
        e.preventDefault();

        const { x, y } = pointAt(e);
        // La letra del texto nuevo: la del CUERPO del documento, la que más
        // letras lleva. El primer texto de la página suele ser el título, y
        // copiarlo hacía que cualquier anotación naciera a 20 puntos.
        const weight = new Map<string, number>();
        items.filter(i => i.kind === 'text' && !i.isNew).forEach(i => {
            const key = `${i.fontLabel || i.font}|${i.size}`;
            weight.set(key, (weight.get(key) ?? 0) + (i.text ?? '').length);
        });
        const [body] = [...weight.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
        const reference = items.find(i => i.kind === 'text' && !i.isNew
            && `${i.fontLabel || i.font}|${i.size}` === body);
        const size = reference?.size ?? 11;

        record();
        newCount.current += 1;
        const id = `new${newCount.current}`;
        setItems(prev => [...prev, {
            id, kind: 'text', page: page.index, order: -1,
            x0: x, y0: y, x1: Math.min(0.96, x + 0.3), y1: y + (size * 1.4) / page.height,
            text: '',
            font: reference?.font ?? 'Arial',
            fontLabel: reference?.fontLabel ?? 'Arial',
            size, leading: size * 1.16, lineCount: 1, align: 0,
            color: '#000000', bold: false, italic: false,
            isNew: true, dirty: true, moved: true,
        }]);
        setSelection([id]);
        setEditingId(id);
        setCaret(null);
        setAdding(false);
    };

    /**
     * Una imagen nueva sobre la página: a su tamaño real si es pequeña, o a un
     * tercio del ancho, centrada donde se soltó (o en la página).
     */
    const addImage = async (file: File, at?: { x: number; y: number }) => {
        if (!page || !file.type.startsWith('image/')) return;
        const dataUrl = await readImage(file);
        const natural = await naturalSize(dataUrl);
        // El motor la lee de un fichero; si no se puede dejar en el temporal,
        // también la acepta incrustada.
        let src = dataUrl;
        try {
            const path = await window.api?.saveTempImage?.(dataUrl, 'imagen');
            if (path) src = path;
        } catch { /* va incrustada */ }

        const widthPt = Math.min(page.width / 3, natural.w * 0.75);
        const w = widthPt / page.width;
        const h = (widthPt * natural.h / natural.w) / page.height;
        const x0 = clamp((at?.x ?? 0.5) - w / 2, 0, Math.max(0, 1 - w));
        const y0 = clamp((at?.y ?? 0.4) - h / 2, 0, Math.max(0, 1 - h));

        record();
        newCount.current += 1;
        const id = `new${newCount.current}`;
        setItems(prev => [...prev, {
            id, kind: 'image', page: page.index, order: -1,
            x0, y0, x1: x0 + w, y1: y0 + h,
            thumb: dataUrl, src,
            isNew: true, dirty: true, moved: true,
        }]);
        setSelection([id]);
        setEditingId(null);
        setAdding(false);
    };

    // --------------------------------------------------------------- aplicar
    const apply = () => {
        if (!page) return;
        const ops = changed.map(item => {
            const rect = rectOf(item);
            if (item.kind === 'image') {
                if (item.isNew) {
                    // Añadida aquí (`src`) o copiada de otra (`xref`).
                    return {
                        kind: 'newimage', page: page.index, rect,
                        src: item.src, xref: item.xref, delete: !!item.deleted,
                    };
                }
                return {
                    kind: 'image', page: page.index, xref: item.xref,
                    origRect: originOf(item), rect, delete: !!item.deleted,
                };
            }
            const base = {
                page: page.index, rect, text: item.text ?? '',
                // Los tramos mandan sobre el formato suelto: el motor sólo mira
                // el de abajo cuando el objeto no los trae (un texto nuevo).
                runs: runsOf(item),
                font: item.font, size: item.size, color: item.color,
                bold: item.bold, italic: item.italic,
                align: item.align ?? 0,
                leading: item.leading,
                lineCount: item.lineCount ?? 1,
                // Cómo se reparte en pantalla: ajustado a la caja o creciendo
                // con el texto. El PDF tiene que salir igual.
                wrap: wrapsOf(item),
                moved: !!item.moved, delete: !!item.deleted,
            };
            if (item.isNew) return { kind: 'newtext', ...base };
            return { kind: 'text', ...base, baseline: item.baseline, origRect: originOf(item) };
        });
        onApply(ops);
    };

    // --------------------------------------------------------------- dibujo
    const generic = (family: string) =>
        (/times|georgia|garamond|cambria|serif|roman/i.test(family) ? 'serif'
            : /courier|mono|consol/i.test(family) ? 'monospace' : 'sans-serif');

    /** Cómo se ve UN TRAMO: su letra, su cuerpo, su color y su altura. */
    const runStyle = (run: TextRun): React.CSSProperties => {
        const family = run.fontLabel || run.font || 'Arial';
        return {
            fontFamily: `"${family}", ${generic(family)}`,
            fontSize: `${Math.max(1, (run.size ?? 11) * scale)}px`,
            color: run.color ?? '#000',
            fontWeight: run.bold ? 700 : 400,
            fontStyle: run.italic ? 'italic' : 'normal',
            // Sube el superíndice y baja el subíndice sobre la misma base
            verticalAlign: run.rise ? `${run.rise * scale}px` : 'baseline',
        };
    };

    /** Cómo se ve un párrafo en pantalla: el mismo sitio y el mismo reparto. */
    const textLayer = (item: ItemDraft): React.CSSProperties => {
        const family = item.fontLabel || item.font || 'Arial';
        const sizePx = Math.max(1, (item.size ?? 11) * scale);
        const leadingPx = Math.max(sizePx, (item.leading ?? (item.size ?? 11) * 1.16) * scale);
        const shorthand = `${item.italic ? 'italic ' : ''}${item.bold ? 700 : 400} `
            + `${sizePx}px "${family}", ${generic(family)}`;

        // Un párrafo que no se ha movido conserva su línea base exacta: es la
        // que usará el motor, así que el texto en pantalla cae donde caerá.
        let top = 0;
        if (!item.moved && item.baseline != null && box.height) {
            const target = (item.baseline - item.y0) * box.height;
            top = target - baselineOffset(shorthand, sizePx, leadingPx);
        }

        const wraps = wrapsOf(item);
        return {
            position: 'absolute',
            left: 0,
            top: `${top}px`,
            // La misma holgura que se da el motor al repartir las líneas, o el
            // navegador cortaría antes que él y se vería un renglón de más.
            // Sin ajuste, lo que ocupe el texto: la caja se mide sobre él.
            width: wraps ? `calc(100% + ${0.75 * scale}px)` : 'max-content',
            // El tipo de letra lo pone cada tramo; aquí sólo lo que es del
            // párrafo entero: el interlineado, la alineación y el reparto.
            fontFamily: `"${family}", ${generic(family)}`,
            fontSize: `${sizePx}px`,
            lineHeight: `${leadingPx}px`,
            textAlign: item.align === 1 ? 'center' : item.align === 2 ? 'right' : 'left',
            whiteSpace: wraps ? 'pre-wrap' : 'pre',
            wordBreak: 'normal',
        };
    };

    if (!page) {
        return (
            <div className="h-96 flex flex-col items-center justify-center text-slate-400 gap-3">
                {loading ? <Loader2 className="w-10 h-10 animate-spin opacity-40" /> : <Type className="w-10 h-10 opacity-30" />}
                <p className="text-sm">{loading ? 'Analizando la página...' : 'Selecciona una página'}</p>
            </div>
        );
    }

    const noText = page.items.filter(i => i.kind === 'text').length === 0;

    // Las que ni están instaladas ni se pueden pintar aquí. Se enseñan por
    // familia («Montserrat»), no cara a cara: al usuario le sobra el detalle de
    // si le falta la negrita o la fina, lo que instalará es la familia.
    const noInstalled = [...new Set(
        (page.missingFonts ?? [])
            .filter(note => !note.onScreen)
            .map(note => note.font.replace(/^[A-Z]{6}\+/, '').split(/[-,]/)[0])
    )];

    const multi = selection.length > 1;
    const live = picked.filter(i => !i.deleted);
    const allDeleted = picked.length > 0 && picked.every(i => i.deleted);

    const toolButton = (active: boolean) => clsx("p-2 rounded-lg transition-colors",
        active ? "bg-slate-800 text-white" : "text-slate-500 hover:bg-slate-100");

    /** Letra, tamaño, color, negrita y cursiva: para uno o para varios. */
    const fontControls = (style: Partial<TextRun>, many: boolean) => (
        <>
            <select
                value={style.fontLabel ?? ''}
                onChange={(e) => {
                    const family = fonts.find(f => f.name === e.target.value);
                    if (!family) return;
                    const change = { font: family.key, fontLabel: family.name };
                    if (many) formatAll(change);
                    else format(change);
                }}
                className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 max-w-[150px] focus:border-sky-400 focus:outline-none"
                title="Fuente"
            >
                {!fonts.some(f => f.name === style.fontLabel) && (
                    <option value={style.fontLabel ?? ''}>
                        {style.fontLabel ?? '(varias)'}
                    </option>
                )}
                {fonts.map(f => <option key={f.key} value={f.name}>{f.name}</option>)}
            </select>

            <input
                type="number" min={3} max={200} step={0.5}
                value={style.size ?? ''}
                placeholder="—"
                onChange={(e) => {
                    const size = Number(e.target.value);
                    if (many) resizeAll(size);
                    else if (selected) resize(selected, size);
                }}
                className="w-14 text-xs border border-slate-200 rounded-lg px-2 py-1.5 focus:border-sky-400 focus:outline-none"
                title="Tamaño"
            />

            <input
                type="color"
                value={style.color ?? '#000000'}
                onChange={(e) => (many
                    ? formatAll({ color: e.target.value }, 'color')
                    : format({ color: e.target.value }, 'color'))}
                className="w-8 h-8 rounded-lg border border-slate-200 cursor-pointer"
                title="Color"
            />

            <button
                // Sin esto, pulsar el botón se lleva el foco y con él
                // la selección, que es justo lo que hay que cambiar.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => (many ? formatAll({ bold: !style.bold }) : format({ bold: !style.bold }))}
                className={toolButton(!!style.bold)}
                title="Negrita"
            >
                <Bold className="w-4 h-4" />
            </button>
            <button
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => (many ? formatAll({ italic: !style.italic }) : format({ italic: !style.italic }))}
                className={toolButton(!!style.italic)}
                title="Cursiva"
            >
                <Italic className="w-4 h-4" />
            </button>
        </>
    );

    const alignControls = (value: number | null) => (
        <div className="flex items-center gap-0.5 pl-1 border-l border-slate-100">
            {[
                { value: 0, icon: <AlignLeft className="w-4 h-4" />, label: 'Texto a la izquierda' },
                { value: 1, icon: <AlignCenter className="w-4 h-4" />, label: 'Texto centrado' },
                { value: 2, icon: <AlignRight className="w-4 h-4" />, label: 'Texto a la derecha' },
            ].map(option => (
                <button
                    key={option.value}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => alignText(option.value)}
                    className={toolButton(value === option.value)}
                    title={option.label}
                >
                    {option.icon}
                </button>
            ))}
        </div>
    );

    const menuEntries: ({ label: string; icon: JSX.Element; keys?: string; run: () => void; disabled?: boolean } | null)[] = [
        ...(selected?.kind === 'text' && !selected.deleted ? [
            { label: 'Editar texto', icon: <Type className="w-3.5 h-3.5" />, keys: 'Intro', run: () => beginEdit(selected.id, null) },
            null,
        ] : []),
        { label: 'Cortar', icon: <Scissors className="w-3.5 h-3.5" />, keys: 'Ctrl+X', run: cut, disabled: !live.length },
        { label: 'Copiar', icon: <Copy className="w-3.5 h-3.5" />, keys: 'Ctrl+C', run: copy, disabled: !live.length },
        { label: 'Pegar aquí', icon: <ClipboardPaste className="w-3.5 h-3.5" />, keys: 'Ctrl+V', run: () => paste(menu?.at), disabled: !clip.current?.length },
        { label: 'Duplicar', icon: <CopyPlus className="w-3.5 h-3.5" />, keys: 'Ctrl+D', run: duplicate, disabled: !live.length },
        null,
        { label: 'Eliminar', icon: <Trash2 className="w-3.5 h-3.5" />, keys: 'Supr', run: removeSelected, disabled: !picked.length },
        { label: 'Dejar como estaba', icon: <Undo2 className="w-3.5 h-3.5" />, run: restoreSelected, disabled: !picked.some(i => i.dirty) },
        null,
        { label: 'Seleccionar todo', icon: <BoxSelect className="w-3.5 h-3.5" />, keys: 'Ctrl+A', run: selectAll },
    ];

    return (
        <div>
            {/* barra de herramientas
                Dos filas FIJAS: arriba lo del documento, abajo el formato. En
                una sola fila que se partía al seleccionar un texto, la barra
                crecía y empujaba la página justo cuando se iba a pinchar en
                ella. Por lo mismo el aviso de «sin aplicar» vive aquí dentro y
                no encima de la página. */}
            <div className="mb-2 bg-white border border-slate-200 rounded-2xl sticky -top-6 z-20 shadow-sm">
                <div className="flex items-center gap-2 p-2">
                    <div className="flex items-center gap-1 pr-2 border-r border-slate-100">
                        <button
                            onClick={() => onPageChange(pageIndex - 1)}
                            disabled={pageIndex <= 0}
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                        >
                            <ChevronLeft className="w-4 h-4" />
                        </button>
                        <span className="text-xs font-semibold text-slate-600 w-16 text-center">
                            Pág. {pageIndex + 1} / {pageCount}
                        </span>
                        <button
                            onClick={() => onPageChange(pageIndex + 1)}
                            disabled={pageIndex >= pageCount - 1}
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                        >
                            <ChevronRight className="w-4 h-4" />
                        </button>
                    </div>

                    <button
                        onClick={() => { setAdding(a => !a); setSelection([]); setEditingId(null); }}
                        className={clsx(
                            "flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg transition-colors",
                            adding ? "bg-sky-600 text-white" : "text-sky-700 bg-sky-50 hover:bg-sky-100"
                        )}
                        title="Añadir un cuadro de texto: haz clic donde quieras que empiece"
                    >
                        {adding ? <MousePointer2 className="w-3.5 h-3.5" /> : <Type className="w-3.5 h-3.5" />}
                        {adding ? 'Haz clic en la página' : 'Texto'}
                    </button>
                    <button
                        onClick={() => fileRef.current?.click()}
                        className="flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg text-violet-700 bg-violet-50 hover:bg-violet-100 transition-colors"
                        title="Añadir una imagen (también puedes soltarla sobre la página)"
                    >
                        <ImagePlus className="w-3.5 h-3.5" /> Imagen
                    </button>
                    <input
                        ref={fileRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/bmp,image/gif"
                        className="hidden"
                        onChange={(e) => {
                            const [file] = Array.from(e.target.files ?? []);
                            if (file) addImage(file);
                            e.target.value = '';
                        }}
                    />

                    <div className="flex items-center gap-0.5 pl-2 border-l border-slate-100">
                        <button
                            onClick={() => zoomBy(-1)}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                            title="Alejar (Ctrl + rueda)"
                        >
                            <ZoomOut className="w-4 h-4" />
                        </button>
                        <button
                            onClick={() => setZoom(null)}
                            className={clsx("text-[11px] font-semibold w-12 py-1 rounded-lg tabular-nums",
                                zoom === null ? "text-sky-700 bg-sky-50" : "text-slate-600 hover:bg-slate-100")}
                            title="Ajustar al ancho"
                        >
                            {Math.round((zoom ?? fitZoom) * 100)} %
                        </button>
                        <button
                            onClick={() => zoomBy(1)}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                            title="Acercar (Ctrl + rueda)"
                        >
                            <ZoomIn className="w-4 h-4" />
                        </button>
                        <button
                            onClick={() => setOutlines(v => !v)}
                            className={clsx("p-1.5 rounded-lg transition-colors ml-1",
                                outlines ? "bg-slate-800 text-white" : "text-slate-500 hover:bg-slate-100")}
                            title="Mostrar los contornos de todos los objetos editables"
                        >
                            <BoxSelect className="w-4 h-4" />
                        </button>
                    </div>

                    <div className="flex-1" />

                    {changed.length > 0 ? (
                        <span className="text-[11px] text-amber-600 font-semibold hidden xl:inline">
                            Sin aplicar: no se pueden descargar todavía
                        </span>
                    ) : lastOutput && (
                        <button
                            onClick={() => onOpenOutput(lastOutput)}
                            className="hidden xl:flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-bold text-slate-500 hover:bg-slate-100 transition-colors max-w-[200px]"
                            title={lastOutput}
                        >
                            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">Ver {fileName(lastOutput)}</span>
                        </button>
                    )}

                    <button
                        onClick={apply}
                        disabled={busy || changed.length === 0}
                        className={clsx(
                            "flex items-center gap-2 px-5 py-2 rounded-xl font-bold text-sm text-white transition-all",
                            busy || changed.length === 0
                                ? "bg-slate-300 cursor-not-allowed"
                                : "bg-sky-600 hover:bg-sky-500 shadow-lg shadow-sky-200 hover:scale-105 active:scale-95"
                        )}
                    >
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                        Aplicar {changed.length > 0 && `(${changed.length})`}
                    </button>

                    {/* Descargar sin salir de aquí, como en «Firmar». Con cambios sin
                        aplicar se bloquea: la copia saldría SIN ellos, y el usuario
                        no tendría forma de notarlo hasta abrir el fichero. */}
                    <div className="flex items-center gap-1 pl-2 ml-1 border-l border-slate-100">
                        <button
                            onClick={onSave}
                            disabled={busy || changed.length > 0}
                            className={clsx(
                                "flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg transition-colors",
                                busy || changed.length > 0
                                    ? "text-slate-300 cursor-not-allowed"
                                    : "text-emerald-700 bg-emerald-50 hover:bg-emerald-100"
                            )}
                            title={changed.length > 0
                                ? 'Aplica los cambios antes de descargar'
                                : 'Guardar una copia en PDF'}
                        >
                            <Download className="w-3.5 h-3.5" />
                            PDF
                        </button>
                        <button
                            onClick={onScan}
                            disabled={busy || changed.length > 0}
                            className={clsx(
                                "flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg transition-colors",
                                busy || changed.length > 0
                                    ? "text-slate-300 cursor-not-allowed"
                                    : "text-slate-700 bg-slate-100 hover:bg-slate-200"
                            )}
                            title={changed.length > 0
                                ? 'Aplica los cambios antes de descargar'
                                : 'Una copia pasada por el escáner: cada página va a imagen y vuelve a PDF'}
                        >
                            <ScanLine className="w-3.5 h-3.5" />
                            Escaneado
                        </button>
                    </div>
                </div>

                <div className="flex items-center gap-2 px-2 py-1.5 border-t border-slate-100 min-h-[46px]">
                    {multi ? (
                        <>
                            <span className="text-[11px] font-bold text-sky-700 bg-sky-50 rounded-lg px-2 py-1.5 whitespace-nowrap">
                                {selection.length} seleccionados
                            </span>

                            {/* Alinear y distribuir, como en «Alinear objetos» de Acrobat */}
                            <div className="flex items-center gap-0.5 pl-1 border-l border-slate-100">
                                {([
                                    { how: 'left', icon: <AlignStartVertical className="w-4 h-4" />, label: 'Alinear a la izquierda' },
                                    { how: 'hcenter', icon: <AlignCenterVertical className="w-4 h-4" />, label: 'Centrar en horizontal' },
                                    { how: 'right', icon: <AlignEndVertical className="w-4 h-4" />, label: 'Alinear a la derecha' },
                                    { how: 'top', icon: <AlignStartHorizontal className="w-4 h-4" />, label: 'Alinear arriba' },
                                    { how: 'vcenter', icon: <AlignCenterHorizontal className="w-4 h-4" />, label: 'Centrar en vertical' },
                                    { how: 'bottom', icon: <AlignEndHorizontal className="w-4 h-4" />, label: 'Alinear abajo' },
                                ] as const).map(option => (
                                    <button
                                        key={option.how}
                                        onClick={() => alignObjects(option.how)}
                                        disabled={live.length < 2}
                                        className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                                        title={option.label}
                                    >
                                        {option.icon}
                                    </button>
                                ))}
                                <button
                                    onClick={() => distribute('x')}
                                    disabled={live.length < 3}
                                    className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                                    title="Distribuir en horizontal (mismo hueco entre todos; hacen falta 3)"
                                >
                                    <AlignHorizontalDistributeCenter className="w-4 h-4" />
                                </button>
                                <button
                                    onClick={() => distribute('y')}
                                    disabled={live.length < 3}
                                    className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                                    title="Distribuir en vertical (mismo hueco entre todos; hacen falta 3)"
                                >
                                    <AlignVerticalDistributeCenter className="w-4 h-4" />
                                </button>
                            </div>

                            {pickedTexts.length > 0 && (
                                <div className="flex items-center gap-2 pl-1 border-l border-slate-100">
                                    {fontControls(common, true)}
                                    {alignControls(pickedTexts.every(i => (i.align ?? 0) === (pickedTexts[0].align ?? 0))
                                        ? pickedTexts[0].align ?? 0 : null)}
                                </div>
                            )}
                        </>
                    ) : selected && selected.kind === 'text' ? (
                        <>
                            {/* Todo lo de aquí actúa sobre lo SELECCIONADO. Sin nada
                                marcado, sobre el párrafo entero. */}
                            {fontControls(shown, false)}
                            <button
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => script('super')}
                                className={toolButton((shown.rise ?? 0) > 0)}
                                title="Superíndice (el «2» de m²)"
                            >
                                <Superscript className="w-4 h-4" />
                            </button>
                            <button
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => script('sub')}
                                className={toolButton((shown.rise ?? 0) < 0)}
                                title="Subíndice (la «w» de Uw)"
                            >
                                <Subscript className="w-4 h-4" />
                            </button>

                            {alignControls(selected.align ?? 0)}

                            {(selected.text ?? '').includes('\n') && (
                                <button
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => joinLines(selected)}
                                    className="flex items-center gap-1.5 text-xs font-bold px-2.5 py-2 rounded-lg text-sky-700 bg-sky-50 hover:bg-sky-100 transition-colors"
                                    title="Quita los saltos de renglón: el texto va seguido y se reparte solo al ancho de la caja"
                                >
                                    <WrapText className="w-4 h-4" /> Texto seguido
                                </button>
                            )}
                        </>
                    ) : (
                        <span className="text-[11px] text-slate-400 px-2">
                            {selected
                                ? 'Imagen: arrástrala para moverla y estírala por las esquinas (sin deformarse).'
                                : 'Clic en un texto para escribir · arrastra sobre la página para seleccionar varios · Mayús+clic suma a la selección.'}
                        </span>
                    )}

                    <div className="flex-1" />

                    {picked.length > 0 && (
                        <>
                            <button
                                onClick={duplicate}
                                disabled={!live.length}
                                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                                title="Duplicar (Ctrl+D)"
                            >
                                <CopyPlus className="w-4 h-4" />
                            </button>
                            <button
                                onClick={toggleDelete}
                                className={clsx("p-2 rounded-lg transition-colors",
                                    allDeleted ? "bg-red-500 text-white" : "text-red-500 hover:bg-red-50")}
                                title={allDeleted ? 'Recuperar' : 'Eliminar del documento (Supr)'}
                            >
                                <Trash2 className="w-4 h-4" />
                            </button>
                            <button
                                onClick={restoreSelected}
                                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                                title="Dejarlo como estaba"
                            >
                                <Undo2 className="w-4 h-4" />
                            </button>
                        </>
                    )}
                </div>
            </div>

            {noInstalled.length > 0 && (
                <div className="mb-2 text-sm text-sky-900 bg-sky-50 border border-sky-200 rounded-2xl px-4 py-3 flex gap-3">
                    <Info className="w-5 h-5 shrink-0 mt-0.5" />
                    <div>
                        <p className="font-semibold">
                            {noInstalled.length === 1
                                ? `Este documento usa ${noInstalled[0]}, que no tienes instalada`
                                : `Este documento usa letras que no tienes instaladas: ${noInstalled.join(', ')}`}
                        </p>
                        <p className="text-xs mt-0.5">
                            El PDF conserva la letra original al guardarlo — aquí se ve con
                            una parecida porque el navegador no puede leer la copia que trae
                            el documento. Si la instalas en Windows, verás en pantalla
                            exactamente lo que va a salir.
                        </p>
                    </div>
                </div>
            )}

            {noText && (
                <div className="mb-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex gap-3">
                    <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                    <div>
                        <p className="font-semibold">Esta página no tiene texto editable</p>
                        <p className="text-xs mt-0.5">
                            {page.rotation !== 0
                                ? 'La página está girada. Ponla a 0° desde «Páginas» para poder editar su texto.'
                                : 'Es una imagen (documento escaneado), así que no hay cajas de texto que modificar. Puedes mover sus imágenes o añadir texto e imágenes encima.'}
                        </p>
                    </div>
                </div>
            )}

            {/* lienzo. El escenario deja sitio alrededor para los tiradores y
                la etiqueta «mover», y se desplaza en horizontal con zoom. */}
            <div ref={stageRef} className="flex overflow-x-auto px-3 pt-7 pb-3">
                <div
                    ref={canvasRef}
                    onPointerDown={onCanvasPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        setMenu({ x: e.clientX, y: e.clientY, at: pointAt(e) });
                    }}
                    onDragOver={(e) => {
                        if (Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
                    }}
                    onDrop={(e) => {
                        e.preventDefault();
                        const at = pointAt(e);
                        Array.from(e.dataTransfer.files)
                            .filter(f => f.type.startsWith('image/'))
                            .forEach(f => addImage(f, at));
                    }}
                    className={clsx(
                        "relative bg-white shadow-2xl shadow-slate-300/50 mx-auto shrink-0 select-none",
                        zoom === null && "w-full max-w-4xl",
                        adding && "cursor-crosshair"
                    )}
                    style={{
                        aspectRatio: `${page.width} / ${page.height}`,
                        ...(zoom !== null ? { width: `${page.width * PX_PER_PT * zoom}px` } : {}),
                    }}
                >
                    <img
                        src={page.preview}
                        alt={`Página ${page.index + 1}`}
                        draggable={false}
                        className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                    />

                    {/* Tapas sobre el texto original que ya no vale. Con la propia
                        página SIN texto, no con blanco: al reescribir sólo se van las
                        letras, y las líneas de la tabla o el color de la celda que
                        haya debajo siguen en el PDF — tienen que seguir aquí. */}
                    {items.filter(i => !i.isNew && i.origin && (i.dirty || i.id === editingId)).map(item => {
                        const left = item.origin!.x0 * box.width - 1;
                        const top = item.origin!.y0 * box.height - 1;
                        return (
                            <div
                                key={`mask-${item.id}`}
                                className="absolute bg-white pointer-events-none"
                                style={{
                                    left, top,
                                    width: (item.origin!.x1 - item.origin!.x0) * box.width + 2,
                                    height: (item.origin!.y1 - item.origin!.y0) * box.height + 2,
                                    ...(page.background ? {
                                        backgroundImage: `url("${page.background}")`,
                                        backgroundSize: `${box.width}px ${box.height}px`,
                                        backgroundPosition: `${-left}px ${-top}px`,
                                    } : {}),
                                }}
                            />
                        );
                    })}

                    {items.map(item => {
                        const isSelected = selection.includes(item.id);
                        const isSingle = item.id === selectedId;
                        const isEditing = item.id === editingId;
                        const style: React.CSSProperties = {
                            left: `${item.x0 * 100}%`,
                            top: `${item.y0 * 100}%`,
                            width: `${(item.x1 - item.x0) * 100}%`,
                            height: `${(item.y1 - item.y0) * 100}%`,
                        };
                        const openMenu = (e: React.MouseEvent) => {
                            if (isEditing) return;
                            e.preventDefault();
                            e.stopPropagation();
                            if (!isSelected) setSelection([item.id]);
                            setEditingId(null);
                            setMenu({ x: e.clientX, y: e.clientY, at: pointAt(e) });
                        };

                        if (item.deleted) {
                            return (
                                <div
                                    key={item.id}
                                    data-item={item.id}
                                    onPointerDown={(e) => {
                                        e.stopPropagation();
                                        if (e.button !== 0) return;
                                        const add = e.shiftKey || e.ctrlKey || e.metaKey;
                                        setEditingId(null);
                                        setSelection(sel => (add
                                            ? (sel.includes(item.id) ? sel.filter(s => s !== item.id) : [...sel, item.id])
                                            : [item.id]));
                                    }}
                                    onContextMenu={openMenu}
                                    className={clsx(
                                        "absolute border-2 border-dashed border-red-400 bg-red-50/40 cursor-pointer",
                                        isSelected && "ring-2 ring-red-300"
                                    )}
                                    style={style}
                                />
                            );
                        }

                        const isText = item.kind === 'text';
                        return (
                            <div
                                key={item.id}
                                data-item={item.id}
                                onPointerDown={(e) => {
                                    if (adding) return;
                                    if (e.button !== 0) { e.stopPropagation(); return; }
                                    // El fondo de una página escaneada ocupa la página
                                    // entera: pinchar en él empieza un recuadro de
                                    // selección, salvo que ya esté seleccionado.
                                    if (item.background && !isSelected
                                        && !(e.shiftKey || e.ctrlKey || e.metaKey)) return;
                                    // Ya se está escribiendo dentro: manda el
                                    // cursor de texto, que ahí arrastrar es
                                    // seleccionar palabras.
                                    if (isEditing) return;
                                    // Clic o arrastre, se decide al soltar
                                    startDrag(e, item.id, 'move', true);
                                }}
                                onContextMenu={openMenu}
                                className={clsx(
                                    "absolute rounded-[2px]",
                                    isText ? "cursor-text" : "cursor-move",
                                    isEditing
                                        // Escribiendo: el marco se ve sin
                                        // tapar, con un halo que lo separa
                                        // del resto de la página.
                                        ? "ring-2 ring-sky-500 shadow-[0_0_0_5px_rgba(14,165,233,0.14)]"
                                        : isSelected
                                            ? clsx("ring-1 ring-sky-500", multi && "bg-sky-400/10")
                                            : clsx("hover:ring-1 hover:ring-sky-300 hover:bg-sky-50/20",
                                                outlines && "outline-dashed outline-1 outline-slate-400/70"),
                                    !isEditing && "group"
                                )}
                                style={style}
                            >
                                {isText && (isEditing ? (
                                    <InlineText
                                        key={`${item.id}:${revision}`}
                                        runs={runsOf(item)}
                                        runStyle={runStyle}
                                        caret={caret}
                                        reselect={reselect}
                                        nodeRef={editorRef}
                                        layer={item.id}
                                        style={textLayer(item)}
                                        onInput={(next) => patch(item.id,
                                            { runs: next, text: textOf(next) })}
                                        onDone={() => setEditingId(current =>
                                            current === item.id ? null : current)}
                                    />
                                ) : item.dirty ? (
                                    <div style={textLayer(item)} data-layer={item.id}>
                                        {runsOf(item).map((run, index) => (
                                            <span key={index} style={runStyle(run)}>{run.text}</span>
                                        ))}
                                    </div>
                                ) : null)}

                                {item.kind === 'image' && item.moved && (item.thumb ? (
                                    <img
                                        src={item.thumb}
                                        alt=""
                                        draggable={false}
                                        className="absolute inset-0 w-full h-full object-fill"
                                    />
                                ) : (
                                    <div className="absolute inset-0 flex items-center justify-center bg-violet-50/70 border border-dashed border-violet-300">
                                        <ImageIcon className="w-5 h-5 text-violet-400" />
                                    </div>
                                ))}

                                {item.kind === 'image' && !item.background && (
                                    <span className="absolute -top-2 -left-2 opacity-0 group-hover:opacity-100 bg-violet-500 text-white rounded-full p-0.5">
                                        <ImageIcon className="w-2.5 h-2.5" />
                                    </span>
                                )}

                                {/* Marco: arriba y abajo se arrastra para mover, como en
                                    Acrobat, para que pinchar DENTRO siga siendo escribir.
                                    Los laterales son para el ancho: una franja de toda la
                                    altura, que se acierta sin apuntar, con su tirador en
                                    medio para que se vea que se puede estirar. */}
                                {isSingle && isText && (
                                    <>
                                        {([
                                            { top: -FRAME, left: 0, right: 0, height: FRAME },
                                            { bottom: -FRAME, left: 0, right: 0, height: FRAME },
                                        ] as React.CSSProperties[]).map((edge, i) => (
                                            <span
                                                key={i}
                                                onPointerDown={(e) => startDrag(e, item.id, 'move')}
                                                className="absolute cursor-move hover:bg-sky-500/10"
                                                style={edge}
                                            />
                                        ))}
                                        {(['w', 'e'] as const).map((side) => (
                                            <span
                                                key={side}
                                                onPointerDown={(e) => startDrag(e, item.id, side)}
                                                className="absolute flex items-center justify-center cursor-ew-resize group/side"
                                                style={{
                                                    top: -FRAME, bottom: -FRAME, width: SIDE,
                                                    [side === 'e' ? 'right' : 'left']: -SIDE / 2,
                                                }}
                                                title={side === 'e'
                                                    ? 'Arrastra para ensanchar la caja y que el texto vaya seguido'
                                                    : 'Arrastra para mover el borde izquierdo'}
                                            >
                                                <span className="w-[7px] h-6 max-h-full rounded-full bg-white border-2 border-sky-500 shadow-sm group-hover/side:bg-sky-500 transition-colors" />
                                            </span>
                                        ))}
                                        <span
                                            onPointerDown={(e) => startDrag(e, item.id, 'move')}
                                            className="absolute -top-6 left-0 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-sky-600 text-white text-[10px] font-semibold cursor-move shadow"
                                            title="Arrastra para mover el párrafo (o usa las flechas del teclado)"
                                        >
                                            <Move className="w-2.5 h-2.5" /> mover
                                        </span>
                                    </>
                                )}

                                {isSingle && !isText && (['nw', 'ne', 'sw', 'se'] as const).map(corner => (
                                    <span
                                        key={corner}
                                        onPointerDown={(e) => startDrag(e, item.id, corner)}
                                        className={clsx(
                                            "absolute w-3 h-3 bg-white border-2 border-sky-500 rounded-sm shadow",
                                            corner[0] === 'n' ? "-top-1.5" : "-bottom-1.5",
                                            corner[1] === 'w' ? "-left-1.5" : "-right-1.5",
                                            corner === 'nw' || corner === 'se' ? "cursor-nwse-resize" : "cursor-nesw-resize"
                                        )}
                                        title="Cambiar el tamaño de la imagen"
                                    />
                                ))}
                            </div>
                        );
                    })}

                    {/* Guías de alineación mientras se arrastra */}
                    {guides.map((guide, i) => {
                        const from = Math.max(0, guide.from - 0.01);
                        const to = Math.min(1, guide.to + 0.01);
                        return (
                            <div
                                key={`guide-${i}`}
                                className="absolute pointer-events-none bg-fuchsia-500 z-10"
                                style={guide.axis === 'x'
                                    ? { left: `${guide.at * 100}%`, top: `${from * 100}%`, height: `${(to - from) * 100}%`, width: 1, marginLeft: -0.5 }
                                    : { top: `${guide.at * 100}%`, left: `${from * 100}%`, width: `${(to - from) * 100}%`, height: 1, marginTop: -0.5 }}
                            />
                        );
                    })}

                    {marquee && (
                        <div
                            className="absolute pointer-events-none border border-sky-500 bg-sky-500/10 z-10"
                            style={{
                                left: `${marquee.x0 * 100}%`, top: `${marquee.y0 * 100}%`,
                                width: `${(marquee.x1 - marquee.x0) * 100}%`,
                                height: `${(marquee.y1 - marquee.y0) * 100}%`,
                            }}
                        />
                    )}

                    {loading && (
                        <div className="absolute inset-0 bg-white/70 flex items-center justify-center">
                            <Loader2 className="w-10 h-10 text-sky-500 animate-spin" />
                        </div>
                    )}
                </div>
            </div>

            {menu && (
                <div
                    ref={menuRef}
                    className="fixed z-50 min-w-[210px] bg-white border border-slate-200 rounded-xl shadow-xl py-1 text-xs"
                    style={{
                        left: Math.min(menu.x, window.innerWidth - 230),
                        top: Math.min(menu.y, window.innerHeight - 320),
                    }}
                    onContextMenu={(e) => e.preventDefault()}
                >
                    {menuEntries.map((entry, i) => (entry === null ? (
                        <div key={`sep-${i}`} className="my-1 border-t border-slate-100" />
                    ) : (
                        <button
                            key={entry.label}
                            disabled={entry.disabled}
                            onClick={() => { setMenu(null); entry.run(); }}
                            className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-slate-700 hover:bg-sky-50 disabled:text-slate-300 disabled:hover:bg-transparent"
                        >
                            <span className="text-slate-400">{entry.icon}</span>
                            <span className="flex-1">{entry.label}</span>
                            {entry.keys && <span className="text-[10px] text-slate-400">{entry.keys}</span>}
                        </button>
                    )))}
                </div>
            )}

            <p className="text-center text-[11px] text-slate-400 mt-2 flex items-center justify-center gap-x-4 gap-y-1 flex-wrap">
                <span className="flex items-center gap-1"><Type className="w-3 h-3" /> clic sobre el texto para escribir</span>
                <span className="flex items-center gap-1"><BoxSelect className="w-3 h-3" /> arrastra en vacío o Mayús+clic para elegir varios</span>
                <span className="flex items-center gap-1"><Move className="w-3 h-3" /> al mover salen guías de alineación (Alt las desactiva)</span>
                <span className="flex items-center gap-1"><MoveHorizontal className="w-3 h-3" /> los laterales cambian el ancho</span>
                <span className="flex items-center gap-1"><X className="w-3 h-3" /> Esc termina · Supr borra · Ctrl+C/V/D copiar, pegar, duplicar · Ctrl+Z deshacer</span>
            </p>
        </div>
    );
};
