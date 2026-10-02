/**
 * Las fuentes reales del equipo, dentro del editor.
 *
 * Chromium sólo dibuja con una fuente instalada si acierta con su nombre de
 * familia, y falla justo donde más duele: las caras sueltas (Arial Narrow,
 * Segoe UI Semibold), las que viven en LOCALAPPDATA y las colecciones .ttc.
 * El motor ya sabe qué FICHERO usará para escribir cada texto en el PDF, así
 * que aquí se declara un @font-face por cara apuntando a ese mismo fichero:
 * lo que se ve mientras se escribe es lo que acaba impreso.
 */

import { FontFamily } from '../types';

type Slot = 'r' | 'b' | 'ri' | 'bi';

const SLOTS: Record<Slot, { weight: number; style: string }> = {
    r: { weight: 400, style: 'normal' },
    b: { weight: 700, style: 'normal' },
    ri: { weight: 400, style: 'italic' },
    bi: { weight: 700, style: 'italic' },
};

/** `sfont://` lo sirve el proceso principal desde la carpeta de fuentes. */
function fontUrl(path: string) {
    const bytes = new TextEncoder().encode(path);
    let binary = '';
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    const base64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `sfont://f/${base64}`;
}

let sheet: HTMLStyleElement | null = null;
const declared = new Set<string>();

/**
 * Declara todas las familias que el motor ha encontrado. Un @font-face no
 * descarga nada hasta que alguien lo usa, así que declararlas todas de golpe
 * sale gratis y evita tener que adivinar cuáles hará falta.
 */
export function declareFonts(families: FontFamily[]) {
    if (!families.length) return;

    if (!sheet) {
        sheet = document.createElement('style');
        sheet.dataset.role = 'system-fonts';
        document.head.appendChild(sheet);
    }

    const rules: string[] = [];
    for (const family of families) {
        const faces = family.faces ?? {};
        for (const slot of Object.keys(SLOTS) as Slot[]) {
            const file = faces[slot];
            const id = `${family.name}|${slot}`;
            if (!file || declared.has(id)) continue;
            declared.add(id);
            const { weight, style } = SLOTS[slot];
            const name = family.name.replace(/"/g, '');
            // El fichero primero; `local()` sólo entra si el navegador no supo
            // leerlo (pasa con alguna colección .ttc), y así nunca se cae del
            // todo a una fuente que no es.
            rules.push(
                `@font-face{font-family:"${name}";`
                + `font-weight:${weight};font-style:${style};font-display:swap;`
                + `src:url("${fontUrl(file)}"),local("${name}")}`);
        }
    }
    if (rules.length) sheet.appendChild(document.createTextNode(rules.join('\n')));
}

/**
 * Las fuentes que vienen DENTRO del PDF, que el motor usará para reescribir.
 *
 * No hay nada que instalar ni ruta que servir: el propio documento las trae, y
 * el motor las manda ya empaquetadas en la respuesta del análisis.
 */
export function declareEmbedded(faces: { family: string; url: string }[]) {
    if (!faces.length) return;

    if (!sheet) {
        sheet = document.createElement('style');
        sheet.dataset.role = 'system-fonts';
        document.head.appendChild(sheet);
    }

    const rules: string[] = [];
    for (const face of faces) {
        const name = face.family.replace(/"/g, '');
        const id = `embedded|${name}`;
        if (declared.has(id)) continue;
        declared.add(id);
        rules.push(`@font-face{font-family:"${name}";font-display:swap;`
            + `src:url("${face.url}")}`);
    }
    if (rules.length) sheet.appendChild(document.createTextNode(rules.join('\n')));
}

/** Que la fuente esté lista ANTES de dibujar encima del PDF, no después. */
export function preloadFonts(specs: { family: string; bold?: boolean; italic?: boolean }[]) {
    if (!document.fonts) return;
    const seen = new Set<string>();
    for (const spec of specs) {
        const shorthand = `${spec.italic ? 'italic ' : ''}${spec.bold ? '700' : '400'} `
            + `16px "${spec.family.replace(/"/g, '')}"`;
        if (seen.has(shorthand)) continue;
        seen.add(shorthand);
        document.fonts.load(shorthand).catch(() => { /* la sustituta servirá */ });
    }
}

// ---------------------------------------------------------------------------
// Métricas
//
// Para que el texto que se escribe caiga sobre la MISMA línea base que tenía en
// el PDF hay que saber cuánto ocupa la fuente por encima de esa línea. El
// navegador lo sabe: se le pregunta una vez por fuente y se guarda.

const metrics = new Map<string, { ascent: number; descent: number }>();

/** Alto por encima y por debajo de la línea base, por cada punto de tamaño. */
function metricsOf(shorthand: string) {
    const cached = metrics.get(shorthand);
    if (cached) return cached;

    let found = { ascent: 0.8, descent: 0.2 };
    try {
        const ctx = document.createElement('canvas').getContext('2d');
        if (ctx) {
            ctx.font = shorthand.replace(/\b\d+(\.\d+)?px\b/, '100px');
            const box = ctx.measureText('Hxg');
            const ascent = box.fontBoundingBoxAscent ?? box.actualBoundingBoxAscent;
            const descent = box.fontBoundingBoxDescent ?? box.actualBoundingBoxDescent;
            if (ascent) found = { ascent: ascent / 100, descent: (descent || 20) / 100 };
        }
    } catch {
        /* nos quedamos con la estimación */
    }
    metrics.set(shorthand, found);
    return found;
}

/**
 * A qué distancia del borde superior de la caja cae la primera línea base,
 * con este tipo, este tamaño y este interlineado.
 */
export function baselineOffset(shorthand: string, fontSizePx: number, lineHeightPx: number) {
    const { ascent, descent } = metricsOf(shorthand);
    // Chromium reparte mitad arriba y mitad abajo lo que sobra del interlineado
    // respecto al alto natural de la fuente.
    const halfLeading = (lineHeightPx - (ascent + descent) * fontSizePx) / 2;
    return halfLeading + ascent * fontSizePx;
}
