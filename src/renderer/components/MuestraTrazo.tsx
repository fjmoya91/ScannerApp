import React, { useEffect, useRef } from 'react';
import { InkBrush, INSTRUMENTS, applyPaperGrain } from '../lib/ink';

interface MuestraTrazoProps {
    instrumento: number;
    /** Fracción del ancho, igual que en el bloc: fina/media/gruesa. */
    factor: number;
    ancho?: number;
    alto?: number;
}

/**
 * Un trazo de muestra, pintado con el motor de verdad.
 *
 * Existe porque en el móvil el instrumento se elige ANTES de firmar y luego ya
 * no hay selectores: sin ver el trazo, «Pluma / Fina» son dos palabras y la
 * elección es a ciegas. Aquí se ve la diferencia real — el grueso-fino de la
 * pluma, el picado del bolígrafo, el cuerpo del rotulador.
 *
 * El trazo es SIEMPRE el mismo (recorrido y tiempos fijos, sin azar en la
 * trayectoria) para que comparar dos instrumentos compare el instrumento y no
 * dos garabatos distintos.
 */
export const MuestraTrazo: React.FC<MuestraTrazoProps> = ({
    instrumento, factor, ancho = 260, alto = 64,
}) => {
    const ref = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = ref.current;
        if (!canvas) return;
        const escala = Math.min(3, (window.devicePixelRatio || 1) * 2);
        canvas.width = Math.round(ancho * escala);
        canvas.height = Math.round(alto * escala);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        ctx.setTransform(escala, 0, 0, escala, 0, 0);
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, ancho, alto);
        ctx.globalCompositeOperation = 'darken';

        const tool = INSTRUMENTS[instrumento];
        const brush = new InkBrush(ctx, {
            instrument: tool,
            radius: Math.min(9, Math.max(0.8, ancho * factor)),
            seed: 7,
            scale: escala,
            grain: false,
        });

        // Una rúbrica corta con subidas, bajadas y un lazo: la pluma sólo
        // enseña su grueso-fino si el trazo cambia de dirección.
        const N = 240;
        for (let i = 0; i <= N; i++) {
            const s = i / N;
            const x = ancho * (0.08 + 0.84 * s);
            const y = alto * (0.55 - 0.3 * Math.sin(s * Math.PI * 2.2) * Math.exp(-0.6 * s)
                - 0.12 * Math.sin(s * Math.PI * 6));
            // Tiempos crecientes: acaba más rápido, como una firma de verdad.
            const punto = { x, y, pressure: null, t: i * (9 - 4 * s) };
            i === 0 ? brush.down(punto) : brush.move(punto);
        }
        brush.up();
        applyPaperGrain(ctx, tool);
    }, [instrumento, factor, ancho, alto]);

    return (
        <canvas
            ref={ref}
            style={{ width: ancho, height: alto }}
            className="rounded-lg"
        />
    );
};
