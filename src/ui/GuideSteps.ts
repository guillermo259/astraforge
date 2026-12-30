import { BUILDINGS, RESOURCES } from '../core/Recipes.ts';
import type { Simulation } from '../core/Simulation.ts';
import type { BuildingType, Direction, ResourceId } from '../core/Types.ts';

export interface GuideStep {
  title: string;
  text: string;
  tool?: BuildingType;
  cell?: [number, number];
  direction?: Direction;
  target?: 'objective' | 'pause';
  done?: boolean;
  action?: 'next' | 'finish' | 'rotate' | 'clear' | 'repair';
}

export const headings = ['sur', 'este', 'norte', 'oeste'];

/** Only the user's explicit skips are stored. Re-evaluate the actual factory after undo or import. */
export function phaseSteps(sim: Simulation): GuideStep[] {
  const buildings = sim.grid.getAllBuildings();
  const count = (type: BuildingType) => {
    let n = 0;
    for (const b of buildings) if (b.type === type && !b.damaged) n++;
    return n;
  };
  const delivered = (id: ResourceId) => sim.lifetimeDelivered[id] > sim.tierBaseline[id];
  const build = (tool: BuildingType, title: string, text: string, done = count(tool) > 0): GuideStep =>
    ({ tool, title, text, done });
  const extract = (resource: ResourceId, title: string, text: string): GuideStep => {
    const active = buildings.some(b => !b.damaged && (b.type === 'extractor' || b.type === 'extractor_mk2')
      && sim.grid.getDeposit(b.x, b.z) === resource);
    const step = build('extractor', title, text, active);
    if (!active) {
      for (const c of sim.grid.cells.values()) {
        if (c.deposit !== resource || c.building) continue;
        step.cell = [c.x, c.z];
        break;
      }
    }
    return step;
  };
  const at = (tool: BuildingType, x: number, z: number, direction: Direction, title: string, text: string, alternative: boolean): GuideStep => {
    const b = sim.grid.getCell(x, z)?.building;
    const matches = b && (b.type === tool || BUILDINGS[b.type].upgradesFrom === tool);
    const cell: [number, number] = [x, z];
    if (alternative) return { title, text, done: true };
    if (b && !matches) return {
      title: 'Casilla ocupada', cell, action: 'clear',
      text: 'Usa X y toca la casilla marcada para recuperar el coste. Si prefieres conservar tu diseño, omite este paso.',
    };
    if (b?.damaged) return { title: 'Repara la máquina', cell, action: 'repair', text: 'En modo de construcción, toca la pieza dañada para reactivarla.' };
    if (b && b.dir !== direction) return {
      title: 'Gira la salida', cell, action: 'rotate',
      text: `Apunta a la pieza y pulsa R hasta orientarla al ${headings[direction]}. También puedes usar el botón de abajo.`,
    };
    return { tool, title, text, direction, cell, done: Boolean(b) };
  };
  // After the factory branches out, follow the player's machine rather than a fixed layout.
  const supply = (tool: BuildingType, product: ResourceId): GuideStep => {
    const machines = buildings.filter(b => b.type === tool && !b.damaged);
    const machine = machines[0];
    const done = delivered(product) || machines.some(b => b.processedCount > 0);
    if (done || !machine) return { title: '', text: '', done: true };
    const missing = sim.getMissingInputs(machine).map(id => RESOURCES[id].name.toLowerCase());
    const text = missing.length
      ? `Usa rieles para llevar ${missing.join(' y ')} a la máquina marcada. Con un divisor puedes repartir una línea entre dos destinos. Deja libre la salida.`
      : 'Ya tiene los materiales. Espera a que termine el ciclo. Si falta energía, añade paneles solares.';
    return { title: 'Alimenta la máquina', text, cell: [machine.x, machine.z] };
  };
  const first = (resource: ResourceId, title: string, text: string): GuideStep => ({
    title, text, cell: [0, 0], done: delivered(resource),
  });
  const finish = (title: string, text: string): GuideStep => ({ title, text, target: 'objective', action: 'finish' });

  switch (sim.tier) {
    case 0: {
      const ready = delivered('ingot');
      const extractor = at('extractor', -4, 0, 1, 'Recupera el extractor', 'Coloca un extractor sobre el hierro marcado.', ready);
      const feeder = at('rail', -3, 0, 1, 'Mueve el mineral', 'Coloca el primer riel junto al extractor.', ready);
      return [
        { title: 'Del hierro al Hub', text: 'El extractor naranja saca hierro. El riel lo mueve hacia la torre central, el Hub. Vamos a convertirlo en lingotes antes de entregarlo.', cell: [-4, 0], action: 'next', done: ready },
        !extractor.done ? extractor : !feeder.done ? feeder : at('smelter', -2, 0, 1, 'Funde el hierro', 'Coloca la fundidora en la casilla marcada, justo después del riel. Cada mineral se convertirá en un lingote.', ready),
        at('rail', -1, 0, 1, 'Conecta el Hub', 'Coloca un riel en el hueco entre la fundidora y la torre azul. El Hub recibe los lingotes y te paga créditos.', ready),
        first('ingot', 'Tu primera entrega', 'Sigue el lingote hasta la torre. La línea funciona sola. Si no llega, comprueba las flechas de salida y gira las piezas con R.'),
        finish('¡Línea en marcha!', 'Entrega 60 lingotes. Pulsa F para ir al doble de velocidad o monta otra línea. La guía volverá al desbloquear la prensa.'),
      ];
    }
    case 1: {
      const ready = delivered('plate');
      return [
        build('solar', 'Amplía la red eléctrica', 'Coloca un panel solar en un borde libre. Allí genera un 25 % más de energía.'),
        at('extractor', -2, 3, 1, 'Abre otra línea', 'Extrae hierro en el nodo marcado. Mantén la línea anterior para entregar también lingotes.', ready),
        at('smelter', -1, 3, 1, 'Prepara más lingotes', 'Coloca otra fundidora junto al nuevo extractor. Las máquinas contiguas pueden pasarse materiales directamente.', ready),
        at('press', 0, 3, 2, 'Fabrica placas', 'Coloca la prensa a la salida de la fundidora. Debe enviar las placas al norte, hacia la torre.', ready),
        at('rail', 0, 2, 2, 'Transporta las placas', 'Pon un riel junto a la prensa, en dirección al Hub.', ready),
        at('rail', 0, 1, 2, 'Cierra la conexión', 'Coloca el último riel para entregar las placas al Hub.', ready),
        first('plate', 'Comprueba la prensa', 'Sigue la primera placa hasta el Hub. Si falta energía, añade paneles solares en los bordes.'),
        finish('Dos líneas en paralelo', 'Entrega 300 placas y mantén 22 lingotes por minuto durante 10 segundos. El panel de objetivos indica cuánto falta.'),
      ];
    }
    case 2: {
      const ready = delivered('coolant');
      return [
        build('battery', 'Prepárate para el eclipse', 'Instala dos baterías en casillas libres. Almacenan el excedente solar y se descargan durante el eclipse.', count('battery') >= 2),
        at('extractor', 11, -1, 3, 'Extrae hielo', 'Centra la vista en la isla del este. Coloca un extractor sobre el hielo y orienta su salida al oeste.', ready),
        at('liquifier', 10, -1, 3, 'Produce refrigerante', 'Coloca el licuador junto al extractor para transformar el hielo en refrigerante.', ready),
        at('rail', 9, -1, 3, 'Acércate al borde', 'Mueve el refrigerante hacia el borde de la Isla Criogénica.', ready),
        at('rail', 5, -1, 3, 'Prepara la recepción', 'Coloca un riel en el borde del asteroide principal. Será el destino del puente.', ready),
        at('bridge', 8, -1, 3, 'Cruza el vacío', 'Instala el puente en el borde de la isla helada. Debe apuntar al riel que acabas de colocar.', ready),
        ...[4, 3, 2, 1].map(x => at('rail', x, -1, 3, 'Traza el tramo final', 'Desde la casilla marcada, arrastra hacia el oeste hasta la fila del Hub. También puedes colocar los rieles de uno en uno.', ready)),
        at('rail', 0, -1, 0, 'Gira hacia el Hub', 'Coloca el último riel mirando al sur para que el refrigerante entre en la torre.', ready),
        first('coolant', 'Comprueba el puente', 'Sigue el refrigerante desde la isla helada hasta el Hub. El arco azul debe cruzar el vacío.'),
        finish('Primera etapa del Faro', 'Entrega 500 refrigerantes y otras 400 placas. Mantén activas las dos baterías para completar la fase.'),
      ];
    }
    case 3:
      return [
        extract('silicon', 'Explora el anillo oeste', 'Extrae silicio en la isla marcada. Usa un puente en el borde este para llevarlo al asteroide principal.'),
        build('assembler', 'Ensambla circuitos', 'Alimenta el ensamblador por dos lados con silicio y placas. Su salida debe llegar al Hub.'),
        supply('assembler', 'circuit'),
        build('filter', 'Separa los materiales', 'Coloca un filtro en una línea mixta. Pulsa E sobre él para elegir el recurso que saldrá por la derecha.'),
        first('circuit', 'Entrega un circuito', 'Une la salida del ensamblador al Hub. Si una cinta se satura, coloca un riel II encima del riel I.'),
        finish('Mantén el ritmo', 'Entrega 600 circuitos y mantén 16 por minuto durante 12 segundos. Amplía la producción de placas si el ensamblador se detiene.'),
      ];
    case 4:
      return [
        build('reactor', 'Energía para el eclipse', 'Instala un reactor y aliméntalo con refrigerante o plasma. Genera 95 MW mientras tenga combustible.'),
        build('synthesizer', 'Sintetiza plasma', 'Lleva un lingote y un refrigerante al sintetizador por lados distintos. Reserva refrigerante para el reactor.'),
        supply('synthesizer', 'plasma'),
        first('plasma', 'Transporta las células', 'Conecta el sintetizador al Hub. Puedes mejorar los extractores existentes con una perforadora II sin perder su orientación.'),
        finish('Estabiliza la producción', 'Entrega 700 células de plasma y mantén 18 por minuto durante 12 segundos. Revisa la energía y el combustible del reactor.'),
      ];
    case 5: {
      const refinery = buildings.find(b => b.type === 'refinery' && !b.damaged);
      const outlet = refinery && sim.grid.getNeighbor(refinery.x, refinery.z, refinery.dir);
      const filter = build('filter', 'Desvía la escoria',
        'Pon un filtro a la salida de la refinería. La escoria sale a la derecha y las obleas siguen recto. Cambia el recurso con E si hace falta.',
        delivered('wafer') || buildings.some(b => b.type === 'filter' && b.filterResource === 'slag' && !b.damaged &&
          (b === outlet?.building || b.processedCount > 0)));
      if (outlet && !outlet.building) {
        filter.cell = [outlet.x, outlet.z];
        filter.direction = refinery!.dir;
      }
      return [
        build('shield', 'Protege la fábrica', 'Instala un escudo cerca de tus máquinas. Intercepta micrometeoritos en un radio de cinco casillas.'),
        build('refinery', 'Refina obleas', 'Alimenta la refinería con silicio y plasma. Cada ciclo genera una oblea y una unidad de escoria.'),
        supply('refinery', 'wafer'),
        filter,
        build('vent', 'Evita los atascos', 'Lleva la escoria a un eyector en el borde o usa un reciclador para recuperar hierro.', buildings.some(b => !b.damaged && (b.type === 'recycler' || (b.type === 'vent' && sim.grid.getCell(b.x, b.z)?.isEdge)))),
        first('wafer', 'Envía las obleas', 'Conecta la salida recta del filtro al Hub. Vigila que la escoria no bloquee la refinería.'),
        finish('Completa la síntesis', 'Entrega 600 obleas y mantén 16 por minuto durante 15 segundos. Usa una baliza cerca de la refinería si necesitas más velocidad.'),
      ];
    }
    default:
      return [
        extract('titanium', 'Explora el cráter norte', 'Coloca un extractor en el titanio marcado. Conecta su salida a la forja o cruza el vacío con un puente.'),
        build('starforge', 'Forja núcleos estelares', 'Alimenta la forja con titanio, obleas y plasma. Usa tres entradas y deja libre la salida.'),
        supply('starforge', 'starcore'),
        build('drone_pad', 'Despliega drones', 'Coloca una plataforma y conecta la salida de la forja. Los drones entregan los núcleos directamente al Hub.'),
        first('starcore', 'Sigue el primer vuelo', 'La plataforma agrupa hasta cuatro unidades. Comprueba que el primer núcleo llegue a la torre.'),
        finish('Enciende el Faro Orbital', 'Entrega 900 circuitos, 400 obleas y 400 núcleos con una plataforma activa. Tras encender el Faro podrás ascender.'),
      ];
  }
}

export function currentStep(sim: Simulation) {
  if (!sim.settings.guideEnabled || sim.beaconComplete) return null;
  const steps = phaseSteps(sim);
  const index = steps.findIndex((s, i) => i >= (sim.settings.guideStep ?? 0) && !s.done);
  if (index < 0) return null;
  const step = steps[index];
  if (sim.paused && !step.tool && !step.action) {
    return { step: { title: 'Producción en pausa', text: 'Pulsa Espacio o el botón de reproducción para que los materiales avancen.', target: 'pause' } as GuideStep, index, total: steps.length };
  }
  return { step, index, total: steps.length };
}
