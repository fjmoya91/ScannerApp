import React, { useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';

export interface Placement {
    /** Centro de la firma, en fracción de la página (0-1). */
    x: number;
    y: number;
    /** Ancho, en fracción del ancho de la página. */
    width: number;
    /** Grados en el sentido de las agujas del reloj. */
    rotation: number;
}

interface SignaturePlacementProps {
    src: string;
    /** Ancho / alto de la imagen de la firma. */
    aspect: number;
    /** La página sobre la que se coloca, para pasar de píxeles a fracción. */
    page: React.RefObject<HTMLElement>;
    value: Placement;
    onChange: (next: Placement) => void;
    /** Filtro CSS de tinta, cuando la firma es una foto que hay que colorear. */
    filter?: string;
    broken: boolean;
    onBroken: () => void;
}

type Mode = 'move' | 'size' | 'turn';

const MIN_WIDTH = 0.05;
const MAX_WIDTH = 0.9;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/**
 * La firma colocada sobre la página, con sus tiradores.
 *
 * Se mueve, se estira y se gira SOBRE ELLA MISMA en vez de con controles en el
 * panel de al lado: colocar una firma es una decisión visual —que caiga encima
 * de la línea del «Fdo.» y no la tape— y con dos deslizadores hay que mirar a
 * un sitio y juzgar en otro, arrastrando a ciegas hasta que cuadra.
 *
 * Los tiradores giran con la firma, que es lo que se espera: el de la esquina
 * sigue siendo la esquina aunque el papel esté torcido.
 */
export const SignaturePlacement: React.FC<SignaturePlacementProps> = ({
    src, aspect, page, value, onChange, filter, broken, onBroken,
}) => {
    const [mode, setMode] = useState<Mode | null>(null);
    const drag = useRef<{
        mode: Mode;
        origin: Placement;
        from: { x: number; y: number };
        center: { x: number; y: number };
        distance: number;
        angle: number;
        box: DOMRect;
    } | null>(null);

    const begin = (mode: Mode) => (event: React.PointerEvent) => {
        const bounds = page.current?.getBoundingClientRect();
        if (!bounds) return;
        // Un tirador no es un clic en la página: si se propaga, la firma salta
        // al punto donde se empezó a arrastrar.
        event.stopPropagation();
        event.preventDefault();

        const center = {
            x: bounds.left + value.x * bounds.width,
            y: bounds.top + value.y * bounds.height,
        };
        drag.current = {
            mode,
            origin: { ...value },
            from: { x: event.clientX, y: event.clientY },
            center,
            distance: Math.max(1, Math.hypot(event.clientX - center.x, event.clientY - center.y)),
            angle: Math.atan2(event.clientY - center.y, event.clientX - center.x),
            box: bounds,
        };
        setMode(mode);
        // Sale del tirador sin soltar el botón: el arrastre tiene que seguir
        // siendo suyo. Si el navegador no da la captura, se arrastra igual.
        try { (event.currentTarget as Element).setPointerCapture(event.pointerId); } catch { /* sin captura */ }
    };

    const move = (event: React.PointerEvent) => {
        const state = drag.current;
        if (!state) return;
        event.stopPropagation();
        const { origin, box } = state;

        if (state.mode === 'move') {
            onChange({
                ...origin,
                x: clamp(origin.x + (event.clientX - state.from.x) / box.width, 0, 1),
                y: clamp(origin.y + (event.clientY - state.from.y) / box.height, 0, 1),
            });
            return;
        }

        if (state.mode === 'size') {
            // Por distancia al centro, no por el eje: así el tirador funciona
            // igual con la firma girada.
            const distance = Math.hypot(event.clientX - state.center.x, event.clientY - state.center.y);
            onChange({
                ...origin,
                width: clamp(origin.width * (distance / state.distance), MIN_WIDTH, MAX_WIDTH),
            });
            return;
        }

        const angle = Math.atan2(event.clientY - state.center.y, event.clientX - state.center.x);
        let rotation = origin.rotation + (angle - state.angle) * 180 / Math.PI;
        rotation = ((rotation + 180) % 360 + 360) % 360 - 180;
        // Casi todas las firmas van rectas: se imanta a la horizontal para que
        // no quede a un grado y medio sin querer.
        if (Math.abs(rotation) < 4) rotation = 0;
        onChange({ ...origin, rotation: Math.round(rotation) });
    };

    const end = (event: React.PointerEvent) => {
        if (!drag.current) return;
        drag.current = null;
        setMode(null);
        try {
            const target = event.currentTarget as Element;
            if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
        } catch { /* ya liberado */ }
    };

    const handle = "absolute w-3 h-3 rounded-sm bg-white border-2 border-indigo-500 shadow-sm";

    return (
        <div
            onPointerDown={begin('move')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onClick={(e) => e.stopPropagation()}
            className="absolute cursor-move group"
            style={{
                left: `${value.x * 100}%`,
                top: `${value.y * 100}%`,
                width: `${value.width * 100}%`,
                aspectRatio: `${aspect}`,
                transform: `translate(-50%, -50%) rotate(${value.rotation}deg)`,
                touchAction: 'none',
            }}
        >
            {broken ? (
                // Hay entornos que se niegan a cargar ficheros locales en la
                // página; la colocación tiene que verse igual.
                <div className="absolute inset-0 border-2 border-dashed border-indigo-500 bg-indigo-100/40 flex items-center justify-center text-[10px] font-bold text-indigo-600">
                    FIRMA
                </div>
            ) : (
                <img
                    src={src}
                    alt="Firma"
                    draggable={false}
                    onError={onBroken}
                    className="absolute inset-0 w-full h-full pointer-events-none mix-blend-multiply"
                    style={{ filter }}
                />
            )}

            {/* Marco y tiradores: discretos hasta que se pasa por encima, para
                no tapar la firma mientras se decide dónde va. */}
            <div className="absolute -inset-1 border border-dashed border-indigo-400/70 rounded-sm opacity-60 group-hover:opacity-100 transition-opacity" />

            <div className="opacity-0 group-hover:opacity-100 transition-opacity">
                <div
                    onPointerDown={begin('size')}
                    onPointerMove={move}
                    onPointerUp={end}
                    onPointerCancel={end}
                    className={`${handle} -left-2 -top-2 cursor-nwse-resize`}
                />
                <div
                    onPointerDown={begin('size')}
                    onPointerMove={move}
                    onPointerUp={end}
                    onPointerCancel={end}
                    className={`${handle} -right-2 -top-2 cursor-nesw-resize`}
                />
                <div
                    onPointerDown={begin('size')}
                    onPointerMove={move}
                    onPointerUp={end}
                    onPointerCancel={end}
                    className={`${handle} -left-2 -bottom-2 cursor-nesw-resize`}
                />
                <div
                    onPointerDown={begin('size')}
                    onPointerMove={move}
                    onPointerUp={end}
                    onPointerCancel={end}
                    className={`${handle} -right-2 -bottom-2 cursor-nwse-resize`}
                />

                {/* Girar: colgado por encima, con su varilla, como en cualquier
                    editor — es donde la mano lo busca. */}
                <div className="absolute left-1/2 -top-9 w-px h-7 bg-indigo-400/70 -translate-x-1/2" />
                <div
                    onPointerDown={begin('turn')}
                    onPointerMove={move}
                    onPointerUp={end}
                    onPointerCancel={end}
                    className="absolute left-1/2 -top-12 -translate-x-1/2 w-6 h-6 rounded-full bg-white border-2 border-indigo-500 shadow flex items-center justify-center cursor-grab active:cursor-grabbing"
                >
                    <RotateCw className="w-3 h-3 text-indigo-600" />
                </div>
            </div>

            {/* El dato, mientras se manipula, y sin girar con la firma: puesto
                del revés no se lee. */}
            {mode && mode !== 'move' && (
                <div
                    className="absolute left-1/2 -bottom-9 px-2 py-1 rounded-lg bg-slate-800 text-white text-[11px] font-bold whitespace-nowrap pointer-events-none"
                    style={{ transform: `translateX(-50%) rotate(${-value.rotation}deg)` }}
                >
                    {mode === 'size'
                        ? `${Math.round(value.width * 100)} % del ancho`
                        : `${value.rotation}°`}
                </div>
            )}
        </div>
    );
};
