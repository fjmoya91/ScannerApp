import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Eraser, Undo2, X } from 'lucide-react';
import clsx from 'clsx';
import {
    InkBrush, InkPoint, INSTRUMENTS, applyPaperGrain, extractInk, ExtractedInk,
} from '../lib/ink';

interface SignaturePadProps {
    onCancel: () => void;
    onAccept: (ink: ExtractedInk) => void;
    /**
     * En el móvil el bloc ES la aplicación: no hay a dónde cancelar, el botón
     * no «usa» la firma sino que la manda al ordenador, y la hoja ocupa la
     * pantalla entera — que es toda la que hay.
     */
    modo?: 'escritorio' | 'movil';
    /**
     * Instrumento y punta ya decididos fuera. Cuando vienen dados, el bloc no
     * pinta los selectores: en el móvil se eligen ANTES, en su propia pantalla,
     * donde caben de verdad y con una muestra del trazo al lado.
     */
    instrumento?: number;
    punta?: number;
}

interface Stroke {
    points: InkPoint[];
    seed: number;
}

/**
 * La punta se mide en FRACCIÓN DEL ANCHO de la hoja, no en píxeles.
 *
 * Se firma en una hoja de mil y pico píxeles y luego eso se estampa a un cuarto
 * del ancho de un A4: con un radio en píxeles absolutos, el trazo llegaba al
 * documento como un pelo de medio píxel. En proporción, el trazo pesa lo mismo
 * sea cual sea el tamaño de la ventana en la que se haya firmado.
 *
 * Los números salen de la medida real: estampada al 28 % de un A4, la firma
 * ocupa unos 59 mm, y un bolígrafo deja entre 0,35 y 0,7 mm de tinta según la
 * punta. De ahí el radio como fracción del ancho — la mitad de esa proporción.
 */
export const NIBS = [
    { key: 'fina', label: 'Fina', factor: 0.0030 },   // ~0,35 mm
    { key: 'media', label: 'Media', factor: 0.0042 },  // ~0,50 mm
    { key: 'gruesa', label: 'Gruesa', factor: 0.0058 }, // ~0,70 mm
];

/**
 * La pantalla en blanco donde se firma.
 *
 * Los puntos se guardan EN CRUDO (tal y como llegan del puntero) y es el pincel
 * quien los suaviza, así que deshacer, cambiar de punta o redimensionar la
 * ventana repintan exactamente el mismo trazo: la semilla del grano viaja con
 * cada trazo.
 */
