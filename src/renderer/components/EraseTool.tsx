import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    Eraser, Loader2, ChevronLeft, ChevronRight, ScanLine, Save, FolderOpen,
    ZoomIn, ZoomOut, ShieldCheck,
} from 'lucide-react';
import clsx from 'clsx';
import { Box, DocPage, EraseBatch, EraseBox, PagePreview } from '../types';

interface EraseToolProps {
    pages: DocPage[];
    pageIndex: number;
    /** La página a tamaño grande, sólo si es la de ESTA página. */
    preview: PagePreview | null;
    /** La que hay en pantalla es de una versión anterior y viene otra. */
    stale: boolean;
    /** Lo que se mandó borrar y el motor aún no ha devuelto. */
    pending: EraseBatch[];
    busy: boolean;
    lastOutput: string | null;
    onPageChange: (index: number) => void;
    onErase: (page: number, rects: EraseBox[]) => void;
    onScan: () => void;
    onSave: () => void;
    onOpenOutput: (path: string) => void;
}

type FillMode = 'paper' | 'white';
type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
type Point = { x: number; y: number };

type Drag =
    | { mode: 'new'; from: Point; additive: boolean; bounds: DOMRect }
    | { mode: 'move'; index: number; from: Point; origin: Box; bounds: DOMRect }
    | { mode: 'resize'; index: number; handle: Handle; origin: Box; bounds: DOMRect };

/** Ancho de la página en pantalla con el zoom al 100 %. */
const BASE_WIDTH = 760;
const ZOOMS = [1, 1.5, 2, 3];
/** Por debajo de esto, soltar el ratón es un clic y no un recuadro. */
const MIN_PIXELS = 4;
const FILL_KEY = 'scannerapp.erase.fill';
const WHITE = '#ffffff';

const HANDLES: { id: Handle; style: React.CSSProperties; cursor: string }[] = [
    { id: 'nw', style: { left: -5, top: -5 }, cursor: 'nwse-resize' },
    { id: 'n', style: { left: 'calc(50% - 5px)', top: -5 }, cursor: 'ns-resize' },
    { id: 'ne', style: { right: -5, top: -5 }, cursor: 'nesw-resize' },
    { id: 'e', style: { right: -5, top: 'calc(50% - 5px)' }, cursor: 'ew-resize' },
    { id: 'se', style: { right: -5, bottom: -5 }, cursor: 'nwse-resize' },
    { id: 's', style: { left: 'calc(50% - 5px)', bottom: -5 }, cursor: 'ns-resize' },
    { id: 'sw', style: { left: -5, bottom: -5 }, cursor: 'nesw-resize' },
    { id: 'w', style: { left: -5, top: 'calc(50% - 5px)' }, cursor: 'ew-resize' },
];

const clamp = (v: number, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);

const normalize = (a: Point, b: Point): Box => ({
    x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y),
});

const boxStyle = (b: Box): React.CSSProperties => ({
    left: `${b.x0 * 100}%`,
    top: `${b.y0 * 100}%`,
    width: `${(b.x1 - b.x0) * 100}%`,
    height: `${(b.y1 - b.y0) * 100}%`,
});

