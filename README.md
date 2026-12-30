ASTRAFORGE — Micro-Planta en Asteroides

Juego 3D estilizado de automatización y construcción de fábricas en navegador, desplegable estáticamente en GitHub Pages.

Características principales
4 islas asteroidales con 7 Tiers (0–6); las cuotas están calculadas para unas 3 horas con 1–2 líneas por producto:
Asteroide Primario (Hierro) · Isla Criogénica (Hielo) · Anillo de Silicio (Silicio) · Cráter de Titanio (Titanio).
12 recursos con silueta 3D única (InstancedMesh) y 25 estructuras:
Logística: Riel Mk.I/Mk.II (mejora en sitio), Divisor, Clasificador (Filtro), Mezclador, Puente Magnético (hasta 4 celdas entre islas) y Silo Buffer (nivel físico en 3D).
Producción: Extractor Mk.I/Mk.II, Fundidora, Prensa Hidráulica, Licuador Criogénico, Ensamblador, Sintetizador de Plasma, Refinería Cuántica, Reciclador, Eyector al Vacío (borde exterior) y Forja Estelar.
Energía, defensa y endgame: Panel Solar (+25% en borde), Batería Iónica, Reactor Criotérmico, Baliza Overclock, Relé de Energía, Escudo Deflector, Plataforma Dron y Faro Orbital de 4 etapas en el Hub.
Ciclo solar / eclipse, eventos espaciales (Ráfaga Solar, Asteroide de Paso, Lluvia de Micrometeoritos activable/desactivable), Blueprints AF2: con 3 presets incluidos, progreso offline (hasta 8 h basado en tasa real medida), 15 logros, Ascensión (Prestigio) que conserva blueprints, audio procedural Web Audio API, localStorage + exportar/importar JSON.
Desarrollo local
bash
npm install
npm run dev      # Servidor de desarrollo
npm test         # Pruebas unitarias de simulación (Vitest)
npm run build    # Compilación a dist/ lista para GitHub Pages
Controles
Control	Acción
Clic izq. / arrastrar	Construir / trazar rieles con auto-curvas / mejorar Mk.I → Mk.II
Clic der. arrastrar	Orbitar cámara (clic corto borra estructura bajo cursor)
Clic medio / WASD / Flechas	Panear cámara
Rueda	Zoom
R	Girar la pieza bajo el cursor, la vista previa o el blueprint
Q	Pipeta (copiar estructura bajo cursor)
E / clic en Filtro	Cambiar recurso filtrado
X	Modo demolición (100% de reembolso)
B	Capturar Blueprint de un área
Ctrl+Z	Deshacer (hasta 60 acciones)
Espacio / F	Pausa / Velocidad 1× o 2×
1–9, 0	Atajos de construcción
Despliegue en GitHub Pages

Incluye .github/workflows/deploy.yml: al hacer push a main, ejecuta npm test, npm run build y publica dist/ automáticamente en GitHub Pages.

## Gráficos

Materiales PBR con texturas generadas por código, iluminación por entorno, sombras del sol, reflejo plano en las plataformas, luz volumétrica, bloom, etalonaje de color según día/eclipse/ráfaga, decoración por instancias en los asteroides y brazos robóticos con esqueleto. Desmarcar "Gráficos altos" en Ajustes quita reflejos, luz volumétrica, bloom, sombras, entorno y relieve.

## Créditos de modelos

Los modelos 3D low-poly (activados por defecto; se apagan en Ajustes → "Modelos 3D nuevos") son del [Space Kit de Kenney](https://kenney.nl/assets/space-kit), licencia CC0. Ver `public/models/kenney-space-kit/License.txt`.

