# ShortForge

Un equipo portable de agentes de IA para producir videos cortos verticales, con
una persona aprobando todo lo que se publica.

[Read in English](README.md)

> **Estado: esqueleto inicial.** Hoy cubre idea, investigación, guion y los
> controles de esos pasos. El render, la publicación, las métricas y las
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

Necesita Node 20 o más nuevo.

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
| `check` | Valida `work/<id>/` contra los schemas y las reglas de datos y aprobación. |
| `status` (o `estado`) | Lista los trabajos. |
| `eval --offline` | Corre casos grabados que los controles tienen que aceptar o rechazar. |

Probalo con el canal de ejemplo, que es ficticio:
`shortforge check --dir examples/demo-channel`.

## Más

Código y documentación están en inglés. Ver [soporte por herramienta](docs/support.md),
[CONTRIBUTING.md](CONTRIBUTING.md) y la licencia [Apache-2.0](LICENSE).
