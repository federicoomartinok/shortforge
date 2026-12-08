# ShortForge

Un equipo portable de agentes de IA para producir videos cortos verticales, con
una persona aprobando todo lo que se publica.

[Read in English](README.md)

> **Estado: inicial.** Hoy cubre idea, investigación, guion, un render de video
> de referencia y los controles de esos pasos. La publicación, las métricas y las
> respuestas todavía no existen. No está publicado en npm.

## Por qué

La mayoría de las herramientas de "video automático" convierten un tema en un
clip con un comando: sin verificar datos, sin aprobación y atadas a un
proveedor. ShortForge hace lo contrario:

- **Datos con fuente.** Sin fuente, el dato queda `unverified` y el guion no
  puede afirmarlo.
- **Puertas humanas.** Vos elegís la idea y aprobás el video. La aprobación queda
  atada al hash del archivo.
- **Portable.** `AGENTS.md`, Agent Skills y JSON Schema. `sync` genera los
  archivos para Claude Code, Codex y Gemini.
- **Sin depender de un modelo.** Los roles piden un nivel (`small`, `medium`,
  `large`).
- **El estado vive en archivos.** Un solo agente puede hacer todo; varios pueden
  repartírselo.

## Inicio rápido

Necesita Node 20.12 o más nuevo. El render y los controles de video además
necesitan **FFmpeg 6 o más nuevo** con libx264, que no viene incluido:

| Sistema | Comando |
|---|---|
| Windows | `winget install Gyan.FFmpeg` o `choco install ffmpeg` |
| macOS | `brew install ffmpeg` |
| Linux | `sudo apt install ffmpeg` |

ShortForge busca primero `SHORTFORGE_FFMPEG` (una ruta completa) y después tu
`PATH`. `shortforge doctor` muestra qué encontró. Ver
[licencias de terceros](THIRD_PARTY.md).

```sh
git clone <este repositorio> shortforge && cd shortforge
npm ci
npm link        # deja disponible el comando `shortforge`

mkdir ../mi-canal && cd ../mi-canal
shortforge init --tool claude,codex,gemini
shortforge doctor
```

Completá `channel/profile.md`, abrí la carpeta en tu herramienta de agentes y
pedile un video sobre un tema. El idioma de los videos se configura en el perfil
del canal.

## Comandos

| Comando | Qué hace |
|---|---|
| `init` | Crea un proyecto. Nunca pisa tus archivos. |
| `sync --tool claude,codex,gemini` | Genera agentes, skills y hooks de cada herramienta. `--check` solo compara. |
| `doctor` | Revisa la instalación, prueba los hooks y detecta archivos generados viejos. |
| `render <id>` | Genera la voz y después un mp4 1080x1920, hoja de control, portada y cajas de texto en `work/<id>/out/`. |
| `qa-prep <id>` | Arma `work/<id>/qa-input/`, la única carpeta que lee el revisor ciego. |
| `check` | Valida artefactos, datos, aprobación y el video renderizado. |
| `status` (o `estado`) | Lista los trabajos. |
| `eval --offline` | Corre casos grabados que los controles tienen que aceptar o rechazar. |

Probalo con el canal de ejemplo, que es ficticio:
`shortforge check --dir examples/demo-channel`.

## Hacer el video de ejemplo

```sh
npm run demo    # sin internet ni claves: voz muda
shortforge check --dir examples/demo-channel
```

La voz muda produce un **borrador**: los tiempos se estiman por cantidad de
palabras y no se puede aprobar. Para una voz real en inglés que corre en tu
computadora:

```sh
npm install kokoro-js          # una vez; el modelo se descarga en el primer uso
shortforge render venus-day --dir examples/demo-channel --tts kokoro
```

`check` verifica resolución, cuadros por segundo, duración, loudness (-14 LUFS
+/- 1) y que todo el texto esté dentro del área segura de las plataformas de la
idea. Las áreas seguras están en `channel/platforms/*.json`; son aproximadas, así
que ajustalas a lo que muestren las apps hoy. También rechaza un render si después
cambiaron el guion, el plan o las imágenes.

## Obsidian como memoria externa (opcional)

Un agente olvida cuando termina la sesión, cuando cambiás de herramienta y cuando
se compacta su contexto. ShortForge guarda lo importante en Markdown plano dentro
de tu proyecto, así sobrevive a las tres cosas, y cualquier IDE o modelo lee los
mismos archivos.

```sh
shortforge init --memory obsidian
```

Agrega notas unidas con `[[wikilinks]]` (decisiones, pendientes, lecciones,
descartes y una por trabajo). Abrí la carpeta del proyecto como vault de
[Obsidian](https://obsidian.md) para recorrerlas, ver el grafo y corregir a mano
lo que recuerdan tus agentes. Vos tenés la última palabra: las notas mandan sobre
lo que el agente recuerde.

Obsidian es opcional. Nada de ShortForge depende de él, de su configuración ni de
sus plugins, y un `init` normal crea una carpeta `memory/` simple.

## Más

Código y documentación están en inglés. Ver [soporte por herramienta](docs/support.md),
[CONTRIBUTING.md](CONTRIBUTING.md) y la licencia [Apache-2.0](LICENSE).
