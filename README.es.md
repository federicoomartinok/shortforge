<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo.dark.svg">
    <img src="assets/brand/logo.svg" alt="ShortForge" width="360">
  </picture>
</h1>

Haz videos cortos verticales con agentes de IA, y ten la última palabra.

[![CI](../../actions/workflows/ci.yml/badge.svg?branch=main)](../../actions/workflows/ci.yml?query=branch%3Amain)
[![Licencia: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

[Read in English](README.md)

- **Qué hace:** agentes de IA (asistentes que leen archivos y ejecutan comandos)
  investigan con fuentes, escriben el guion y arman el video. Tú eliges la idea y
  [apruebas el video](docs/how-it-works.md#approving-a-video) diciendo
  OK; `shortforge approve` lo registra con el hash del video.
- **Para quién:** quienes usan una herramienta de programación con IA; el agente
  puede escribir los comandos.
- **Cualquier herramienta y modelo:** las instrucciones son archivos de texto. Por
  ahora hay configuración lista para [algunas herramientas](#compatibilidad).
- **Basta con un agente:** puede hacer todos los pasos. Un programa
  que coordine varios agentes, como Orca, es opcional.

> **Inicial:** publicar requiere tu confirmación en el navegador. ShortForge puede leer
> [estadísticas](docs/metrics.md) y ordenar [comentarios](docs/comments.md) de
> archivos que exportas, y dejarte borradores para que los envíes tú.

<img src="assets/diagrams/video-flow.es.svg" alt="Un video de punta a punta, en doce pasos: idea, investigación, tú eliges la idea, guion, imágenes, render, control, QA ciego, publicaciones para las redes elegidas, tú apruebas el video y los textos, publicación en tu navegador con tu sí, y medición con las cifras que exportas." width="720">

Palabras del dibujo: **orchestrator** es el rol que lleva el trabajo de un paso al
siguiente. **Render** es armar el video. El **QA ciego** es una revisión hecha por
un agente que nunca vio el guion. Las **imágenes** son los dibujos o imágenes con
licencia que el agente prepara para cada escena, sin pedírtelas. Las
**publicaciones** son los títulos y textos de cada red. El **área segura** es la parte de la pantalla
que no tapan los botones de la app, y **loudness** es cuán fuerte suena. En una
**puerta humana** el agente tiene la instrucción de esperarte.

## Míralo en acción

<p align="center">
  <img src="assets/demo/planet-short.gif" alt="El video de ejemplo: un planeta azul sobre fondo oscuro bajo la cifra 5,400 mph, en inglés" width="300">
</p>

[Mira el ejemplo con sonido][demo-video] (15 s, en inglés, hecho por el motor;
el planeta es una representación artística).

## Decile esto a tu agente

Descarga este repositorio (o pídeselo a tu agente), abre su carpeta en tu
herramienta de IA y dile:

> Tengo esta idea y quiero hacer estos shorts: …

El agente crea tu canal, te pregunta lo que necesita en un solo mensaje y te
muestra un primer cuadro antes de hacer el resto. Tiene la instrucción de
preguntarte antes de instalar algo, y nada se aprueba sin ti.

## Inicio rápido

Necesitas [Node.js](https://nodejs.org) 20.12 o más nuevo, y
[FFmpeg](docs/getting-started.md#install) 6 o más nuevo (un programa de video gratuito) para
crear videos.

```sh
git clone https://github.com/federicoomartinok/shortforge
cd shortforge
npm ci
npm link
shortforge init --dir ../mi-canal --tool "claude,codex"
```

En Windows, si PowerShell dice que la ejecución de scripts está deshabilitada, escribe `npm.cmd` y `shortforge.cmd` ([más](docs/getting-started.md#install), en inglés).
Con Codex, primero abre `codex` en la carpeta del proyecto, confía en ella, ejecuta `/hooks` y aprueba los hooks de ShortForge: hasta entonces Codex los saltea. Un clon de este repositorio trae sus propios hooks, y Codex pide ahí la misma aprobación.

Después describe tu canal en `mi-canal/channel/profile.md`, abre la carpeta en tu herramienta de IA y pide un video.
`shortforge doctor` dice qué le falta al proyecto.
No hace falta que pases imágenes. El agente dibuja cada escena o busca una imagen con licencia libre.
El borrador silencioso inicial no se puede aprobar. Primero [grábate con el móvil](docs/voice.md#record-yourself-with-your-phone) o [conecta una voz sintética](docs/voice.md#two-ways-to-bring-your-own-voice).
[Guía completa y ejemplo](docs/getting-started.md) (en inglés).

## Quién hace qué

Cada paso tiene su tarea, desde la investigación hasta la publicación.

<img src="assets/diagrams/roles-cards.es.svg" alt="Seis pasos numerados en orden: investigación; guion e imágenes; render y control; QA ciego (una revisión sin ver el guion); tu aprobación del video y los textos; y publicación asistida desde tu navegador, tras tu sí." width="720">

## Un núcleo, varias herramientas

Editas un solo grupo de archivos y `shortforge sync` escribe lo que espera cada
herramienta.

<img src="assets/diagrams/architecture.es.svg" alt="El núcleo neutro (reglas, guías de pasos, roles, formatos, protecciones) pasa por el comando sync a tu herramienta de IA: Claude Code, Codex, Gemini CLI, Cursor, OpenCode, Devin o Windsurf, Copilot o, en parte, Antigravity. Las fuentes y las notas de memoria alimentan la herramienta, que crea video.mp4; tú lo apruebas y después se publica desde tu navegador." width="830">

## Cómo se hacen los cambios

Un cambio en ShortForge se prepara en una **rama** (una copia aparte) y se
propone como **pull request**. Antes del **merge** (sumarlo a la versión
principal) pasa por controles automáticos (**CI**, uno por cada nombre de su
caja; `risk-label` solo etiqueta el riesgo del cambio y no bloquea nada) y por
una revisión. Los agentes nunca editan, saltean ni debilitan un test
para pasar a verde; un pull request que toca `test/` o `evals/` lo explica en una sección
"Test changes".

<img src="assets/diagrams/pr-cycle.es.svg" alt="Un cambio va de una rama a un pull request, seis controles automáticos (tests, privacy-scan, sync-check, evals, render y risk-label), una revisión, como máximo dos rondas de correcciones, y merge. Un cambio de riesgo alto necesita además el OK del dueño." width="720">

## Publicar

Antes de pedir tu aprobación, el agente prepara `work/<id>/publish-plan.json` y te muestra las publicaciones y las redes. Después puedes pedirle el paquete.

ShortForge lo prepara todo: el video, los textos, la etiqueta de IA, la fecha y
la aprobación. Después el agente te ayuda a publicar **desde el sitio web de cada
red, en tu propio navegador**, donde ya tienes la sesión abierta: YouTube Studio,
TikTok Studio, Meta Business Suite (Facebook) e Instagram web. Usa la herramienta
de navegador de tu IDE: [Claude in Chrome](https://claude.com/chrome) es el
ejemplo; Playwright MCP, el navegador de Cursor o el de Antigravity son
alternativas. Sin ninguna, te guía paso a paso.

```sh
shortforge publish-plan <id> --assist tiktok   # qué copiar; solo lectura
```

Se niega sin tu aprobación de ese video exacto. El agente nunca escribe tus
contraseñas ni códigos, no resuelve CAPTCHA ni acepta términos, y te pregunta
antes de pulsar "Programar" o "Publicar". Ver la
[skill `publish-assist`](.agents/skills/publish-assist/SKILL.md) (en inglés).

Esta es la forma recomendada. Opcional: solo para YouTube existe un
[conector de API](docs/connectors/README.md) que sube videos privados desde tu
propio proyecto de Google. Nunca se probó contra la API real.

## Compatibilidad

Recomendadas, las dos que usamos:

| Herramienta | Configuración lista | Probado dentro de la herramienta real |
|---|---|---|
| Claude Code | sí | en parte: algunas protecciones y el revisor |
| Codex | sí | no |

También disponibles, **sin probar**: Gemini CLI, Cursor, OpenCode, Devin /
Windsurf, Copilot (configuración lista) y Antigravity CLI (configuración parcial).

[Qué recibe y qué impone cada herramienta](docs/support.md).

## Más información

La documentación detallada está en inglés.

- [Primeros pasos](docs/getting-started.md): instalación, ejemplo, comandos.
- [Cómo funciona](docs/how-it-works.md): quién hace qué, cómo se pasa el trabajo,
  aprobación.
- [Prácticas de un canal real](docs/practices.md) (en inglés): cola de publicación, carpetas por estado,
  versiones por red, marca y plan de contenido, como plantillas.
- [Memoria](docs/memory.md), con la app de notas Obsidian como opción: qué se recuerda entre sesiones.
- [Publicar desde el navegador](.agents/skills/publish-assist/SKILL.md): la
  forma habitual de publicar (en inglés).
- [Conectores](docs/connectors/README.md) (opcional): cuentas, permisos y política, y
  [YouTube](docs/connectors/youtube.md) (subidas privadas y respuestas; probado
  contra una imitación local, nunca contra la API real; en inglés).
- [Cómo se detectan los errores](docs/verification.md): controles y revisiones.
- [Reglas del arnés](docs/harness.md): quién escribe qué, pruebas de terminado y límites (en inglés).
- [Cómo contribuir](CONTRIBUTING.md), [licencia](LICENSE),
  [licencias de terceros](THIRD_PARTY.md).
- Diagramas en GIF, para compartir:
  [video](assets/diagrams/gif/video-flow.es.gif),
  [roles](assets/diagrams/gif/roles-cards.es.gif),
  [arquitectura](assets/diagrams/gif/architecture.es.gif),
  [cambios](assets/diagrams/gif/pr-cycle.es.gif).

<!-- The demo video address lives only here. -->
[demo-video]: ../../releases/download/v0.1.0/planet-short.mp4