const hex = (r: number, g: number, b: number) =>
    '#' + [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('');

/**
 * El color del papel alrededor de un recuadro.
 *
 * Un escaneo casi nunca es blanco puro: el papel sale crema o gris claro, y un
 * parche #ffffff encima se ve como un agujero — que es justo lo que se quiere
 * esconder. Se mira un anillo fino por FUERA del recuadro y se toma la mediana
 * de cada canal: las letras y las líneas que cruce son minoría y no la mueven,
 * y si el recuadro está dentro de una celda sombreada, sale el sombreado.
 */
function paperColor(pixels: ImageData, box: Box): string | null {
    const { width: W, height: H, data } = pixels;
    const ring = Math.max(3, Math.round(W * 0.004));
    // Un píxel de holgura: el borde exacto del recuadro suele caer encima de
    // lo que se borra.
    const ix0 = Math.floor(box.x0 * W) - 1, ix1 = Math.ceil(box.x1 * W) + 1;
    const iy0 = Math.floor(box.y0 * H) - 1, iy1 = Math.ceil(box.y1 * H) + 1;
    const ox0 = Math.max(0, ix0 - ring), ox1 = Math.min(W, ix1 + ring);
    const oy0 = Math.max(0, iy0 - ring), oy1 = Math.min(H, iy1 + ring);

    const hr = new Uint32Array(256), hg = new Uint32Array(256), hb = new Uint32Array(256);
    let count = 0;
    const add = (x: number, y: number) => {
        const i = (y * W + x) * 4;
        hr[data[i]]++; hg[data[i + 1]]++; hb[data[i + 2]]++;
        count++;
    };

    for (let y = oy0; y < oy1; y++) {
        const inside = y >= iy0 && y < iy1;
        if (!inside) {
            for (let x = ox0; x < ox1; x++) add(x, y);
        } else {
            for (let x = ox0; x < Math.min(ix0, ox1); x++) add(x, y);
            for (let x = Math.max(ix1, ox0); x < ox1; x++) add(x, y);
        }
    }
    if (count < 8) return null;

    const median = (h: Uint32Array) => {
        let seen = 0;
        for (let v = 0; v < 256; v++) {
            seen += h[v];
            if (seen * 2 >= count) return v;
        }
        return 255;
    };
    return hex(median(hr), median(hg), median(hb));
}

function readFillMode(): FillMode {
    try {
        return localStorage.getItem(FILL_KEY) === 'white' ? 'white' : 'paper';
    } catch {
        return 'paper';
    }
}

/**
 * Borrar zonas de la página: se marca un recuadro, Supr, y queda en blanco.
 *
 * Es lo que se hacía pasando la página a imagen, borrando en Paint y volviendo
 * a montar el PDF — sin salir de la app y sin tocar el resto del documento.
 *
 * Cada Supr va al motor en el acto y crea una versión (Ctrl+Z la deshace). La
 * respuesta tarda un par de segundos, así que mientras tanto la zona se pinta
 * aquí con su relleno: si no, borrar parecería no haber hecho nada y se
 * volvería a pulsar.
 */
export const EraseTool: React.FC<EraseToolProps> = ({
    pages, pageIndex, preview, stale, pending, busy, lastOutput,
    onPageChange, onErase, onScan, onSave, onOpenOutput,
}) => {
    const [selection, setSelection] = useState<Box[]>([]);
    const [draft, setDraft] = useState<Box | null>(null);
    const [fillMode, setFillMode] = useState<FillMode>(readFillMode);
    const [zoom, setZoom] = useState(1);
    const canvasRef = useRef<HTMLDivElement>(null);
    const drag = useRef<Drag | null>(null);

    const page = pages[pageIndex];
    const image = preview?.image ?? page?.thumb ?? null;

    // ------------------------------------------------- el papel, en píxeles
    // Se guarda con su página: al cambiar de versión la anterior sigue valiendo
    // para muestrear mientras llega la nueva, pero la de otra página no.
    const pixels = useRef<{ index: number; data: ImageData } | null>(null);
    const [pixelsVersion, setPixelsVersion] = useState(0);

    useEffect(() => {
        if (pixels.current && pixels.current.index !== pageIndex) pixels.current = null;
        if (!image) return;
        let alive = true;
        const img = new Image();
        img.onload = () => {
            if (!alive) return;
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) return;
            ctx.drawImage(img, 0, 0);
            try {
                pixels.current = { index: pageIndex, data: ctx.getImageData(0, 0, canvas.width, canvas.height) };
                setPixelsVersion((v) => v + 1);
            } catch { /* sin muestreo: se rellena de blanco */ }
        };
        img.src = image;
        return () => { alive = false; };
    }, [image, pageIndex]);

    const fillFor = (box: Box) => {
        if (fillMode === 'white') return WHITE;
        const source = pixels.current;
        if (!source || source.index !== pageIndex) return WHITE;
        return paperColor(source.data, box) ?? WHITE;
    };

    // El color que llevará cada recuadro marcado, para enseñarlo antes.
    const fills = useMemo(
        () => selection.map(fillFor),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [selection, fillMode, pixelsVersion, pageIndex],
    );

    const changeFill = (mode: FillMode) => {
        setFillMode(mode);
        try { localStorage.setItem(FILL_KEY, mode); } catch { /* sólo comodidad */ }
    };

    // La selección es de una página: al cambiar, se suelta.
    useEffect(() => {
        setSelection([]);
        setDraft(null);
        drag.current = null;
    }, [pageIndex]);

    // ------------------------------------------------------------ borrar
    const erase = () => {
        if (!selection.length || !page) return;
        const rects = selection.map((box, i) => ({ ...box, fill: fills[i] ?? WHITE }));
        onErase(pageIndex, rects);
        setSelection([]);
    };
    const eraseRef = useRef(erase);
    eraseRef.current = erase;

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            const focused = document.activeElement as HTMLElement | null;
            if (focused && (focused.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT']
                .includes(focused.tagName))) return;

            if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault();
                eraseRef.current();
            } else if (event.key === 'Escape') {
                setSelection([]);
                setDraft(null);
                drag.current = null;
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    // ---------------------------------------------------------- el ratón
    const pointAt = (event: React.PointerEvent, bounds: DOMRect): Point => ({
        x: clamp((event.clientX - bounds.left) / bounds.width),
        y: clamp((event.clientY - bounds.top) / bounds.height),
    });

    /**
     * El arrastre se lo queda el lienzo aunque empiece en un recuadro o en un
     * tirador: así, salirse de ellos sin soltar sigue moviendo lo mismo.
     */
    const capture = (event: React.PointerEvent) => {
        try { canvasRef.current?.setPointerCapture(event.pointerId); } catch { /* sin captura */ }
    };

    const onCanvasDown = (event: React.PointerEvent) => {
        if (event.button !== 0 || !canvasRef.current) return;
        const bounds = canvasRef.current.getBoundingClientRect();
        const from = pointAt(event, bounds);
        drag.current = { mode: 'new', from, additive: event.shiftKey || event.ctrlKey, bounds };
        setDraft({ x0: from.x, y0: from.y, x1: from.x, y1: from.y });
        capture(event);
    };

    const startMove = (index: number) => (event: React.PointerEvent) => {
        if (event.button !== 0 || !canvasRef.current) return;
        event.stopPropagation();
        const bounds = canvasRef.current.getBoundingClientRect();
        drag.current = { mode: 'move', index, from: pointAt(event, bounds), origin: selection[index], bounds };
        capture(event);
    };

    const startResize = (index: number, handle: Handle) => (event: React.PointerEvent) => {
        if (event.button !== 0 || !canvasRef.current) return;
        event.stopPropagation();
        const bounds = canvasRef.current.getBoundingClientRect();
        drag.current = { mode: 'resize', index, handle, origin: selection[index], bounds };
        capture(event);
    };

    const onCanvasMove = (event: React.PointerEvent) => {
        const state = drag.current;
        if (!state) return;
        const p = pointAt(event, state.bounds);

        if (state.mode === 'new') {
            setDraft(normalize(state.from, p));
            return;
        }

        if (state.mode === 'move') {
            const { origin } = state;
            const w = origin.x1 - origin.x0, h = origin.y1 - origin.y0;
            // Se mueve entero: si choca con el borde, se para, no se encoge.
            const x0 = clamp(origin.x0 + p.x - state.from.x, 0, 1 - w);
            const y0 = clamp(origin.y0 + p.y - state.from.y, 0, 1 - h);
            const next = { x0, y0, x1: x0 + w, y1: y0 + h };
            setSelection((list) => list.map((b, i) => (i === state.index ? next : b)));
            return;
        }

        const { origin, handle } = state;
        const next = { ...origin };
        if (handle.includes('w')) next.x0 = p.x;
        if (handle.includes('e')) next.x1 = p.x;
        if (handle.includes('n')) next.y0 = p.y;
        if (handle.includes('s')) next.y1 = p.y;
        // Pasarse del lado contrario da la vuelta al recuadro, como en Paint.
        const fixed = normalize({ x: next.x0, y: next.y0 }, { x: next.x1, y: next.y1 });
        setSelection((list) => list.map((b, i) => (i === state.index ? fixed : b)));
    };

    const onCanvasUp = (event: React.PointerEvent) => {
        const state = drag.current;
        drag.current = null;
        try {
            if (canvasRef.current?.hasPointerCapture(event.pointerId)) {
                canvasRef.current.releasePointerCapture(event.pointerId);
            }
        } catch { /* ya liberado */ }
        if (!state) return;

        if (state.mode === 'new') {
            const box = normalize(state.from, pointAt(event, state.bounds));
            const big = (box.x1 - box.x0) * state.bounds.width >= MIN_PIXELS
                && (box.y1 - box.y0) * state.bounds.height >= MIN_PIXELS;
            setDraft(null);
            if (big) setSelection((list) => (state.additive ? [...list, box] : [box]));
            else if (!state.additive) setSelection([]);
            return;
        }

        // Un recuadro estirado hasta quedarse en nada no vale para borrar.
        setSelection((list) => list.filter((b) =>
            (b.x1 - b.x0) * state.bounds.width >= MIN_PIXELS
            && (b.y1 - b.y0) * state.bounds.height >= MIN_PIXELS));
    };

    // ------------------------------------------------------------ render
    const waiting = pending.filter((batch) => batch.page === pageIndex).flatMap((batch) => batch.rects);
    const refreshing = stale || waiting.length > 0;
    const zoomIndex = ZOOMS.indexOf(zoom);
    const last = selection[selection.length - 1];

    if (!page) {
        return (
            <div className="h-96 flex flex-col items-center justify-center text-slate-400 gap-3">
                <Loader2 className="w-10 h-10 animate-spin opacity-40" />
            </div>
        );
    }

    return (
        <div className="grid lg:grid-cols-[minmax(0,1fr)_300px] gap-6">
            {/* página */}
            <div className="min-w-0">
                <div className="flex items-center justify-center gap-2 mb-3">
                    <button
                        onClick={() => onPageChange(pageIndex - 1)}
                        disabled={pageIndex <= 0}
                        className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                        title="Página anterior"
                    >
                        <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-semibold text-slate-600 w-28 text-center">
                        Página {pageIndex + 1} de {pages.length}
                    </span>
                    <button
                        onClick={() => onPageChange(pageIndex + 1)}
                        disabled={pageIndex >= pages.length - 1}
                        className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                        title="Página siguiente"
                    >
                        <ChevronRight className="w-4 h-4" />
                    </button>

                    <div className="flex items-center gap-0.5 ml-4 pl-4 border-l border-slate-200">
                        <button
                            onClick={() => setZoom(ZOOMS[Math.max(0, zoomIndex - 1)])}
                            disabled={zoomIndex <= 0}
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                            title="Alejar"
                        >
                            <ZoomOut className="w-4 h-4" />
                        </button>
                        <button
                            onClick={() => setZoom(1)}
                            className="text-[11px] font-semibold text-slate-500 hover:bg-slate-100 rounded-lg px-2 py-1.5 w-14"
                            title="Ajustar al ancho"
                        >
                            {Math.round(zoom * 100)} %
                        </button>
                        <button
                            onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, zoomIndex + 1)])}
                            disabled={zoomIndex >= ZOOMS.length - 1}
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                            title="Acercar, para afinar el recuadro"
                        >
                            <ZoomIn className="w-4 h-4" />
                        </button>
                    </div>
                </div>

                <div className="overflow-x-auto pb-2">
                    <div
                        ref={canvasRef}
                        onPointerDown={onCanvasDown}
                        onPointerMove={onCanvasMove}
                        onPointerUp={onCanvasUp}
                        onPointerCancel={onCanvasUp}
                        className="relative mx-auto bg-white shadow-2xl shadow-slate-300/50 select-none cursor-crosshair"
                        style={{
                            width: zoom === 1 ? '100%' : `${BASE_WIDTH * zoom}px`,
                            maxWidth: zoom === 1 ? `${BASE_WIDTH}px` : 'none',
                            aspectRatio: `${page.width} / ${page.height}`,
                            touchAction: 'none',
                        }}
                    >
                        {image && (
                            <img
                                src={image}
                                alt={`Página ${pageIndex + 1}`}
                                draggable={false}
                                className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                            />
                        )}

                        {/* Lo ya mandado a borrar, con su relleno, hasta que
                            llegue la página del motor que lo trae hecho. */}
                        {waiting.map((box, i) => (
                            <div
                                key={`pending-${i}`}
                                className="absolute pointer-events-none"
                                style={{ ...boxStyle(box), background: box.fill }}
                            />
                        ))}

                        {selection.map((box, i) => (
                            <div
                                key={`sel-${i}`}
                                onPointerDown={startMove(i)}
                                className="absolute cursor-move border-2 border-dashed border-rose-500 bg-rose-500/10"
                                style={boxStyle(box)}
                            >
                                {HANDLES.map((handle) => (
                                    <span
                                        key={handle.id}
                                        onPointerDown={startResize(i, handle.id)}
                                        className="absolute w-2.5 h-2.5 bg-white border-2 border-rose-500 rounded-sm"
                                        style={{ ...handle.style, cursor: handle.cursor }}
                                    />
                                ))}
                            </div>
                        ))}

                        {draft && (
                            <div
                                className="absolute border-2 border-dashed border-rose-500 bg-rose-500/10 pointer-events-none"
                                style={boxStyle(draft)}
                            />
                        )}

                        {/* Al lado de lo marcado, que es donde se mira: el
                            botón y el recordatorio de que vale con Supr. */}
                        {last && !draft && (
                            <button
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={erase}
                                className="absolute z-10 flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold shadow-lg whitespace-nowrap"
                                style={{
                                    left: `${last.x1 * 100}%`,
                                    top: `${last.y1 * 100}%`,
                                    transform: `translate(${last.x1 > 0.8 ? '-100%' : '-30%'}, ${last.y1 > 0.94 ? 'calc(-100% - 22px)' : '8px'})`,
                                }}
                            >
                                <Eraser className="w-3.5 h-3.5" />
                                Borrar{selection.length > 1 ? ` (${selection.length})` : ''}
                                <kbd className="ml-1 px-1 rounded bg-white/20 text-[10px] font-semibold">Supr</kbd>
                            </button>
                        )}

                        {!preview && (
                            <div className="absolute inset-0 bg-white/60 flex items-center justify-center pointer-events-none">
                                <Loader2 className="w-9 h-9 text-rose-500 animate-spin" />
                            </div>
                        )}

                        {preview && refreshing && (
                            <div className="absolute top-2 right-2 flex items-center gap-1.5 px-2 py-1 rounded-full bg-white/90 border border-slate-200 shadow-sm text-[10px] font-semibold text-slate-500 pointer-events-none">
                                <Loader2 className="w-3 h-3 animate-spin" /> Aplicando...
                            </div>
                        )}
                    </div>
                </div>

                <p className="text-center text-[11px] text-slate-400 mt-3">
                    Arrastra para marcar · <strong className="text-slate-500">Supr</strong> para borrar ·
                    {' '}Mayús + arrastrar para marcar varias · Esc para soltar · Ctrl+Z deshace
                </p>
            </div>

            {/* panel */}
            <div className="space-y-5">
                <div>
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                        <Eraser className="w-3.5 h-3.5" /> Borrar zonas
                    </h3>
                    <ol className="text-xs text-slate-600 space-y-1.5">
                        <li className="flex gap-2">
                            <span className="w-4 h-4 shrink-0 rounded-full bg-rose-100 text-rose-600 text-[10px] font-bold flex items-center justify-center">1</span>
                            Arrastra sobre la página para marcar un recuadro. Puedes moverlo y estirarlo.
                        </li>
                        <li className="flex gap-2">
                            <span className="w-4 h-4 shrink-0 rounded-full bg-rose-100 text-rose-600 text-[10px] font-bold flex items-center justify-center">2</span>
                            Pulsa Supr y queda en blanco.
                        </li>
                        <li className="flex gap-2">
                            <span className="w-4 h-4 shrink-0 rounded-full bg-rose-100 text-rose-600 text-[10px] font-bold flex items-center justify-center">3</span>
                            Cuando acabes, descárgalo como escaneado.
                        </li>
                    </ol>
                </div>

                <div>
                    <p className="text-xs font-semibold text-slate-500 mb-1.5">Rellenar con</p>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
                        {([
                            { id: 'paper', label: 'Color del papel' },
                            { id: 'white', label: 'Blanco' },
                        ] as const).map((option) => (
                            <button
                                key={option.id}
                                onClick={() => changeFill(option.id)}
                                className={clsx(
                                    "px-2 py-1.5 rounded-lg text-xs font-semibold transition-colors",
                                    fillMode === option.id
                                        ? "bg-white text-slate-800 shadow-sm"
                                        : "text-slate-500 hover:text-slate-700"
                                )}
                            >
                                {option.label}
                            </button>
                        ))}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1.5">
                        {fillMode === 'paper'
                            ? 'Toma el tono que rodea la zona, para que el parche no se note en un escaneo que no es blanco puro.'
                            : 'Blanco puro, como la goma de Paint.'}
                    </p>
                </div>

                <div>
                    <button
                        onClick={erase}
                        disabled={!selection.length}
                        className={clsx(
                            "w-full flex items-center justify-center gap-2 px-5 py-3 rounded-2xl font-bold text-white transition-all",
                            selection.length
                                ? "bg-rose-600 hover:bg-rose-500 shadow-lg shadow-rose-200 hover:scale-[1.02] active:scale-95"
                                : "bg-slate-300 cursor-not-allowed"
                        )}
                    >
                        <Eraser className="w-5 h-5" />
                        {selection.length > 1 ? `Borrar ${selection.length} zonas` : 'Borrar zona'}
                        <kbd className="ml-1 px-1.5 py-0.5 rounded bg-white/20 text-[10px]">Supr</kbd>
                    </button>

                    {selection.length > 0 && (
                        <p className="mt-2 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
                            Se rellenará con
                            {[...new Set(fills)].slice(0, 4).map((color) => (
                                <span
                                    key={color}
                                    className="inline-block w-4 h-4 rounded border border-slate-300"
                                    style={{ background: color }}
                                    title={color}
                                />
                            ))}
                        </p>
                    )}

                    <p className="mt-3 flex gap-1.5 text-[11px] text-slate-400">
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-px text-emerald-500" />
                        <span>
                            Se borra de verdad: los píxeles de la imagen y el texto que haya debajo
                            desaparecen del archivo, no se tapan con un parche.
                        </span>
                    </p>
                </div>

                <div className="pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                        <ScanLine className="w-3.5 h-3.5" /> Descargar
                    </h3>
                    <p className="text-[11px] text-slate-400 mb-3">
                        Como escaneado: cada página va a JPG y vuelve a PDF. Lo que tienes abierto
                        sigue siendo editable.
                    </p>
                    <button
                        onClick={onScan}
                        disabled={busy || refreshing}
                        className={clsx(
                            "w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm transition-all",
                            busy || refreshing
                                ? "bg-slate-100 text-slate-400 cursor-not-allowed"
                                : "bg-slate-800 text-white hover:bg-slate-700"
                        )}
                    >
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ScanLine className="w-4 h-4" />}
                        Descargar como escaneado
                    </button>
                    <button
                        onClick={onSave}
                        disabled={busy || refreshing}
                        className={clsx(
                            "mt-2 w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl font-bold text-xs transition-colors",
                            busy || refreshing
                                ? "text-slate-300 cursor-not-allowed"
                                : "text-emerald-700 bg-emerald-50 hover:bg-emerald-100"
                        )}
                    >
                        <Save className="w-3.5 h-3.5" /> Guardar como PDF normal
                    </button>

                    {lastOutput && (
                        <button
                            onClick={() => onOpenOutput(lastOutput)}
                            className="mt-2 w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold text-slate-500 hover:bg-slate-100 transition-colors"
                            title={lastOutput}
                        >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span className="truncate">Ver {lastOutput.split(/[\\/]/).pop()}</span>
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};