export const SignaturePad: React.FC<SignaturePadProps> = ({
    onCancel, onAccept, modo = 'escritorio', instrumento, punta,
}) => {
    const movil = modo === 'movil';
    const conSelectores = instrumento === undefined && punta === undefined;
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const sheetRef = useRef<HTMLDivElement>(null);
    const brushRef = useRef<InkBrush | null>(null);
    const strokesRef = useRef<Stroke[]>([]);
    const currentRef = useRef<Stroke | null>(null);
    const sizeRef = useRef({ width: 0, height: 0, scale: 2 });

    const [nib, setNib] = useState(punta ?? 1);
    const [tool, setTool] = useState(instrumento ?? 0);
    const [empty, setEmpty] = useState(true);

    // Por referencia: el repintado corre desde efectos y callbacks que no se
    // vuelven a crear, y tienen que leer siempre la elección de ahora.
    const nibRef = useRef(nib);
    nibRef.current = nib;
    const toolRef = useRef(tool);
    toolRef.current = tool;

    const instrument = INSTRUMENTS[tool];
    const nibRadius = useCallback(
        () => Math.min(9, Math.max(0.8, sizeRef.current.width * NIBS[nibRef.current].factor)),
        [],
    );

    /** Hoja opaca: `darken` necesita un fondo blanco de verdad debajo. */
    const clearSheet = useCallback(() => {
        const canvas = canvasRef.current;
        if (!canvas) return null;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return null;
        const { width, height, scale } = sizeRef.current;
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.globalCompositeOperation = 'darken';
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        return ctx;
    }, []);

    const redraw = useCallback(() => {
        const ctx = clearSheet();
        if (!ctx) return;
        const { scale } = sizeRef.current;
        // El grano se deja para el final: tramo a tramo, repintar una firma
        // larga costaba 300 ms y el tirón se notaba al deshacer.
        const tool = INSTRUMENTS[toolRef.current];
        for (const stroke of strokesRef.current) {
            const brush = new InkBrush(ctx, {
                instrument: tool, radius: nibRadius(), seed: stroke.seed, scale, grain: false,
            });
            stroke.points.forEach((point, i) => (i === 0 ? brush.down(point) : brush.move(point)));
            brush.up();
        }
        if (strokesRef.current.length) applyPaperGrain(ctx, tool);
    }, [clearSheet, nibRadius]);

    /**
     * El lienzo se estira con CSS y de aquí sale sólo su resolución interna,
     * medida SOBRE ÉL MISMO: si se midiera la hoja y las dos cifras no
     * coincidieran, el trazo saldría desplazado del cursor.
     *
     * Va con `ResizeObserver` y no con el evento `resize` de la ventana porque
     * la primera medida buena puede llegar después del primer render (una caja
     * todavía sin maquetar mide 0, y ahí el lienzo se quedaba en el mínimo y no
     * cubría la hoja). Cada cambio de tamaño repinta desde los trazos
     * guardados, así que la firma no se pierde.
     */
    useLayoutEffect(() => {
        const sheet = sheetRef.current;
        if (!sheet) return;

        const apply = () => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const box = canvas.getBoundingClientRect();
            const width = Math.round(box.width);
            const height = Math.round(box.height);
            if (width < 2 || height < 2) return;   // todavía sin maquetar
            // x2 sobre la densidad de la pantalla: la firma acaba estampada en
            // un PDF y a tamaño real se le verían los bordes.
            const scale = Math.min(3, (window.devicePixelRatio || 1) * 2);
            const backingWidth = Math.round(width * scale);
            const backingHeight = Math.round(height * scale);
            if (canvas.width === backingWidth && canvas.height === backingHeight) return;
            canvas.width = backingWidth;
            canvas.height = backingHeight;
            sizeRef.current = { width, height, scale };
            redraw();
        };

        apply();
        const observer = new ResizeObserver(apply);
        observer.observe(sheet);
        return () => observer.disconnect();
    }, [redraw]);

    // Cambiar de punta o de instrumento reescribe la misma firma con lo nuevo.
    useEffect(() => { redraw(); }, [nib, tool, redraw]);

    // ---------------------------------------------------------------- trazo
    const toPoint = (event: PointerEvent | React.PointerEvent): InkPoint => {
        const rect = canvasRef.current!.getBoundingClientRect();
        return {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
            pressure: event.pointerType === 'pen' ? event.pressure : null,
            t: event.timeStamp,
        };
    };

    const start = (event: React.PointerEvent<HTMLCanvasElement>) => {
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        const canvas = canvasRef.current!;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        // Sale del lienzo sin levantar el dedo: el trazo tiene que seguir siendo
        // suyo hasta que se suelte, o se corta a mitad de rasgo.
        try { canvas.setPointerCapture(event.pointerId); } catch { /* sin captura */ }

        const point = toPoint(event);
        const stroke: Stroke = { points: [point], seed: (Math.random() * 0xffffffff) >>> 0 };
        currentRef.current = stroke;

        const brush = new InkBrush(ctx, {
            instrument: INSTRUMENTS[toolRef.current],
            radius: nibRadius(), seed: stroke.seed, scale: sizeRef.current.scale,
        });
        brush.down(point);
        brushRef.current = brush;
        setEmpty(false);
    };

    const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
        const brush = brushRef.current;
        const stroke = currentRef.current;
        if (!brush || !stroke) return;

        // Un ratón de 120 Hz o un lápiz entregan varias muestras por frame: sin
        // esto se pierden y las curvas rápidas salen aristadas.
        const native = event.nativeEvent as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] };
        const batch = native.getCoalescedEvents?.() ?? [];
        const events = batch.length ? batch : [native];

        for (const raw of events) {
            const point = toPoint(raw);
            stroke.points.push(point);
            brush.move(point);
        }
    };

    /**
     * Cierra el trazo en curso. Se llama desde el lienzo y también desde la
     * ventana: si la captura del puntero no se pudo tomar y se suelta el botón
     * fuera, el `pointerup` del lienzo no llega nunca y el trazo se quedaba sin
     * guardar — desaparecía en el siguiente repintado.
     */
    const finishStroke = useCallback(() => {
        const brush = brushRef.current;
        const stroke = currentRef.current;
        if (!brush || !stroke) return;
        brush.up();
        brushRef.current = null;
        currentRef.current = null;
        if (stroke.points.length) strokesRef.current.push(stroke);
    }, []);

    useEffect(() => {
        const cerrar = () => finishStroke();
        window.addEventListener('pointerup', cerrar);
        window.addEventListener('pointercancel', cerrar);
        return () => {
            window.removeEventListener('pointerup', cerrar);
            window.removeEventListener('pointercancel', cerrar);
        };
    }, [finishStroke]);

    const end = (event: React.PointerEvent<HTMLCanvasElement>) => {
        try {
            if (canvasRef.current?.hasPointerCapture(event.pointerId)) {
                canvasRef.current.releasePointerCapture(event.pointerId);
            }
        } catch { /* ya liberado */ }
        finishStroke();
    };

    // -------------------------------------------------------------- acciones
    const undo = useCallback(() => {
        strokesRef.current.pop();
        setEmpty(strokesRef.current.length === 0);
        redraw();
    }, [redraw]);

    const clear = useCallback(() => {
        strokesRef.current = [];
        setEmpty(true);
        redraw();
    }, [redraw]);

    const accept = () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ink = extractInk(canvas, INSTRUMENTS[toolRef.current],
            Math.round(sizeRef.current.scale * 8));
        if (ink) onAccept(ink);
    };

    useEffect(() => {
        const keys = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onCancel();
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
                event.preventDefault();
                undo();
            }
        };
        window.addEventListener('keydown', keys);
        return () => window.removeEventListener('keydown', keys);
    }, [onCancel, undo]);

    // --------------------------------------------------------------- render

    // La hoja es la MISMA en las dos disposiciones; sólo cambia lo que la rodea.
    const hoja = (
        <div
            ref={sheetRef}
            className={clsx(
                // `relative` y `absolute` no pueden convivir aquí: son la misma
                // propiedad y en la hoja de Tailwind gana `.relative` por orden
                // de declaración, no por el orden en que se escriban. La hoja se
                // quedaba en altura CERO y no había dónde firmar.
                "bg-white overflow-hidden",
                movil ? "absolute inset-0" : "relative flex-1 rounded-3xl border-2 border-dashed border-slate-200",
            )}
        >
            <canvas
                ref={canvasRef}
                onPointerDown={start}
                onPointerMove={move}
                onPointerUp={end}
                onPointerCancel={end}
                className="absolute inset-0 w-full h-full cursor-crosshair"
                style={{ touchAction: 'none' }}
            />
            {/* El aviso va ENCIMA del lienzo, que es blanco opaco: debajo
                no se vería. Desaparece con el primer trazo. */}
            {empty && (
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <p className="text-slate-300 text-2xl font-light tracking-wide">Firma aquí</p>
                </div>
            )}
        </div>
    );

    /**
     * En el móvil la hoja ES la pantalla. Los controles flotan en las esquinas
     * —donde nadie firma— en vez de comerse una franja: en horizontal sólo hay
     * unos 390 px de alto y una barra de 60 se lleva el 15 % del sitio para
     * firmar. Van sobre el lienzo, así que tocarlos no pinta.
     */
    if (movil) {
        return (
            <div className="fixed inset-0 z-50 bg-white">
                {hoja}

                <div className="absolute left-3 bottom-3 flex gap-2"
                    style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
                    <button
                        onClick={undo}
                        disabled={empty}
                        aria-label="Deshacer"
                        className="w-12 h-12 rounded-full bg-white/90 backdrop-blur border border-slate-200 shadow-lg flex items-center justify-center text-slate-600 disabled:opacity-30"
                    >
                        <Undo2 className="w-5 h-5" />
                    </button>
                    <button
                        onClick={clear}
                        disabled={empty}
                        aria-label="Borrar"
                        className="w-12 h-12 rounded-full bg-white/90 backdrop-blur border border-slate-200 shadow-lg flex items-center justify-center text-slate-600 disabled:opacity-30"
                    >
                        <Eraser className="w-5 h-5" />
                    </button>
                </div>

                <button
                    onClick={accept}
                    disabled={empty}
                    className={clsx(
                        "absolute right-3 bottom-3 flex items-center gap-2 px-6 py-3.5 rounded-full font-bold text-white shadow-xl transition-all",
                        empty ? "bg-slate-300" : "bg-indigo-600 active:scale-95",
                    )}
                    style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
                >
                    <Check className="w-5 h-5" /> Enviar firma
                </button>
            </div>
        );
    }

    return (
        <div className="fixed inset-0 z-50 bg-white flex flex-col">
            <header className="px-6 py-4 flex items-center gap-3 flex-wrap border-b border-slate-100 shrink-0">
                <div className="min-w-0">
                    <h2 className="font-bold text-slate-800">Firma a mano</h2>
                    <p className="text-[11px] text-slate-400">
                        Traza tu firma con el ratón, el dedo o el lápiz. Sale en {instrument.tinta}.
                    </p>
                </div>
                <div className="flex-1" />

                {/* Con qué se escribe va primero: es la decisión grande, y el
                    grosor se lee después como un matiz suyo. */}
                {conSelectores && <div className="flex items-center gap-1 bg-slate-100 rounded-full p-1">
                    {INSTRUMENTS.map((option, index) => (
                        <button
                            key={option.key}
                            onClick={() => setTool(index)}
                            className={clsx(
                                "px-3 py-1.5 rounded-full text-[11px] font-bold transition-colors",
                                tool === index ? "bg-white text-indigo-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                            )}
                        >
                            {option.label}
                        </button>
                    ))}
                </div>}

                {conSelectores && <div className="flex items-center gap-1 bg-slate-100 rounded-full p-1">
                    {NIBS.map((option, index) => (
                        <button
                            key={option.key}
                            onClick={() => setNib(index)}
                            className={clsx(
                                "px-3 py-1.5 rounded-full text-[11px] font-bold transition-colors",
                                nib === index ? "bg-white text-indigo-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                            )}
                        >
                            {option.label}
                        </button>
                    ))}
                </div>}

                <button
                    onClick={onCancel}
                    className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                    title="Cerrar (Esc)"
                >
                    <X className="w-5 h-5" />
                </button>
            </header>

            <div className="flex-1 min-h-0 p-6 flex">{hoja}</div>

            <footer className="px-6 py-4 flex items-center gap-2 border-t border-slate-100 shrink-0">
                <button
                    onClick={undo}
                    disabled={empty}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent"
                >
                    <Undo2 className="w-4 h-4" /> Deshacer
                </button>
                <button
                    onClick={clear}
                    disabled={empty}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent"
                >
                    <Eraser className="w-4 h-4" /> Borrar
                </button>
                <div className="flex-1" />
                <button
                    onClick={onCancel}
                    className="px-4 py-2.5 rounded-2xl text-xs font-bold text-slate-500 hover:bg-slate-100"
                >
                    Cancelar
                </button>
                <button
                    onClick={accept}
                    disabled={empty}
                    className={clsx(
                        "flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl font-bold text-white text-sm transition-all",
                        empty
                            ? "bg-slate-300 cursor-not-allowed"
                            : "bg-indigo-600 hover:bg-indigo-500 shadow-lg shadow-indigo-200 hover:scale-105 active:scale-95"
                    )}
                >
                    <Check className="w-4 h-4" /> Usar esta firma
                </button>
            </footer>
        </div>
    );
};
