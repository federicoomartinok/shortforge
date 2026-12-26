<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo.dark.svg">
    <img src="assets/brand/logo.svg" alt="ShortForge" width="360">
  </picture>
</h1>

Haz videos cortos verticales con agentes de IA, y ten la última palabra.

[![CI](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml?query=branch%3Amain)
[![Licencia: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

[Read in English](README.md)

ShortForge permite que un agente de IA investigue, escriba el guion y arme un video corto.
La idea se elige a mano. No se publica nada hasta dar el OK, salvo que tú mismo
pongas una acción en [`auto`](docs/how-it-works.md#approving-a-video).

<p align="center">
  <img src="assets/demo/planet-short.gif" alt="El video de ejemplo: un planeta azul sobre fondo oscuro bajo la cifra 5,400 mph, en inglés" width="300">
  <img src="assets/diagrams/gif/video-flow.gif" alt="Un video, de punta a punta, en inglés: investigación con una fuente para cada dato; tú eliges la idea; guion y video; ves un primer cuadro antes de que se hagan los demás videos; controles y QA ciego; tú apruebas, y sin tu OK no se publica nada; publicación desde tu navegador, con tu sí." width="350">
</p>

[Ver el ejemplo con sonido][demo-video] (15 s, en inglés, hecho por ShortForge; el planeta es una ilustración).

## Para empezar

Hacen falta [Node.js](https://nodejs.org) 22+ y [FFmpeg](docs/getting-started.md#install) 6+.

```sh
git clone https://github.com/federicoomartinok/shortforge
cd shortforge
npm ci
```

Abrir la carpeta en la herramienta de IA, como Claude Code o Codex, y pedir:

> Tengo esta idea y quiero hacer estos shorts: …

El agente arma el canal y pregunta lo que necesita. Cuando se piden varios
videos, muestra un cuadro del primero antes de hacer el resto. Pregunta antes de
instalar algo.

Con Codex, primero escribir `/hooks` y aprobar los hooks de ShortForge.

## Más información

La documentación está en inglés.

- [Qué es ShortForge](docs/overview.md)
- [Inicio rápido, paso a paso](docs/quick-start.md)
- [Primeros pasos: instalación y comandos](docs/getting-started.md)
- [Cómo funciona](docs/how-it-works.md)
- [Quién hace qué](docs/roles-and-tools.md)
- [Publicar](docs/publishing.md)
- [Herramientas compatibles](docs/compatibility.md)
- [Cómo se hacen los cambios](docs/how-changes-are-made.md)
- [Toda la documentación](docs/all-docs.md)

[Cómo contribuir](CONTRIBUTING.md) · [Licencia](LICENSE)

<!-- The demo video address lives only here. -->
[demo-video]: ../../releases/download/v0.1.0/planet-short.mp4
