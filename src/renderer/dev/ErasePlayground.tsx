import React, { useEffect, useRef, useState } from 'react';
import { EraseTool } from '../components/EraseTool';
import { DocPage, EraseBatch, EraseBox, PagePreview } from '../types';

/**
 * Banco de pruebas de «Borrar», sólo en desarrollo (`?erase` en la URL).
 *
 * Una página que parece escaneada —papel crema con grano, no blanco— para
 * poder juzgar el relleno «color del papel», y un motor de mentira que tarda
 * como el de verdad: así se ve la zona pintada a la espera y el relevo por la
 * página ya borrada. Se prueba con `npx vite --mode browser`.
 */

const W = 1240, H = 1754;

const FAKE_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 595 842">
  <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="1.6" numOctaves="2" seed="4"/>
    <feColorMatrix values="0 0 0 0 0.93  0 0 0 0 0.91  0 0 0 0 0.86  0 0 0 -2.2 1.1"/></filter>
  <rect width="595" height="842" fill="#f3f0e8"/>
  <rect width="595" height="842" filter="url(#grain)" opacity="0.5"/>
  <g font-family="Arial" font-size="9" fill="#222">
    <rect x="60" y="60" width="475" height="118" fill="none" stroke="#333"/>
    <line x1="60" y1="108" x2="535" y2="108" stroke="#333"/>
    <line x1="60" y1="131" x2="535" y2="131" stroke="#333"/>
    <line x1="60" y1="154" x2="535" y2="154" stroke="#333"/>
    <line x1="150" y1="60" x2="150" y2="178" stroke="#333"/>
    <line x1="385" y1="60" x2="385" y2="108" stroke="#333"/>
    <line x1="430" y1="60" x2="430" y2="108" stroke="#333"/>
    <text x="66" y="76">Beneficiario del</text><text x="66" y="87">ahorro (Nombre /</text><text x="66" y="98">Razón social)</text>
    <text x="156" y="82">SOLUCIONES SOSTENIBLES PARA</text><text x="156" y="94">EFICIENCIA ENERGÉTICA, SL</text>
    <text x="392" y="88">NIF/NIE</text><text x="438" y="88">B19350222</text>
    <text x="66" y="123">Domicilio</text><text x="156" y="123">C/ DON SERGIO, 12 - 1ºE, 13700 TOMELLOSO (CIUDAD REAL)</text>
    <text x="66" y="146">Teléfono</text><text x="156" y="146">695 615 330</text>
    <text x="66" y="169">Correo electrónico</text><text x="156" y="169">info@brokergy.es</text>
    <text x="80" y="215" font-size="10">3. Identificación del representante del propietario inicial del ahorro</text>
    <rect x="60" y="240" width="475" height="40" fill="#d9d6ce" stroke="#333"/>
    <text x="66" y="264">Celda sombreada: el relleno «color del papel» debe salir gris aquí</text>
    <text x="80" y="320" font-size="10">Ostentando poderes suficientes según:</text>
    <text x="80" y="345" font-size="10">☑ Otro documento: 25RES060_77 - ANEXO CESION AHORRO</text>
  </g>
</svg>`;

const PAGES: DocPage[] = [
    { index: 0, width: 595, height: 842, rotation: 0, thumb: null },
    { index: 1, width: 595, height: 842, rotation: 0, thumb: null },
];

if (!window.api) {
    (window as any).api = {
        doc: (spec: any) => console.log('[simulado] doc', spec),
        showInFolder: async () => true,
    };
}

/** La página como la manda el motor: un JPEG ya rasterizado. */
function rasterize(svg: string): Promise<HTMLCanvasElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = W;
            canvas.height = H;
            canvas.getContext('2d')!.drawImage(img, 0, 0, W, H);
            resolve(canvas);
        };
        img.onerror = reject;
        img.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
    });
}

const ErasePlayground: React.FC = () => {
    const [pageIndex, setPageIndex] = useState(0);
    const [version, setVersion] = useState(1);
    const [preview, setPreview] = useState<PagePreview | null>(null);
    const [pending, setPending] = useState<EraseBatch[]>([]);
    const [log, setLog] = useState<string[]>([]);
    const canvases = useRef<HTMLCanvasElement[]>([]);
    const seq = useRef(0);
    const queue = useRef(Promise.resolve());

    useEffect(() => {
        Promise.all([rasterize(FAKE_SVG), rasterize(FAKE_SVG)]).then((list) => {
            canvases.current = list;
            setPreview({ index: 0, path: 'v1', width: 595, height: 842, image: list[0].toDataURL('image/jpeg', 0.72) });
        });
    }, []);

    useEffect(() => {
        const canvas = canvases.current[pageIndex];
        if (canvas) {
            setPreview({ index: pageIndex, path: `v${version}`, width: 595, height: 842, image: canvas.toDataURL('image/jpeg', 0.72) });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pageIndex]);

    const onErase = (page: number, rects: EraseBox[]) => {
        seq.current += 1;
        setPending((list) => [...list, { id: seq.current, page, rects }]);
        setLog((l) => [...l, `borrar p${page + 1}: ${rects.map((r) => `${r.fill} [${[r.x0, r.y0, r.x1, r.y1].map((v) => v.toFixed(3)).join(', ')}]`).join(' · ')}`]);

        // Como la cola del proceso principal: de una en una y en orden.
        queue.current = queue.current.then(() => new Promise<void>((done) => {
            setTimeout(() => {
                const canvas = canvases.current[page];
                const ctx = canvas.getContext('2d')!;
                rects.forEach((r) => {
                    ctx.fillStyle = r.fill;
                    ctx.fillRect(r.x0 * W, r.y0 * H, (r.x1 - r.x0) * W, (r.y1 - r.y0) * H);
                });
                setVersion((v) => {
                    const next = v + 1;
                    setPreview({ index: page, path: `v${next}`, width: 595, height: 842, image: canvas.toDataURL('image/jpeg', 0.72) });
                    return next;
                });
                setPending((list) => list.slice(1));
                done();
            }, 1400);
        }));
    };

    const shown = preview && preview.index === pageIndex ? preview : null;

    return (
        <div className="min-h-screen bg-slate-50 p-6">
            <h1 className="text-xl font-bold text-slate-800 mb-1">Borrar — banco de pruebas</h1>
            <p className="text-xs text-slate-500 mb-4">Sólo en desarrollo. El motor está simulado (tarda 1,4 s por borrado).</p>
            <EraseTool
                pages={PAGES}
                pageIndex={pageIndex}
                preview={shown}
                stale={false}
                pending={pending}
                busy={false}
                lastOutput={null}
                onPageChange={setPageIndex}
                onErase={onErase}
                onScan={() => setLog((l) => [...l, 'descargar escaneado'])}
                onSave={() => setLog((l) => [...l, 'guardar PDF'])}
                onOpenOutput={() => { }}
            />
            <pre id="erase-log" className="mt-6 text-[10px] text-slate-500 whitespace-pre-wrap">{log.join('\n')}</pre>
        </div>
    );
};

export default ErasePlayground;
