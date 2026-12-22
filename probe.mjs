// Temporary, never merged. Which speeds give frames past the end of a clip:
// the filters of an engine commit, and a whole render by it.
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const run = (program, args) => spawnSync(program, args, { maxBuffer: 1 << 28 });
const at = (dir, file) => import(pathToFileURL(resolve(dir, 'node_modules/shorts-engine/src', file)).href);
const plain = resolve('c.mp4');
const marked = resolve('m.mp4'); // green only in its last 2 frames
for (const dir of process.argv.slice(2)) {
  const { argumentos } = await at(dir, 'clip.mjs');
  const { renderizar } = await at(dir, 'index.mjs');
  for (const velocidad of [0.5, 1, 1.4, 1.5, 2, 3, 4]) {
    const counts = [1, 2, 3].map(() => {
      const { stdout } = run('ffmpeg', argumentos(plain, { ancho: 192, alto: 108, duracion: 3, matriz: 'smpte170m', rango: 'tv' }, { inicio: 2.94, velocidad, fps: 24, ancho: 192, alto: 108, ventana: { w: 192, h: 108, x: 0, y: 0 }, cuadros: 5 }));
      return stdout.length / (192 * 108 * 4);
    });
    let real;
    const trabajo = resolve(dir, `work-${velocidad}`);
    try {
      const { salidas: [{ mp4, informe }] } = await renderizar({
        version: 1, fps: 24, total: 0, salidas: [{ id: 'v', formato: 'vertical', zonas: [{ nombre: 'p', arriba: 250, derecha: 180, abajo: 440, izquierda: 60 }] }],
        escenas: [{ id: 's', anim: 'imagen', voz: [], ventana: 48000, parametros: { clip: 'm', inicio: 3.5, velocidad, final: 'congelar' } }],
      }, { trabajo, clips: { m: marked } });
      const frames = run('ffmpeg', ['-v', 'error', '-i', mp4, '-vf', 'scale=1:1:flags=area,format=rgb24', '-f', 'rawvideo', '-']).stdout;
      let green = 0;
      for (let i = 0; i < frames.length; i += 3) if (frames[i + 1] > frames[i] + 60) green += 1;
      real = `whole render OK, ${frames.length / 3} frames, ${green} with the last picture of the clip`;
    } catch (error) {
      real = `whole render FAILED: ${error.codigo ?? ''} ${error.message}`.replaceAll('\n', ' ').slice(0, 200);
    }
    rmSync(trabajo, { recursive: true, force: true });
    console.log(`RESULT ${dir} speed ${velocidad}: filters ${counts.join(', ')} of 5 frames; ${real}`);
  }
}
