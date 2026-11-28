const DAYS = ["Lun","Mar","Mié","Jue","Vie","Sáb","Dom"];
// Colores del sistema de Apple (Calendario/Recordatorios). El fondo, el texto y
// las variantes oscuras se derivan del mismo tono con buildColorFromHex().
const COLORS = ["#007AFF","#34C759","#FF9500","#FF2D55","#AF52DE","#30B0C7","#FF3B30","#5856D6","#A2845E"].map(h => buildColorFromHex(h));
// Un solo acento en toda la app (Mi Group): el azul de Mi Pizarra y Mi QR.
const ACCENT = "#0071E3";
const APP_URL = "https://lucianomejia.github.io/mi-horario/";
const STORAGE_KEY = "horario_planner_state_v1";

function showFatalError(msg){
  const b = document.getElementById('errBanner');
  if(!b) return;
  b.style.display = 'block';
  b.textContent = '⚠ ' + msg;
}
window.addEventListener('error', (e)=>{
  showFatalError('Ocurrió un error: ' + (e.message || 'desconocido'));
});
window.addEventListener('unhandledrejection', (e)=>{
  showFatalError('Ocurrió un error: ' + (e.reason && e.reason.message ? e.reason.message : e.reason));
});

// Escapa texto del usuario antes de meterlo en innerHTML. Importante porque
// los horarios pueden llegar desde un enlace compartido por otra persona.
function escapeHtml(v){
  return String(v == null ? '' : v)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

/* Avisos apilados al estilo Sonner: entran y salen por el mismo lado,
   con transiciones interrumpibles y máximo tres visibles. */
let toasts = [];
function showToast(msg){
  let host = document.querySelector('.toaster');
  if(!host){
    host = document.createElement('ol');
    host.className = 'toaster';
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  const t = document.createElement('li');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  t.style.setProperty('--i', 0);
  host.appendChild(t);
  toasts.unshift(t);
  layoutToasts();
  setTimeout(()=> dismissToast(t), 3200);
}
function layoutToasts(){
  toasts.forEach((el, i)=>{
    el.style.setProperty('--i', i);
    el.toggleAttribute('data-hidden', i >= 3);
  });
}
function dismissToast(t){
  if(!toasts.includes(t)) return;
  toasts = toasts.filter(x => x !== t);
  t.setAttribute('data-leaving', '');
  layoutToasts();
  setTimeout(()=> t.remove(), 420);
}

/* Diálogos: aparecen con scale(0.96) desde el centro, se cierran con Esc
   o tocando fuera, y devuelven el foco a donde estaba. */
const modalStack = [];
function presentModal(overlay, close){
  overlay._close = close;
  overlay._returnFocus = document.activeElement;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  document.body.appendChild(overlay);
  modalStack.push(overlay);
  requestAnimationFrame(()=>{
    overlay.classList.add('open');
    const target = overlay.querySelector('input, textarea, [data-act="ok"], [data-act="copy"], [data-act="link"], button');
    if(target && !overlay.querySelector('#modalInput')) target.focus({ preventScroll:true });
  });
}
function dismissModal(overlay){
  if(overlay._closing) return;
  overlay._closing = true;
  const i = modalStack.indexOf(overlay);
  if(i >= 0) modalStack.splice(i, 1);
  overlay.classList.remove('open');
  const done = ()=> overlay.remove();
  overlay.addEventListener('transitionend', (e)=>{ if(e.target === overlay) done(); });
  setTimeout(done, 320);
  const rf = overlay._returnFocus;
  if(rf && rf.focus && document.contains(rf)) rf.focus({ preventScroll:true });
}

function showConfirmModal({title, message, confirmText, danger, onConfirm}){
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-box">
      <h4>${escapeHtml(title)}</h4>
      <p>${escapeHtml(message)}</p>
      <div class="modal-actions">
        <button class="ghost" data-act="cancel">Cancelar</button>
        <button class="primary" data-act="ok" style="${danger?'background:var(--danger);':''}">${confirmText}</button>
      </div>
    </div>`;
  function close(){ dismissModal(overlay); }
  presentModal(overlay, close);
  overlay.addEventListener('click', (e)=>{ if(e.target===overlay) close(); });
  overlay.querySelector('[data-act="cancel"]').addEventListener('click', close);
  overlay.querySelector('[data-act="ok"]').addEventListener('click', ()=>{ close(); onConfirm(); });
}

function showPromptModal({title, message, initialValue, confirmText, onConfirm}){
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-box">
      <h4>${title}</h4>
      <p>${message}</p>
      <input type="text" id="modalInput" value="${(initialValue||'').replace(/"/g,'&quot;')}">
      <div class="modal-actions">
        <button class="ghost" data-act="cancel">Cancelar</button>
        <button class="primary" data-act="ok">${confirmText}</button>
      </div>
    </div>`;
  function close(){ dismissModal(overlay); }
  presentModal(overlay, close);
  const input = overlay.querySelector('#modalInput');
  setTimeout(()=>{ input.focus(); input.select(); }, 30);
  function confirmIt(){
    const val = input.value.trim();
    close();
    if(val) onConfirm(val);
  }
  overlay.addEventListener('click', (e)=>{ if(e.target===overlay) close(); });
  input.addEventListener('keydown', (e)=>{ if(e.key==='Enter') confirmIt(); if(e.key==='Escape') close(); });
  overlay.querySelector('[data-act="cancel"]').addEventListener('click', close);
  overlay.querySelector('[data-act="ok"]').addEventListener('click', confirmIt);
}

function encodePayload(obj){
  const compact = JSON.stringify({
    n: obj.name || '',
    r: (obj.rows || []).map(r => [
      r.course || '',
      r.group || '',
      r.day || '',
      r.start || '',
      r.end || '',
      r.room || '',
      r.professor || '',
      r.enabled === false ? 0 : 1
    ].join(',')),
    c: Object.entries(obj.colorOverrides || {}).filter(([, value]) => value).map(([key, value]) => `${key},${value}`),
    s: Object.entries(obj.s || obj.selection || {}).map(([course, choice]) => `${course},${choice}`),
    o: (typeof obj.o === 'number' ? obj.o : (typeof obj.opt === 'number' ? obj.opt : 0))
  });
  const encoded = btoa(unescape(encodeURIComponent(compact)));
  return encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function decodePayloadCode(code){
  if(typeof code !== 'string' || !code) return null;
  try{
    const normalized = code.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
    const decoded = decodeURIComponent(escape(atob(padded)));
    const parsed = JSON.parse(decoded);
    if(parsed && Array.isArray(parsed.r)){
      return {
        name: parsed.n || '',
        rows: parsed.r.map(rowStr => {
          const values = rowStr.split(',');
          return {
            course: values[0] || '',
            group: values[1] || '',
            day: values[2] || '',
            start: values[3] || '',
            end: values[4] || '',
            room: values[5] || '',
            professor: values[6] || '',
            enabled: values[7] !== '0'
          };
        }),
        colorOverrides: (parsed.c || []).reduce((acc, entry) => {
          const [key, value] = entry.split(',');
          if(key) acc[key] = value;
          return acc;
        }, {}),
        selection: (parsed.s || []).reduce((acc, entry) => {
          const idx = entry.indexOf(',');
          if(idx === -1) return acc;
          const course = entry.slice(0, idx);
          const choice = entry.slice(idx + 1);
          if(course) acc[course] = choice;
          return acc;
        }, {}),
        opt: (typeof parsed.o === 'number') ? parsed.o : 0
      };
    }
  }catch(e){}

  try{
    return JSON.parse(decodeURIComponent(code));
  }catch(e){
    try{ return JSON.parse(decodeURIComponent(escape(atob(code)))); }catch(err){ return null; }
  }
}
function getShareUrl(code){
  const base = window.location.href.split('#')[0].split('?')[0];
  return `${base}#share=${code}`;
}

function copyTextToClipboard(text){
  let copied = false;
  try{
    if(navigator.clipboard && navigator.clipboard.writeText){
      // Si el navegador niega el permiso, caemos a execCommand en vez de
      // dejar una promesa rechazada que muestra el banner de error.
      navigator.clipboard.writeText(text).catch(()=>{ try{ document.execCommand('copy'); }catch(e){} });
      copied = true;
    }
  }catch(e){}
  if(!copied){
    try{ copied = document.execCommand('copy'); }catch(e){}
  }
  return copied;
}

/* Compartir la página: menú nativo del sistema y, si no existe, copiar el enlace. */
async function shareApp(){
  const data = { title:'Mi Horario', text:'Arma tu horario ideal sin cruces y ajústalo arrastrando tus clases:', url:APP_URL };
  if(navigator.share){
    try{ await navigator.share(data); }
    catch(e){ if(e && e.name !== 'AbortError') showToast('No se pudo compartir'); }
    return;
  }
  try{ await navigator.clipboard.writeText(APP_URL); showToast('Enlace copiado'); }
  catch(e){ showToast(copyTextToClipboard(APP_URL) ? 'Enlace copiado' : 'Comparte este enlace: ' + APP_URL.replace('https://', '')); }
}

function showShareModal(){
  const proj = getActiveProject();
  // Selección por curso: course -> group (o 'único') para preservar la opción elegida
  const selectionMap = (Array.isArray(schedules) && schedules.length > 0)
    ? selectionOf(schedules[Math.max(0, Math.min(currentIdx, schedules.length - 1))].rows) : {};
  // Guardar la opción actual en el proyecto antes de compartir
  // No modificar la opción guardada del proyecto al compartir.
  // Enlaces compartidos siempre abrirán en la primera opción (o: 0).
  const payloadObj = { v:1, name: proj.name, rows: proj.rows, colorOverrides: proj.colorOverrides || {}, s: selectionMap, o: 0 };
  const code = encodePayload(payloadObj);

  const shareUrl = getShareUrl(code);
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:440px;">
      <h4>Compartir «${escapeHtml(proj.name)}»</h4>
      <p>Copia este enlace y envíaselo. Quien lo abra verá una pestaña nueva con este mismo horario.</p>
      <label style="display:block; font-family:'IBM Plex Mono',monospace; font-size:10px; text-transform:uppercase; letter-spacing:.05em; color:var(--ink-soft); margin-bottom:6px;">Enlace compartible</label>
      <textarea id="shareLink" readonly style="width:100%; height:70px; font-family:var(--font-mono); font-size:11px; padding:8px; border:1px solid var(--rule); border-radius:8px; background:var(--paper); color:var(--ink); resize:vertical; margin-bottom:14px; box-sizing:border-box;">${escapeHtml(shareUrl)}</textarea>
      <div class="modal-actions" style="justify-content:flex-end; flex-wrap:wrap;">
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="ghost" data-act="link">Copiar enlace</button>
          <button class="ghost" data-act="close">Cerrar</button>
        </div>
      </div>
    </div>`;
  function close(){ dismissModal(overlay); }
  presentModal(overlay, close);
  overlay.addEventListener('click', (e)=>{ if(e.target===overlay) close(); });
  overlay.querySelector('[data-act="close"]').addEventListener('click', close);
  overlay.querySelector('[data-act="link"]').addEventListener('click', ()=>{
    const ta = overlay.querySelector('#shareLink');
    ta.focus(); ta.select();
    const copied = copyTextToClipboard(shareUrl);
    showToast(copied ? 'Enlace copiado.' : 'No se pudo copiar el enlace.');
  });
}

// Qué grupo de cada materia tiene una combinación (para volver a encontrarla).
function selectionOf(rows){
  const sel = {};
  (rows || []).forEach(r => { sel[r.course] = (r.group && r.group !== 'único') ? r.group : (r.group || 'único'); });
  return sel;
}
function findScheduleIndex(sel){
  for(let i=0;i<schedules.length;i++){
    const sch = schedules[i].rows;
    const ok = Object.keys(sel).every(course => sch.some(r => r.course === course && ((r.group && r.group !== 'único' ? r.group : (r.group||'único')) === sel[course])));
    if(ok && new Set(sch.map(r => r.course)).size === Object.keys(sel).length) return i;
  }
  return -1;
}

function maybeImportSharedScheduleFromHash(){
  if(!window.location.hash.startsWith('#share=')) return;
  const payloadStr = window.location.hash.replace('#share=', '');
  const parsed = decodePayloadCode(payloadStr);
  if(!parsed || !Array.isArray(parsed.rows)){ showToast('El enlace compartido no tiene el formato esperado.'); return; }
  const newRows = parsed.rows.map(r => Object.assign(emptyRow(), r));
  const proj = {
    id: "p" + Date.now(),
    name: parsed.name || 'Horario compartido',
    rows: newRows,
    colorOverrides: parsed.colorOverrides || {},
    settings: defaultProjSettings()
  };
  state.projects.push(proj);
  state.activeId = proj.id;
  // Inicializar selectedOption del proyecto importado con el índice enviado antes de generar
  const optIndexInit = (typeof parsed.opt === 'number') ? parsed.opt : 0;
  proj.selectedOption = Math.max(0, Math.floor(optIndexInit));
  try{ saveState(); }catch(e){}
  renderTabs(); renderRows(); applySettings(); buildDrawerControls();
  resetCanvasView();
  currentIdx = proj.selectedOption;
  generate();
  // Si hay un mapa de selección, intentar encontrar una combinación que lo cumpla y usarla
  if(parsed && parsed.selection && typeof parsed.selection === 'object'){
    const found = findScheduleIndex(parsed.selection);
    if(found >= 0){ currentIdx = found; generate(); }
  }
  // Guardar la opción seleccionada en el proyecto importado
  try{ proj.selectedOption = currentIdx; saveState(); }catch(e){}
  history.replaceState({}, '', window.location.pathname + window.location.search);
  showToast('Horario importado desde un enlace compartido.');
}

let storageWorks = true;
const safeStorage = {
  get(key){
    try{ return localStorage.getItem(key); }
    catch(e){ storageWorks = false; return null; }
  },
  set(key, val){
    try{ localStorage.setItem(key, val); return true; }
    catch(e){ storageWorks = false; return false; }
  }
};

let state = loadState();
let schedules = [];
let currentIdx = 0;

function defaultTextStyles(){
  return {
    title:  { font:'sans',  size:1, color:'' },
    days:   { font:'sans',  size:1, color:'' },
    hours:  { font:'sans',  size:1, color:'' },
    legend: { font:'sans',  size:1, color:'' },
    blocks: { font:'sans',  size:1 }
  };
}
function defaultProjSettings(){
  return { hourStart: 7, hourEnd: 21, timeFormat: '24', includeWeekend: true, bgImage: '', bgMode: 'cover', bgOpacity: 1, bgDarken: false, text: defaultTextStyles() };
}
function defaultState(){
  return {
    projects: [{ id: "p"+Date.now(), name:"Horario 1", rows: [emptyRow(), emptyRow()], colorOverrides:{}, selectedOption: 0, settings: defaultProjSettings() }],
    activeId: null,
    settings: { dark: !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches), materiasCollapsed:false, styleCollapsed:false, fontScale:1, highContrast:false, reduceMotion:false }
  };
}
function emptyRow(){ return { course:"", day:"Lun", start:"08:00", end:"10:00", room:"", group:"", professor:"", enabled:true }; }

function loadState(){
  try{
    const raw = safeStorage.get(STORAGE_KEY);
    if(!raw) { const d = defaultState(); d.activeId = d.projects[0].id; return d; }
    const parsed = JSON.parse(raw);
    if(!parsed.projects || parsed.projects.length===0){ const d = defaultState(); d.activeId = d.projects[0].id; return d; }
    if(!parsed.activeId) parsed.activeId = parsed.projects[0].id;
    const defaults = defaultState();
    parsed.settings = Object.assign({}, defaults.settings, parsed.settings || {});
    parsed.projects.forEach(p=>{
      if(!p.colorOverrides) p.colorOverrides = {};
      if(typeof p.selectedOption !== 'number') p.selectedOption = 0;
      // Migrar ajustes por horario que antes eran globales
      const legacy = {};
      ['hourStart','hourEnd','timeFormat','includeSaturday','includeWeekend','bgImage','bgMode','bgOpacity','bgDarken'].forEach(k=>{
        if(k in parsed.settings){
          legacy[k] = parsed.settings[k];
          delete parsed.settings[k];
        }
      });
      p.settings = Object.assign({}, defaultProjSettings(), legacy, p.settings || {});
      if(typeof p.settings.includeWeekend !== 'boolean' && typeof p.settings.includeSaturday === 'boolean'){
        p.settings.includeWeekend = p.settings.includeSaturday;
      }
      delete p.settings.includeSaturday;
      // Estructura de letras por elemento (título, días, horas, leyenda, bloques)
      const dtext = defaultTextStyles();
      if(!p.settings.text || typeof p.settings.text !== 'object') p.settings.text = {};
      Object.keys(dtext).forEach(k=>{ p.settings.text[k] = Object.assign({}, dtext[k], p.settings.text[k] || {}); });
      // Migrar los ajustes de letras antiguos (globales) a cada elemento
      if('scheduleFont' in p.settings || 'scheduleFontSize' in p.settings || 'scheduleColor' in p.settings){
        const f = p.settings.scheduleFont || 'sans';
        const s = (typeof p.settings.scheduleFontSize === 'number') ? p.settings.scheduleFontSize : 1;
        const c = p.settings.scheduleColor || '';
        Object.keys(dtext).forEach(k=>{
          p.settings.text[k].font = f;
          p.settings.text[k].size = s;
          if('color' in p.settings.text[k]) p.settings.text[k].color = c;
        });
        delete p.settings.scheduleFont; delete p.settings.scheduleFontSize; delete p.settings.scheduleColor;
      }
      (p.rows||[]).forEach(r=>{
        if(r.section && !r.group) r.group = r.section;
        delete r.section;
        if(r.enabled === undefined) r.enabled = true;
      });
    });
    return parsed;
  }catch(e){ const d = defaultState(); d.activeId = d.projects[0].id; return d; }
}
function saveState(){
  const ok = safeStorage.set(STORAGE_KEY, JSON.stringify(state));
  const notice = document.getElementById('storageNotice');
  if(notice) notice.style.display = ok ? 'none' : 'block';
  return ok;
}

function getActiveProject(){ return state.projects.find(p=>p.id===state.activeId); }
function getProjSettings(){
  const p = getActiveProject();
  return (p && p.settings) ? p.settings : state.settings;
}
function getTextStyle(k){
  const ps = getProjSettings();
  if(!ps.text) ps.text = defaultTextStyles();
  if(!ps.text[k]) ps.text[k] = defaultTextStyles()[k] || {};
  return ps.text[k];
}

/* ---------- Tabs ---------- */
function renderTabs(){
  const bar = document.getElementById('tabsBar');
  bar.innerHTML = '';
  state.projects.forEach(p=>{
    const tab = document.createElement('div');
    tab.className = 'tab' + (p.id===state.activeId ? ' active' : '');
    tab.innerHTML = `<span class="tab-name">${escapeHtml(p.name)}</span>`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(p.id===state.activeId));
    tab.tabIndex = p.id===state.activeId ? 0 : -1;
    tab.title = 'Doble clic para renombrar';
    tab.addEventListener('keydown', (e)=>{ if(e.key==='Enter' || e.key===' '){ e.preventDefault(); tab.click(); } if(e.key==='F2') tab.dispatchEvent(new Event('dblclick')); });
    tab.addEventListener('click', (e)=>{
      if(e.target.classList.contains('tab-x')) return;
      state.activeId = p.id;
      // Restaurar la opción seleccionada de esta pestaña
      currentIdx = (typeof p.selectedOption === 'number') ? p.selectedOption : 0;
      resetCanvasView();
      saveState();
      renderTabs();
      renderRows();
      applySettings();
      buildDrawerControls();
      generate();
    });
    tab.addEventListener('dblclick', ()=>{
      showPromptModal({
        title: 'Renombrar horario',
        message: 'Escribe el nuevo nombre para esta pestaña.',
        initialValue: p.name,
        confirmText: 'Guardar',
        onConfirm: (newName)=>{ p.name = newName; saveState(); renderTabs(); generate(); }
      });
    });
    const xBtn = document.createElement('button');
    xBtn.className = 'tab-x';
    xBtn.textContent = '×';
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Eliminar ' + p.name);
    xBtn.title = 'Eliminar este horario';
    xBtn.addEventListener('click', (ev)=>{
      ev.stopPropagation();
      if(state.projects.length===1){ showToast('Debe existir al menos un horario.'); return; }
      showConfirmModal({
        title: 'Eliminar horario',
        message: `¿Eliminar "${p.name}"? Esta acción no se puede deshacer.`,
        confirmText: 'Eliminar',
        danger: true,
        onConfirm: ()=>{
          state.projects = state.projects.filter(pr=>pr.id!==p.id);
          if(state.activeId===p.id) state.activeId = state.projects[0].id;
          // Restaurar opción de la nueva pestaña activa
          const newActive = state.projects.find(pr=>pr.id===state.activeId);
          currentIdx = (newActive && typeof newActive.selectedOption === 'number') ? newActive.selectedOption : 0;
          saveState(); renderTabs(); renderRows(); applySettings(); buildDrawerControls(); generate();
        }
      });
    });
    tab.appendChild(xBtn);
    bar.appendChild(tab);
  });
  const addBtn = document.createElement('button');
  addBtn.className = 'add-tab';
  addBtn.textContent = '+';
  addBtn.type = 'button';
  addBtn.setAttribute('aria-label', 'Crear nuevo horario');
  addBtn.title = 'Crear nuevo horario';
  addBtn.addEventListener('click', ()=>{
    const n = state.projects.length + 1;
    const proj = { id:"p"+Date.now(), name:`Horario ${n}`, rows:[emptyRow(), emptyRow()], selectedOption: 0, settings: defaultProjSettings() };
    state.projects.push(proj);
    state.activeId = proj.id;
    resetCanvasView();
    saveState(); renderTabs(); renderRows(); applySettings(); buildDrawerControls(); generate();
  });
  bar.appendChild(addBtn);
}

/* ---------- Rows / builder ---------- */
function rowTemplate(data){
  const card = document.createElement('div');
  card.className = 'row-card' + (data.enabled === false ? ' row-disabled' : '');
  const activeDays = getActiveDays();
  const dayOptions = activeDays.includes(data.day) ? activeDays : [...activeDays, data.day];
  card.innerHTML = `
    <div class="row-head">
      <label class="row-toggle" title="Mostrar/ocultar esta materia del horario">
        <input type="checkbox" data-field="enabled" ${data.enabled === false ? '' : 'checked'}>
        <span class="slider"></span>
      </label>
      <input type="text" placeholder="Nombre de la materia (ej. Cálculo II)" data-field="course" value="${escapeHtml(data.course||'')}">
      <button class="remove-btn" type="button" title="Eliminar fila" aria-label="Eliminar fila">×</button>
    </div>
    <div class="row-fields">
      <div class="field"><label>Grupo</label><input type="text" placeholder="1" data-field="group" value="${escapeHtml(data.group||'')}"></div>
      <div class="field"><label>Día</label><select data-field="day">${dayOptions.map(d=>`<option value="${escapeHtml(d)}" ${d===data.day?'selected':''}>${escapeHtml(d)}</option>`).join('')}</select></div>
      <div class="field"><label>Inicio</label><input type="time" data-field="start" value="${escapeHtml(data.start||'08:00')}"></div>
      <div class="field"><label>Fin</label><input type="time" data-field="end" value="${escapeHtml(data.end||'10:00')}"></div>
      <div class="field"><label>Aula</label><input type="text" placeholder="B-204" data-field="room" value="${escapeHtml(data.room||'')}"></div>
      <div class="field"><label>Profesor(a)</label><input type="text" placeholder="Nombre" data-field="professor" value="${escapeHtml(data.professor||'')}"></div>
    </div>
  `;
  card.querySelectorAll('input, select').forEach(el=>{
    el.addEventListener('input', syncRowsFromDOM);
    el.addEventListener('change', syncRowsFromDOM);
  });
  card.querySelector('[data-field="enabled"]').addEventListener('change', (e)=>{
    card.classList.toggle('row-disabled', !e.target.checked);
  });
  card.querySelector('.remove-btn').addEventListener('click', ()=>{
    card.remove();
    syncRowsFromDOM();
  });
  return card;
}

function renderRows(){
  const proj = getActiveProject();
  const container = document.getElementById('rows');
  container.innerHTML = '';
  proj.rows.forEach(r=> container.appendChild(rowTemplate(r)));
}

function syncRowsFromDOM(){
  const proj = getActiveProject();
  const rows = [];
  document.querySelectorAll('#rows .row-card').forEach(card=>{
    rows.push({
      course: card.querySelector('[data-field="course"]').value,
      group: card.querySelector('[data-field="group"]').value,
      day: card.querySelector('[data-field="day"]').value,
      start: card.querySelector('[data-field="start"]').value,
      end: card.querySelector('[data-field="end"]').value,
      room: card.querySelector('[data-field="room"]').value,
      professor: card.querySelector('[data-field="professor"]').value,
      enabled: card.querySelector('[data-field="enabled"]').checked
    });
  });
  proj.rows = rows;
  saveState();
  generate();
}

function addRow(){
  document.getElementById('rows').appendChild(rowTemplate(emptyRow()));
  syncRowsFromDOM();
}

/* ---------- Schedule generation ---------- */
function toMin(t){ const [h,m]=t.split(':').map(Number); return h*60+m; }
function overlaps(a,b){ return a.day===b.day && toMin(a.start)<toMin(b.end) && toMin(b.start)<toMin(a.end); }
/* Combinaciones sin cruces: un grupo por materia. Una materia solo queda por fuera
   si ninguno de sus grupos cabe (así no aparecen opciones repetidas con una materia
   de menos). Se recorre con poda, para que muchas materias no congelen la página. */
const MAX_COMBOS = 3000, MAX_STEPS = 400000;
function buildCombos(groupsPerCourse){
  const n = groupsPerCourse.length, out = [];
  const fits = (rows, flat)=> rows.every(a => flat.every(b => a.course === b.course || !overlaps(a, b)));
  // free[k][g]: el grupo g de la materia k no choca con ningún grupo de las materias siguientes.
  const free = groupsPerCourse.map((groups, k)=> groups.map(g => groupsPerCourse.slice(k + 1).every(other => other.every(og => fits(g, og)))));
  let steps = 0;
  (function dfs(k, flat, skipped){
    if(out.length >= MAX_COMBOS || ++steps > MAX_STEPS) return;
    if(k === n){
      if(!flat.length) return;
      if(skipped.some(ci => groupsPerCourse[ci].some(g => fits(g, flat)))) return; // cabía: no es opción real
      out.push({ rows: flat, includedCourses: n - skipped.length });
      return;
    }
    const groups = groupsPerCourse[k];
    groups.forEach(g => { if(fits(g, flat)) dfs(k + 1, flat.concat(g), skipped); });
    // Dejarla por fuera solo tiene sentido si alguno de sus grupos podría chocar más adelante.
    if(!groups.some((g, gi) => free[k][gi] && fits(g, flat))) dfs(k + 1, flat, skipped.concat(k));
  })(0, [], []);
  return out;
}
function getActiveDays(){ return getProjSettings().includeWeekend ? DAYS : DAYS.slice(0,5); }
function hexToRgb(hex){
  const h = hex.replace('#','');
  const n = parseInt(h.length===3 ? h.split('').map(c=>c+c).join('') : h, 16);
  return { r:(n>>16)&255, g:(n>>8)&255, b:n&255 };
}
function hexToRgba(hex, alpha){
  const { r, g, b } = hexToRgb(hex);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r},${g},${b},${a})`;
}
function mixHex(hex, targetHex, weight){
  const a = hexToRgb(hex), b = hexToRgb(targetHex);
  const r = Math.round(a.r*weight + b.r*(1-weight));
  const g = Math.round(a.g*weight + b.g*(1-weight));
  const bl = Math.round(a.b*weight + b.b*(1-weight));
  return '#' + [r,g,bl].map(v=>v.toString(16).padStart(2,'0')).join('');
}
function buildColorFromHex(hex){
  return {
    bg: mixHex(hex, '#ffffff', 0.16),
    border: hex,
    text: mixHex(hex, '#000000', 0.72),
    dbg: mixHex(hex, '#000000', 0.32),
    dtext: mixHex(hex, '#ffffff', 0.72)
  };
}
function formatTimeStr(t){
  if(getProjSettings().timeFormat !== '12') return t;
  const [h,m] = t.split(':').map(Number);
  const period = h < 12 ? 'AM' : 'PM';
  let hh = h % 12; if(hh===0) hh = 12;
  return `${hh}:${String(m).padStart(2,'0')}${period}`;
}
function formatHourLabel(h){
  if(getProjSettings().timeFormat !== '12') return `${h}:00`;
  const period = h < 12 ? 'AM' : 'PM';
  let hh = h % 12; if(hh===0) hh = 12;
  return `${hh}\u00A0${period}`;
}

function generate(){
  const proj = getActiveProject();
  const activeDays = getActiveDays();
  const titleInput = document.getElementById('scheduleTitleInput');
  const exportTitle = document.getElementById('exportTitle');
  if(titleInput && document.activeElement !== titleInput) titleInput.value = proj.name;
  if(exportTitle) exportTitle.textContent = proj.name;

  const skippedDay = proj.rows.some(r=> r.enabled !== false && r.course.trim() && !activeDays.includes(r.day));

  // _i guarda la fila original, para que el lienzo pueda guardar lo que se mueva.
  const data = proj.rows.map((r, i)=>({ r, i }))
    .filter(({r})=> r.enabled !== false && r.course.trim() && r.start && r.end && activeDays.includes(r.day))
    .map(({r, i})=>({...r, _i:i, course:r.course.trim(), group:(r.group.trim()||"único")}));
  const summary = document.getElementById('summary');
  const nav = document.getElementById('nav');
  const legend = document.getElementById('legend');
  const view = document.getElementById('scheduleView');
  summary.innerHTML=''; nav.innerHTML=''; legend.innerHTML=''; view.innerHTML='';
  setCanvasVisible(false);

  if(data.length===0){
    summary.innerHTML = skippedDay
      ? '<p class="empty-note">Tienes materias de fin de semana pero lo desactivaste en Estilo del horario. Actívalo de nuevo o cambia el día de esas materias.</p>'
      : '<p class="empty-note">Agrega al menos una materia con su horario arriba, y aquí verás tu horario armado automáticamente.</p>';
    schedules = [];
    return;
  }

  const byCourse = {};
  data.forEach(r=>{
    byCourse[r.course] = byCourse[r.course] || {};
    byCourse[r.course][r.group] = byCourse[r.course][r.group] || [];
    byCourse[r.course][r.group].push(r);
  });
  const courseNames = Object.keys(byCourse);
  const valid = buildCombos(courseNames.map(name => Object.values(byCourse[name])));
  valid.sort((a,b)=> b.includedCourses - a.includedCourses || b.rows.length - a.rows.length);
  schedules = valid;
  if(currentIdx >= schedules.length){
    const saved = (typeof proj.selectedOption === 'number') ? proj.selectedOption : 0;
    currentIdx = (typeof saved === 'number' && saved < schedules.length) ? saved : 0;
  }

  proj.colorOverrides = proj.colorOverrides || {};
  const colorMap = {};
  courseNames.forEach((c,i)=>{
    colorMap[c] = proj.colorOverrides[c] ? buildColorFromHex(proj.colorOverrides[c]) : COLORS[i % COLORS.length];
  });
  courseNames.forEach(c=>{
    const item = document.createElement('div');
    item.className = 'legend-item';
    item.style.cursor = 'pointer';
    item.title = 'Cambiar color de ' + c;

    const swatch = document.createElement('span');
    swatch.className = 'legend-swatch';
    swatch.style.background = colorMap[c].border;

    const label = document.createElement('span');
    label.textContent = c;

    const picker = document.createElement('input');
    picker.type = 'color';
    picker.value = colorMap[c].border;
    picker.style.cssText = 'position:absolute; width:1px; height:1px; opacity:0; pointer-events:none;';
    picker.addEventListener('input', (e)=>{
      proj.colorOverrides[c] = e.target.value;
      saveState();
      generate();
    });

    item.appendChild(swatch);
    item.appendChild(label);
    item.appendChild(picker);
    item.addEventListener('click', ()=> picker.click());
    legend.appendChild(item);
  });

  const hasAlternatives = courseNames.some(name => Object.keys(byCourse[name]).length > 1);
  const bestSchedule = schedules[0];
  const skippedCourses = bestSchedule ? courseNames.length - bestSchedule.includedCourses : 0;

  if(schedules.length===0){
    summary.innerHTML = `<p class="empty-note">Alguna de tus materias se cruza en horario con otra y no es posible armar un horario sin choques. Revisa los días y horas, o agrega una sección alternativa para la materia que se cruza.</p>`;
    return;
  }

  if(schedules.length===1){
    summary.textContent = hasAlternatives
      ? (skippedCourses > 0
        ? 'Se encontró una combinación viable al elegir la alternativa que mejor encaja y dejar fuera las materias que no pudieron combinarse.'
        : 'Solo hay una forma de combinar tus materias sin que se crucen.')
      : 'Este es el horario con las materias que agregaste.';
  } else {
    summary.textContent = hasAlternatives
      ? `Hay ${schedules.length} combinaciones viables. La mejor opción se muestra primero; usa los controles para revisar otra.`
      : `Agregaste grupos alternativos, así que hay ${schedules.length} formas distintas de armar tu horario sin cruces. Elige una para verla:`;

    const optionNav = document.createElement('div');
    optionNav.className = 'option-nav';

    const prevBtn = document.createElement('button');
    prevBtn.className = 'nav-btn prev';
    prevBtn.textContent = '‹ Anterior';
    prevBtn.type = 'button';
    prevBtn.addEventListener('click', ()=>{
      if(currentIdx>0){
        currentIdx -= 1;
        render();
        try{ const p = getActiveProject(); p.selectedOption = currentIdx; saveState(); }catch(e){}
      }
    });

    const select = document.createElement('select');
    select.className = 'option-select';
    for(let i=0;i<schedules.length;i++){
      const opt = document.createElement('option');
      opt.value = String(i+1);
      opt.textContent = `Opción ${i+1}`;
      select.appendChild(opt);
    }
    select.addEventListener('change', ()=>{ currentIdx = parseInt(select.value, 10) - 1; render(); try{ const p = getActiveProject(); p.selectedOption = currentIdx; saveState(); }catch(e){} });

    const nextBtn = document.createElement('button');
    nextBtn.className = 'nav-btn next';
    nextBtn.textContent = 'Siguiente ›';
    nextBtn.type = 'button';
    nextBtn.addEventListener('click', ()=>{ if(currentIdx < schedules.length-1){ currentIdx += 1; render(); try{ const p = getActiveProject(); p.selectedOption = currentIdx; saveState(); }catch(e){} }});

    const label = document.createElement('span');
    label.className = 'option-label';
    label.textContent = `Opción ${currentIdx+1} de ${schedules.length}`;

    optionNav.appendChild(prevBtn);
    optionNav.appendChild(select);
    optionNav.appendChild(nextBtn);
    optionNav.appendChild(label);
    nav.appendChild(optionNav);
  }

  function render(){
    const select = nav.querySelector('.option-select');
    const prevBtn = nav.querySelector('.nav-btn.prev');
    const nextBtn = nav.querySelector('.nav-btn.next');
    const label = nav.querySelector('.option-label');
    if(select){ select.value = String(currentIdx + 1); }
    if(prevBtn){ prevBtn.disabled = currentIdx === 0; }
    if(nextBtn){ nextBtn.disabled = currentIdx >= schedules.length - 1; }
    if(label){ label.textContent = `Opción ${currentIdx + 1} de ${schedules.length}`; }
    setCanvasVisible(true);
    renderGrid(schedules[currentIdx].rows, colorMap);
  }
  render();
}

function renderGrid(schedule, colorMap){
  const view = document.getElementById('scheduleView');
  const activeDays = getActiveDays();
  const numDays = activeDays.length;
  const ps = getProjSettings();
  const startHour = ps.hourStart, endHour = ps.hourEnd;
  // Auto-extiende la ventana de horas para que ninguna clase quede cortada:
  // las que empiezan antes de hourStart o terminan después de hourEnd se
  // incluyen completas en la cuadrícula (evita bloques con top negativo
  // que tapaban el encabezado del día o que se salían por debajo).
  let winStart = startHour, winEnd = endHour;
  schedule.forEach(sec=>{
    const sh = toMin(sec.start)/60, eh = toMin(sec.end)/60;
    if(sh < winStart) winStart = Math.floor(sh);
    if(eh > winEnd) winEnd = Math.ceil(eh);
  });
  const labelColW = ps.timeFormat==='12' ? 60 : 46;
  const gridWidth = 660;
  const colWidth = gridWidth/numDays;
  const dark = state.settings.dark;
  const dayIndex = {}; activeDays.forEach((d,i)=>dayIndex[d]=i);

  // Reparte en carriles los bloques que se cruzan el mismo día a la misma
  // hora, para que queden lado a lado en vez de amontonarse uno encima de otro.
  const byDay = {};
  schedule.forEach(sec=>{ (byDay[sec.day] = byDay[sec.day] || []).push(sec); });
  const laneMap = new Map();
  Object.values(byDay).forEach(secs=>{
    const n = secs.length;
    const adj = Array.from({length:n}, ()=>[]);
    for(let i=0;i<n;i++){
      for(let j=i+1;j<n;j++){
        if(overlaps(secs[i], secs[j])){ adj[i].push(j); adj[j].push(i); }
      }
    }
    const cluster = new Array(n).fill(-1);
    let cid = 0;
    for(let i=0;i<n;i++){
      if(cluster[i]!==-1) continue;
      const stack=[i]; cluster[i]=cid;
      while(stack.length){
        const u=stack.pop();
        adj[u].forEach(v=>{ if(cluster[v]===-1){ cluster[v]=cid; stack.push(v); } });
      }
      cid++;
    }
    for(let c=0;c<cid;c++){
      const idxs = secs.map((_,i)=>i).filter(i=>cluster[i]===c);
      const sorted = idxs.slice().sort((a,b)=> toMin(secs[a].start)-toMin(secs[b].start));
      const laneEnds = [];
      sorted.forEach(i=>{
        const s = toMin(secs[i].start);
        let lane = laneEnds.findIndex(end=>end<=s);
        if(lane===-1){ lane = laneEnds.length; laneEnds.push(toMin(secs[i].end)); }
        else laneEnds[lane] = toMin(secs[i].end);
        laneMap.set(secs[i], { lane, lanes: laneEnds.length });
      });
    }
  });

  // Escala base y máxima de px por hora. buildHtml(hourH) genera toda la
  // cuadrícula con esa escala (posiciones, alturas y topes usan hourH).
  const baseH = 42, maxH = 88;
  const dayNames = { Lun:'lunes', Mar:'martes', 'Mié':'miércoles', Jue:'jueves', Vie:'viernes', 'Sáb':'sábado', Dom:'domingo' };
  function buildHtml(hourH){
    const totalH = (winEnd-winStart)*hourH;
    let hourLabels = '';
    for(let h=winStart; h<=winEnd; h++){
      hourLabels += `<div class="hour-label" style="top:${(h-winStart)*hourH-6}px; left:0;">${formatHourLabel(h)}</div>`;
    }
    let dayHeads = `<div class="day-heads" style="display:grid; grid-template-columns:repeat(${numDays},1fr); margin-left:${labelColW}px; width:${gridWidth}px;">`;
    activeDays.forEach(d=> dayHeads += `<div class="day-head">${d}</div>`);
    dayHeads += `</div>`;

    let dayCols = '';
    activeDays.forEach((d,i)=>{
      dayCols += `<div class="day-col" style="position:absolute; top:0; left:${labelColW + i*colWidth}px; width:${colWidth}px; height:${totalH}px; --hour-h:${hourH}px;"></div>`;
    });

    let blocksHtml = '';
    schedule.forEach(sec=>{
      const span = Math.max((toMin(sec.end)-toMin(sec.start))/60, 0.5);
      const top = (toMin(sec.start)/60 - winStart) * hourH;
      const timeBasedHeight = Math.max(span*hourH, 22);

      // Tope máximo hasta donde un bloque puede crecer: no más abajo que el
      // inicio de la siguiente materia del mismo día (ni siquiera si está en
      // otro carril) y nunca más abajo del final de la cuadrícula.
      const sameDay = (byDay[sec.day] || []).filter(o => o !== sec && toMin(o.start) >= toMin(sec.start));
      let capBottom = totalH;
      if(sameDay.length){
        const ns = Math.min(...sameDay.map(o => toMin(o.start)));
        capBottom = Math.max(top + timeBasedHeight, (ns/60 - winStart) * hourH);
      }

      const colStart = labelColW + dayIndex[sec.day]*colWidth;
      const li = laneMap.get(sec);
      let left = colStart + 2;
      let width = colWidth - 6;
      if(li && li.lanes > 1){
        const w = (colWidth - 6 - (li.lanes - 1)*2) / li.lanes;
        left = colStart + 2 + li.lane*(w + 2);
        width = w;
      }
      const grpLine = (sec.group && sec.group !== 'único') ? `Grupo ${sec.group}` : '';
      const infoLines = '';
      const c = colorMap[sec.course];
      const bg = dark ? c.dbg : c.bg;
      const text = dark ? c.dtext : c.text;
      const label = `${sec.course}, ${dayNames[sec.day] || sec.day} de ${sec.start} a ${sec.end}. Arrastra para mover; flechas para mover, Mayús y flechas para cambiar la hora de fin.`;
      blocksHtml += `<div class="block" tabindex="0" role="button" aria-label="${escapeHtml(label)}" data-i="${sec._i}" data-bottom="${capBottom}" data-span="${span}" style="top:${top}px; left:${left}px; width:${width}px; height:${timeBasedHeight}px; background:${escapeHtml(bg)}; border-left-color:${escapeHtml(c.border)}; color:${escapeHtml(text)};">
        <div class="b-course">${escapeHtml(sec.course)}</div>
        <div class="b-info">
          ${grpLine ? `<div class="b-grp">${escapeHtml(grpLine)}</div>` : ''}
          <div class="b-time">${formatTimeStr(sec.start)} - ${formatTimeStr(sec.end)}</div>
          ${sec.room ? `<div class="b-room">Aula ${escapeHtml(sec.room)}</div>` : ''}
          ${sec.professor ? `<div class="b-prof">${escapeHtml(sec.professor)}</div>` : ''}
        </div>
        <span class="b-grip top" aria-hidden="true"></span><span class="b-grip bottom" aria-hidden="true"></span>
      </div>`;
    });

    return `${dayHeads}
      <div class="grid-body" style="position:relative; width:${labelColW + gridWidth}px; height:${totalH}px; margin-top:6px;">
        ${hourLabels}${dayCols}${blocksHtml}
      </div>`;
  }

  // Primer render para medir cuánto espacio necesita cada bloque con todo su
  // contenido. Con eso se amplía la escala hasta que todo quepa (autoajuste
  // de filas, como Excel), sin superar maxH.
  view.innerHTML = buildHtml(baseH);
  let maxRatio = baseH;
  view.querySelectorAll('.block').forEach(b=>{
    const span = parseFloat(b.dataset.span) || 1;
    if(span > 0) maxRatio = Math.max(maxRatio, b.scrollHeight / span);
  });
  const finalH = Math.min(Math.max(baseH, Math.ceil(maxRatio)), maxH);
  if(finalH !== baseH) view.innerHTML = buildHtml(finalH);

  // Second pass: measure each block's real content height (accounting for
  // course names that wrap to 2+ lines) and drop the least essential lines
  // (profesor, luego salón) if they don't actually fit in its time slot.
  view.querySelectorAll('.block').forEach(block=>{
    if(block.scrollHeight <= block.clientHeight) return;
    const prof = block.querySelector('.b-prof');
    if(prof) prof.remove();
    if(block.scrollHeight <= block.clientHeight) return;
    const room = block.querySelector('.b-room');
    if(room) room.remove();
    if(block.scrollHeight <= block.clientHeight) return;
    // Aún no cabe: primero encoge el texto.
    block.classList.add('tight');
    if(block.scrollHeight <= block.clientHeight) return;
    // Último recurso: deja crecer el bloque, pero solo hasta su tope para no
    // tapar la materia que empieza justo después ni salirse del final del
    // horario (el que terminaba a la hora límite se desbordaba y tapaba info).
    const top = parseFloat(block.style.top);
    const cap = parseFloat(block.dataset.bottom);
    const maxH = (cap && !isNaN(cap)) ? cap - top : block.scrollHeight;
    const need = block.scrollHeight;
    if(need <= maxH){
      block.style.height = need + 'px';
      block.classList.remove('tight');
    } else {
      block.style.height = Math.max(maxH, block.clientHeight) + 'px';
    }
  });

  // Lienzo: guarda la geometría para arrastrar y ajusta la ventana.
  canvasGeom = { labelColW, colWidth, hourH: finalH, winStart, winEnd, days: activeDays.slice(), schedule };
  layoutCanvas();
}

/* ---------- Customize drawer ---------- */
function bgStyleValues(mode){
  const map = {
    cover:      { size:'cover',     repeat:'no-repeat', pos:'center center', filter:'none' },
    repeat:     { size:'auto',      repeat:'repeat',    pos:'0 0',           filter:'none' },
    contain:    { size:'contain',   repeat:'no-repeat', pos:'center center', filter:'none' },
    blur:       { size:'cover',     repeat:'no-repeat', pos:'center center', filter:'blur(6px)' },
    grayscale:  { size:'cover',     repeat:'no-repeat', pos:'center center', filter:'grayscale(1)' },
    sepia:      { size:'cover',     repeat:'no-repeat', pos:'center center', filter:'sepia(0.8)' }
  };
  return map[mode] || map.cover;
}

function applySettings(){
  delete state.settings.accent;
  document.documentElement.style.setProperty('--accent', ACCENT);
  document.body.classList.toggle('dark', state.settings.dark);
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', state.settings.dark ? '#000000' : '#F5F5F7'));
  document.getElementById('darkToggle').checked = state.settings.dark;

  const scale = (typeof state.settings.fontScale === 'number') ? state.settings.fontScale : 1;
  document.body.style.zoom = scale;
  // Lo que flota sobre la página no se agranda con el tamaño de letra (se posiciona con coordenadas de pantalla).
  ['helpDrawer','helpOverlay','menuPop','whatsNew'].forEach(id=>{
    const el = document.getElementById(id);
    if(el) el.style.zoom = 1 / scale;
  });
  document.querySelectorAll('#fontSeg [data-value]').forEach(b=>{
    const on = parseFloat(b.dataset.value) === scale;
    b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1;
  });
  document.body.classList.toggle('high-contrast', !!state.settings.highContrast);
  document.getElementById('contrastToggle').checked = !!state.settings.highContrast;
  document.body.classList.toggle('reduce-motion', !!state.settings.reduceMotion);
  document.getElementById('motionToggle').checked = !!state.settings.reduceMotion;

  const ps = getProjSettings();
  document.getElementById('weekendToggle').checked = !!ps.includeWeekend;
  document.getElementById('timeFormatToggle').checked = ps.timeFormat === '12';
  document.getElementById('materiasBody').classList.toggle('collapsed', !!state.settings.materiasCollapsed);
  document.getElementById('collapseMateriasBtn').classList.toggle('collapsed', !!state.settings.materiasCollapsed);
  document.getElementById('styleBody').classList.toggle('collapsed', !!state.settings.styleCollapsed);
  document.getElementById('collapseStyleBtn').classList.toggle('collapsed', !!state.settings.styleCollapsed);
  document.getElementById('collapseMateriasBtn').setAttribute('aria-expanded', String(!state.settings.materiasCollapsed));
  document.getElementById('collapseStyleBtn').setAttribute('aria-expanded', String(!state.settings.styleCollapsed));
  document.getElementById('materiasBody').inert = !!state.settings.materiasCollapsed;
  document.getElementById('styleBody').inert = !!state.settings.styleCollapsed;
  syncAllRanges();

  const img = ps.bgImage || '';
  const gridWrap = document.querySelector('.grid-wrap');
  if(gridWrap){
    gridWrap.classList.toggle('has-bg', !!img);
    if(img){
      const panel = (getComputedStyle(document.body).getPropertyValue('--panel') || (state.settings.dark ? '#1C1C1E' : '#ffffff')).trim();
      const opacity = (typeof ps.bgOpacity === 'number') ? ps.bgOpacity : 1;
      const v = bgStyleValues(ps.bgMode);
      gridWrap.style.setProperty('--bg-url', `url("${img}")`);
      gridWrap.style.setProperty('--bg-size', v.size);
      gridWrap.style.setProperty('--bg-repeat', v.repeat);
      gridWrap.style.setProperty('--bg-position', v.pos);
      gridWrap.style.setProperty('--bg-filter', v.filter);
      gridWrap.style.setProperty('--bg-dark-overlay', ps.bgDarken ? 'rgba(0,0,0,0.55)' : 'transparent');
      gridWrap.style.setProperty('--bg-panel-overlay', hexToRgba(panel, 1 - opacity));
    } else {
      ['--bg-url','--bg-size','--bg-repeat','--bg-position','--bg-filter','--bg-dark-overlay','--bg-panel-overlay'].forEach(k=> gridWrap.style.removeProperty(k));
    }
    const fontMap = { sans: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", system-ui, sans-serif', mono: "'IBM Plex Mono', ui-monospace, monospace", serif: "'Fraunces', Georgia, serif" };
    // Letras por elemento: cada uno con su propia tipografía, tamaño y color.
    // Se aplican en #exportCapture (la tarjeta del horario que se descarga) para
    // que solo cambien el título, días, horas, leyenda y bloques del horario,
    // y no los campos de edición, el resumen ni la navegación.
    const target = document.getElementById('exportCapture') || gridWrap;
    const applyTextVars = (prefix, el)=>{
      const f = (el && el.font) || 'sans';
      const s = (el && typeof el.size === 'number') ? el.size : 1;
      const c = (el && el.color) || '';
      target.style.setProperty(prefix + '-font', fontMap[f] || fontMap.sans);
      target.style.setProperty(prefix + '-size', String(s));
      if(c) target.style.setProperty(prefix + '-color', c);
      else target.style.removeProperty(prefix + '-color');
    };
    const t = ps.text || {};
    applyTextVars('--title-text', t.title);
    applyTextVars('--days-text', t.days);
    applyTextVars('--hours-text', t.hours);
    applyTextVars('--legend-text', t.legend);
    applyTextVars('--blocks-text', t.blocks);
  }
  syncBgControls();
}

function readImageFile(file, cb){
  const reader = new FileReader();
  reader.onload = ()=>{
    const img = new Image();
    img.onload = ()=>{
      const MAX = 1600;
      let width = img.width, height = img.height;
      if(Math.max(width, height) > MAX){
        const ratio = MAX / Math.max(width, height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      cb(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = ()=> showToast('No se pudo leer la imagen. Prueba con otro archivo.');
    img.src = reader.result;
  };
  reader.onerror = ()=> showToast('No se pudo leer el archivo.');
  reader.readAsDataURL(file);
}

function syncBgControls(){
  const preview = document.getElementById('bgPreview');
  const removeBtn = document.getElementById('bgRemoveBtn');
  const mode = document.getElementById('bgMode');
  const darken = document.getElementById('bgDarkenToggle');
  const range = document.getElementById('bgOpacityRange');
  const val = document.getElementById('bgOpacityVal');
  const ps = getProjSettings();
  const hasBg = !!ps.bgImage;
  if(preview){
    if(hasBg){
      preview.style.backgroundImage = `url("${ps.bgImage}")`;
      preview.hidden = false;
    } else {
      preview.hidden = true;
    }
  }
  if(removeBtn) removeBtn.hidden = !hasBg;
  if(mode) mode.value = ps.bgMode;
  if(darken) darken.checked = !!ps.bgDarken;
  if(range && val){
    const pct = Math.round((typeof ps.bgOpacity === 'number' ? ps.bgOpacity : 1) * 100);
    range.value = String(pct);
    val.textContent = pct + '%';
  }
  const textDefaults = defaultTextStyles();
  ['title','days','hours','legend','blocks'].forEach(k=>{
    const cap = k.charAt(0).toUpperCase() + k.slice(1);
    const el = (ps.text && ps.text[k]) || textDefaults[k] || {};
    const fSel = document.getElementById('text' + cap + 'Font');
    const sSel = document.getElementById('text' + cap + 'Size');
    const cInput = document.getElementById('text' + cap + 'Color');
    if(fSel) fSel.value = el.font || textDefaults[k].font;
    if(sSel) sSel.value = String((typeof el.size === 'number') ? el.size : 1);
    if(cInput) cInput.value = el.color || '#000000';
  });
}

function buildDrawerControls(){
  const hs = document.getElementById('hourStart');
  const he = document.getElementById('hourEnd');
  const ps = getProjSettings();
  hs.innerHTML = ''; he.innerHTML = '';
  for(let h=5; h<=12; h++) hs.innerHTML += `<option value="${h}" ${h===ps.hourStart?'selected':''}>${h}:00</option>`;
  for(let h=15; h<=23; h++) he.innerHTML += `<option value="${h}" ${h===ps.hourEnd?'selected':''}>${h}:00</option>`;
  hs.onchange = ()=>{
    ps.hourStart = parseInt(hs.value);
    saveState(); generate();
  };
  he.onchange = ()=>{
    ps.hourEnd = parseInt(he.value);
    saveState(); generate();
  };
}

document.getElementById('darkToggle').addEventListener('change', (e)=>{
  state.settings.dark = e.target.checked;
  saveState(); applySettings();
  generate();
});

document.querySelectorAll('#fontSeg [data-value]').forEach((b, i, all)=>{
  b.addEventListener('click', ()=>{
    state.settings.fontScale = parseFloat(b.dataset.value);
    saveState(); applySettings(); resetCanvasView(); generate();
  });
  b.addEventListener('keydown', (e)=>{
    if(!['ArrowRight','ArrowLeft','ArrowUp','ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const n = all[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length];
    n.focus(); n.click();
  });
});

document.getElementById('contrastToggle').addEventListener('change', (e)=>{
  state.settings.highContrast = e.target.checked;
  saveState(); applySettings();
});

document.getElementById('motionToggle').addEventListener('change', (e)=>{
  state.settings.reduceMotion = e.target.checked;
  saveState(); applySettings();
});

document.getElementById('weekendToggle').addEventListener('change', (e)=>{
  getProjSettings().includeWeekend = e.target.checked;
  saveState(); renderRows(); generate();
});

document.getElementById('timeFormatToggle').addEventListener('change', (e)=>{
  getProjSettings().timeFormat = e.target.checked ? '12' : '24';
  saveState(); generate();
});

document.getElementById('bgImageInput').addEventListener('change', ()=>{
  const input = document.getElementById('bgImageInput');
  const file = input.files && input.files[0];
  input.value = '';
  if(!file) return;
  readImageFile(file, (dataUrl)=>{
    getProjSettings().bgImage = dataUrl;
    const saved = saveState();
    if(!saved){
      getProjSettings().bgImage = '';
      showToast('La imagen es demasiado grande para guardarse en este navegador.');
      syncBgControls();
      return;
    }
    applySettings();
    syncBgControls();
  });
});

document.getElementById('bgRemoveBtn').addEventListener('click', ()=>{
  getProjSettings().bgImage = '';
  saveState(); applySettings(); syncBgControls();
});

document.getElementById('bgMode').addEventListener('change', (e)=>{
  getProjSettings().bgMode = e.target.value;
  saveState(); applySettings();
});

document.getElementById('bgDarkenToggle').addEventListener('change', (e)=>{
  getProjSettings().bgDarken = e.target.checked;
  saveState(); applySettings();
});

document.getElementById('bgOpacityRange').addEventListener('input', (e)=>{
  getProjSettings().bgOpacity = parseInt(e.target.value, 10) / 100;
  document.getElementById('bgOpacityVal').textContent = e.target.value + '%';
  saveState(); applySettings();
});

['title','days','hours','legend','blocks'].forEach(k=>{
  const cap = k.charAt(0).toUpperCase() + k.slice(1);
  const fSel = document.getElementById('text' + cap + 'Font');
  const sSel = document.getElementById('text' + cap + 'Size');
  const cInput = document.getElementById('text' + cap + 'Color');
  const rBtn = document.getElementById('text' + cap + 'Reset');
  if(fSel) fSel.addEventListener('change', (e)=>{
    getTextStyle(k).font = e.target.value;
    saveState(); applySettings(); generate();
  });
  if(sSel) sSel.addEventListener('change', (e)=>{
    getTextStyle(k).size = parseFloat(e.target.value);
    saveState(); applySettings(); generate();
  });
  if(cInput) cInput.addEventListener('input', (e)=>{
    getTextStyle(k).color = e.target.value;
    saveState(); applySettings();
  });
  if(rBtn) rBtn.addEventListener('click', ()=>{
    getTextStyle(k).color = '';
    saveState(); applySettings(); syncBgControls();
  });
});

document.getElementById('collapseMateriasBtn').addEventListener('click', ()=>{
  state.settings.materiasCollapsed = !state.settings.materiasCollapsed;
  saveState();
  applySettings();
});

document.getElementById('openShareSchedule').addEventListener('click', showShareModal);

let drawerReturnFocus = null;
function openSheet(drawerId, overlayId){
  drawerReturnFocus = document.activeElement;
  const d = document.getElementById(drawerId);
  d.classList.add('open');
  d.setAttribute('aria-hidden', 'false');
  document.getElementById(overlayId).classList.add('open');
  requestAnimationFrame(()=> d.querySelector('.drawer-close').focus({ preventScroll:true }));
}
function closeSheet(drawerId, overlayId){
  const d = document.getElementById(drawerId);
  if(!d.classList.contains('open')) return;
  d.classList.remove('open');
  d.setAttribute('aria-hidden', 'true');
  document.getElementById(overlayId).classList.remove('open');
  if(drawerReturnFocus && drawerReturnFocus.focus) drawerReturnFocus.focus({ preventScroll:true });
}
function closeHelpDrawerFn(){ closeSheet('helpDrawer', 'helpOverlay'); }

// Esc cierra lo que esté encima: primero un diálogo, luego las hojas.
document.addEventListener('keydown', (e)=>{
  if(e.key !== 'Escape') return;
  const top = modalStack[modalStack.length - 1];
  if(top && top._close){ top._close(); return; }
  if(document.getElementById('menuPop').classList.contains('show')){ closeMenu(); document.getElementById('menuBtn').focus(); return; }
  closeHelpDrawerFn();
});

// Deslizadores con relleno de color (como en iOS).
function syncRange(el){
  const min = parseFloat(el.min) || 0, max = parseFloat(el.max) || 100;
  el.style.setProperty('--p', ((parseFloat(el.value) - min) / (max - min) * 100) + '%');
}
function syncAllRanges(){ document.querySelectorAll('input[type="range"]').forEach(syncRange); }
document.addEventListener('input', (e)=>{ if(e.target.matches && e.target.matches('input[type="range"]')) syncRange(e.target); });
document.getElementById('closeHelpDrawer').addEventListener('click', closeHelpDrawerFn);
document.getElementById('helpOverlay').addEventListener('click', closeHelpDrawerFn);

document.getElementById('collapseStyleBtn').addEventListener('click', ()=>{
  state.settings.styleCollapsed = !state.settings.styleCollapsed;
  saveState();
  applySettings();
});

/* ---------- Wire up main actions ---------- */
document.getElementById('scheduleTitleInput').addEventListener('input', (e)=>{
  const proj = getActiveProject();
  proj.name = e.target.value || 'Horario sin título';
  document.getElementById('exportTitle').textContent = proj.name;
  saveState();
  renderTabs();
});

document.getElementById('addRow').addEventListener('click', addRow);
document.getElementById('clearBtn').addEventListener('click', ()=>{
  getActiveProject().rows = [emptyRow(), emptyRow()];
  saveState(); renderRows(); generate();
});
document.getElementById('downloadBtn').addEventListener('click', ()=>{
  const target = document.getElementById('exportCapture');
  if(!target || schedules.length===0) return;
  if(typeof html2canvas !== 'function'){
    showToast('La herramienta de descarga aún no ha cargado (necesita internet la primera vez). Espera unos segundos e inténtalo de nuevo.');
    return;
  }
  const btn = document.getElementById('downloadBtn');
  if(btn.disabled) return;
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.querySelector('.btn-text').textContent = 'Generando…';
  const projName = (getActiveProject().name || 'horario').replace(/\s+/g,'_').replace(/[^\w\-]/g,'');
  html2canvas(target, {backgroundColor: state.settings.dark ? '#1C1C1E' : '#ffffff', scale:2, windowWidth: Math.max(window.innerWidth, contentSize().w + 120), onclone: prepareCanvasForExport}).then(canvas=>{
    const link = document.createElement('a');
    link.download = `${projName}_opcion_${currentIdx+1}_de_${schedules.length}.png`;
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    link.remove();
    btn.innerHTML = original;
    btn.disabled = false;
    showToast('Imagen descargada');
  }).catch(()=>{ btn.innerHTML = original; btn.disabled = false; showToast('No se pudo generar la imagen. Inténtalo de nuevo.'); });
});

/* =====================================================================
   Lienzo del horario (como en Mi Pizarra)
   - Arrastra una clase para cambiarla de día u hora; sus bordes cambian
     la hora de inicio o de fin. Todo se ajusta a cuartos de hora.
   - Mouse y lápiz: arrastre directo. Dedo: mantener presionado un instante
     y arrastrar (así el dedo sigue sirviendo para desplazar la página).
   - Desplazar arrastrando el fondo; zoom con − / +, Ctrl + rueda o pellizco.
   - Lo que se mueve se guarda en la fila de la materia.
   ===================================================================== */
const SNAP_MIN = 15;
const ZOOM_MIN = 0.4, ZOOM_MAX = 2.5;
let canvasGeom = null;
const view = { x: 0, y: 0, s: 1, ready: false, width: 0 };
const canvasEl = ()=> document.getElementById('canvasView');
const innerEl = ()=> document.getElementById('scheduleView');

function minToStr(m){ return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
function snapMin(m){ return Math.round(m / SNAP_MIN) * SNAP_MIN; }
function clampN(v, a, b){ return Math.max(a, Math.min(b, v)); }

function setCanvasVisible(show){
  const w = canvasEl(), h = document.getElementById('canvasHint');
  if(w) w.hidden = !show;
  if(h) h.hidden = !show;
}
function resetCanvasView(){ view.ready = false; }

// Escala real en pantalla de un elemento (incluye el zoom del lienzo y el tamaño de letra de la página).
function screenScale(el){ return el.getBoundingClientRect().width / (el.offsetWidth || 1); }
function contentSize(){ const i = innerEl(); return { w: i.offsetWidth, h: i.offsetHeight }; }

function applyView(){
  const inner = innerEl();
  if(!inner) return;
  inner.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.s})`;
  const lbl = document.getElementById('zLabel');
  if(lbl) lbl.textContent = Math.round(view.s * 100) + ' %';
  const zIn = document.getElementById('zIn'), zOut = document.getElementById('zOut');
  if(zIn) zIn.disabled = view.s >= ZOOM_MAX - 1e-3;
  if(zOut) zOut.disabled = view.s <= ZOOM_MIN + 1e-3;
}
// Nunca deja el horario fuera de la vista: si cabe se centra, si no se limita a sus bordes.
function clampView(){
  const w = canvasEl(); if(!w) return;
  const { w: cw, h: ch } = contentSize();
  const pad = 12, vw = w.clientWidth, vh = w.clientHeight;
  const sw = cw * view.s, sh = ch * view.s;
  view.x = sw + pad * 2 <= vw ? (vw - sw) / 2 : clampN(view.x, vw - sw - pad, pad);
  view.y = sh + pad * 2 <= vh ? Math.min(pad + 4, (vh - sh) / 2) : clampN(view.y, vh - sh - pad - 44, pad + 4);
}
function defaultScale(){
  const w = canvasEl(), { w: cw } = contentSize();
  const fit = (w.clientWidth - 24) / (cw || 1);
  // En celular no se encoge tanto que no se pueda leer: se desplaza de lado.
  return clampN(fit, 0.72, 1);
}
function layoutCanvas(){
  const w = canvasEl(); if(!w || w.hidden) return;
  const { h: ch } = contentSize();
  // La ventana mide lo que ocupa el horario a la escala inicial (más espacio para la barra de zoom).
  const s0 = defaultScale();
  w.style.height = Math.round(ch * s0 + 24 + 44) + 'px';
  if(!view.ready || view.width !== w.clientWidth){
    view.s = s0; view.x = 12; view.y = 16; view.ready = true; view.width = w.clientWidth;
  }
  clampView(); applyView();
}
function zoomAt(factor, cx, cy){
  const ns = clampN(view.s * factor, ZOOM_MIN, ZOOM_MAX);
  if(ns === view.s) return;
  view.x = cx - (cx - view.x) * (ns / view.s);
  view.y = cy - (cy - view.y) * (ns / view.s);
  view.s = ns;
  clampView(); applyView();
}
function fitCanvas(){
  const w = canvasEl(), { w: cw, h: ch } = contentSize();
  view.s = clampN(Math.min((w.clientWidth - 24) / cw, (w.clientHeight - 64) / ch), ZOOM_MIN, ZOOM_MAX);
  view.x = 12; view.y = 16;
  clampView(); applyView();
}
// Coordenadas de pantalla → coordenadas dentro de la ventana (sin el zoom de la página).
function viewportPoint(e){
  const w = canvasEl(), r = w.getBoundingClientRect(), k = screenScale(w);
  return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
}
// Coordenadas de pantalla → coordenadas de la cuadrícula (en px del horario).
function gridPoint(e){
  const body = innerEl().querySelector('.grid-body'), r = body.getBoundingClientRect(), k = screenScale(body);
  return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
}

/* ---------- Desplazar y hacer zoom ---------- */
const pan = { pointers: new Map(), last: null, pinch: null };
function initCanvasNav(){
  const w = canvasEl();
  w.addEventListener('pointerdown', (e)=>{
    if(e.target.closest('.canvas-bar')) return;
    if(e.pointerType === 'mouse' && e.button !== 0) return;
    if(e.target.closest('.block') && e.pointerType !== 'touch') return; // el bloque se arrastra
    pan.pointers.set(e.pointerId, viewportPoint(e));
    if(pan.pointers.size === 1){
      pan.last = viewportPoint(e); pan.moved = 0;
      if(e.pointerType !== 'touch'){ try{ w.setPointerCapture(e.pointerId); }catch(_){} }
    } else if(pan.pointers.size === 2){
      cancelPendingTouchDrag();
      const [a, b] = [...pan.pointers.values()];
      pan.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    }
  });
  w.addEventListener('pointermove', (e)=>{
    if(!pan.pointers.has(e.pointerId) || drag.active) return;
    const p = viewportPoint(e);
    pan.pointers.set(e.pointerId, p);
    if(pan.pointers.size >= 2 && pan.pinch){
      const [a, b] = [...pan.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      view.x += mx - pan.pinch.mx; view.y += my - pan.pinch.my;
      zoomAt(d / pan.pinch.d, mx, my);
      clampView(); applyView();
      pan.pinch = { d, mx, my };
      return;
    }
    if(!pan.last) return;
    const dx = p.x - pan.last.x, dy = p.y - pan.last.y;
    pan.moved += Math.abs(dx) + Math.abs(dy);
    if(pan.moved > 8) cancelPendingTouchDrag();
    if(pan.moved > 3) w.classList.add('panning');
    view.x += dx; view.y += dy; pan.last = p;
    clampView(); applyView();
  });
  const end = (e)=>{
    pan.pointers.delete(e.pointerId);
    if(pan.pointers.size < 2) pan.pinch = null;
    if(pan.pointers.size === 1){ pan.last = [...pan.pointers.values()][0]; }
    if(!pan.pointers.size){ pan.last = null; w.classList.remove('panning'); }
  };
  w.addEventListener('pointerup', end);
  w.addEventListener('pointercancel', end);
  // Ctrl/⌘ + rueda (o pellizco en el touchpad) hace zoom. La rueda sola mueve el lienzo
  // solo si hay más horario en esa dirección; si no, deja desplazar la página.
  w.addEventListener('wheel', (e)=>{
    const p = viewportPoint(e);
    if(e.ctrlKey || e.metaKey){
      e.preventDefault();
      zoomAt(Math.exp(-clampN(e.deltaY, -60, 60) * 0.004), p.x, p.y);
      return;
    }
    const bx = view.x, by = view.y;
    const dx = e.shiftKey ? e.deltaY : e.deltaX, dy = e.shiftKey ? 0 : e.deltaY;
    view.x -= dx; view.y -= dy; clampView();
    if(Math.abs(view.x - bx) > 0.5 || Math.abs(view.y - by) > 0.5){ e.preventDefault(); applyView(); }
    else { view.x = bx; view.y = by; }
  }, { passive: false });
  // Mientras se arrastra una clase con el dedo, la página no se desplaza.
  w.addEventListener('touchmove', (e)=>{ if(drag.active) e.preventDefault(); }, { passive: false });
  // El lienzo no usa el scroll del navegador (al enfocar una clase con Tab lo intentaría): se mueve la vista.
  w.addEventListener('scroll', ()=>{ w.scrollTop = 0; w.scrollLeft = 0; });
  w.addEventListener('focusin', (e)=>{
    const b = e.target.closest('.block'); if(!b) return;
    const wr = w.getBoundingClientRect(), br = b.getBoundingClientRect(), k = screenScale(w);
    const m = 16;
    let dx = 0, dy = 0;
    if(br.left < wr.left + m) dx = (wr.left + m - br.left) / k; else if(br.right > wr.right - m) dx = (wr.right - m - br.right) / k;
    if(br.top < wr.top + m) dy = (wr.top + m - br.top) / k; else if(br.bottom > wr.bottom - 56) dy = (wr.bottom - 56 - br.bottom) / k;
    if(dx || dy){ view.x += dx; view.y += dy; clampView(); applyView(); }
  });

  const center = ()=>{ const el = canvasEl(); return { x: el.clientWidth / 2, y: el.clientHeight / 2 }; };
  document.getElementById('zIn').addEventListener('click', ()=>{ const c = center(); zoomAt(1.2, c.x, c.y); });
  document.getElementById('zOut').addEventListener('click', ()=>{ const c = center(); zoomAt(1 / 1.2, c.x, c.y); });
  document.getElementById('zLabel').addEventListener('click', fitCanvas);
  let rz = 0;
  window.addEventListener('resize', ()=>{ cancelAnimationFrame(rz); rz = requestAnimationFrame(()=>{ if(canvasGeom) layoutCanvas(); }); });
}

/* ---------- Arrastrar clases ---------- */
const drag = { active: false, pending: null, timer: 0 };
function blockState(el){
  const proj = getActiveProject(), row = proj.rows[+el.dataset.i];
  return row ? { day: row.day, s: toMin(row.start), e: toMin(row.end), course: row.course.trim() } : null;
}
function conflictFor(i, day, s, e, course){
  if(!canvasGeom) return null;
  return canvasGeom.schedule.find(o => o._i !== i && o.course !== course && o.day === day && s < toMin(o.end) && toMin(o.start) < e) || null;
}
function placeBlock(el, day, s, e){
  const g = canvasGeom, col = g.days.indexOf(day);
  el.style.left = (g.labelColW + col * g.colWidth + 2) + 'px';
  el.style.width = (g.colWidth - 6) + 'px';
  el.style.top = ((s / 60 - g.winStart) * g.hourH) + 'px';
  el.style.height = Math.max((e - s) / 60 * g.hourH, 18) + 'px';
}
function showTimeTip(el, day, s, e){
  let tip = innerEl().querySelector('.time-tip');
  if(!tip){ tip = document.createElement('div'); tip.className = 'time-tip'; innerEl().querySelector('.grid-body').appendChild(tip); }
  tip.textContent = `${day} · ${formatTimeStr(minToStr(s))} – ${formatTimeStr(minToStr(e))}`;
  tip.style.left = (parseFloat(el.style.left) + parseFloat(el.style.width) / 2) + 'px';
  tip.style.top = Math.max(parseFloat(el.style.top), 18) + 'px';
}
function hideTimeTip(){ const t = innerEl().querySelector('.time-tip'); if(t) t.remove(); }

function cancelPendingTouchDrag(){
  clearTimeout(drag.timer);
  if(drag.pending && !drag.active) drag.pending = null;
}
function startDrag(p){
  drag.active = true;
  pan.pointers.clear(); pan.last = null; pan.pinch = null;
  p.el.classList.add('dragging');
  p.el.classList.toggle('resizing', p.mode !== 'move');
  if(p.pointerType === 'touch' && navigator.vibrate) try{ navigator.vibrate(8); }catch(_){}
  try{ p.el.setPointerCapture(p.pointerId); }catch(_){}
  // Durante el arrastre la clase ocupa todo el ancho de su día.
  placeBlock(p.el, p.orig.day, p.orig.s, p.orig.e);
  showTimeTip(p.el, p.orig.day, p.orig.s, p.orig.e);
}
function onBlockDown(e){
  const el = e.target.closest('.block');
  if(!el || !canvasGeom || drag.active) return;
  if(e.pointerType === 'mouse' && e.button !== 0) return;
  const orig = blockState(el); if(!orig) return;
  const grip = e.target.closest('.b-grip');
  const mode = grip ? (grip.classList.contains('top') ? 'start' : 'end') : 'move';
  drag.pending = { el, mode, orig, i: +el.dataset.i, pointerId: e.pointerId, pointerType: e.pointerType,
    start: gridPoint(e), cur: { day: orig.day, s: orig.s, e: orig.e }, screen: { x: e.clientX, y: e.clientY } };
  if(e.pointerType === 'touch'){
    // Dedo: mantener presionado para levantar la clase.
    clearTimeout(drag.timer);
    drag.timer = setTimeout(()=>{ if(drag.pending && drag.pending.el === el) startDrag(drag.pending); }, 320);
  } else {
    e.preventDefault();
    e.stopPropagation();
  }
}
function onBlockMove(e){
  const p = drag.pending;
  if(!p || e.pointerId !== p.pointerId) return;
  if(!drag.active){
    if(p.pointerType === 'touch'){
      if(Math.hypot(e.clientX - p.screen.x, e.clientY - p.screen.y) > 8) cancelPendingTouchDrag();
      return;
    }
    if(Math.hypot(e.clientX - p.screen.x, e.clientY - p.screen.y) < 4) return;
    startDrag(p);
  }
  e.preventDefault();
  const g = canvasGeom, pt = gridPoint(e);
  const dMin = (pt.y - p.start.y) / g.hourH * 60;
  const lo = g.winStart * 60, hi = Math.min(g.winEnd * 60, 23 * 60 + 45);
  let { day, s, e: en } = p.orig;
  if(p.mode === 'move'){
    const dur = p.orig.e - p.orig.s;
    s = clampN(snapMin(p.orig.s + dMin), lo, Math.max(lo, hi - dur));
    en = s + dur;
    const col = clampN(Math.floor((pt.x - g.labelColW) / g.colWidth), 0, g.days.length - 1);
    day = g.days[col];
  } else if(p.mode === 'start'){
    s = clampN(snapMin(p.orig.s + dMin), lo, p.orig.e - SNAP_MIN);
  } else {
    en = clampN(snapMin(p.orig.e + dMin), p.orig.s + SNAP_MIN, hi);
  }
  p.cur = { day, s, e: en };
  placeBlock(p.el, day, s, en);
  showTimeTip(p.el, day, s, en);
  const t = p.el.querySelector('.b-time');
  if(t) t.textContent = `${formatTimeStr(minToStr(s))} - ${formatTimeStr(minToStr(en))}`;
  p.el.classList.toggle('conflict', !!conflictFor(p.i, day, s, en, p.orig.course));
}
function onBlockUp(e){
  const p = drag.pending;
  if(!p || e.pointerId !== p.pointerId) return;
  clearTimeout(drag.timer);
  drag.pending = null;
  if(!drag.active) return;
  drag.active = false;
  hideTimeTip();
  if(e.type === 'pointercancel'){ generate(); return; }
  const { day, s, e: en } = p.cur;
  if(day === p.orig.day && s === p.orig.s && en === p.orig.e){ generate(); return; }
  const hit = conflictFor(p.i, day, s, en, p.orig.course);
  if(hit){
    p.el.classList.remove('dragging', 'resizing', 'conflict');
    p.el.classList.add('snap-back');
    placeBlock(p.el, p.orig.day, p.orig.s, p.orig.e);
    showToast(`Se cruza con «${hit.course}»: la clase volvió a su lugar.`);
    setTimeout(generate, 240);
    return;
  }
  commitBlock(p.i, day, s, en, false);
}
// Guarda el cambio en la fila de la materia y vuelve a armar el horario sin perder la opción elegida.
function commitBlock(i, day, s, en, refocus){
  const proj = getActiveProject(), row = proj.rows[i];
  if(!row) return;
  const sel = schedules[currentIdx] ? selectionOf(schedules[currentIdx].rows) : null;
  row.day = day; row.start = minToStr(s); row.end = minToStr(en);
  saveState();
  renderRows();
  generate();
  if(sel){
    const idx = findScheduleIndex(sel);
    if(idx >= 0 && idx !== currentIdx){ currentIdx = idx; generate(); }
    proj.selectedOption = currentIdx; saveState();
  }
  if(refocus){ const b = innerEl().querySelector(`.block[data-i="${i}"]`); if(b) b.focus({ preventScroll: true }); }
}
function onBlockKey(e){
  const el = e.target.closest('.block');
  if(!el || !canvasGeom || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) return;
  const o = blockState(el); if(!o) return;
  e.preventDefault();
  const g = canvasGeom, i = +el.dataset.i;
  const lo = g.winStart * 60, hi = Math.min(g.winEnd * 60, 23 * 60 + 45);
  let { day, s, e: en } = o;
  const step = e.key === 'ArrowUp' ? -SNAP_MIN : e.key === 'ArrowDown' ? SNAP_MIN : 0;
  if(e.shiftKey && step) en = clampN(en + step, s + SNAP_MIN, hi);
  else if(step){ const dur = en - s; s = clampN(s + step, lo, hi - dur); en = s + dur; }
  else {
    const col = clampN(g.days.indexOf(day) + (e.key === 'ArrowRight' ? 1 : -1), 0, g.days.length - 1);
    day = g.days[col];
  }
  if(day === o.day && s === o.s && en === o.e) return;
  const hit = conflictFor(i, day, s, en, o.course);
  if(hit){ showToast(`Se cruza con «${hit.course}».`); return; }
  commitBlock(i, day, s, en, true);
}
function initCanvasDrag(){
  const inner = innerEl();
  inner.addEventListener('pointerdown', onBlockDown);
  inner.addEventListener('pointermove', onBlockMove);
  inner.addEventListener('pointerup', onBlockUp);
  inner.addEventListener('pointercancel', onBlockUp);
  inner.addEventListener('keydown', onBlockKey);
  // Evita el menú contextual al mantener presionado con el dedo.
  inner.addEventListener('contextmenu', (e)=>{ if(e.target.closest('.block')) e.preventDefault(); });
}

// La imagen descargada siempre sale completa y a tamaño real, sin la barra de zoom.
function prepareCanvasForExport(doc){
  const w = doc.getElementById('canvasView');
  if(!w) return;
  w.style.height = 'auto'; w.style.overflow = 'visible'; w.style.padding = '16px 12px 20px';
  const inner = doc.getElementById('scheduleView');
  inner.style.position = 'relative'; inner.style.transform = 'none';
  const bar = doc.getElementById('canvasBar'); if(bar) bar.remove();
  // En pantallas angostas la imagen igual sale con la semana completa.
  const cap = doc.getElementById('exportCapture');
  if(cap) cap.style.width = Math.max(contentSize().w + 32, cap.offsetWidth) + 'px';
  doc.querySelectorAll('.time-tip, .b-grip').forEach(n => n.remove());
}

/* ---------- Menú emergente (como en Mi Pizarra y Mi QR) ---------- */
function closeMenu(){
  const pop = document.getElementById('menuPop'), btn = document.getElementById('menuBtn');
  if(!pop.classList.contains('show')) return;
  pop.classList.remove('show');
  btn.classList.remove('on');
  btn.setAttribute('aria-expanded', 'false');
}
function openMenu(){
  const pop = document.getElementById('menuPop'), btn = document.getElementById('menuBtn');
  const r = btn.getBoundingClientRect();
  pop.style.top = (r.bottom + 10) + 'px';
  pop.style.right = Math.max(12, window.innerWidth - r.right - 5) + 'px';
  pop.style.maxHeight = (window.innerHeight - r.bottom - 22) + 'px';
  pop.classList.add('show');
  btn.classList.add('on');
  btn.setAttribute('aria-expanded', 'true');
  requestAnimationFrame(()=> pop.querySelector('.item').focus({ preventScroll:true }));
}
function initMenu(){
  const pop = document.getElementById('menuPop'), btn = document.getElementById('menuBtn');
  btn.addEventListener('click', ()=> pop.classList.contains('show') ? closeMenu() : openMenu());
  document.addEventListener('pointerdown', (e)=>{
    if(pop.classList.contains('show') && !pop.contains(e.target) && !btn.contains(e.target)) closeMenu();
  });
  window.addEventListener('resize', closeMenu);
  const act = (id, fn)=> document.getElementById(id).addEventListener('click', ()=>{ closeMenu(); fn(); });
  act('mHelp', ()=> openSheet('helpDrawer', 'helpOverlay'));
  act('mNews', openHistory);
  act('mInstall', installApp);
  document.getElementById('shareBtn').addEventListener('click', shareApp);
}

/* ---------- App instalable (PWA) ---------- */
let installEvt = null;
const isStandalone = ()=> matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function refreshInstallUI(){
  const show = !isStandalone();
  document.getElementById('installBtn').hidden = !(show && installEvt);
  document.getElementById('mInstall').hidden = !show;
}
window.addEventListener('beforeinstallprompt', (e)=>{ e.preventDefault(); installEvt = e; refreshInstallUI(); });
window.addEventListener('appinstalled', ()=>{ installEvt = null; refreshInstallUI(); showToast('Mi Horario quedó instalada ✓'); });
async function installApp(){
  if(installEvt){
    installEvt.prompt();
    await installEvt.userChoice;
    installEvt = null; refreshInstallUI();
    return;
  }
  if(location.protocol === 'file:'){ showToast('Para instalarla abre la versión web: lucianomejia.github.io/mi-horario'); return; }
  const ua = navigator.userAgent;
  if(/iPhone|iPad|iPod/.test(ua)) showToast('En iPhone/iPad: botón Compartir → «Agregar a inicio»');
  else if(/Firefox/.test(ua)) showToast('Firefox no instala apps web: abre esta página en Chrome o Edge');
  else showToast('Usa el ícono de instalar en la barra de direcciones (⊕) o menú ⋮ → Instalar Mi Horario');
}
if('serviceWorker' in navigator && location.protocol.startsWith('http')){
  window.addEventListener('load', ()=> navigator.serviceWorker.register('sw.js').catch(()=>{}));
}

/* ---------- Novedades: historial de versiones ----------
   Para publicar una versión nueva, agrega un bloque ARRIBA de la lista (no borres los anteriores).
   Quien se haya saltado versiones verá todas las novedades que se perdió. */
const CHANGELOGS = [
  { v: '1.2.1', items: [
    ['🖼️', 'Al compartir el enlace de Mi Horario por WhatsApp, redes o correo ahora aparece una imagen de vista previa con el ícono y el nombre.']
  ] },
  { v: '1.2.0', items: [
    ['🖐️', 'Lienzo: arrastra una clase para cambiarla de día u hora, o su borde de arriba o de abajo para cambiar la duración. Se ajusta a cuartos de hora y se guarda solo.'],
    ['🔍', 'Zoom y desplazamiento en el horario: botones − y +, Ctrl + rueda del mouse o pellizco con dos dedos.'],
    ['✍️', 'Funciona con mouse, dedo y lápiz digital. Con el dedo, mantén presionada la clase un instante para levantarla.'],
    ['🧭', 'Barra y menú nuevos, como en Mi Pizarra: modo oscuro, contraste, tamaño de letra y ayuda en un solo lugar.'],
    ['📲', 'Instala Mi Horario como app en tu computador o celular, y úsala aunque no tengas internet.'],
    ['📤', 'Botón Compartir a la vista en la barra de arriba: abre el menú de compartir de tu dispositivo (o copia el enlace).'],
    ['🔵', 'Un solo color de acento, el mismo azul de Mi Pizarra y Mi QR, e ícono nuevo.']
  ] },
  { v: '1.1.0', items: [
    ['🍎', 'Rediseño al estilo Apple: tipografía del sistema, modo oscuro y hojas laterales como en iOS.'],
    ['🎨', 'Tipografía, tamaño y color para el título, los días, las horas, la leyenda y los bloques del horario.'],
    ['🗓️', 'Fines de semana, formato de 12 horas y fondo personalizado para cada horario.']
  ] }
];
const APP_VERSION = CHANGELOGS[0].v;
const SEEN_KEY = 'mi_horario_version_vista';
function cmpVer(a, b){
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for(let i = 0; i < 3; i++){ const d = (x[i] || 0) - (y[i] || 0); if(d) return d; }
  return 0;
}
const wn = { timer: 0, versions: [], history: false };
function fillWhatsNew(versions){
  const list = document.getElementById('wnList'); list.textContent = '';
  const multi = versions.length > 1;
  for(const ver of versions){
    if(multi){ const h = document.createElement('li'); h.className = 'wn-ver'; h.textContent = `Versión ${ver.v}`; list.appendChild(h); }
    for(const [e, t] of ver.items){
      const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span');
      a.className = 'e'; a.textContent = e; b.textContent = t; li.append(a, b); list.appendChild(li);
    }
  }
}
function setWnTitle(open){
  const title = document.getElementById('wnTitle'), vs = wn.versions;
  title.textContent = wn.history ? 'Novedades de Mi Horario' : '¡Mi Horario se actualizó!';
  const sm = document.createElement('small');
  const label = wn.history ? `Versión actual ${APP_VERSION}` : vs.length > 1 ? `${vs.length} actualizaciones · hasta la ${APP_VERSION}` : `Versión ${APP_VERSION}`;
  sm.textContent = open ? label : `${label} · ver novedades`;
  title.appendChild(sm);
}
function showWhatsNew(versions, { history = false, open = false, since = '' } = {}){
  const box = document.getElementById('whatsNew');
  wn.versions = versions; wn.history = history;
  document.getElementById('wnSub').textContent = history ? 'Historial de versiones' : versions.length > 1 ? `Lo que cambió desde tu versión ${since || versions[versions.length - 1].v}` : `Novedades de la versión ${APP_VERSION}`;
  fillWhatsNew(versions);
  box.classList.remove('leaving'); box.classList.toggle('open', open); box.hidden = false;
  document.getElementById('wnToggle').setAttribute('aria-expanded', String(open));
  setWnTitle(open);
  clearTimeout(wn.timer);
  if(!open) wn.timer = setTimeout(()=>{ if(!box.classList.contains('open')) closeWhatsNew(); }, 20000);
}
function closeWhatsNew(){
  clearTimeout(wn.timer);
  const box = document.getElementById('whatsNew'); box.classList.add('leaving');
  setTimeout(()=>{ box.hidden = true; box.classList.remove('leaving', 'open'); }, 220);
}
function openHistory(){ closeHelpDrawerFn(); showWhatsNew(CHANGELOGS, { history: true, open: true }); }
function initWhatsNew(){
  document.getElementById('wnToggle').addEventListener('click', ()=>{
    clearTimeout(wn.timer);
    const open = document.getElementById('whatsNew').classList.toggle('open');
    document.getElementById('wnToggle').setAttribute('aria-expanded', String(open)); setWnTitle(open);
  });
  document.getElementById('wnClose').addEventListener('click', closeWhatsNew);
  document.getElementById('newsBtn').addEventListener('click', ()=>{
    const box = document.getElementById('whatsNew');
    if(!box.hidden && wn.history) closeWhatsNew(); else openHistory();
  });
  document.getElementById('installBtn').addEventListener('click', installApp);
  refreshInstallUI();

  let seen = null, returning = false;
  try{
    seen = localStorage.getItem(SEEN_KEY);
    returning = !!localStorage.getItem(STORAGE_KEY);
    localStorage.setItem(SEEN_KEY, APP_VERSION);
  }catch(e){ return; }
  if(seen === APP_VERSION) return;
  if(!seen && !returning) return; // primera visita: no es una actualización
  const missed = seen ? CHANGELOGS.filter(c => cmpVer(c.v, seen) > 0) : [CHANGELOGS[0]];
  if(!missed.length) return;
  setTimeout(()=> showWhatsNew(missed.slice(0, 6), { since: seen }), 600);
}

/* ---------- Init ---------- */
try{
  initWhatsNew();
  initMenu();
  initCanvasNav();
  initCanvasDrag();
  applySettings();
  buildDrawerControls();
  renderTabs();
  renderRows();
  // Restaurar la opción guardada del proyecto activo antes de generar
  try{ const proj0 = getActiveProject(); currentIdx = (proj0 && typeof proj0.selectedOption === 'number') ? proj0.selectedOption : 0; }catch(e){}
  generate();
  maybeImportSharedScheduleFromHash();
  if(!storageWorks){
    document.getElementById('storageNotice').style.display = 'block';
  }
}catch(e){
  showFatalError('No se pudo iniciar el planificador: ' + e.message);
}
