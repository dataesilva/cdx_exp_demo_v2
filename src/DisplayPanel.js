/**
 * DisplayPanel — a small on-screen panel to choose what is drawn on the stage:
 *   Cloud    the original depthproj point cloud (off by default)
 *   Chassis  the twin's open frame as filmed (on by default)
 *   Panels   the twin's exterior panels (off by default)
 *   Look     the twin's materials: v2 (materials, default) or v1 (simple)
 * Initial values come from `initial` (main.js reads them from the address:
 * ?cloud=1&chassis=0&panels=1&look=v1). Flat-screen only: a DOM overlay is not
 * visible in the headset.
 *
 * @param {{ initial: { cloud:boolean, chassis:boolean, panels:boolean, look:string },
 *           looks: Array<{id:string,label:string}>,
 *           onCloud:(on:boolean)=>void, onAddon:(name:string,on:boolean)=>void,
 *           onLook:(id:string)=>void }} opts
 */
export function createDisplayPanel({ initial, looks, onCloud, onAddon, onLook }) {
  const panel = document.createElement('div');
  panel.id = 'display-panel';
  Object.assign(panel.style, {
    position: 'fixed', top: '16px', left: '16px', zIndex: 10,
    padding: '10px 12px', display: 'none',
    background: 'rgba(20,23,28,0.82)', border: '1px solid rgba(255,255,255,0.12)',
    borderRadius: '12px', backdropFilter: 'blur(6px)',
    boxShadow: '0 8px 28px rgba(0,0,0,0.45)', color: '#e6e6e6',
    font: '12px system-ui, sans-serif',
  });
  panel.innerHTML = '<div style="font-weight:600;margin-bottom:6px">Display</div>';

  function row(el, text, title) {
    const label = document.createElement('label');
    Object.assign(label.style, { display: 'flex', alignItems: 'center', gap: '6px', margin: '4px 0', cursor: 'pointer' });
    label.title = title;
    label.append(el, document.createTextNode(text));
    panel.appendChild(label);
  }
  function checkbox(text, title, checked, onChange) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = checked;
    box.addEventListener('change', () => onChange(box.checked));
    row(box, text, title);
    return box;
  }

  const status = document.createElement('div');
  Object.assign(status.style, { marginTop: '6px', color: '#9aa3ad', minHeight: '1em' });

  checkbox('Cloud', 'The original depth-camera point cloud', initial.cloud, async (on) => {
    status.textContent = on ? 'Loading the cloud…' : '';
    await onCloud(on);
    status.textContent = '';
  });
  checkbox('Chassis', 'The open frame as filmed', initial.chassis, (on) => onAddon('chassis', on));
  checkbox('Panels', 'Exterior panels, modelled from public photos (never filmed)', initial.panels,
    (on) => onAddon('panels', on));

  const select = document.createElement('select');
  for (const l of looks) {
    const o = document.createElement('option');
    o.value = l.id;
    o.textContent = l.label;
    select.appendChild(o);
  }
  select.value = initial.look;
  Object.assign(select.style, {
    background: 'rgba(255,255,255,0.08)', color: '#e6e6e6', font: '12px system-ui',
    border: '1px solid rgba(255,255,255,0.18)', borderRadius: '6px', padding: '2px 4px',
  });
  select.addEventListener('change', () => onLook(select.value));
  const lookRow = document.createElement('div');
  Object.assign(lookRow.style, { display: 'flex', alignItems: 'center', gap: '6px', margin: '6px 0 0' });
  lookRow.append(document.createTextNode('Look'), select);
  panel.appendChild(lookRow);
  panel.appendChild(status);
  document.body.appendChild(panel);

  return {
    setVisible(v) { panel.style.display = v ? '' : 'none'; },
    setStatus(text) { status.textContent = text || ''; },
  };
}
