import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
    Bold, Italic, Trash2, Undo2, Type, Check, Loader2, ChevronLeft, ChevronRight,
    MousePointer2, Image as ImageIcon, AlertTriangle, Move,
    AlignLeft, AlignCenter, AlignRight, Download, ScanLine, FolderOpen, X, Info,
    Superscript, Subscript, MoveHorizontal, WrapText,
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
}

/**
 * Mover la caja, estirar una imagen por la esquina, o el ancho de un texto por
 * su lateral derecho (`e`) o izquierdo (`w`).
 */
type DragMode = 'move' | 'corner' | 'e' | 'w';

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

export const EditTool: React.FC<EditToolProps> = ({
    page, fonts, pageCount, pageIndex, loading, busy, onPageChange, onApply,
    onSave, onScan, lastOutput, onOpenOutput,
}) => {
    const [items, setItems] = useState<ItemDraft[]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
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

    const canvasRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<HTMLDivElement>(null);
    /** Lo último que estuvo seleccionado dentro del texto que se edita. */
    const marked = useRef<{ start: number; end: number } | null>(null);
    /**
     * El arrastre en curso. Se guarda dónde empezó y cómo era la caja entonces:
     * cada movimiento se calcula desde ahí, no sumando pasitos, para que al
     * chocar con el borde de la página la caja no se despegue del cursor.
     */
    const drag = useRef<{
        mode: DragMode; id: string; x: number; y: number; tentative: boolean;
        origin: { x0: number; y0: number; x1: number; y1: number };
    } | null>(null);
    const newCount = useRef(0);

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
        setSelectedId(null);
        setEditingId(null);
        setAdding(false);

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
    const selected = items.find(i => i.id === selectedId) ?? null;
    const changed = items.filter(i => i.dirty && !(i.isNew && !(i.text ?? '').trim()));

    const patch = useCallback((id: string, values: Partial<ItemDraft>) => {
        setItems(prev => prev.map(item =>
            item.id === id ? { ...item, ...values, dirty: true } : item));
    }, []);

    // El formato que enseña la barra: el de lo seleccionado, no el del párrafo
    // entero. Con dos negritas y un texto normal marcados, la B no se ve activa.
    const runs = selected ? runsOf(selected) : [];
    const range = editingId === selectedId ? marks : null;
    const shown = selected
        ? styleIn(runs, range?.start ?? 0, range?.end ?? textOf(runs).length)
        : {};

    /**
     * Cambia el formato de lo que haya seleccionado dentro del párrafo, o del
     * párrafo entero si no hay nada marcado. Es la diferencia entre poner en
     * negrita una palabra y ponerla toda la línea.
     */
    const format = (change: Partial<TextRun> | ((run: TextRun) => Partial<TextRun>)) => {
        if (!selected) return;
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
        format({ size });
        patch(item.id, {
            leading: item.leading ? Number((item.leading * ratio).toFixed(2)) : undefined,
        });
    };

    // ------------------------------------------------------------ arrastrar
    /**
     * `tentative` es el gesto que todavía no ha decidido qué es: se pulsa sobre
     * un texto y hasta que el puntero no recorre unos píxeles puede acabar
     * siendo un clic para escribir o un arrastre para mover la caja.
     */
    const startDrag = (e: React.PointerEvent, id: string, mode: DragMode,
        tentative = false) => {
        e.preventDefault();
        e.stopPropagation();
        const item = items.find(i => i.id === id);
        if (!item) return;
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        drag.current = {
            mode, id, x: e.clientX, y: e.clientY, tentative,
            origin: { x0: item.x0, y0: item.y0, x1: item.x1, y1: item.y1 },
        };
        setSelectedId(id);
        // Ensanchar mientras se escribe no interrumpe: se sigue escribiendo
        // con el cursor donde estaba, viendo cómo se reparte el texto.
        if (!(mode === 'e' || mode === 'w') || editingId !== id) setEditingId(null);
    };

    const onPointerMove = (e: React.PointerEvent) => {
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

        const dx = (e.clientX - state.x) / box.width;
        const dy = (e.clientY - state.y) / box.height;
        const { mode, origin: o, id } = state;
        const narrowest = MIN_BOX / box.width;

        setItems(prev => prev.map(item => {
            if (item.id !== id) return item;
            if (mode === 'move') {
                // Se desplaza con el tamaño que tenga AHORA: el alto lo va
                // ajustando el texto, no el que tenía al empezar a arrastrar.
                const x0 = o.x0 + dx, y0 = o.y0 + dy;
                return {
                    ...item, dirty: true, moved: true,
                    x0, x1: x0 + (item.x1 - item.x0),
                    y0, y1: y0 + (item.y1 - item.y0),
                };
            }
            if (mode === 'corner') {
                return {
                    ...item, dirty: true,
                    x1: Math.max(o.x0 + 0.01, o.x1 + dx),
                    y1: Math.max(o.y0 + 0.005, o.y1 + dy),
                };
            }
            // El ancho de un texto: hasta el borde de la página, sin tope
            // propio. El alto no se toca, lo pone el texto al repartirse.
            return mode === 'e'
                ? { ...item, dirty: true, wrap: true, x1: clamp(o.x1 + dx, o.x0 + narrowest, 1) }
                : { ...item, dirty: true, wrap: true, x0: clamp(o.x0 + dx, 0, o.x1 - narrowest) };
        }));
    };

    const endDrag = (e: React.PointerEvent) => {
        const state = drag.current;
        if (state) {
            try { (e.target as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
            // Se soltó sin llegar a mover: era un clic, así que a escribir,
            // con el cursor donde se pulsó.
            if (state.tentative) {
                setEditingId(state.id);
                setCaret({ x: state.x, y: state.y });
            }
        }
        drag.current = null;
    };

    /**
     * El teclado sobre la caja seleccionada, cuando NO se está escribiendo
     * dentro (ahí cada tecla es del texto): Supr la quita, Intro entra a
     * escribir, las flechas la mueven un píxel —diez con Mayús— y Esc la suelta.
     */
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (!selectedId || editingId) return;
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            const focused = document.activeElement as HTMLElement | null;
            if (focused && (focused.isContentEditable
                || ['INPUT', 'TEXTAREA', 'SELECT'].includes(focused.tagName))) return;
            const item = items.find(i => i.id === selectedId);
            if (!item) return;

            if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault();
                if (item.isNew) {
                    setItems(prev => prev.filter(i => i.id !== item.id));
                    setSelectedId(null);
                } else {
                    patch(item.id, { deleted: true });
                }
            } else if (event.key === 'Enter' && item.kind === 'text' && !item.deleted) {
                event.preventDefault();
                setCaret(null);
                setEditingId(item.id);
            } else if (event.key === 'Escape') {
                setSelectedId(null);
            } else if (event.key.startsWith('Arrow') && box.width && box.height && !item.deleted) {
                event.preventDefault();
                const step = event.shiftKey ? 10 : 1;
                const dx = (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0) / box.width;
                const dy = (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0) / box.height;
                patch(item.id, {
                    moved: true,
                    x0: item.x0 + dx, x1: item.x1 + dx,
                    y0: item.y0 + dy, y1: item.y1 + dy,
                });
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [selectedId, editingId, items, box, patch]);

    // ------------------------------------------------------------ texto nuevo
    const onCanvasPointerDown = (e: React.PointerEvent) => {
        if (!adding) {
            setEditingId(null);
            setSelectedId(null);
            return;
        }
        if (!canvasRef.current || !page) return;
        // La caja nueva se enfoca al montarse, pero DESPUÉS el navegador hace lo
        // suyo con la pulsación —llevar el foco a lo pinchado— y se lo quitaba:
        // se escribía y no aparecía nada.
        e.preventDefault();

        const bounds = canvasRef.current.getBoundingClientRect();
        const x = (e.clientX - bounds.left) / bounds.width;
        const y = (e.clientY - bounds.top) / bounds.height;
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
        setSelectedId(id);
        setEditingId(id);
        setCaret(null);
        setAdding(false);
    };

    const restore = (item: ItemDraft) => {
        setEditingId(null);
        if (item.isNew) {
            setItems(prev => prev.filter(i => i.id !== item.id));
            setSelectedId(null);
            return;
        }
        const source = page?.items.find(i => i.id === item.id);
        if (!source) return;
        setItems(prev => prev.map(i => i.id === item.id
            ? { ...source, origin: { x0: source.x0, y0: source.y0, x1: source.x1, y1: source.y1 } }
            : i));
    };

    // --------------------------------------------------------------- aplicar
    const apply = () => {
        if (!page) return;
        const ops = changed.map(item => {
            const rect = rectOf(item);
            if (item.kind === 'image') {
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

    return (
        <div>
            {/* barra de herramientas
                Dos filas FIJAS: arriba lo del documento, abajo el formato. En
                una sola fila que se partía al seleccionar un texto, la barra
                crecía y empujaba la página justo cuando se iba a pinchar en
                ella. Por lo mismo el aviso de «sin aplicar» vive aquí dentro y
                no encima de la página. */}
            <div className="mb-4 bg-white border border-slate-200 rounded-2xl sticky -top-6 z-20 shadow-sm">
                <div className="flex items-center gap-2 p-2">
                    <div className="flex items-center gap-1 pr-2 border-r border-slate-100">
                        <button
                            onClick={() => onPageChange(pageIndex - 1)}
                            disabled={pageIndex <= 0}
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                        >
                            <ChevronLeft className="w-4 h-4" />
                        </button>
                        <span className="text-xs font-semibold text-slate-600 w-20 text-center">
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
                        onClick={() => { setAdding(a => !a); setSelectedId(null); setEditingId(null); }}
                        className={clsx(
                            "flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg transition-colors",
                            adding ? "bg-sky-600 text-white" : "text-sky-700 bg-sky-50 hover:bg-sky-100"
                        )}
                    >
                        {adding ? <MousePointer2 className="w-3.5 h-3.5" /> : <Type className="w-3.5 h-3.5" />}
                        {adding ? 'Haz clic en la página' : 'Añadir texto'}
                    </button>

                    <div className="flex-1" />

                    {changed.length > 0 ? (
                        <span className="text-[11px] text-amber-600 font-semibold hidden md:inline">
                            Sin aplicar: no se pueden descargar todavía
                        </span>
                    ) : lastOutput && (
                        <button
                            onClick={() => onOpenOutput(lastOutput)}
                            className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-bold text-slate-500 hover:bg-slate-100 transition-colors max-w-[220px]"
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
                    {selected && selected.kind === 'text' ? (
                        <>
                            {/* Todo lo de aquí actúa sobre lo SELECCIONADO. Sin nada
                                marcado, sobre el párrafo entero. */}
                            <select
                                value={shown.fontLabel ?? ''}
                                onChange={(e) => {
                                    const family = fonts.find(f => f.name === e.target.value);
                                    if (family) format({ font: family.key, fontLabel: family.name });
                                }}
                                className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 max-w-[170px] focus:border-sky-400 focus:outline-none"
                                title="Fuente"
                            >
                                {!fonts.some(f => f.name === shown.fontLabel) && (
                                    <option value={shown.fontLabel ?? ''}>
                                        {shown.fontLabel ?? '(varias)'}
                                    </option>
                                )}
                                {fonts.map(f => <option key={f.key} value={f.name}>{f.name}</option>)}
                            </select>

                            <input
                                type="number" min={3} max={200} step={0.5}
                                value={shown.size ?? ''}
                                placeholder="—"
                                onChange={(e) => resize(selected, Number(e.target.value))}
                                className="w-16 text-xs border border-slate-200 rounded-lg px-2 py-1.5 focus:border-sky-400 focus:outline-none"
                                title="Tamaño"
                            />

                            <input
                                type="color"
                                value={shown.color ?? '#000000'}
                                onChange={(e) => format({ color: e.target.value })}
                                className="w-8 h-8 rounded-lg border border-slate-200 cursor-pointer"
                                title="Color"
                            />

                            <button
                                // Sin esto, pulsar el botón se lleva el foco y con él
                                // la selección, que es justo lo que hay que cambiar.
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => format({ bold: !shown.bold })}
                                className={clsx("p-2 rounded-lg transition-colors",
                                    shown.bold ? "bg-slate-800 text-white" : "text-slate-500 hover:bg-slate-100")}
                                title="Negrita"
                            >
                                <Bold className="w-4 h-4" />
                            </button>
                            <button
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => format({ italic: !shown.italic })}
                                className={clsx("p-2 rounded-lg transition-colors",
                                    shown.italic ? "bg-slate-800 text-white" : "text-slate-500 hover:bg-slate-100")}
                                title="Cursiva"
                            >
                                <Italic className="w-4 h-4" />
                            </button>
                            <button
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => script('super')}
                                className={clsx("p-2 rounded-lg transition-colors",
                                    (shown.rise ?? 0) > 0
                                        ? "bg-slate-800 text-white" : "text-slate-500 hover:bg-slate-100")}
                                title="Superíndice (el «2» de m²)"
                            >
                                <Superscript className="w-4 h-4" />
                            </button>
                            <button
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => script('sub')}
                                className={clsx("p-2 rounded-lg transition-colors",
                                    (shown.rise ?? 0) < 0
                                        ? "bg-slate-800 text-white" : "text-slate-500 hover:bg-slate-100")}
                                title="Subíndice (la «w» de Uw)"
                            >
                                <Subscript className="w-4 h-4" />
                            </button>

                            <div className="flex items-center gap-0.5 pl-1 border-l border-slate-100">
                                {[
                                    { value: 0, icon: <AlignLeft className="w-4 h-4" />, label: 'Izquierda' },
                                    { value: 1, icon: <AlignCenter className="w-4 h-4" />, label: 'Centrado' },
                                    { value: 2, icon: <AlignRight className="w-4 h-4" />, label: 'Derecha' },
                                ].map(option => (
                                    <button
                                        key={option.value}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => patch(selected.id, { align: option.value })}
                                        className={clsx("p-2 rounded-lg transition-colors",
                                            (selected.align ?? 0) === option.value
                                                ? "bg-slate-800 text-white" : "text-slate-500 hover:bg-slate-100")}
                                        title={option.label}
                                    >
                                        {option.icon}
                                    </button>
                                ))}
                            </div>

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
                                ? 'Imagen: arrástrala para moverla y estírala por la esquina.'
                                : 'Haz clic en un texto para escribir. La letra, el tamaño y el color se cambian aquí.'}
                        </span>
                    )}

                    <div className="flex-1" />

                    {selected && (
                        <>
                            <button
                                onClick={() => { setEditingId(null); patch(selected.id, { deleted: !selected.deleted }); }}
                                className={clsx("p-2 rounded-lg transition-colors",
                                    selected.deleted ? "bg-red-500 text-white" : "text-red-500 hover:bg-red-50")}
                                title="Eliminar del documento (Supr)"
                            >
                                <Trash2 className="w-4 h-4" />
                            </button>
                            <button
                                onClick={() => restore(selected)}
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
                <div className="mb-4 text-sm text-sky-900 bg-sky-50 border border-sky-200 rounded-2xl px-4 py-3 flex gap-3">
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
                <div className="mb-4 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex gap-3">
                    <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                    <div>
                        <p className="font-semibold">Esta página no tiene texto editable</p>
                        <p className="text-xs mt-0.5">
                            {page.rotation !== 0
                                ? 'La página está girada. Ponla a 0° desde «Páginas» para poder editar su texto.'
                                : 'Es una imagen (documento escaneado), así que no hay cajas de texto que modificar. Puedes mover sus imágenes o añadir texto nuevo encima.'}
                        </p>
                    </div>
                </div>
            )}

            {/* lienzo */}
            <div className="flex justify-center">
                <div
                    ref={canvasRef}
                    onPointerDown={onCanvasPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    className={clsx(
                        "relative bg-white shadow-2xl shadow-slate-300/50 w-full max-w-4xl",
                        adding && "cursor-crosshair"
                    )}
                    style={{ aspectRatio: `${page.width} / ${page.height}` }}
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
                        const isSelected = item.id === selectedId;
                        const isEditing = item.id === editingId;
                        const style: React.CSSProperties = {
                            left: `${item.x0 * 100}%`,
                            top: `${item.y0 * 100}%`,
                            width: `${(item.x1 - item.x0) * 100}%`,
                            height: `${(item.y1 - item.y0) * 100}%`,
                        };

                        if (item.deleted) {
                            return (
                                <div
                                    key={item.id}
                                    onPointerDown={(e) => { e.stopPropagation(); setSelectedId(item.id); }}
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
                                onPointerDown={(e) => {
                                    if (adding) return;
                                    if (!isText) { startDrag(e, item.id, 'move'); return; }
                                    // Ya se está escribiendo dentro: manda el
                                    // cursor de texto, que ahí arrastrar es
                                    // seleccionar palabras.
                                    if (isEditing) return;
                                    // Clic o arrastre, se decide al soltar
                                    startDrag(e, item.id, 'move', true);
                                }}
                                className={clsx(
                                    "absolute rounded-[2px]",
                                    isText ? "cursor-text" : "cursor-move",
                                    isEditing
                                        // Escribiendo: el marco se ve sin
                                        // tapar, con un halo que lo separa
                                        // del resto de la página.
                                        ? "ring-2 ring-sky-500 shadow-[0_0_0_5px_rgba(14,165,233,0.14)]"
                                        : isSelected
                                            ? "ring-1 ring-sky-500"
                                            : "hover:ring-1 hover:ring-sky-300 hover:bg-sky-50/20",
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

                                {item.kind === 'image' && item.moved && item.thumb && (
                                    <img
                                        src={item.thumb}
                                        alt=""
                                        draggable={false}
                                        className="absolute inset-0 w-full h-full object-fill"
                                    />
                                )}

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
                                {isSelected && isText && (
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

                                {isSelected && !isText && (
                                    <span
                                        onPointerDown={(e) => startDrag(e, item.id, 'corner')}
                                        className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-sky-500 border-2 border-white rounded-full cursor-nwse-resize shadow"
                                        title="Cambiar el tamaño de la imagen"
                                    />
                                )}
                            </div>
                        );
                    })}

                    {loading && (
                        <div className="absolute inset-0 bg-white/70 flex items-center justify-center">
                            <Loader2 className="w-10 h-10 text-sky-500 animate-spin" />
                        </div>
                    )}
                </div>
            </div>

            <p className="text-center text-[11px] text-slate-400 mt-4 flex items-center justify-center gap-4">
                <span className="flex items-center gap-1"><Type className="w-3 h-3" /> clic sobre el texto para escribir</span>
                <span className="flex items-center gap-1"><Move className="w-3 h-3" /> arrástralo para moverlo de sitio</span>
                <span className="flex items-center gap-1"><MoveHorizontal className="w-3 h-3" /> los laterales cambian el ancho</span>
                <span className="flex items-center gap-1"><X className="w-3 h-3" /> Esc o Ctrl+Intro para terminar · Supr borra la caja</span>
            </p>
        </div>
    );
};
