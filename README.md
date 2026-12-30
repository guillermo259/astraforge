<a id="readme-top"></a>

[![Contributors][contributors-shield]][contributors-url]
[![Forks][forks-shield]][forks-url]
[![Stargazers][stars-shield]][stars-url]
[![Issues][issues-shield]][issues-url]
[![License][license-shield]][license-url]

<br />
<div align="center">
  <a href="https://github.com/guillermo259/astraforge">
    <img src="public/art/logo-astraforge-dark.svg" alt="Logo de ASTRAFORGE" width="80" height="80">
  </a>

  <h3 align="center">ASTRAFORGE: Micro-Planta en Asteroides</h3>

  <p align="center">
    Juego 3D estilizado de automatización y construcción de fábricas en el navegador.
    <br />
    <a href="https://github.com/guillermo259/astraforge"><strong>Explorar el código »</strong></a>
    <br />
    <br />
    <a href="https://lab.ggermo.dev/astraforge/">Ver demo</a>
    &middot;
    <a href="https://github.com/guillermo259/astraforge/issues/new?labels=bug">Reportar un error</a>
    &middot;
    <a href="https://github.com/guillermo259/astraforge/issues/new?labels=enhancement">Proponer una función</a>
  </p>
</div>

<!-- ÍNDICE -->
<details>
  <summary>Índice</summary>
  <ol>
    <li>
      <a href="#acerca-del-proyecto">Acerca del proyecto</a>
      <ul><li><a href="#construido-con">Construido con</a></li></ul>
    </li>
    <li>
      <a href="#primeros-pasos">Primeros pasos</a>
      <ul>
        <li><a href="#requisitos">Requisitos</a></li>
        <li><a href="#instalación">Instalación</a></li>
      </ul>
    </li>
    <li><a href="#uso">Uso</a></li>
    <li><a href="#roadmap">Roadmap</a></li>
    <li><a href="#contribuir">Contribuir</a></li>
    <li><a href="#licencia">Licencia</a></li>
    <li><a href="#contacto">Contacto</a></li>
    <li><a href="#agradecimientos">Agradecimientos</a></li>
  </ol>
</details>

## Acerca del proyecto

