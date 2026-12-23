// Temporary, never merged. Which speeds give frames past the end of a clip:
// a whole render by an engine commit.
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const run = (program, args) => spawnSync(program, args, { maxBuffer: 1 << 28 });
const at = (dir, file) => import(pathToFileURL(resolve(dir, 'node_modules/shorts-engine/src', file)).href);
const marked = resolve('m.mp4'); // green only in its last 2 frames
for (const dir of process.argv.slice(3)) { // only "after"
  const { renderizar } = await at(dir, 'index.mjs');
  for (const velocidad of [0.5, 1, 1.4, 1.5, 2, 3, 4]) await Promise.all([2.94, 2.98].map(async (inicio) => { // the last picture is at 2.96
    let real;
    const trabajo = resolve(dir, `work-${velocidad}-${inicio}`);
    try {
      const { salidas: [{ mp4, informe }] } = await renderizar({
        version: 1, fps: 24, total: 0, salidas: [{ id: 'v', formato: 'vertical', zonas: [{ nombre: 'p', arriba: 250, derecha: 180, abajo: 440, izquierda: 60 }] }],
        escenas: [{ id: 's', anim: 'imagen', voz: [], ventana: 48000, parametros: { clip: 'm', inicio, velocidad, final: 'congelar' } }],
      }, { trabajo, palabras: {}, clips: { m: marked } });
      const frames = run('ffmpeg', ['-v', 'error', '-i', mp4, '-vf', 'scale=1:1:flags=area,format=rgb24', '-f', 'rawvideo', '-']).stdout;
      let green = 0;
      for (let i = 0; i < frames.length; i += 3) if (frames[i + 1] > frames[i] + 60) green += 1;
      real = `whole render OK, ${frames.length / 3} frames, ${green} with the last picture of the clip`;
    } catch (error) {
      real = `whole render FAILED: ${error.codigo ?? ''} ${error.message}`.replaceAll('\n', ' ').slice(0, 600);
    }
    rmSync(trabajo, { recursive: true, force: true });
    console.log(`RESULT ${dir} start ${inicio} speed ${velocidad}: ${real}`);
  }));
}
