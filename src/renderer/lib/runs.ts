/**
 * Los tramos de formato de un párrafo.
 *
 * Un párrafo no tiene UN tipo de letra: tiene tramos, y cada uno el suyo. Todo
 * lo que hay aquí trabaja sobre esa lista — partirla por donde empieza y acaba
 * lo que el usuario ha seleccionado, cambiarle el formato a ese trozo y volver
 * a juntar lo que quede igual — para que corregir una cifra no se lleve por
 * delante la negrita de al lado.
 */

import { EditorItem, TextRun } from '../types';

const STYLE = ['font', 'size', 'color', 'bold', 'italic', 'rise'] as const;

const rise = (run: TextRun) => run.rise ?? 0;

export function sameStyle(a: TextRun, b: TextRun) {
    return rise(a) === rise(b)
        && STYLE.every(key => key === 'rise' || a[key] === b[key]);
}

/** Dos tramos seguidos con el mismo formato son uno solo. */
export function merge(runs: TextRun[]): TextRun[] {
    const out: TextRun[] = [];
    for (const run of runs) {
        if (!run.text) continue;
        const last = out[out.length - 1];
        if (last && sameStyle(last, run)) last.text += run.text;
        else out.push({ ...run });
    }
    return out;
}

export const textOf = (runs: TextRun[]) => runs.map(run => run.text).join('');

/** Los tramos de un objeto: los suyos, o uno solo hecho con su formato. */
export function runsOf(item: EditorItem): TextRun[] {
    if (item.runs?.length) return item.runs;
    return [{
        text: item.text ?? '',
        font: item.font ?? 'Arial',
        fontLabel: item.fontLabel,
        size: item.size ?? 11,
        color: item.color ?? '#000000',
        bold: !!item.bold,
        italic: !!item.italic,
        rise: 0,
    }];
}

/**
 * Cambia el formato del trozo [start, end), partiendo los tramos que haga
 * falta. Con `start === end` no hay nada seleccionado y se cambia entero.
 *
 * `change` puede ser una función cuando el cambio depende de cómo estuviera
 * cada tramo: quitar un superíndice, por ejemplo, tiene que devolverle a cada
 * uno el cuerpo que tenía antes de subirlo.
 */
export function restyle(runs: TextRun[], start: number, end: number,
    change: Partial<TextRun> | ((run: TextRun) => Partial<TextRun>)): TextRun[] {

    const patch = (run: TextRun) => (typeof change === 'function' ? change(run) : change);

    if (start >= end) return merge(runs.map(run => ({ ...run, ...patch(run) })));

    const out: TextRun[] = [];
    let at = 0;
    for (const run of runs) {
        const from = at;
        const to = at + run.text.length;
        at = to;
        if (to <= start || from >= end) {
            out.push({ ...run });
            continue;
        }
        const cut = (a: number, b: number) => run.text.slice(a, b);
        const head = cut(0, Math.max(0, start - from));
        const body = cut(Math.max(0, start - from), Math.min(run.text.length, end - from));
        const tail = cut(Math.min(run.text.length, end - from), run.text.length);
        if (head) out.push({ ...run, text: head });
        if (body) out.push({ ...run, ...patch(run), text: body });
        if (tail) out.push({ ...run, text: tail });
    }
    return merge(out);
}

/**
 * El formato que enseña la barra de herramientas: el común a lo seleccionado,
 * y `undefined` en lo que no coincide. Sin selección, el del tramo donde está
 * el cursor — que es el que heredará lo que se escriba a continuación.
 */
export function styleIn(runs: TextRun[], start: number, end: number): Partial<TextRun> {
    const touched: TextRun[] = [];
    let at = 0;
    for (const run of runs) {
        const from = at;
        const to = at + run.text.length;
        at = to;
        if (start === end ? (from < start && start <= to) || (from === 0 && start === 0)
            : to > start && from < end) {
            touched.push(run);
        }
    }
    if (!touched.length) return runs[0] ?? {};

    const first = touched[0];
    const common: Partial<TextRun> = { ...first };
    for (const run of touched.slice(1)) {
        for (const key of STYLE) {
            if (run[key] !== first[key]) (common as any)[key] = undefined;
        }
        if (run.fontLabel !== first.fontLabel) common.fontLabel = undefined;
    }
    return common;
}
