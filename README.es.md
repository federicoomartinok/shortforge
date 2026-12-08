# ShortForge

[![CI](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml?query=branch%3Amain)
[![Licencia: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

[Read in English](README.md)

## ¿Qué es esto?

ShortForge te ayuda a hacer videos cortos verticales (como los de YouTube Shorts,
TikTok o Reels) con agentes de IA. Un **agente de IA** es un asistente que puede
leer archivos y ejecutar comandos en tu computadora para terminar una tarea.

Los agentes investigan un tema, escriben el guion y arman el video. Tú tomas las
dos decisiones importantes: qué idea producir y si el video terminado está bien.

**¿Para quién es?** Para quienes ya usan una herramienta de programación con IA,
como Claude Code, Codex o Gemini CLI, y se sienten cómodos escribiendo algunos
comandos en una terminal.

**¿Qué obtienes?**

- Una forma de trabajo paso a paso que tu herramienta de IA puede seguir.
- Datos con fuente. Un dato sin fuente queda marcado como `unverified` (sin
  verificar) y el guion no puede presentarlo como cierto.
- Un archivo de video vertical creado en tu computadora.
- Controles automáticos sobre ese video y una segunda revisión hecha por un
  agente que no vio el guion.
- Un último paso que es tuyo: miras el video y lo apruebas.

> **Estado: inicial.** Hoy cubre la idea, la investigación, el guion, un video
> básico y los controles de esos pasos. Todavía **no** publica videos, no lee
> estadísticas ni responde comentarios. No está publicado en npm (el registro de
> paquetes de Node.js), así que se instala desde este repositorio.

## Cómo se hace un video

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/video-flow.es.dark.svg">
  <img src="assets/diagrams/video-flow.es.svg" alt="Un video de punta a punta: idea, investigación, tú eliges la idea, guion, render, control, QA ciego, tú apruebas. La publicación aún no existe." width="920">
</picture>

En este dibujo aparecen dos ideas:

- Un **rol** es la descripción de un puesto para un agente: qué hace, qué puede
  leer y qué tiene que entregar. Hay cuatro: `orchestrator` (hace avanzar el
  trabajo), `researcher` (investiga), `scriptwriter` (escribe el guion) y
  `blind-qa` (revisa a ciegas).
- Una **puerta humana** es un punto donde el agente tiene la instrucción de
  detenerse hasta que decidas.

**Render** es el armado del archivo de video. El **QA ciego** (QA significa
control de calidad) es una revisión hecha por un agente que nunca vio el guion,
así que solo nota lo que notaría un espectador.

<details>
<summary>El mismo recorrido como diagrama, incluido qué pasa si algo falla</summary>

```mermaid
flowchart TD
  I["Idea<br/>orchestrator"] --> R["Investigación<br/>researcher"]
  R --> G1{{"Puerta humana 1<br/>tú eliges la idea"}}
  G1 --> S["Guion<br/>scriptwriter"]
  S --> V["shortforge render<br/>video y voz"]
  V --> C["shortforge check"]
  C -- falla --> S
  C -- pasa --> Q["QA ciego<br/>blind-qa"]
  Q -- falla --> S
  Q -- pasa --> G2{{"Puerta humana 2<br/>tú escribes approval.json"}}
  G2 -.-> N["Programar, publicar, medir<br/>aún no existe"]
```

Puedes hacer todo esto con un solo agente. En ese caso cumple cada rol por turno,
siguiendo una **skill**: un archivo con instrucciones para un tipo de tarea. La
skill para un video completo se llama `produce-video`.

</details>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/roles-cards.es.dark.svg">
  <img src="assets/diagrams/roles-cards.es.svg" alt="Una tarjeta por paso: investigación, guion, render, QA ciego, aprobación humana y publicación, que aún no existe." width="920">
</picture>

### Cómo pasa el trabajo de un rol a otro

Cada vez que el trabajo cambia de manos (un **pase**), el resultado se guarda en
un pequeño archivo de datos en formato JSON, llamado **artefacto**. Un **schema**
(esquema) describe qué debe contener ese archivo, y `shortforge check` lo rechaza
si falta algo o está mal.

```mermaid
sequenceDiagram
  participant O as Orquestador
  participant W as Otro rol
  participant C as shortforge check
  participant Q as Revisor ciego
  participant H as Tú
  O->>W: solo los archivos que este rol necesita
  W-->>O: un artefacto (un archivo JSON)
  O->>C: ¿cumple su schema y las reglas?
  alt hay errores
    C-->>O: lista de errores
    O->>W: corrige esto
  else pasa
    O->>O: anota el avance en state.json
  end
  O->>Q: solo la carpeta con imágenes fijas del video
  Q-->>O: informe de revisión con evidencia
  O->>H: por favor aprueba
  H-->>O: approval.json, atado a este archivo de video
```

Tu aprobación guarda el **hash** del video: una huella digital del archivo. Si el
video cambia después, la aprobación deja de valer.

### Cómo aprobar un video

Tú creas `work/<id>/approval.json`. Primero obtén el hash del video:

| Sistema | Comando, desde la carpeta de tu proyecto |
|---|---|
| Windows (PowerShell) | `(Get-FileHash work/<id>/out/video.mp4).Hash.ToLower()` |
| macOS | `shasum -a 256 work/<id>/out/video.mp4` |
| Linux | `sha256sum work/<id>/out/video.mp4` |

Después escribe el archivo. Todos estos campos son obligatorios
([schema](schemas/approval.schema.json)):

```json
{
  "id": "<id>",
  "approvedBy": "tu nombre",
  "approvedAt": "2026-01-15T12:00:00Z",
  "video": "out/video.mp4",
  "videoSha256": "<el hash de 64 caracteres>",
  "platforms": ["youtube"]
}
```

**Qué garantiza esto y qué no.** `shortforge check` verifica que el archivo esté
completo y que el hash coincida con el video. No puede saber **quién** lo
escribió. Que los agentes no deben escribirlo es una regla que reciben. Además,
los hooks bloquean los intentos habituales en Claude Code, Codex y Gemini CLI
(Codex y Gemini te piden primero que confíes en los hooks del proyecto).
Antigravity y las demás herramientas dependen solo de la instrucción.

Un agente que trabaja solo debe guardar su avance o preguntarte después de cuatro
pasos seguidos como máximo. Es una instrucción que recibe; ningún código la
impone.

## Por qué funciona así

Muchas herramientas de "video automático" convierten un tema en un clip con un
solo comando: nadie verifica los datos, nadie lo aprueba y solo funcionan con la
IA de una empresa. ShortForge hace lo contrario:

- **Datos con fuente.** Sin fuente, no se afirma.
- **Tú decides.** La aprobación es un archivo que escribes tú, atado a un video
  exacto ([qué garantiza](#cómo-aprobar-un-video)).
- **No depende de una herramienta.** Las instrucciones son archivos de texto.
- **No depende de un modelo de IA.** Los roles piden un tamaño (`small`, `medium`
  o `large`, es decir pequeño, mediano o grande) y tú decides qué modelo es cada
  tamaño.
- **El avance se guarda en archivos.** Puedes parar y seguir después, incluso con
  otra herramienta.

## Inicio rápido

Necesitas [Node.js](https://nodejs.org) 20.12 o más nuevo. Para crear videos
también necesitas **FFmpeg 6 o más nuevo** (un programa gratuito de video y audio)
con libx264, su codificador de video H.264. ShortForge no incluye FFmpeg:

| Sistema | Comando |
|---|---|
| Windows | `winget install Gyan.FFmpeg` o `choco install ffmpeg` |
| macOS | `brew install ffmpeg` |
| Linux (Ubuntu 24.04 o más nuevo) | `sudo apt install ffmpeg` |

ShortForge busca primero una ruta completa en la variable de entorno
`SHORTFORGE_FFMPEG` y después en tu `PATH`.
Ubuntu 22.04 instala FFmpeg 4.4, que es demasiado viejo. Ver también las
[licencias de terceros](THIRD_PARTY.md).

```sh
git clone https://github.com/federicoomartinok/shortforge.git
cd shortforge
npm ci          # instala las dependencias
npm link        # deja disponible el comando `shortforge`

mkdir ../mi-canal && cd ../mi-canal
shortforge init --tool claude,codex,gemini
shortforge doctor
```

`init` crea tu proyecto y `doctor` te dice si está bien instalado. En la lista de
`--tool` deja solo las herramientas que uses; para Antigravity, usa `gemini`. Si
quieres notas enlazadas para Obsidian, agrega `--memory obsidian` en este primer
`init` ([por qué](#usar-obsidian-opcional)).

Después describe tu canal (nombre, tono, idioma) en `channel/profile.md`, abre la
carpeta en tu herramienta de IA y pídele un video sobre un tema.

## Prueba el video de ejemplo

El repositorio incluye un canal inventado, en inglés. Desde la carpeta
`shortforge`:

```sh
npm run demo    # sin internet ni cuentas
shortforge check --dir examples/demo-channel
```

<img src="assets/demo/venus-day.gif" alt="El video de ejemplo: subtítulos en inglés sobre un día en Venus, con fondos lisos" width="270">

Esta animación es ese video de ejemplo (`npm run demo:gif` la vuelve a crear).

El ejemplo usa una **voz muda**, que produce un borrador: sin sonido, con tiempos
estimados por la cantidad de palabras, y no se puede aprobar. Para una voz
hablada en inglés que funciona en tu propia computadora:

```sh
npm install kokoro-js          # una vez; el modelo de voz se descarga al usarlo
shortforge render venus-day --dir examples/demo-channel --tts kokoro
```

`check` revisa el video terminado:

- tamaño de imagen, cuadros por segundo y duración;
- el **volumen percibido**, medido en LUFS, la unidad de cuán fuerte suena un
  audio (objetivo -14, con margen de 1);
- que todo el texto esté dentro del **área segura**, la parte de la pantalla que
  no tapan los botones y textos de la propia app. Los márgenes están en
  `channel/platforms/*.json`. Son estimaciones, así que ajústalos a lo que
  muestren las apps hoy;
- que el guion, la configuración y las imágenes no hayan cambiado desde que se
  creó el video.

## Funciona con tu herramienta de IA

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/architecture.es.dark.svg">
  <img src="assets/diagrams/architecture.es.svg" alt="El núcleo común (AGENTS.md, skills, roles, schemas, hooks) pasa por shortforge sync hacia Claude Code, Codex y Gemini CLI o Antigravity. Cursor, OpenCode, Devin o Windsurf y Copilot aún no tienen adaptador." width="920">
</picture>

Las instrucciones se escriben una sola vez, en un núcleo común:

- `AGENTS.md`: las reglas que sigue todo agente;
- las skills y los roles, explicados arriba;
- los schemas, que describen los artefactos;
- los **hooks**: pequeños scripts que tu herramienta de IA ejecuta antes o después
  de una acción, para bloquearla o avisarte. Por ejemplo, bloquean las formas
  habituales de reproducir sonido en tu computadora o de editar tu aprobación.
  `sync` los configura solo en Claude Code, Codex y Gemini CLI; las demás
  herramientas dependen de las instrucciones.

Cada herramienta de IA espera sus archivos en sus propios lugares. El comando
`shortforge sync` (de "sincronizar") los escribe por ti a partir del núcleo común.
La parte que hace esto para una herramienta se llama **adaptador**.

```mermaid
flowchart LR
  subgraph core["Núcleo común: lo único que editas"]
    A["AGENTS.md"]
    K["skills"]
    R["roles"]
    J["schemas"]
    H["hooks"]
  end
  K --> S(["shortforge sync"])
  R --> S
  S --> CC["Claude Code<br/>.claude/"]
  S --> CX["Codex<br/>.codex/"]
  S --> GM["Gemini CLI<br/>.gemini/"]
  S --> AG["Antigravity<br/>.agents/agents/"]
  A -. se lee directo .-> CC & CX & GM & AG
  H -. los ejecuta cada herramienta .-> CC & CX & GM
```

### Qué se probó

Una prueba **en vivo** significa que lo ejecutamos dentro de la herramienta real.
Una prueba **simulada** significa que nuestras pruebas automáticas envían a los
hooks el mismo tipo de mensaje que enviaría la herramienta.

| Herramienta | Qué escribe `sync` | Probado en vivo | Probado con simulaciones |
|---|---|---|---|
| Claude Code | agentes, skills, hooks | solo el aislamiento del QA ciego | hooks |
| Codex | agentes, hooks | no | hooks |
| Gemini CLI | agentes, hooks | no | hooks |
| Antigravity CLI | agentes (carpeta sin confirmar) | no | no se escriben hooks |
| Cursor | nada todavía | no | no |
| OpenCode | nada todavía | no | no |
| Devin / Windsurf | nada todavía | no | no |
| Copilot | nada todavía | no | no |

Las herramientas sin adaptador quizá lean `AGENTS.md` por su cuenta. No lo
probamos. Detalles y límites (en inglés):
[soporte por herramienta](docs/support.md).

## Una memoria que no se pierde

Un agente olvida lo que pasó cuando termina la sesión, cuando cambias de
herramienta o cuando una conversación larga se resume para ahorrar espacio.
ShortForge le da a tu proyecto un lugar para lo importante (decisiones, tareas
pendientes, lecciones, ideas descartadas), en Markdown, un formato de texto
simple. A los agentes se les pide escribir esas notas; ningún comando ni hook lo
hace por ellos.
Cualquier herramienta puede leer esos archivos, y tú también. Si una nota y la
memoria del agente no coinciden, manda la nota.

```mermaid
flowchart LR
  AG["Cualquier agente,<br/>cualquier herramienta"] <--> MD[("memory/<br/>notas de texto")]
  AG <--> ST[("work/<br/>avance de cada video")]
  YOU["Tú"] --> MD
  YOU -. opcional .-> OB["App Obsidian"]
  OB <-.-> MD
```

### Usar Obsidian (opcional)

[Obsidian](https://obsidian.md) es una app gratuita para recorrer carpetas de
notas de texto.

```sh
shortforge init --memory obsidian
```

Úsalo la primera vez que ejecutes `init` en un proyecto. `init` nunca
sobrescribe archivos, así que las notas que ya existan quedan sin enlaces.

Esto crea notas que se enlazan entre sí con enlaces `[[nombre-de-nota]]`, la
sintaxis que usa Obsidian. Por ejemplo, `[[decisions]]` apunta a la nota llamada
`decisions`. Abre la carpeta de tu proyecto en Obsidian (allí se llama "vault", o
bóveda) para saltar entre notas, verlas como un grafo y corregirlas a mano. Sin
Obsidian, esos enlaces son solo texto y todo lo demás funciona igual.

Un `shortforge init` normal crea una carpeta `memory/` simple, sin enlaces.

## Cómo se detectan los errores

```mermaid
flowchart TD
  subgraph local["Mientras se hace tu video"]
    H["Hooks<br/>bloquean acciones riesgosas"]
    C["shortforge check<br/>archivos, datos, aprobación, video"]
    Q["QA ciego<br/>revisión sin el guion"]
    H --> C --> Q
  end
  subgraph repo["Cuando se cambia ShortForge"]
    E["Evals<br/>ejemplos que los controles deben<br/>aceptar o rechazar"]
    CI["CI<br/>pruebas automáticas en cada cambio"]
    E --> CI
  end
```

Dos límites que conviene saber. Los hooks evitan accidentes, pero no son una
barrera de seguridad: un comando decidido puede esquivarlos. Y solo en Claude Code
el revisor ciego queda realmente impedido de leer el guion; en las demás
herramientas depende de la instrucción.

## Comandos

| Comando | Qué hace |
|---|---|
| `init` | Crea un proyecto. Nunca sobrescribe tus archivos. |
| `sync --tool claude,codex,gemini` | Escribe los archivos de cada herramienta. Con `--check` solo avisa qué quedó desactualizado. |
| `doctor` | Revisa la instalación, prueba los hooks y detecta archivos viejos. |
| `render <id>` | Crea el video en `work/<id>/out/`: el mp4, una portada, una hoja con cuadros fijos y la posición de cada texto. |
| `qa-prep <id>` | Copia lo que el revisor ciego puede ver en `work/<id>/qa-input/`. |
| `check` | Revisa los artefactos, los datos, la aprobación y el video. |
| `status` (o `estado`) | Lista tus videos y en qué paso está cada uno. |
| `eval --offline` | Corre los casos de ejemplo que los controles deben aceptar o rechazar. |

`<id>` es el nombre corto de un video, por ejemplo `venus-day`.

## Contribuir

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/pr-cycle.es.dark.svg">
  <img src="assets/diagrams/pr-cycle.es.svg" alt="Un cambio va de una rama a un pull request, controles automáticos, una revisión, como máximo dos rondas de correcciones, y merge." width="920">
</picture>

Los cambios llegan como un **pull request**: una propuesta para sumar tu trabajo a
la versión principal. Se ejecutan controles automáticos (**CI**) y después alguien
lo revisa. **Merge** es el momento en que el cambio se incorpora. Después de dos rondas de
correcciones, quien es dueño del repositorio decide cómo seguir.

```mermaid
flowchart LR
  B["Tu rama"] --> P["Pull request"] --> CI{"¿Pasan los controles?"}
  CI -- no --> F["Corregir"]
  CI -- sí --> RV{"¿La revisión<br/>encontró problemas?"}
  RV -- "sí, hasta 2 rondas" --> F
  F --> P
  RV -- no --> M["Merge"]
```

El código y la documentación están en inglés. Ver
[CONTRIBUTING.md](CONTRIBUTING.md). Licencia [Apache-2.0](LICENSE).

Copias de los diagramas en GIF animado, para compartir:
[recorrido del video](assets/diagrams/gif/video-flow.es.gif),
[roles](assets/diagrams/gif/roles-cards.es.gif),
[arquitectura](assets/diagrams/gif/architecture.es.gif),
[pull requests](assets/diagrams/gif/pr-cycle.es.gif).
