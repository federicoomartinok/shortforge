# ShortForge

Haz videos cortos verticales con agentes de IA, y ten la última palabra.

[![CI](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml?query=branch%3Amain)
[![Licencia: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

[Read in English](README.md)

- **Qué hace:** agentes de IA (asistentes que leen archivos y ejecutan comandos)
  investigan con fuentes, escriben el guion y arman el video. Tú eliges la idea y
  [apruebas el video](docs/how-it-works.md#approving-a-video) ejecutando
  `shortforge approve` y escribiendo un código.
- **Para quién:** quienes usan una herramienta de programación con IA y pueden
  escribir algunos comandos.
- **Cualquier herramienta y modelo:** las instrucciones son archivos de texto. Por
  ahora hay configuración lista para [algunas herramientas](#compatibilidad).
- **Basta con un agente:** puede hacer todos los pasos. Un programa
  que coordine varios agentes, como Orca, es opcional.

> **Inicial:** todavía no publica videos ni envía respuestas. Puede leer
> [estadísticas](docs/metrics.md) y ordenar [comentarios](docs/comments.md) de
> archivos que exportas, y dejarte borradores para que los envíes tú.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/video-flow.es.dark.svg">
  <img src="assets/diagrams/video-flow.es.svg" alt="Un video de punta a punta: idea, investigación, tú eliges la idea, guion, render, control, QA ciego, tú apruebas. La publicación aún no existe." width="920">
</picture>

Palabras del dibujo: **orchestrator** es el rol que lleva el trabajo de un paso al
siguiente. **Render** es armar el video. El **QA ciego** es una revisión hecha por
un agente que nunca vio el guion. El **área segura** es la parte de la pantalla
que no tapan los botones de la app, y **loudness** es cuán fuerte suena. En una
**puerta humana** el agente tiene la instrucción de esperarte.

## Míralo en acción

<p align="center">
  <img src="assets/demo/planet-short.gif" alt="El video de ejemplo: un planeta azul sobre fondo oscuro bajo la cifra 5,400 mph, en inglés" width="300">
</p>

[Mira el ejemplo con sonido][demo-video] (15 s, en inglés, hecho por el motor;
el planeta es una representación artística).

## Inicio rápido

Necesitas [Node.js](https://nodejs.org) 20.12 o más nuevo, y
[FFmpeg](docs/getting-started.md#install) 6 o más nuevo (un programa de video gratuito) para
crear videos.

```sh
git clone https://github.com/federicoomartinok/shortforge.git
cd shortforge
npm ci
npm link
shortforge init --dir ../mi-canal --tool claude,codex,gemini
```

Después abre `mi-canal` en tu herramienta de IA y pide un video.
[Guía completa y ejemplo](docs/getting-started.md) (en inglés).

## Quién hace qué

Cada paso tiene su tarea, desde la investigación hasta tu aprobación.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/roles-cards.es.dark.svg">
  <img src="assets/diagrams/roles-cards.es.svg" alt="Una tarjeta por paso: investigación, guion, render, QA ciego (una revisión sin ver el guion), aprobación humana y publicación, que aún no existe." width="720">
</picture>

## Un núcleo, varias herramientas

Editas un solo grupo de archivos y `shortforge sync` escribe lo que espera cada
herramienta.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/architecture.es.dark.svg">
  <img src="assets/diagrams/architecture.es.svg" alt="El núcleo neutro (reglas, guías de pasos, roles, formatos, protecciones) pasa por el comando sync a tu herramienta de IA: Claude Code, Codex, Gemini CLI, Cursor, OpenCode, Devin o Windsurf, Copilot o, en parte, Antigravity. Publicar aún no existe." width="830">
</picture>

## Cómo se hacen los cambios

Un cambio en ShortForge se prepara en una **rama** (una copia aparte) y se
propone como **pull request**. Antes del **merge** (sumarlo a la versión
principal) pasa por controles automáticos (**CI**, uno por cada nombre de su
caja) y por una revisión.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/pr-cycle.es.dark.svg">
  <img src="assets/diagrams/pr-cycle.es.svg" alt="Un cambio va de una rama a un pull request, controles automáticos, una revisión, como máximo dos rondas de correcciones, y merge." width="720">
</picture>

## Compatibilidad

| Herramienta | Configuración lista | Probado dentro de la herramienta real |
|---|---|---|
| Claude Code | sí | en parte: algunas protecciones y el revisor |
| Codex, Gemini CLI, Cursor, OpenCode, Devin / Windsurf, Copilot | sí | no |
| Antigravity CLI | parcial | no |

[Qué recibe y qué impone cada herramienta](docs/support.md).

## Más información

La documentación detallada está en inglés.

- [Primeros pasos](docs/getting-started.md): instalación, ejemplo, comandos.
- [Cómo funciona](docs/how-it-works.md): quién hace qué, cómo se pasa el trabajo,
  aprobación.
- [Memoria](docs/memory.md), con la app de notas Obsidian como opción: qué se recuerda entre sesiones.
- [Conectores](docs/connectors/README.md): cuentas, permisos y política (todavía
  sin ninguna red real; en inglés).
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
[demo-video]: https://github.com/federicoomartinok/shortforge/releases/download/v0.1.0/planet-short.mp4
