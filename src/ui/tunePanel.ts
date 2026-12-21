import {
  DEFAULT_CAMERA_PARAMS,
  DEFAULT_PHYSICS_PARAMS,
  type CameraParams,
  type PhysicsParams,
} from '../types';

interface SliderDef {
  label: string;
  target: 'physics' | 'camera';
  key: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
}

const SLIDERS: SliderDef[] = [
  { label: 'Top Speed', target: 'physics', key: 'maxSpeed', min: 15, max: 45, step: 1, unit: ' m/s' },
  { label: 'Acceleration', target: 'physics', key: 'engineAccel', min: 15, max: 60, step: 1 },
  { label: 'Steer Rate', target: 'physics', key: 'steerRate', min: 1.5, max: 5.0, step: 0.05 },
  { label: 'Lateral Grip', target: 'physics', key: 'lateralGrip', min: 4, max: 24, step: 0.5 },
  { label: 'Drift Grip', target: 'physics', key: 'driftGrip', min: 1.5, max: 10, step: 0.25 },
  { label: 'Arcade Gravity', target: 'physics', key: 'gravity', min: 12, max: 45, step: 1 },
  { label: 'Wall Bounce', target: 'physics', key: 'wallRestitution', min: 0, max: 0.9, step: 0.05 },
  { label: 'Cam Height (Idle)', target: 'camera', key: 'minHeight', min: 10, max: 26, step: 0.5 },
  { label: 'Cam Height (Fast)', target: 'camera', key: 'maxHeight', min: 20, max: 48, step: 0.5 },
  { label: 'Cam Look-Ahead', target: 'camera', key: 'lookAheadMax', min: 0, max: 18, step: 0.5 },
  { label: 'Cam Tilt Ratio', target: 'camera', key: 'pitchTiltRatio', min: 0.15, max: 0.9, step: 0.02 },
];

export function mountTunePanel(
  container: HTMLElement,
  resetBtn: HTMLElement,
  physics: PhysicsParams,
  camera: CameraParams,
): void {
  const inputs: Array<{ def: SliderDef; input: HTMLInputElement; valEl: HTMLSpanElement }> = [];

  const getVal = (def: SliderDef): number =>
    def.target === 'physics'
      ? (physics as unknown as Record<string, number>)[def.key]
      : (camera as unknown as Record<string, number>)[def.key];

  const setVal = (def: SliderDef, val: number): void => {
    if (def.target === 'physics') {
      (physics as unknown as Record<string, number>)[def.key] = val;
    } else {
      (camera as unknown as Record<string, number>)[def.key] = val;
    }
  };

  for (const def of SLIDERS) {
    const row = document.createElement('label');
    row.className = 'tune-row';

    const head = document.createElement('div');
    head.className = 'tune-row-head';

    const nameEl = document.createElement('span');
    nameEl.textContent = def.label;

    const valEl = document.createElement('span');
    valEl.textContent = `${getVal(def)}${def.unit ?? ''}`;

    head.append(nameEl, valEl);

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(def.min);
    input.max = String(def.max);
    input.step = String(def.step);
    input.value = String(getVal(def));

    input.addEventListener('input', () => {
      const v = Number(input.value);
      setVal(def, v);
      valEl.textContent = `${v}${def.unit ?? ''}`;
    });

    row.append(head, input);
    container.appendChild(row);
    inputs.push({ def, input, valEl });
  }

  resetBtn.addEventListener('click', () => {
    Object.assign(physics, DEFAULT_PHYSICS_PARAMS);
    Object.assign(camera, DEFAULT_CAMERA_PARAMS);
    for (const item of inputs) {
      const v = getVal(item.def);
      item.input.value = String(v);
      item.valEl.textContent = `${v}${item.def.unit ?? ''}`;
    }
  });
}