[![Arte de ASTRAFORGE: fábrica sobre un asteroide][product-screenshot]](https://lab.ggermo.dev/astraforge/)

ASTRAFORGE es un juego de fábricas en 3D que se juega en el navegador, sin instalar nada. Construyes una planta de producción sobre cuatro asteroides con recursos distintos: hierro, hielo, silicio y titanio.

Características principales:

- 4 islas asteroidales con 7 niveles de tecnología (del 0 al 6). Las cuotas están calculadas para unas 3 horas de juego, con 1 o 2 líneas por producto.
- 12 recursos con silueta 3D propia y 25 estructuras:
  - **Logística:** Riel Mk.I/Mk.II (mejora en sitio), Divisor, Clasificador (Filtro), Mezclador, Puente Magnético (hasta 4 celdas entre islas) y Silo Buffer (nivel físico en 3D).
  - **Producción:** Extractor Mk.I/Mk.II, Fundidora, Prensa Hidráulica, Licuador Criogénico, Ensamblador, Sintetizador de Plasma, Refinería Cuántica, Reciclador, Eyector al Vacío (borde exterior) y Forja Estelar.
  - **Energía, defensa y endgame:** Panel Solar (+25 % en el borde), Batería Iónica, Reactor Criotérmico, Baliza Overclock, Relé de Energía, Escudo Deflector, Plataforma Dron y Faro Orbital de 4 etapas en el Hub.
- Ciclo solar y eclipses, y eventos espaciales que se pueden activar o desactivar: Ráfaga Solar, Asteroide de Paso y Lluvia de Micrometeoritos.
- Blueprints para capturar un área construida, con 3 presets incluidos.
- Progreso offline de hasta 8 horas, basado en la tasa real medida.
- 15 logros y Ascensión (Prestigio), que conserva los blueprints.
- Audio procedural con Web Audio API.
- Guardado en el navegador (localStorage), con exportar e importar la partida en JSON.

<p align="right">(<a href="#readme-top">volver arriba</a>)</p>

### Construido con

[![TypeScript][typescript-shield]][typescript-url]
[![Three.js][threejs-shield]][threejs-url]
[![Vite][vite-shield]][vite-url]
[![Vitest][vitest-shield]][vitest-url]
[![Node.js][nodejs-shield]][nodejs-url]
[![GitHub Actions][github-actions-shield]][github-actions-url]

<p align="right">(<a href="#readme-top">volver arriba</a>)</p>

## Primeros pasos

### Requisitos

- Node.js 22.18 o superior, que incluye npm.
- Git, para clonar el repositorio.
- Un navegador moderno con WebGL para jugar.

<p align="right">(<a href="#readme-top">volver arriba</a>)</p>

### Instalación

Ejecuta estos comandos en una terminal:

```bash
git clone https://github.com/guillermo259/astraforge.git
cd astraforge
npm install
npm run dev
```

Después abre en el navegador la dirección que muestra Vite, normalmente `http://localhost:5173`.

Scripts disponibles:

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm test` | Pruebas de simulación y renderizado con Vitest |
| `npm run bench` | Medición de CPU con Node.js 22.18+ |
| `npm run build` | Compila a `dist/`, lista para GitHub Pages |

### Despliegue en GitHub Pages

El archivo `.github/workflows/deploy.yml` se ejecuta al hacer push a `main`: corre `npm test` y `npm run build`, y publica `dist/` en GitHub Pages.

<p align="right">(<a href="#readme-top">volver arriba</a>)</p>

## Uso

### Controles

| Control | Acción |
|---|---|
| Clic izq. / arrastrar | Construir, trazar rieles con curvas automáticas o mejorar Mk.I → Mk.II |
| Clic der. arrastrar | Orbitar la cámara (un clic corto borra la estructura bajo el cursor) |
| Clic medio / WASD / flechas | Desplazar la cámara |
| Rueda | Zoom |
| R | Girar la pieza bajo el cursor, la vista previa o el blueprint |
| Q | Pipeta: copia la estructura bajo el cursor |
| E / clic en Filtro | Cambiar el recurso filtrado |
| X | Modo demolición (100 % de reembolso) |
| B | Capturar un blueprint de un área |
| Ctrl+Z | Deshacer (hasta 60 acciones) |
| Espacio / F | Pausa / velocidad 1× o 2× |
| 1–9, 0 | Atajos de construcción |

### Guía interactiva

El menú permite iniciar o continuar una partida, consultar los controles y ajustar sonido, gráficos y guía. El motor 3D se carga al entrar en la partida. El logotipo superior guarda la fábrica y vuelve al menú.

La guía viene activada por defecto. En las fases 0 a 2 propone rutas concretas para entregar lingotes, placas y refrigerante. Desde la fase 3 se adapta a las máquinas construidas e indica qué recursos faltan. El botón **Centrar** lleva la cámara a la casilla marcada. Puedes omitir un paso, o cerrar la guía y recuperarla con el libro de la barra superior. En **Ajustes → Repasar la guía de esta fase** se vuelven a mostrar los pasos pendientes que omitiste.

### Gráficos

Materiales PBR con texturas generadas por código, iluminación por entorno, sombras del sol, reflejo plano en las plataformas, luz volumétrica, bloom, corrección de color según día, eclipse o ráfaga, decoración por instancias en los asteroides y brazos robóticos con esqueleto. Desmarcar «Gráficos altos» en Ajustes quita reflejos, luz volumétrica, bloom, sombras, entorno y relieve.

Las sombras se actualizan hasta 30 veces por segundo. En pantallas de alta densidad, el bloom se calcula a resolución CSS. En calidad baja también se desactiva el desenfoque de los paneles. Si una partida arranca en calidad baja, el juego prepara las texturas de relieve, la iluminación de entorno y el posprocesado al activar los gráficos altos por primera vez.

### Medir el rendimiento

Ejecuta `npm run bench` en el mismo equipo y con la misma versión de Node.js para comparar cambios. El script usa una partida inicial de 3 estructuras y una fábrica de 304 con las cuatro islas ocupadas. Desactiva los eventos aleatorios, usa los modelos clásicos y no toca las partidas guardadas del navegador.

Cada tiempo es la mediana de siete tandas tras dos de calentamiento. Se mide la carga de una partida ya deserializada, un paso de simulación y la sincronización de edificios y recursos con Three.js. También se cuentan los búferes de matrices marcados para actualizar en un fotograma sin cambios de construcción. Las mediciones excluyen el dibujo WebGL y la interfaz. Para medir FPS hace falta ejecutar el juego en el navegador.

<p align="right">(<a href="#readme-top">volver arriba</a>)</p>

## Roadmap

- [x] 4 islas asteroidales con 7 niveles de tecnología
- [x] 12 recursos y 25 estructuras
- [x] Ciclo solar y eclipses
- [x] Eventos espaciales activables
- [x] Blueprints con 3 presets incluidos
- [x] Progreso offline de hasta 8 horas
- [x] 15 logros y Ascensión (Prestigio)
- [x] Audio procedural con Web Audio API
- [x] Guardado local con exportar e importar en JSON
- [x] Guía interactiva por fases
- [x] Ajustes gráficos y benchmark de CPU
- [x] Despliegue automático en GitHub Pages

<p align="right">(<a href="#readme-top">volver arriba</a>)</p>

## Contribuir

1. Haz un fork del proyecto
2. Crea tu rama (`git checkout -b feature/nueva-funcion`)
3. Confirma tus cambios (`git commit -m 'feat: agregar nueva función'`)
4. Sube tu rama (`git push origin feature/nueva-funcion`)
5. Abre un Pull Request

<p align="right">(<a href="#readme-top">volver arriba</a>)</p>

## Licencia

El código se distribuye bajo la licencia MIT. Consulta el archivo [`LICENSE`](LICENSE) para más información.

Excepciones:

- Los modelos 3D de `public/models/kenney-space-kit/` son de Kenney y se distribuyen bajo CC0. Su archivo `License.txt` se mantiene junto a ellos.
- El logo y la imagen de `public/art/` no están cubiertos por MIT. Todos los derechos están reservados.

<p align="right">(<a href="#readme-top">volver arriba</a>)</p>

## Contacto

guillermo259

Enlace del proyecto: [https://github.com/guillermo259/astraforge](https://github.com/guillermo259/astraforge)

<p align="right">(<a href="#readme-top">volver arriba</a>)</p>

## Agradecimientos

* [Space Kit de Kenney](https://kenney.nl/assets/space-kit): modelos 3D low-poly con licencia CC0. Se pueden apagar en Ajustes → «Modelos 3D nuevos». Ver `public/models/kenney-space-kit/License.txt`.
* [Three.js](https://threejs.org/)
* [Img Shields](https://shields.io)
* [GitHub Pages](https://pages.github.com)

<p align="right">(<a href="#readme-top">volver arriba</a>)</p>

<!-- ENLACES Y RECURSOS -->
[contributors-shield]: https://img.shields.io/github/contributors/guillermo259/astraforge.svg?style=for-the-badge
[contributors-url]: https://github.com/guillermo259/astraforge/graphs/contributors
[forks-shield]: https://img.shields.io/github/forks/guillermo259/astraforge.svg?style=for-the-badge
[forks-url]: https://github.com/guillermo259/astraforge/network/members
[stars-shield]: https://img.shields.io/github/stars/guillermo259/astraforge.svg?style=for-the-badge
[stars-url]: https://github.com/guillermo259/astraforge/stargazers
[issues-shield]: https://img.shields.io/github/issues/guillermo259/astraforge.svg?style=for-the-badge
[issues-url]: https://github.com/guillermo259/astraforge/issues
[product-screenshot]: public/art/orbita.webp
[typescript-shield]: https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white
[typescript-url]: https://www.typescriptlang.org/
[threejs-shield]: https://img.shields.io/badge/Three.js-000000?style=for-the-badge&logo=threedotjs&logoColor=white
[threejs-url]: https://threejs.org/
[vite-shield]: https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white
[vite-url]: https://vitejs.dev/
[vitest-shield]: https://img.shields.io/badge/Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white
[vitest-url]: https://vitest.dev/
[nodejs-shield]: https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white
[nodejs-url]: https://nodejs.org/
[github-actions-shield]: https://img.shields.io/badge/GitHub_Actions-2088FF?style=for-the-badge&logo=githubactions&logoColor=white
[github-actions-url]: https://github.com/features/actions
[license-shield]: https://img.shields.io/github/license/guillermo259/astraforge.svg?style=for-the-badge
[license-url]: https://github.com/guillermo259/astraforge/blob/main/LICENSE
