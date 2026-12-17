/* =====================================================================
   Alistamiento CWP — piezas por estiba para el despacho diario
   Plan de despacho × cartas de producción = listado de piezas a montar.
   ===================================================================== */
'use strict';
const C = window.CONFIG;
const sb = supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
const $app = document.getElementById('app');
let PERFIL = null;
let CACHE = {};

/* ---------- utilidades ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = (n, d = 0) => n == null || n === '' ? '' : Number(n).toLocaleString('es-CO', {maximumFractionDigits: d});
const fecha = s => s ? new Date(s + 'T12:00').toLocaleDateString('es-CO', {weekday:'short', day:'2-digit', month:'short'}) : '';
const fechaHora = s => s ? new Date(s).toLocaleString('es-CO', {day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit'}) : '';
const val = id => { const e = document.getElementById(id); return e ? e.value.trim() : ''; };
const numVal = id => { const v = val(id).replace(',', '.'); return v === '' ? null : Number(v); };
const hoyISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const medidas = p => [p.espesor, p.ancho, p.largo].every(x => x != null) ? `${num(p.espesor,1)} × ${num(p.ancho,1)} × ${num(p.largo,1)} cm` : '';
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// El control de número de estiba está apagado por ahora; poner true para volver a mostrarlo
const USAR_ESTIBA = false;
// Paquetes por ítem en la remisión: apagado por ahora; poner true para pedirlos e imprimirlos
const USAR_PAQUETES = false;
const CLIENTES = ['MUEBLES TAMARA', 'INDUSTRIAS METALMAD', 'ARTECOSTA', 'MUEBLES Y AMBIENTES', 'CESMAR', 'TUCURINCA', 'CASTOR'];
const ROLES = {ADMIN:'Administración', PLANEACION:'Planeación (plan y cartas)', ALISTADOR:'Alistador de despacho', DESPACHO:'Despacho (remisiones)', PRODUCCION:'Producción (ve faltantes)', CONSULTA:'Consulta'};

function toast(msg, tipo = 'ok', ms = 4500) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = tipo; t.style.display = 'block';
  clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', ms);
}
async function q(p) {
  const {data, error} = await p;
  if (error) { toast(error.message, 'error', 7000); throw error; }
  return data;
}
const rpc = (fn, args) => q(sb.rpc(fn, args));
async function todo(tabla, select = '*', mod = x => x) {
  let out = [];
  for (let i = 0; ; i += 1000) {
    const data = await q(mod(sb.from(tabla).select(select)).range(i, i + 999));
    out = out.concat(data);
    if (data.length < 1000) break;
  }
  return out;
}
function abrirModal(html) { document.getElementById('modalCuerpo').innerHTML = html; document.getElementById('modal').classList.remove('oculto'); }
function cerrarModal() { document.getElementById('modal').classList.add('oculto'); document.getElementById('modalCuerpo').innerHTML = ''; }
document.getElementById('modal').addEventListener('click', e => { if (e.target.id === 'modal') cerrarModal(); });
function ocupado(btn, si) { if (!btn) return; btn.disabled = si; if (si) { btn.dataset.t = btn.textContent; btn.textContent = '…'; } else if (btn.dataset.t) btn.textContent = btn.dataset.t; }
async function conBoton(btn, fn) { ocupado(btn, true); try { await fn(); } catch (e) { console.error(e); } finally { ocupado(btn, false); } }

const ACC = {};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-acc]');
  if (!el) return;
  const f = ACC[el.dataset.acc];
  if (f) { e.preventDefault(); f(el, e); }
});
ACC.cerrar = () => cerrarModal();
function pestanas(lista, activa, prefijo) {
  return `<div class="pestanas">${lista.map(([id, txt]) =>
    `<button class="${id === activa ? 'activo' : ''}" data-acc="ir" data-ruta="${prefijo}/${id}">${txt}</button>`).join('')}</div>`;
}
const chip = s => `<span class="chip ${esc(s)}">${esc(s)}</span>`;
const pct = (a, b) => b ? Math.floor(100 * a / b) : 0;
const colorPct = p => p >= 100 ? 'var(--verde)' : p >= 50 ? 'var(--azul)' : 'var(--amarillo)';
const bigPct = (a, b) => `<div class="pct" style="color:${colorPct(pct(a, b))}">${pct(a, b)}%</div>`;
const barra = (a, b) => `<div class="barra-avance"><div style="width:${b ? Math.round(100 * a / b) : 0}%"></div></div>`;

async function maestros(forzar = false) {
  if (CACHE.m && !forzar) return CACHE.m;
  const [referencias, zonas, partes] = await Promise.all([
    todo('referencia', '*', x => x.order('nombre')),
    q(sb.from('zona').select('*').order('orden')),
    q(sb.from('parte').select('*').order('orden'))]);
  return CACHE.m = {referencias, zonas, partes};
}

function imprimir(titulo, cuerpo) {
  const w = window.open('', '_blank');
  if (!w) { toast('Permita las ventanas emergentes para imprimir', 'alerta'); return; }
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(titulo)}</title>
    <style>body{font-family:Arial,sans-serif;margin:16px;color:#111}table{border-collapse:collapse;width:100%}
    td,th{border:1px solid #999;padding:5px;font-size:12px;text-align:left}h1{font-size:18px;margin:0 0 4px}.c{width:28px}</style></head>
    <body>${cuerpo}<script>setTimeout(()=>print(),400)<\/script></body></html>`);
  w.document.close();
}

/* =====================================================================
   ACCESO
   ===================================================================== */
const emailDe = u => u.trim().toLowerCase().replace(/\s+/g, '.') + '@' + C.DOMINIO_USUARIOS;
function vistaLogin(registro = false) {
  document.getElementById('titulo').textContent = 'Alistamiento CWP';
  $app.innerHTML = `<div class="acceso tarjeta"><div class="logo">📦</div>
    <h2 style="text-align:center">${registro ? 'Crear mi usuario' : 'Ingresar'}</h2>
    ${registro ? `<label>Nombre completo</label><input id="lNombre" autocomplete="name">` : ''}
    <label>Usuario</label><input id="lUsuario" autocapitalize="none" autocomplete="username" placeholder="ej. juan.perez">
    <label>Contraseña</label><input id="lClave" type="password" autocomplete="${registro ? 'new-password' : 'current-password'}">
    <button class="boton" data-acc="${registro ? 'registrar' : 'entrar'}">${registro ? 'Crear usuario' : 'Entrar'}</button>
    <button class="boton sec" data-acc="${registro ? 'irLogin' : 'irRegistro'}">${registro ? 'Ya tengo usuario' : 'Es mi primera vez: crear usuario'}</button>
    ${registro ? '<p class="nota">Después de crearlo, la administradora debe asignarle su rol.</p>' : ''}</div>`;
}
ACC.irRegistro = () => vistaLogin(true);
ACC.irLogin = () => vistaLogin(false);
ACC.entrar = btn => conBoton(btn, async () => {
  if (!val('lUsuario') || !val('lClave')) return toast('Escriba usuario y contraseña', 'alerta');
  const {error} = await sb.auth.signInWithPassword({email: emailDe(val('lUsuario')), password: val('lClave')});
  if (error) return toast('Usuario o contraseña incorrectos', 'error');
  await iniciar();
});
ACC.registrar = btn => conBoton(btn, async () => {
  if (!val('lNombre') || !val('lUsuario')) return toast('Escriba su nombre y un usuario', 'alerta');
  if (val('lClave').length < 6) return toast('La contraseña debe tener mínimo 6 caracteres', 'alerta');
  const {error} = await sb.auth.signUp({email: emailDe(val('lUsuario')), password: val('lClave'), options: {data: {nombre: val('lNombre')}}});
  if (error) return toast(error.message.includes('registered') ? 'Ese usuario ya existe' : error.message, 'error');
  await iniciar();
});
document.getElementById('btnSalir').onclick = async () => { clearInterval(CACHE.timerAvisos); document.getElementById('btnAvisos').classList.add('oculto'); await sb.auth.signOut(); PERFIL = null; CACHE = {}; location.hash = ''; vistaLogin(); };
document.getElementById('btnInicio').onclick = () => { location.hash = '#/'; };

async function iniciar() {
  const {data: {session}} = await sb.auth.getSession();
  if (!session) return vistaLogin();
  const {data} = await sb.from('perfiles').select('*').eq('id', session.user.id).maybeSingle();
  PERFIL = data;
  if (!PERFIL || !PERFIL.rol || !PERFIL.activo) {
    $app.innerHTML = `<div class="acceso tarjeta"><div class="logo">⏳</div><h2 style="text-align:center">Usuario pendiente</h2>
      <p>Hola ${esc(PERFIL?.nombre || '')}. Su usuario <b>${esc(PERFIL?.usuario || '')}</b> está creado pero todavía no tiene rol asignado.</p>
      <p>Pida a la administradora que le asigne su rol y vuelva a entrar.</p>
      <button class="boton" data-acc="recargar">Ya me asignaron, entrar</button></div>`;
    return;
  }
  iniciarAvisos();
  rutear();
}
ACC.recargar = () => iniciar();

/* =====================================================================
   ALERTAS: referencia al 100 % (administración y planeación)
   ===================================================================== */
const LS = {get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }};
function sonido() {
  try { const c = new (window.AudioContext || window.webkitAudioContext)(); [660, 880].forEach((f, i) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = f; o.connect(g); g.connect(c.destination);
    g.gain.setValueAtTime(.25, c.currentTime + i * .18); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + i * .18 + .3); o.start(c.currentTime + i * .18); o.stop(c.currentTime + i * .18 + .32); }); } catch (e) {}
}
async function revisarAvisos(primera = false) {
  if (!tengo('PLANEACION', 'DESPACHO')) return;
  const desde = LS.get('avisoVisto') || new Date(Date.now() - 86400000).toISOString();
  const {data} = await sb.from('aviso').select('*').gt('creado', desde).order('creado', {ascending: false}).limit(50);
  const nuevos = data || [];
  const n = document.getElementById('nAvisos');
  n.textContent = nuevos.length; n.classList.toggle('oculto', !nuevos.length);
  const ult = LS.get('avisoNotificado') || desde;
  const sinNotificar = nuevos.filter(a => a.creado > ult);
  if (sinNotificar.length && !primera) {
    sonido();
    sinNotificar.slice(0, 3).forEach(a => {
      toast(a.mensaje, 'ok', 9000);
      try { if ('Notification' in window && Notification.permission === 'granted') new Notification('Alistamiento CWP', {body: a.mensaje, tag: 'aviso' + a.aviso_id}); } catch (e) {}
    });
  }
  if (nuevos.length) LS.set('avisoNotificado', nuevos[0].creado);
}
function iniciarAvisos() {
  if (!tengo('PLANEACION', 'DESPACHO')) return;
  document.getElementById('btnAvisos').classList.remove('oculto');
  revisarAvisos(true);
  clearInterval(CACHE.timerAvisos);
  CACHE.timerAvisos = setInterval(() => revisarAvisos(), 30000);
}
document.getElementById('btnAvisos').onclick = async () => {
  const {data} = await sb.from('aviso').select('*').order('creado', {ascending: false}).limit(30);
  const visto = LS.get('avisoVisto') || '';
  const permiso = 'Notification' in window ? Notification.permission : 'no';
  abrirModal(`<h3>🔔 Referencias completadas</h3>
    ${permiso === 'default' ? `<button class="boton azul" data-acc="activarNotif">Activar avisos en este equipo</button><p class="nota">Así le llega la alerta aunque esté en otra pestaña o con la pantalla bloqueada (mientras la app esté abierta).</p>` : ''}
    ${permiso === 'denied' ? '<div class="aviso amarillo">Las notificaciones están bloqueadas en este navegador. Actívelas en la configuración del sitio.</div>' : ''}
    <ul class="lista">${(data || []).map(a => `<li style="${a.creado > visto ? 'border-color:var(--verde);background:#e9f7ee' : ''}"><div class="crece">${esc(a.mensaje)}<br><span class="nota">${fechaHora(a.creado)}</span></div>
      ${a.linea_id ? `<button class="boton chico" data-acc="acta" data-id="${a.linea_id}">📄 Acta</button><button class="boton chico" style="background:#25d366;color:#fff" data-acc="actaPdf" data-id="${a.linea_id}">📤 PDF</button>` : ''}</li>`).join('') || '<p class="nota">Todavía no hay referencias completadas.</p>'}</ul>
    <button class="boton sec" data-acc="cerrar">Cerrar</button>`);
  if (data?.length) LS.set('avisoVisto', data[0].creado);
  revisarAvisos(true);
};
const TABLAS_RESPALDO = [['referencia', 'referencia_id'], ['pieza', 'pieza_id'], ['referencia_codigo', 'codigo'], ['plan_despacho', 'plan_id'], ['plan_linea', 'linea_id'],
  ['alistamiento', 'alist_id'], ['alistamiento_log', 'log_id'], ['aviso', 'aviso_id'], ['remision', 'remision_id'], ['remision_linea', 'remision_id'], ['parametro', 'clave'], ['devolucion', 'devolucion_id'], ['causal', 'causal_id'], ['operario', 'operario_id'], ['historial', 'hist_id'], ['zona', 'zona_id'], ['parte', 'nombre'], ['perfiles', 'id']];
async function leerTodo(tabla, orden) {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    let r = await sb.from(tabla).select('*').order(orden).range(desde, desde + 999);
    if (r.error && desde === 0) r = await sb.from(tabla).select('*').range(desde, desde + 999);
    if (r.error) throw new Error(tabla + ': ' + r.error.message);
    filas.push(...r.data);
    if (r.data.length < 1000) return filas;
  }
}
ACC.respaldo = async (b) => {
  b.disabled = true; const txt = b.textContent;
  try {
    const wb = XLSX.utils.book_new(), resumen = [];
    for (const [tabla, orden] of TABLAS_RESPALDO) {
      b.textContent = 'Leyendo ' + tabla + '…';
      const filas = await leerTodo(tabla, orden);
      resumen.push({tabla, registros: filas.length});
      const limpias = filas.map(f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v !== null && typeof v === 'object' ? JSON.stringify(v) : v])));
      XLSX.utils.book_append_sheet(wb, limpias.length ? XLSX.utils.json_to_sheet(limpias) : XLSX.utils.aoa_to_sheet([['(sin registros)']]), tabla.slice(0, 31));
    }
    const hoja = XLSX.utils.json_to_sheet([{tabla: 'Respaldo generado', registros: new Date().toLocaleString('es-CO')}, ...resumen]);
    wb.SheetNames.unshift('RESUMEN'); wb.Sheets.RESUMEN = hoja;
    const f = new Date(), p = n => String(n).padStart(2, '0');
    XLSX.writeFile(wb, `Respaldo Alistamiento CWP ${f.getFullYear()}-${p(f.getMonth() + 1)}-${p(f.getDate())} ${p(f.getHours())}${p(f.getMinutes())}.xlsx`);
    LS.set('ultimoRespaldo', String(Date.now()));
    toast('Respaldo descargado: ' + resumen.reduce((a, x) => a + x.registros, 0) + ' registros');
    setTimeout(() => vConfig('respaldo'), 800);
  } catch (e) { toast('No se pudo completar el respaldo: ' + e.message, 'error', 8000); b.disabled = false; b.textContent = txt; }
};
ACC.activarNotif = async () => { try { await Notification.requestPermission(); } catch (e) {} document.getElementById('btnAvisos').click(); };

/* =====================================================================
   MENÚ Y RUTAS
   ===================================================================== */
const MODULOS = [
  {id: 'alistar', nombre: 'Alistar despacho', icono: '✅', roles: ['ALISTADOR', 'PLANEACION'], f: vAlistar},
  {id: 'plan', nombre: 'Plan de despacho', icono: '🗓️', roles: ['PLANEACION'], f: vPlan},
  {id: 'faltantes', nombre: 'Faltantes por zona', icono: '⚠️', roles: ['ALISTADOR', 'DESPACHO', 'PLANEACION', 'PRODUCCION', 'CONSULTA'], f: vFaltantes},
  {id: 'tablero', nombre: 'Tablero de alistamiento', icono: '🖥️', roles: ['ALISTADOR', 'DESPACHO', 'PLANEACION', 'PRODUCCION', 'CONSULTA'], f: vTablero},
  {id: 'remisiones', nombre: 'Remisiones de despacho', icono: '🚚', roles: ['ALISTADOR', 'DESPACHO', 'PLANEACION', 'CONSULTA'], f: vRemisiones},
  {id: 'calidad', nombre: 'Devoluciones y calidad', icono: '↩️', roles: ['DESPACHO', 'PLANEACION', 'PRODUCCION', 'CONSULTA'], f: vCalidad},
  {id: 'historial', nombre: 'Historial', icono: '📜', roles: ['DESPACHO', 'PLANEACION', 'PRODUCCION', 'CONSULTA'], f: vHistorial},
  {id: 'avance', nombre: 'Avance del día', icono: '📊', roles: ['DESPACHO', 'PLANEACION', 'PRODUCCION', 'CONSULTA'], f: vAvance},
  {id: 'cartas', nombre: 'Cartas de producción', icono: '📐', roles: ['PLANEACION'], f: vCartas},
  {id: 'config', nombre: 'Configuración', icono: '⚙️', roles: ['ADMIN'], f: vConfig},
];
const puede = m => PERFIL && (PERFIL.rol === 'ADMIN' || m.roles.includes(PERFIL.rol));
const tengo = (...roles) => PERFIL && (PERFIL.rol === 'ADMIN' || roles.includes(PERFIL.rol));
ACC.ir = el => { location.hash = '#/' + el.dataset.ruta; };
window.addEventListener('hashchange', () => PERFIL && rutear());

async function rutear() {
  const [mod, sub, extra] = location.hash.replace(/^#\/?/, '').split('/');
  const m = MODULOS.find(x => x.id === mod);
  window.scrollTo(0, 0);
  cerrarModal();
  if (!m || !puede(m)) {
    const mios = MODULOS.filter(puede);
    document.getElementById('titulo').textContent = 'Alistamiento CWP';
    $app.innerHTML = `<p class="nota">${esc(PERFIL.nombre)} · ${esc(ROLES[PERFIL.rol])}</p>
      <div class="mosaico">${mios.map(x => `<button data-acc="ir" data-ruta="${x.id}"><span>${x.icono}</span>${x.nombre}</button>`).join('')}</div>`;
    return;
  }
  document.getElementById('titulo').textContent = m.nombre;
  $app.style.maxWidth = m.id === 'tablero' ? 'none' : '';
  $app.innerHTML = '<p class="cargando">Cargando…</p>';
  const extra2 = location.hash.replace(/^#\/?/, '').split('/')[3];
  try { await m.f(sub ? decodeURIComponent(sub) : undefined, extra, extra2); } catch (e) { console.error(e); $app.innerHTML = `<div class="aviso rojo">No se pudo cargar: ${esc(e.message || e)}</div>`; }
}

/* =====================================================================
   ALISTAR (alistador)
   ===================================================================== */
async function lineasDe(f) {
  return q(sb.from('v_avance_linea').select('*').eq('fecha', f).order('cliente').order('referencia'));
}
function tarjetaLinea(l, ruta) {
  return `<li data-acc="ir" data-ruta="${ruta}" style="cursor:pointer">${bigPct(l.piezas_montadas, l.piezas_requeridas)}<div class="crece">
    <b>${esc(l.referencia)}</b> ${chip(l.estado)}<br><span class="nota">${esc(l.cliente || '')} · ${num(l.kits)} kits${l.op ? ' · OP ' + esc(l.op) : ''}${USAR_ESTIBA && l.estiba ? ' · Estiba ' + esc(l.estiba) : ''}</span>
    ${barra(l.piezas_montadas, l.piezas_requeridas)}
    <span class="nota">${num(l.piezas_montadas)} de ${num(l.piezas_requeridas)} piezas${l.piezas_faltan && l.incompletas ? ` · <b style="color:var(--amarillo)">${num(l.piezas_faltan)} faltan</b>` : ''}</span></div><span style="font-size:22px">›</span></li>`;
}
const familia = n => String(n || '').replace(/\s(\d,\d{2}(-\d,\d{2})?|\dx\d)(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
function tarjetaFamilia(fam, ls, f) {
  const tr = ls.reduce((s, l) => s + l.piezas_requeridas, 0), tm = ls.reduce((s, l) => s + l.piezas_montadas, 0);
  return `<li data-acc="ir" data-ruta="alistar/familia/${f}/${encodeURIComponent(fam)}" style="cursor:pointer;border:2px solid var(--azul)">${bigPct(tm, tr)}<div class="crece">
    <b>${esc(fam)}</b> <span class="chip EN">${ls.length} referencias juntas</span><br>
    ${ls.map(l => `<span class="nota">${esc(l.referencia)} · ${num(l.kits)} kits · <b style="color:${colorPct(pct(l.piezas_montadas, l.piezas_requeridas))}">${pct(l.piezas_montadas, l.piezas_requeridas)}%</b></span>`).join('<br>')}
    ${barra(tm, tr)}<span class="nota">${num(tm)} de ${num(tr)} piezas</span></div><span style="font-size:22px">›</span></li>`;
}
async function vAlistar(sub, extra, extra2) {
  if (sub === 'linea') return vLinea(Number(extra));
  if (sub === 'familia') return vFamilia(extra, decodeURIComponent(extra2 || ''));
  const f = sub || hoyISO();
  const [ls, otras] = await Promise.all([lineasDe(f),
    q(sb.from('v_avance_linea').select('fecha,estado,referencia,cliente').neq('fecha', f).neq('estado', 'COMPLETA').order('fecha').limit(300))]);
  const tr = ls.reduce((s, l) => s + l.piezas_requeridas, 0), tm = ls.reduce((s, l) => s + l.piezas_montadas, 0);
  const porFecha = Object.entries(otras.reduce((g, l) => ((g[l.fecha] ||= []).push(l), g), {}));
  $app.innerHTML = `<label>Fecha de despacho</label><input id="aFecha" type="date" value="${f}">
    ${porFecha.length ? `<div class="tarjeta" style="margin-top:10px"><b>📅 Otras fechas con alistamiento pendiente</b>
      <div class="fila" style="margin-top:8px;flex-wrap:wrap">${porFecha.map(([d, xs]) => `<button class="boton chico ${d < hoyISO() ? 'rojo' : 'sec'}" style="flex:0 0 auto" data-acc="ir" data-ruta="alistar/${d}">${fecha(d)} · ${xs.length} ref.${d < hoyISO() ? ' (atrasada)' : ''}</button>`).join('')}</div></div>` : ''}
    ${ls.length && ls.some(l => l.estado === 'COMPLETA') ? `<button class="boton sec" style="margin-top:10px" data-acc="ir" data-ruta="remisiones/${f}">🚚 Remisiones de despacho del día</button>` : ''}
    ${ls.length ? `<div class="tarjeta" style="margin-top:12px;display:flex;gap:14px;align-items:center">${bigPct(tm, tr)}<div class="crece" style="flex:1"><b>Avance del despacho</b>${barra(tm, tr)}<span class="nota">${num(tm)} de ${num(tr)} piezas · ${ls.filter(l => l.estado === 'COMPLETA').length} de ${ls.length} referencias completas</span></div></div>` : ''}
    ${ls.length ? `<ul class="lista" style="margin-top:12px">${Object.entries(ls.reduce((g, l) => ((g[familia(l.referencia)] ||= []).push(l), g), {})).map(([fam, xs]) =>
        xs.length > 1 ? tarjetaFamilia(fam, xs, f) : tarjetaLinea(xs[0], 'alistar/linea/' + xs[0].linea_id)).join('')}</ul>
      <p class="nota">Las referencias de la misma familia (ej. Mila 1,60 y Mila 2x2) se alistan juntas en una sola hoja; cada una conserva su propio avance.</p>`
      : `<div class="aviso amarillo">No hay plan de despacho para ${fecha(f)}.</div>`}`;
  document.getElementById('aFecha').onchange = e => location.hash = '#/alistar/' + e.target.value;
  clearTimeout(CACHE.refresco);
  CACHE.refresco = setTimeout(() => { if (/^#\/alistar(\/\d{4}|$)/.test(location.hash)) vAlistar(sub); }, 20000);
}

async function vLinea(id, soloPend = CACHE.soloPend ?? false) {
  const [[l], items, m] = await Promise.all([
    q(sb.from('v_avance_linea').select('*').eq('linea_id', id)),
    q(sb.from('alistamiento').select('*,pieza(*)').eq('linea_id', id)),
    maestros()]);
  if (!l) { $app.innerHTML = '<div class="aviso rojo">Esa línea ya no existe.</div>'; return; }
  const antes = CACHE.estadoLinea?.[id];
  (CACHE.estadoLinea ||= {})[id] = l.estado;
  CACHE.linea = {l, items};
  const ordenParte = Object.fromEntries(m.partes.map(p => [p.nombre, p.orden]));
  items.sort((a, b) => (ordenParte[a.pieza.parte] ?? 999) - (ordenParte[b.pieza.parte] ?? 999) || a.pieza.num - b.pieza.num);
  const zonas = Object.fromEntries(m.zonas.map(z => [z.zona_id, z.nombre]));
  const ver = soloPend ? items.filter(a => a.estado !== 'COMPLETA') : items;
  let html = `<div class="tarjeta"><div style="display:flex;gap:12px;align-items:center">${bigPct(l.piezas_montadas, l.piezas_requeridas)}<div style="flex:1"><b style="font-size:18px">${esc(l.referencia)}</b> ${chip(l.estado)}</div></div>
    <span class="nota">${esc(l.cliente || '')} · ${fecha(l.fecha)} · <b>${num(l.kits)} kits</b>${l.op ? ' · OP ' + esc(l.op) : ''}</span>
    ${planoDe(l.referencia_id, m) ? `<button class="boton sec chico" style="margin-top:8px" data-acc="verPlano" data-r="${l.referencia_id}">📐 Ver plano</button>` : ''}
    ${USAR_ESTIBA ? `<div class="fila" style="margin-top:8px;align-items:end"><div><label style="margin-top:0">N.º de estiba</label><input id="lEstiba" value="${esc(l.estiba || '')}" placeholder="ej. 12"></div>
    <button class="boton sec chico" style="flex:0 0 auto;height:48px" data-acc="guardarEstiba" data-id="${id}">Guardar</button></div>` : ''}
    <div style="margin-top:10px">${barra(l.piezas_montadas, l.piezas_requeridas)}</div>
    <span class="nota">${num(l.piezas_montadas)} de ${num(l.piezas_requeridas)} piezas · ${l.pendientes} por revisar · ${l.incompletas} incompletas</span></div>
    <div class="pestanas"><button class="${!soloPend ? 'activo' : ''}" data-acc="filtroPend" data-v="0" data-id="${id}">Todas (${items.length})</button>
    <button class="${soloPend ? 'activo' : ''}" data-acc="filtroPend" data-v="1" data-id="${id}">Por montar (${items.filter(a => a.estado !== 'COMPLETA').length})</button>
    <button data-acc="imprimirLinea">🖨️ Lista</button><button data-acc="acta" data-id="${id}" class="${l.estado === 'COMPLETA' ? 'activo' : ''}">📄 Acta de despacho</button><button data-acc="actaPdf" data-id="${id}" style="background:#25d366;color:#fff">📤 Acta WhatsApp</button></div>`;
  if (!items.length) html += `<div class="aviso rojo">Esta referencia no tiene carta de producción cargada. Avise a planeación.</div>`;
  let parteAct = null;
  for (const a of ver) {
    const p = a.pieza;
    if ((p.parte || 'Sin parte') !== parteAct) { parteAct = p.parte || 'Sin parte'; html += `<div class="grupo">${esc(parteAct)}</div>`; }
    html += `<div class="pz ${a.estado}">
      <button class="chulo" data-acc="chulear" data-id="${a.alist_id}" aria-label="Montada completa">${a.estado === 'COMPLETA' ? '✓' : a.estado === 'INCOMPLETA' ? '−' + a.faltan : ''}</button>
      <div class="crece" data-acc="incompleta" data-id="${a.alist_id}" style="cursor:pointer"><b>${esc(p.nombre || 'Pieza ' + p.num)}</b> <span class="nota">#${p.num}</span><br>
      <span class="nota">${medidas(p)} · ${num(p.cantidad, 2)} por kit</span>
      ${a.estado === 'INCOMPLETA' ? `<br><span style="color:#6a5000;font-weight:700">Faltan ${num(a.faltan)} · ${zonasTxt(zonasDe(a), zonas)}</span>` : ''}</div>
      <div class="cant">${num(a.estado === 'INCOMPLETA' ? a.montadas : a.requeridas)}<small>${a.estado === 'INCOMPLETA' ? 'de ' + num(a.requeridas) : 'piezas'}</small></div></div>`;
  }
  if (items.length) html += `<p class="nota">Toque el cuadro para marcar la pieza completa. Toque el nombre si la monta incompleta.</p>`;
  $app.innerHTML = html;
  if (antes && antes !== 'COMPLETA' && l.estado === 'COMPLETA') avisoCompleta(l);
}
/* ---------- hoja agrupada por familia: piezas iguales se suman, el avance queda por referencia ---------- */
async function vFamilia(f, fam, soloPend = CACHE.soloPend ?? false) {
  const m = await maestros();
  const ls = (await lineasDe(f)).filter(l => familia(l.referencia) === fam);
  if (!ls.length) { $app.innerHTML = '<div class="aviso rojo">No hay referencias de esa familia en el plan.</div>'; return; }
  const items = await todo('alistamiento', '*,pieza(*)', x => x.in('linea_id', ls.map(l => l.linea_id)));
  const corto = l => (l.referencia.match(/\d,\d{2}(-\d,\d{2})?|\dx\d/) || [l.referencia])[0];
  const lin = Object.fromEntries(ls.map(l => [l.linea_id, l]));
  const G = {};
  for (const a of items) {
    const p = a.pieza, k = [p.parte || '', p.espesor, p.ancho, p.largo].join('|');
    const g = G[k] ||= {k, p, items: [], nombres: new Set()};
    g.items.push(a); g.nombres.add(p.nombre || 'Pieza ' + p.num);
  }
  const grupos = Object.values(G).map(g => {
    const req = g.items.reduce((s, a) => s + a.requeridas, 0), mon = g.items.reduce((s, a) => s + a.montadas, 0);
    const estado = mon >= req ? 'COMPLETA' : g.items.some(a => a.estado === 'INCOMPLETA') ? 'INCOMPLETA' : g.items.some(a => a.montadas > 0) ? 'INCOMPLETA' : 'PENDIENTE';
    return {...g, req, mon, faltan: req - mon, estado, zona: g.items.find(a => a.zona_id)?.zona_id, zonas: sumarZonas(g.items.map(zonasDe))};
  });
  const ordenParte = Object.fromEntries(m.partes.map(p => [p.nombre, p.orden]));
  grupos.sort((a, b) => (ordenParte[a.p.parte] ?? 999) - (ordenParte[b.p.parte] ?? 999) || b.p.largo - a.p.largo);
  CACHE.familia = {f, fam, grupos};
  const nuevasCompletas = ls.filter(l => { const a = CACHE.estadoLinea?.[l.linea_id]; (CACHE.estadoLinea ||= {})[l.linea_id] = l.estado; return a && a !== 'COMPLETA' && l.estado === 'COMPLETA'; });
  const zonas = Object.fromEntries(m.zonas.map(z => [z.zona_id, z.nombre]));
  const tr = ls.reduce((s, l) => s + l.piezas_requeridas, 0), tm = ls.reduce((s, l) => s + l.piezas_montadas, 0);
  const ver = soloPend ? grupos.filter(g => g.estado !== 'COMPLETA') : grupos;
  let html = `<div class="tarjeta"><div style="display:flex;gap:12px;align-items:center">${bigPct(tm, tr)}<div style="flex:1"><b style="font-size:18px">${esc(fam)}</b><br><span class="nota">${fecha(f)} · hoja combinada</span></div></div>
    <div class="cifras" style="margin-top:10px">${ls.map(l => `<div class="cifra" data-acc="ir" data-ruta="alistar/linea/${l.linea_id}" style="cursor:pointer"><b style="color:${colorPct(pct(l.piezas_montadas, l.piezas_requeridas))}">${pct(l.piezas_montadas, l.piezas_requeridas)}%</b><span>${esc(corto(l))} · ${num(l.kits)} kits${USAR_ESTIBA && l.estiba ? ' · E' + esc(l.estiba) : ''}</span></div>`).join('')}</div>
    <div class="fila" style="margin-top:8px">${ls.filter(l => planoDe(l.referencia_id, m)).map(l => `<button class="boton sec chico" data-acc="verPlano" data-r="${l.referencia_id}">📐 Plano ${esc(corto(l))}</button>`).join('')}</div>
    <div style="margin-top:10px">${barra(tm, tr)}</div><span class="nota">${num(tm)} de ${num(tr)} piezas · ${grupos.length} medidas distintas</span></div>
    <div class="pestanas"><button class="${!soloPend ? 'activo' : ''}" data-acc="filtroPendFam" data-v="0">Todas (${grupos.length})</button>
    <button class="${soloPend ? 'activo' : ''}" data-acc="filtroPendFam" data-v="1">Por montar (${grupos.filter(g => g.estado !== 'COMPLETA').length})</button></div>`;
  let parteAct = null;
  ver.forEach(g => {
    const i = grupos.indexOf(g), p = g.p;
    if ((p.parte || 'Sin parte') !== parteAct) { parteAct = p.parte || 'Sin parte'; html += `<div class="grupo">${esc(parteAct)}</div>`; }
    const reparto = g.items.map(a => `${esc(corto(lin[a.linea_id]))}: ${a.montadas}/${a.requeridas}`).join(' · ');
    html += `<div class="pz ${g.estado}">
      <button class="chulo" data-acc="chulearFam" data-i="${i}">${g.estado === 'COMPLETA' ? '✓' : g.estado === 'INCOMPLETA' ? '−' + g.faltan : ''}</button>
      <div class="crece" data-acc="incompletaFam" data-i="${i}" style="cursor:pointer"><b>${esc([...g.nombres].join(' / '))}</b><br>
      <span class="nota">${medidas(p)} · ${g.items.length > 1 ? '<b>compartida</b> · ' : ''}${reparto}</span>
      ${g.estado === 'INCOMPLETA' ? `<br><span style="color:#6a5000;font-weight:700">Faltan ${num(g.faltan)}${g.zonas.length ? ' · ' + zonasTxt(g.zonas, zonas) : ''}</span>` : ''}</div>
      <div class="cant">${num(g.estado === 'INCOMPLETA' ? g.mon : g.req)}<small>${g.estado === 'INCOMPLETA' ? 'de ' + num(g.req) : 'piezas'}</small></div></div>`;
  });
  if (ls.some(l => l.estado === 'COMPLETA')) html += `<div class="fila" style="margin-top:10px">${ls.filter(l => l.estado === 'COMPLETA').map(l => `<button class="boton verde chico" data-acc="acta" data-id="${l.linea_id}">📄 Acta ${esc(corto(l))}</button><button class="boton chico" style="background:#25d366;color:#fff" data-acc="actaPdf" data-id="${l.linea_id}">📤 PDF ${esc(corto(l))}</button>`).join('')}</div>`;
  html += `<p class="nota">Las piezas con la misma parte y medida se suman. Al marcar, la app reparte lo montado entre las referencias en orden (primero completa una y luego la otra), así cada una conserva su avance.</p>`;
  $app.innerHTML = html;
  if (nuevasCompletas.length) avisoCompleta(nuevasCompletas[0]);
}
const recargarFam = () => vFamilia(CACHE.familia.f, CACHE.familia.fam, CACHE.soloPend ?? false);
ACC.filtroPendFam = el => { CACHE.soloPend = el.dataset.v === '1'; recargarFam(); };
/* ---------- faltantes repartidos en varias zonas ---------- */
const zonasDe = a => a.zonas?.length ? a.zonas : a.zona_id && a.faltan > 0 ? [{z: a.zona_id, c: a.faltan}] : [];
function sumarZonas(listas) { const t = {}; listas.flat().forEach(x => t[x.z] = (t[x.z] || 0) + x.c); return Object.entries(t).map(([z, c]) => ({z: Number(z), c})); }
const zonasTxt = (zs, nombres) => zs.map(x => `${num(x.c)} en ${esc(nombres[x.z] || '?')}`).join(' · ');
function camposZonas(m, actuales, max) {
  const v = Object.fromEntries(actuales.map(x => [x.z, x.c]));
  return `<label>¿Cuántas faltan y en qué zona están?</label>
    <p class="nota" style="margin:0 0 6px">Escriba la cantidad en cada zona. Si faltan en varias zonas, llene varias (ej. 5 en Resane y 5 en Corte).</p>
    <div id="iZonas" data-max="${max}">${m.zonas.filter(z => z.activa).map(z => `<div class="fila" style="align-items:center;margin:4px 0">
      <span style="flex:1;font-weight:600">${esc(z.nombre)}</span>
      <input class="zC" data-z="${z.zona_id}" type="number" inputmode="numeric" min="0" max="${max}" value="${v[z.zona_id] || ''}" placeholder="0" style="flex:0 0 90px;text-align:center"></div>`).join('')}</div>
    <div class="aviso amarillo" id="iZTot" style="margin-top:8px">Total que faltan: <b>${num(actuales.reduce((s, x) => s + x.c, 0))}</b> de ${num(max)}</div>`;
}
function leerZonas() {
  const zs = [...document.querySelectorAll('#iZonas .zC')].map(i => ({z: Number(i.dataset.z), c: Math.max(0, Math.floor(Number(i.value) || 0))})).filter(x => x.c > 0);
  return {zs, total: zs.reduce((s, x) => s + x.c, 0)};
}
document.addEventListener('input', e => {
  if (!e.target.classList?.contains('zC')) return;
  const t = document.getElementById('iZTot'), max = Number(document.getElementById('iZonas').dataset.max), {total} = leerZonas();
  if (t) t.innerHTML = `Total que faltan: <b>${num(total)}</b> de ${num(max)}${total > max ? ' <b style="color:#b3261e">· son más de las que se necesitan</b>' : ''}`;
});
async function marcarZonas(alist, zs, nota) {
  if (zs.length <= 1) {   // una sola zona: funciona aunque no se haya corrido el PASO 15
    const a = zs[0];
    return rpc('marcar_pieza', {p_alist: alist.alist_id, p_montadas: alist.requeridas - (a ? a.c : 0), p_zona: a ? a.z : null, p_nota: a ? nota : null});
  }
  const {error} = await sb.rpc('marcar_pieza_zonas', {p_alist: alist.alist_id, p_zonas: zs, p_nota: nota});
  if (error) throw new Error(/marcar_pieza_zonas/.test(error.message) ? 'Para varias zonas falta correr el PASO 15 en Supabase' : error.message);
}
// reparte los faltantes por zona entre las referencias de la familia (primero completa una y luego la otra)
async function repartirZonas(g, zs, nota) {
  const bolsa = zs.map(x => ({...x}));
  let resto = g.req - zs.reduce((s, x) => s + x.c, 0);
  for (const a of g.items) {
    const v = Math.min(a.requeridas, Math.max(0, resto)); resto -= v;
    let deficit = a.requeridas - v; const mias = [];
    for (const b of bolsa) { if (!deficit) break; const t = Math.min(b.c, deficit); if (t) { mias.push({z: b.z, c: t}); b.c -= t; deficit -= t; } }
    await marcarZonas(a, mias, nota);
  }
}
async function repartir(g, montadasTotal, zona, nota) {
  let resto = montadasTotal;
  for (const a of g.items) {
    const v = Math.min(a.requeridas, Math.max(0, resto)); resto -= v;
    if (v === a.requeridas) await rpc('marcar_pieza', {p_alist: a.alist_id, p_montadas: v, p_zona: null, p_nota: null});
    else await rpc('marcar_pieza', {p_alist: a.alist_id, p_montadas: v, p_zona: zona, p_nota: nota});
  }
}
ACC.chulearFam = async el => {
  if (!tengo('ALISTADOR', 'PLANEACION')) return toast('Su rol solo puede consultar', 'alerta');
  const g = CACHE.familia.grupos[Number(el.dataset.i)];
  if (g.estado === 'COMPLETA') {
    if (!confirm('¿Quitar el chulo de esta pieza en todas las referencias?')) return;
    for (const a of g.items) await rpc('desmarcar_pieza', {p_alist: a.alist_id});
  } else await repartir(g, g.req, null, null);
  recargarFam();
};
ACC.incompletaFam = async el => {
  if (!tengo('ALISTADOR', 'PLANEACION')) return;
  const g = CACHE.familia.grupos[Number(el.dataset.i)], m = await maestros();
  abrirModal(`<h3>${esc([...g.nombres].join(' / '))}</h3><p class="nota">${esc(g.p.parte || '')} · ${medidas(g.p)} · Se necesitan <b>${num(g.req)}</b> entre ${g.items.length} referencia(s)</p>
    ${camposZonas(m, g.estado === 'INCOMPLETA' ? g.zonas : [], g.req)}
    <label>Nota (opcional)</label><input id="iNota" placeholder="ej. rotas, mal perforadas">
    <button class="boton" data-acc="guardarIncompletaFam" data-i="${CACHE.familia.grupos.indexOf(g)}">Guardar faltante</button>
    ${g.estado !== 'PENDIENTE' ? `<button class="boton verde" data-acc="completarFam" data-i="${CACHE.familia.grupos.indexOf(g)}">Ya llegaron todas: completa</button>` : ''}
    <button class="boton sec" data-acc="cerrar">Cancelar</button>`);
};
ACC.guardarIncompletaFam = btn => conBoton(btn, async () => {
  const g = CACHE.familia.grupos[Number(btn.dataset.i)], {zs, total} = leerZonas();
  if (!(total >= 1 && total <= g.req)) return toast(`Escriba cuántas faltan en cada zona (total 1 a ${g.req})`, 'alerta');
  await repartirZonas(g, zs, val('iNota') || null);
  cerrarModal(); toast(`Faltante registrado: ${total}`); recargarFam();
});
ACC.completarFam = btn => conBoton(btn, async () => {
  await repartir(CACHE.familia.grupos[Number(btn.dataset.i)], 1e9, null, null); cerrarModal(); recargarFam();
});
const planoDe = (rid, m) => (m || CACHE.m)?.referencias.find(r => r.referencia_id === rid)?.plano;
ACC.verPlano = async el => {
  const w = window.open('', '_blank');
  const ruta = planoDe(Number(el.dataset.r));
  const {data, error} = await sb.storage.from('planos').createSignedUrl(ruta, 3600);
  if (error) { w?.close(); return toast('No se pudo abrir el plano: ' + error.message, 'error'); }
  if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
};
/* subir planos en lote (planeación): el nombre del PDF debe coincidir con la referencia */
const nombrePlano = n => norm(n.replace(/\.pdf$/i, '').replace(/^(explosi[oó]n y carta|carta y lista con nombres|carta y lista de piezas|carta y proceso|carta de piezas|carta)\s*-\s*/i, '').replace(/\s*\(\d{1,2}-\w+-\d{4}\)/g, ''));
ACC.subirPlanos = () => {
  abrirModal(`<h3>Subir planos (PDF)</h3><p class="nota">Seleccione uno o varios PDF. El nombre del archivo debe ser el de la referencia (ej. "Cama Mila 1,60 Natural.pdf"); también sirven los nombres del diseñador ("Carta - Cama Mila 1,60 Natural (26-Julio-2025).pdf"). Si la referencia ya tenía plano, se reemplaza.</p>
    <input id="plnArchivos" type="file" accept="application/pdf" multiple><div id="plnVista"></div><button class="boton sec" data-acc="cerrar">Cerrar</button>`);
  document.getElementById('plnArchivos').onchange = async e => {
    const m = await maestros(true), por = Object.fromEntries(m.referencias.map(r => [norm(r.nombre), r]));
    CACHE.planos = [...e.target.files].map(f => ({f, ref: por[nombrePlano(f.name)] || null}));
    const ok = CACHE.planos.filter(x => x.ref).length;
    document.getElementById('plnVista').innerHTML = `<div class="aviso ${ok === CACHE.planos.length ? 'verde' : 'amarillo'}">${ok} de ${CACHE.planos.length} archivos coinciden con una referencia</div>
      ${CACHE.planos.filter(x => !x.ref).map(x => `<p class="nota">✘ ${esc(x.f.name)}</p>`).join('')}
      <button class="boton" data-acc="cargarPlanos" ${ok ? '' : 'disabled'}>Subir ${ok} planos</button><p class="nota" id="plnAvance"></p>`;
  };
};
ACC.cargarPlanos = btn => conBoton(btn, async () => {
  const xs = CACHE.planos.filter(x => x.ref); let n = 0;
  for (const x of xs) {
    const ruta = `${x.ref.referencia_id}.pdf`;
    await q(sb.storage.from('planos').upload(ruta, x.f, {contentType: 'application/pdf', upsert: true}));
    await q(sb.from('referencia').update({plano: ruta}).eq('referencia_id', x.ref.referencia_id));
    document.getElementById('plnAvance').textContent = `Subidos ${++n} de ${xs.length}…`;
  }
  CACHE.m = null; cerrarModal(); toast(`${n} planos subidos`); vCartas();
});
/* =====================================================================
   REMISIONES DE DESPACHO: una por cliente y día con lo que está al 100 %
   ===================================================================== */
const hora = s => s ? new Date(s).toLocaleTimeString('es-CO', {hour: '2-digit', minute: '2-digit'}) : '';
const dur = m => m == null ? '—' : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')} min`;
const minEntre = (a, b) => a && b ? (new Date(b) - new Date(a)) / 60000 : null;
const esJamar = r => norm(r.cliente).includes('jamar');
const diasDesde = s => Math.max(0, Math.floor((Date.now() - new Date(s)) / 86400000));
// Quién se factura (cliente de la remisión) y a quién se entrega físicamente
function destinoRemision(cli) {
  const n = norm(cli);
  if (/t+h?amara/.test(n)) return {cliente: 'JAMAR', entrega: 'MUEBLES THAMARA', directa: true};
  if (n.includes('metalmad')) return {cliente: 'JAMAR', entrega: 'INDUSTRIAS METALMAD', directa: false};
  if (n.includes('artecosta')) return {cliente: 'JAMAR', entrega: 'ARTECOSTA', directa: false};
  if (n.includes('ambientes') || n.includes('galvan')) return {cliente: 'MUEBLES Y AMBIENTES (CESAR GALVAN)', entrega: '', directa: false};
  return {cliente: cli === 'SIN CLIENTE' ? '' : cli, entrega: '', directa: false};
}
async function parametros() {
  const xs = await q(sb.from('parametro').select('*'));
  return Object.fromEntries(xs.map(x => [x.clave, x.valor]));
}
ACC.guardarConsecutivo = btn => conBoton(btn, async () => {
  const sig = val('cfSig');
  if (!/^\d+$/.test(sig)) return toast('El siguiente número debe ser solo dígitos', 'alerta');
  await q(sb.from('parametro').upsert([{clave: 'remision_prefijo', valor: val('cfPref')}, {clave: 'remision_siguiente', valor: sig}]));
  toast('Consecutivo guardado'); vConfig('remision');
});
async function vRemisiones(sub) {
  const f = sub || hoyISO();
  const ls = await lineasDe(f);
  const rl = ls.length ? await q(sb.from('remision_linea').select('linea_id,completado,kits,remision(*)').in('linea_id', ls.map(l => l.linea_id))) : [];
  const remDe = {}; const rems = {};
  for (const x of rl) { if (!x.remision) continue; rems[x.remision.remision_id] = x.remision; if (!x.remision.anulada) remDe[x.linea_id] = x.remision; }
  const lineasRem = id => rl.filter(x => x.remision?.remision_id === id).map(x => x.linea_id);
  const kitsRem = id => rl.filter(x => x.remision?.remision_id === id).reduce((a, x) => a + (x.kits ?? ls.find(l => l.linea_id === x.linea_id)?.kits ?? 0), 0);
  const completoRem = id => rl.filter(x => x.remision?.remision_id === id).map(x => x.completado).filter(Boolean).sort().pop();
  const vivas = Object.values(rems).filter(r => !r.anulada && !(r.estado === 'PENDIENTE' && r.origen_id && Object.values(rems).some(o => o.origen_id === r.origen_id && o.remision_id !== r.remision_id && !o.anulada)));
  const prom = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  const esperas = vivas.map(r => minEntre(completoRem(r.remision_id), r.inicio_despacho)).filter(x => x != null);
  const cargues = vivas.map(r => minEntre(r.inicio_despacho, r.fin_despacho)).filter(x => x != null);
  const grupos = Object.entries(ls.reduce((g, l) => ((g[l.cliente || 'SIN CLIENTE'] ||= []).push(l), g), {}));
  const retr = ls.length ? await q(sb.from('plan_linea').select('linea_id,retraso_causa,retraso_nota').in('linea_id', ls.map(l => l.linea_id))) : [];
  const retDe = id => retr.find(x => x.linea_id === id) || {};
  CACHE.rem = {f, ls, remDe, rl, retDe};
  const devs = Object.keys(rems).length ? await q(sb.from('v_devoluciones').select('devolucion_id,remision_id,estado,decision').in('remision_id', Object.keys(rems).map(Number))) : [];
  const devDe = id => devs.filter(d => d.remision_id === id);
  const abiertas = id => devDe(id).filter(d => ['PENDIENTE', 'VENCIDA', 'ESPERANDO PIEZAS'].includes(d.estado)).length;
  if (!CACHE.paqPorKit) {
    const prev = await q(sb.from('remision_linea').select('paquetes,plan_linea(kits,referencia_id)').not('paquetes', 'is', null).order('remision_id', {ascending: false}).limit(1000));
    CACHE.paqPorKit = {};
    for (const x of prev) { const pl = x.plan_linea; if (pl?.kits && !(pl.referencia_id in CACHE.paqPorKit)) CACHE.paqPorKit[pl.referencia_id] = x.paquetes / pl.kits; }
  }
  const pendOC = tengo('DESPACHO', 'PLANEACION', 'CONSULTA') ? await q(sb.from('remision').select('remision_id,codigo,fecha,cliente,entrega_a,creado').eq('anulada', false).is('oc', null).ilike('cliente', '%jamar%').order('creado')) : [];
  CACHE.pendOC = pendOC;
  $app.innerHTML = `<label>Fecha de despacho</label><input id="rFecha" type="date" value="${f}">
    ${pendOC.length ? `<div class="aviso amarillo" style="margin-top:12px;cursor:pointer" data-acc="verPendOC">🧾 <b>${pendOC.length} remisión(es) de Jamar sin OC</b> · la más antigua lleva ${diasDesde(pendOC[0].creado)} días. Toque para ver.</div>` : ''}
    ${vivas.length ? `<div class="tarjeta" style="margin-top:12px"><b>⏱️ Logística del día</b>
      <div class="fila" style="margin-top:8px;text-align:center">
        <div><div style="font-size:22px;font-weight:800">${vivas.filter(r => r.fin_despacho).length}/${vivas.length}</div><span class="nota">despachadas</span></div>
        <div><div style="font-size:22px;font-weight:800">${dur(prom(esperas))}</div><span class="nota">espera prom. (100 % → inicio)</span></div>
        <div><div style="font-size:22px;font-weight:800">${dur(prom(cargues))}</div><span class="nota">cargue prom. (inicio → fin)</span></div></div>
      ${tengo('PLANEACION', 'DESPACHO', 'CONSULTA') ? `<button class="boton sec chico" style="margin-top:8px" data-acc="exportarTiempos" data-f="${f}">📥 Tiempos del mes en Excel</button>` : ''}</div>` : ''}
    ${tengo('PLANEACION', 'DESPACHO', 'CONSULTA') ? `<button class="boton sec chico" style="margin-top:10px" data-acc="reporteCumplimiento" data-f="${f}">📥 Reporte de cumplimiento (Excel)</button>` : ''}
    ${!grupos.length ? `<div class="aviso amarillo" style="margin-top:12px">No hay plan de despacho para ${fecha(f)}.</div>` : ''}
    ${grupos.map(([cli, xs]) => {
      const listas = xs.filter(l => l.estado === 'COMPLETA' && !remDe[l.linea_id]);
      const faltan = xs.filter(l => l.estado !== 'COMPLETA');
      const susRems = Object.values(rems).filter(r => lineasRem(r.remision_id).some(id => xs.find(l => l.linea_id === id)));
      return `<div class="tarjeta" style="margin-top:12px"><h3 style="margin:0 0 6px">${esc(cli)}</h3>
        <ul class="lista">${xs.map(l => `<li style="flex-wrap:wrap"><div class="crece"><b>${esc(l.referencia)}</b><br><span class="nota">${esc(l.codigo || '')} · ${num(l.kits)} kits${USAR_ESTIBA && l.estiba ? ' · estiba ' + esc(l.estiba) : ''}</span></div>
          ${remDe[l.linea_id] ? `<span class="chip COMPLETA">${esc(remDe[l.linea_id].codigo)}</span>` : l.estado === 'COMPLETA' ? '<span class="chip COMPLETA">100% · sin remisión</span>' : `<span class="nota" style="font-weight:700">${pct(l.piezas_montadas, l.piezas_requeridas)}%</span>`}
          ${retDe(l.linea_id).retraso_causa ? `<div style="flex-basis:100%"><span class="chip INCOMPLETA">⏸️ ${esc(retDe(l.linea_id).retraso_causa)}</span> <span class="nota">${esc(retDe(l.linea_id).retraso_nota || '')}</span></div>` : ''}
          ${l.estado === 'COMPLETA' && tengo('DESPACHO', 'PLANEACION') ? `<button class="enlace" style="flex-basis:100%;text-align:left" data-acc="retraso" data-l="${l.linea_id}">⏸️ ${retDe(l.linea_id).retraso_causa ? 'Cambiar causa del cliente' : 'El cliente no recoge / no recibe'}</button>` : ''}</li>`).join('')}</ul>
        ${listas.length && !tengo('DESPACHO', 'PLANEACION') ? `<p class="nota" style="margin-top:8px">🚚 ${listas.length} referencia(s) al 100 % esperando que Despacho genere la remisión.</p>` : ''}
        ${listas.length && tengo('DESPACHO', 'PLANEACION') ? `<button class="boton" style="margin-top:10px" data-acc="nuevaRemision" data-cli="${esc(cli)}">🚚 Generar remisión (${listas.length} referencia${listas.length > 1 ? 's' : ''})</button>` : ''}
        ${faltan.length ? `<p class="nota">${faltan.length} referencia${faltan.length > 1 ? 's' : ''} todavía no ${faltan.length > 1 ? 'están' : 'está'} al 100 %: ${faltan.length > 1 ? 'quedan' : 'queda'} para otra remisión cuando ${faltan.length > 1 ? 'se completen' : 'se complete'}.</p>` : ''}
        ${susRems.map(r => `<div style="margin-top:12px;padding-top:10px;border-top:1px solid #e6dccb;${r.anulada ? 'opacity:.55' : ''}"><div><b>REM ${esc(r.codigo)}</b> ${r.anulada ? '<span class="chip">ANULADA</span>' : chipRem(r)}
          ${devDe(r.remision_id).length ? `<span class="chip ${abiertas(r.remision_id) ? 'INCOMPLETA' : 'COMPLETA'}">↩️ ${devDe(r.remision_id).length} devolución(es)${abiertas(r.remision_id) ? ' · ' + abiertas(r.remision_id) + ' abierta(s)' : ''}</span>` : ''}
          ${r.anulada && r.motivo_anulacion ? `<br><span class="nota">${esc(r.motivo_anulacion)}</span>` : ''}<br>
          ${!r.anulada && esJamar(r) ? (r.oc ? `<span class="chip COMPLETA">OC ${esc(r.oc)}</span>` : `<span class="chip INCOMPLETA">OC pendiente · ${diasDesde(r.creado)} d</span>`) : ''}<br>
          <span class="nota">📅 Fecha remisión: <b>${fecha(fechaRem(r))}</b><br>${esc(r.cliente)}${r.entrega_a ? ' → ' + esc(r.entrega_a) : ''} · ${lineasRem(r.remision_id).length} ítem(s) · ${num(kitsRem(r.remision_id))} kits${r.entrega_directa ? ' · entrega directa' : r.placa ? ' · placa ' + esc(r.placa) : ''}</span>
          ${r.anulada ? '' : `<div class="tiempos">
            <span>✅ 100 %: <b>${hora(completoRem(r.remision_id)) || '—'}</b></span>
            <span>▶️ Inicio: <b>${hora(r.inicio_despacho) || '—'}</b>${r.inicio_despacho ? ` <small>(espera ${dur(minEntre(completoRem(r.remision_id), r.inicio_despacho))})</small>` : ''}</span>
            <span>🏁 Fin: <b>${hora(r.fin_despacho) || '—'}</b>${r.fin_despacho ? ` <small>(cargue ${dur(minEntre(r.inicio_despacho, r.fin_despacho))})</small>` : ''}</span></div>
          ${tengo('ALISTADOR', 'DESPACHO', 'PLANEACION') && !r.fin_despacho ? `<button class="boton ${r.inicio_despacho ? 'verde' : 'azul'}" style="margin-top:8px" data-acc="despacho" data-ev="${r.inicio_despacho ? 'FIN' : 'INICIO'}" data-id="${r.remision_id}">${r.inicio_despacho ? '🏁 Finalización de despacho' : '▶️ Inicio de despacho'}</button>` : ''}
          ${tengo('PLANEACION') && r.inicio_despacho ? `<button class="enlace" data-acc="deshacerDespacho" data-id="${r.remision_id}" data-ev="${r.fin_despacho ? 'FIN' : 'INICIO'}">Corregir ${r.fin_despacho ? 'finalización' : 'inicio'}</button>` : ''}`}</div>
          <div class="fila" style="margin-top:6px"><button class="boton chico" style="flex:0 0 auto" data-acc="verRemision" data-id="${r.remision_id}">🖨️ Imprimir</button>
          <button class="boton chico" style="flex:0 0 auto;background:#25d366" data-acc="compartirRemision" data-id="${r.remision_id}">📤 WhatsApp</button>
          ${!r.anulada && tengo('DESPACHO', 'PLANEACION') ? `<button class="boton sec chico" style="flex:0 0 auto" data-acc="editarRemision" data-id="${r.remision_id}">✏️ Fecha / transporte</button>` : ''}
          ${!r.anulada && r.estado === 'EMITIDA' && tengo('DESPACHO', 'PLANEACION') ? `<button class="boton chico" style="flex:0 0 auto" data-acc="recepcion" data-id="${r.remision_id}" data-ab="${abiertas(r.remision_id)}">✍️ Recibida</button>` : ''}
          ${!r.anulada && r.estado !== 'PENDIENTE' && abiertas(r.remision_id) && tengo('DESPACHO', 'PLANEACION') ? `<button class="boton sec chico" style="flex:0 0 auto" data-acc="partir" data-id="${r.remision_id}">✂️ Partir remisión</button>` : ''}
          <button class="boton sec chico" style="flex:0 0 auto" data-acc="historialRem" data-id="${r.remision_id}">📜 Historial</button>
          ${!r.anulada && r.estado === 'PENDIENTE' && tengo('DESPACHO', 'PLANEACION') ? `<button class="boton verde chico" style="flex:0 0 auto" data-acc="firmarPendiente" data-id="${r.remision_id}" data-ab="${abiertas(r.remision_id)}">✍️ Firmar recibida</button>` : ''}
          ${!r.anulada && tengo('DESPACHO', 'PLANEACION') ? `<button class="boton sec chico" style="flex:0 0 auto" data-acc="nuevaDevolucion" data-id="${r.remision_id}">↩️ Devolución</button>` : ''}
          ${!r.anulada && tengo('PLANEACION') ? `<button class="boton sec chico" style="flex:0 0 auto" data-acc="anularRemision" data-id="${r.remision_id}">Anular</button>` : ''}
          ${!r.anulada && esJamar(r) && tengo('DESPACHO', 'PLANEACION') ? `<button class="boton sec chico" style="flex:0 0 auto" data-acc="ocRemision" data-id="${r.remision_id}">🧾 ${r.oc ? 'Cambiar OC' : 'Registrar OC'}</button>` : ''}</div></div>`).join('')}
      </div>`; }).join('')}`;
  CACHE.rem.rems = rems;
  document.getElementById('rFecha').onchange = e => location.hash = '#/remisiones/' + e.target.value;
}
const camposTransporte = (r = {}, conObs = false) => `<div class="fila"><div><label>Transportadora</label><input id="rmTrans" value="${esc(r.transportadora || '')}"></div>
  <div><label>Placa</label><input id="rmPlaca" value="${esc(r.placa || '')}" style="text-transform:uppercase"></div></div>
  <div class="fila"><div><label>Conductor</label><input id="rmCond" value="${esc(r.conductor || '')}"></div>
  <div><label>Cédula</label><input id="rmCed" inputmode="numeric" value="${esc(r.cedula || '')}"></div></div>
  `;
ACC.nuevaRemision = el => {
  const cli = el.dataset.cli, d = destinoRemision(cli);
  const xs = CACHE.rem.ls.filter(l => (l.cliente || 'SIN CLIENTE') === cli && l.estado === 'COMPLETA' && !CACHE.rem.remDe[l.linea_id]);
  abrirModal(`<h3>Nueva remisión · ${esc(cli)}</h3><p class="nota">Despacho del ${fecha(CACHE.rem.f)}. Desmarque lo que no va en este viaje.</p>
    <ul class="lista">${xs.map(l => `<li><label style="margin:0;display:flex;gap:10px;align-items:center;width:100%"><input type="checkbox" class="rmL" value="${l.linea_id}" checked style="width:22px;height:22px">
      <span style="flex:1"><b>${esc(l.referencia)}</b><br><span class="nota">${esc(l.codigo || '')} · ${num(l.kits)} kits</span></span>
      ${USAR_PAQUETES ? `<span style="width:78px;text-align:center"><small class="nota">Paquetes</small><input class="rmPaq" data-l="${l.linea_id}" inputmode="numeric" value="${CACHE.paqPorKit?.[l.referencia_id] ? Math.round(CACHE.paqPorKit[l.referencia_id] * l.kits) : ''}" style="padding:8px;text-align:center"></span>` : ''}</label></li>`).join('')}</ul>
    ${USAR_PAQUETES ? '<p class="nota">Paquetes = bultos físicos que se cargan (el cliente cuenta paquetes, no kits). Se sugiere según la última remisión de cada referencia.</p>' : ''}
    <label>Fecha de la remisión</label><input type="date" id="rmFecha" value="${isoHoy()}">
    <p class="nota" style="margin-top:4px">Es la fecha que el cliente acepta como despacho o recogida. Puede ser distinta del día en que el producto quedó al 100 %.</p>
    <label>Cliente (se factura a)</label><input id="rmCli" value="${esc(d.cliente)}">
    <label>Entregar en</label><input id="rmEnt" value="${esc(d.entrega)}" placeholder="vacío = al mismo cliente">
    <label style="display:flex;gap:10px;align-items:center;margin-top:12px"><input type="checkbox" id="rmDir" ${d.directa ? 'checked' : ''} style="width:22px;height:22px"> Entrega directa, sin conductor (ej. Thamara, al lado)</label>
    <div id="rmTransBox" style="${d.directa ? 'display:none' : ''}">${camposTransporte({}, false)}</div>
    <button class="boton" data-acc="crearRemision">🖨️ Generar e imprimir</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
  const box = document.getElementById('rmTransBox');
  document.getElementById('rmDir').onchange = e => { box.style.display = e.target.checked ? 'none' : ''; };
};
ACC.crearRemision = btn => {
  const ids = [...document.querySelectorAll('.rmL:checked')].map(c => Number(c.value));
  if (!ids.length) return toast('Escoja al menos una referencia', 'alerta');
  if (!val('rmCli')) return toast('Escriba el cliente', 'alerta');
  const fRem = val('rmFecha');
  if (!fRem) return toast('Escriba la fecha de la remisión', 'alerta');
  const directa = document.getElementById('rmDir').checked;
  if (!directa && (!val('rmPlaca') || !val('rmCond'))) return toast('Escriba la placa y el conductor (o marque entrega directa)', 'alerta');
  const paq = ids.map(id => { const v = document.querySelector(`.rmPaq[data-l="${id}"]`)?.value.trim(); return v === '' ? null : Number(v); });
  if (USAR_PAQUETES && paq.some(p => p == null || !(p > 0))) return toast('Escriba cuántos paquetes lleva cada referencia', 'alerta');
  const w = window.open('', '_blank');   // se abre ya para que el navegador no la bloquee
  conBoton(btn, async () => {
    try {
      const [r] = await rpc('crear_remision', {p_fecha: CACHE.rem.f, p_cliente: val('rmCli').toUpperCase(), p_lineas: ids,
        p_transportadora: val('rmTrans'), p_placa: val('rmPlaca'), p_conductor: val('rmCond'), p_cedula: val('rmCed'), p_observaciones: null,
        p_entrega_a: val('rmEnt').toUpperCase(), p_entrega_directa: directa, p_paquetes: USAR_PAQUETES ? paq : null});
      await ponerFechaRemision(r.remision_id, fRem);
      cerrarModal(); toast('Remisión ' + r.codigo + ' generada');
      await imprimirRemision(r.remision_id, w);
      vRemisiones(CACHE.rem.f);
    } catch (e) { w?.close(); }
  });
};
ACC.despacho = el => {
  const ev = el.dataset.ev, r = CACHE.rem.rems[el.dataset.id];
  abrirModal(`<div style="text-align:center"><div style="font-size:54px">${ev === 'INICIO' ? '▶️' : '🏁'}</div>
    <h2>${ev === 'INICIO' ? 'Inicio' : 'Finalización'} de despacho</h2><p>REM <b>${esc(r.codigo)}</b> · ${esc(r.entrega_a || r.cliente)}</p>
    <p class="nota">Se registra la hora actual: <b>${hora(new Date().toISOString())}</b></p></div>
    <label>Observación (opcional)</label><input id="dpObs" placeholder="${ev === 'INICIO' ? 'ej. camión llegó tarde' : 'ej. faltó una arañita'}">
    <button class="boton ${ev === 'INICIO' ? 'azul' : 'verde'}" data-acc="confirmarDespacho" data-ev="${ev}" data-id="${r.remision_id}">Registrar ${ev === 'INICIO' ? 'inicio' : 'finalización'}</button>
    <button class="boton sec" data-acc="cerrar">Cancelar</button>`);
};
ACC.confirmarDespacho = btn => conBoton(btn, async () => {
  const t = await rpc('marcar_despacho', {p_id: Number(btn.dataset.id), p_evento: btn.dataset.ev, p_obs: val('dpObs')});
  cerrarModal(); toast((btn.dataset.ev === 'INICIO' ? 'Inicio' : 'Finalización') + ' de despacho: ' + hora(t)); vRemisiones(CACHE.rem.f);
});
ACC.deshacerDespacho = async el => {
  if (!confirm(el.dataset.ev === 'FIN' ? '¿Borrar la hora de finalización?' : '¿Borrar la hora de inicio (y de finalización)?')) return;
  await rpc('deshacer_despacho', {p_id: Number(el.dataset.id), p_evento: el.dataset.ev});
  toast('Tiempo corregido'); vRemisiones(CACHE.rem.f);
};
ACC.exportarTiempos = btn => conBoton(btn, async () => {
  const m = btn.dataset.f.slice(0, 7), fin = new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate();
  const xs = await q(sb.from('v_tiempos_despacho').select('*').gte('fecha', m + '-01').lte('fecha', `${m}-${fin}`).order('fecha').order('codigo'));
  if (!xs.length) return toast('No hay remisiones en ese mes', 'alerta');
  const fh = s => s ? new Date(s).toLocaleString('es-CO') : '';
  const filas = xs.map(x => ({'Fecha despacho': x.fecha, 'REM': x.codigo, 'Cliente': x.cliente, 'Entregado a': x.entrega_a || x.cliente,
    'Entrega directa': x.entrega_directa ? 'Sí' : 'No', 'Placa': x.placa || '', 'Conductor': x.conductor || '', 'Ítems': x.items,
    'Hora 100 %': fh(x.completo_100), 'Inicio despacho': fh(x.inicio_despacho), 'Fin despacho': fh(x.fin_despacho),
    'Paquetes': x.paquetes, 'OC Jamar': x.oc || '', 'OC registrada': fh(x.oc_registrada), 'Espera (min)': x.espera_min, 'Cargue (min)': x.cargue_min, 'Total 100 % → fin (min)': x.total_min}));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filas), 'Tiempos ' + m);
  XLSX.writeFile(wb, `Tiempos de despacho ${m}.xlsx`);
});
ACC.ocRemision = el => {
  const r = CACHE.rem.rems[el.dataset.id] || CACHE.pendOC?.find(x => x.remision_id === Number(el.dataset.id));
  abrirModal(`<h3>OC de Jamar · REM ${esc(r.codigo)}</h3><p class="nota">${esc(r.entrega_a || r.cliente)} · despacho ${fecha(r.fecha)}</p>
    <label>Número de OC</label><input id="ocNum" value="${esc(r.oc || '')}" inputmode="numeric">
    <button class="boton" data-acc="guardarOC" data-id="${r.remision_id}">Guardar OC</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
};
ACC.guardarOC = btn => conBoton(btn, async () => {
  await rpc('registrar_oc', {p_id: Number(btn.dataset.id), p_oc: val('ocNum')});
  cerrarModal(); toast(val('ocNum') ? 'OC registrada' : 'OC borrada'); vRemisiones(CACHE.rem.f);
});
ACC.verPendOC = () => {
  const xs = CACHE.pendOC || [];
  abrirModal(`<h3>🧾 Remisiones de Jamar sin OC</h3><p class="nota">No se pueden facturar hasta tener la OC.</p>
    <ul class="lista">${xs.map(r => `<li><div class="crece"><b>REM ${esc(r.codigo)}</b> <span class="chip INCOMPLETA">${diasDesde(r.creado)} d</span><br>
      <span class="nota">${esc(r.entrega_a || r.cliente)} · despacho ${fecha(r.fecha)}</span></div>
      ${tengo('DESPACHO', 'PLANEACION') ? `<button class="boton chico" style="flex:0 0 auto" data-acc="ocRemision" data-id="${r.remision_id}">Registrar OC</button>` : ''}</li>`).join('')}</ul>
    <button class="boton sec" data-acc="cerrar">Cerrar</button>`);
};
ACC.compartirRemision = el => imprimirRemision(Number(el.dataset.id), null, true);
ACC.verRemision = el => imprimirRemision(Number(el.dataset.id));
ACC.editarRemision = el => {
  const r = CACHE.rem.rems[el.dataset.id];
  abrirModal(`<h3>REM ${esc(r.codigo)} · fecha y transporte</h3>
    <label>Fecha de la remisión</label><input type="date" id="rmFecha" value="${esc(fechaRem(r))}">${camposTransporte(r)}
    <button class="boton" data-acc="guardarRemision" data-id="${r.remision_id}">Guardar</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
};
ACC.guardarRemision = btn => conBoton(btn, async () => {
  if (!val('rmFecha')) return toast('Escriba la fecha de la remisión', 'alerta');
  await ponerFechaRemision(Number(btn.dataset.id), val('rmFecha'), true);
  await rpc('editar_remision', {p_id: Number(btn.dataset.id), p_transportadora: val('rmTrans'), p_placa: val('rmPlaca'), p_conductor: val('rmCond'), p_cedula: val('rmCed'), p_observaciones: null});
  cerrarModal(); toast('Remisión actualizada'); vRemisiones(CACHE.rem.f);
});
// fecha de la remisión (la que acepta el cliente), distinta del día del 100 %
const fechaRem = r => r.fecha_remision || (r.creado ? new Date(new Date(r.creado).getTime() - 5 * 3600e3).toISOString().slice(0, 10) : r.fecha);
async function ponerFechaRemision(id, f, avisar = false) {
  const {error} = await sb.rpc('fecha_remision', {p_id: id, p_fecha: f});
  if (error && (avisar || f !== isoHoy())) toast('No se pudo guardar la fecha de la remisión: ' + (/fecha_remision/.test(error.message) ? 'falta correr el PASO 14 en Supabase' : error.message), 'alerta', 7000);
}
ACC.anularRemision = el => {
  const r = CACHE.rem.rems[el.dataset.id];
  abrirModal(`<h3>Anular REM ${esc(r.codigo)}</h3><p>El número queda usado y la remisión sale marcada <b>ANULADA</b>. Sus referencias quedan libres para una remisión nueva.</p>
    <label>Motivo</label><input id="rmMot" placeholder="ej. cambio de camión">
    <button class="boton rojo" data-acc="confirmarAnular" data-id="${r.remision_id}">Anular remisión</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
};
ACC.confirmarAnular = btn => conBoton(btn, async () => {
  if (!val('rmMot')) return toast('Escriba el motivo', 'alerta');
  await rpc('anular_remision', {p_id: Number(btn.dataset.id), p_motivo: val('rmMot')});
  cerrarModal(); toast('Remisión anulada'); vRemisiones(CACHE.rem.f);
});
// logo embebido (data URL) para que el PDF se pueda generar sin bloqueos del navegador
async function logoData() {
  const url = new URL('logo-cwp.png?v=1', location.href).href;
  if (CACHE.logo) return CACHE.logo;
  try { const b = await (await fetch(url)).blob(); return CACHE.logo = await new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(b); }); }
  catch (e) { return url; }
}
async function imprimirRemision(id, w, compartir = false) {
  w = w || window.open('', '_blank');
  if (!w) return toast('Permita las ventanas emergentes para imprimir', 'alerta');
  w.document.write('<p style="font-family:Arial">Preparando remisión…</p>');
  const [[r], rl] = await Promise.all([q(sb.from('remision').select('*').eq('remision_id', id)), q(sb.from('remision_linea').select('linea_id,completado,paquetes,kits').eq('remision_id', id))]);
  const ls = await q(sb.from('v_avance_linea').select('*').in('linea_id', rl.map(x => x.linea_id)));
  const sinCod = [...new Set(ls.filter(l => !l.codigo).map(l => l.referencia_id))];
  const cods = sinCod.length ? await q(sb.from('referencia_codigo').select('codigo,referencia_id').in('referencia_id', sinCod)) : [];
  const codDe = l => l.codigo || cods.find(c => c.referencia_id === l.referencia_id)?.codigo || '';
  const rlDe = id => rl.find(x => x.linea_id === id) || {};
  ls.sort((a, b) => (a.referencia || '').localeCompare(b.referencia || ''));
  const fc = s => { if (!s) return ''; const d = new Date(s); return `${d.getDate()}/${d.getMonth() + 1} ${hora(s)}`; };
  const fdia = s => { if (!s) return ''; const d = new Date(s); return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`; };
  const items = ls.map((l, i) => ({i: i + 1, cod: codDe(l), des: (l.referencia || '').toUpperCase(), cant: rlDe(l.linea_id).kits ?? l.kits, paq: rlDe(l.linea_id).paquetes, comp: fc(rlDe(l.linea_id).completado)}));
  const totK = items.reduce((a, x) => a + (x.cant || 0), 0), totP = items.reduce((a, x) => a + (x.paq || 0), 0);
  const ultimo100 = rl.map(x => x.completado).filter(Boolean).sort().pop();
  const fTxt = fdia(fechaRem(r) + 'T12:00');
  const logo = await logoData();
  const transp = r.entrega_directa ? 'Entrega directa · sin conductor' : [r.transportadora && 'Transportadora: <b>' + esc(r.transportadora) + '</b>', r.placa && 'Placa: <b>' + esc(r.placa) + '</b>',
    r.conductor && 'Conductor: <b>' + esc(r.conductor) + '</b>', r.cedula && 'C.C. <b>' + esc(r.cedula) + '</b>'].filter(Boolean).join(' &nbsp;·&nbsp; ');
  const hoja = interna => {
    const filas = [...items]; while (filas.length < 8) filas.push({i: filas.length + 1});
    return `<div class="hoja">${r.anulada ? '<div class="anulada">ANULADA</div>' : ''}
    <div class="top"><img class="logo" src="${logo}" alt="Colombian Woods Premium"><div class="num"><div class="copia">${interna ? "COPIA · CWP" : "ORIGINAL · CLIENTE"}</div><div><span>REM</span> <b>${esc(r.codigo)}</b></div></div></div>
    <div class="cab"><span>FECHA:</span><span>${fTxt}</span>
      <span>CLIENTE:</span><span>${esc(r.cliente)}</span>
      <span>ENTREGAR EN:</span><span class="az">${esc(r.entrega_a || r.cliente)}</span>
      ${r.anulada ? `<span>ANULADA:</span><span>${esc(r.motivo_anulacion || '')}</span>` : ''}
      ${r.oc ? `<span>OC:</span><span>${esc(r.oc)}</span>` : ''}</div>
    ${transp ? `<div class="trans">${transp}</div>` : ''}
    ${r.estado === 'PENDIENTE' ? '<div class="pend">PENDIENTE POR DEVOLUCIÓN · no firmar hasta resolver la devolución</div>' : ''}
    ${r.origen_id && r.estado !== 'PENDIENTE' ? '<div class="trans" style="font-weight:bold">Recepción parcial: reemplaza una remisión anterior</div>' : ''}
    <table class="it"><tr><th style="width:38px" class="c">ITEM</th><th style="width:80px">CÓDIGO</th><th>DESCRIPCIÓN</th><th class="c" style="width:58px">CANT. KITS</th>${USAR_PAQUETES ? '<th class="c" style="width:62px">PAQUETES</th>' : ''}${interna ? '<th class="c" style="width:84px">KIT 100%</th>' : ''}</tr>
      ${filas.map(x => `<tr><td class="c">${x.i}</td><td>${esc(x.cod || '')}</td><td>${esc(x.des || '')}</td><td class="c">${x.cant != null ? num(x.cant) : ''}</td>${USAR_PAQUETES ? `<td class="c">${x.paq != null ? num(x.paq) : ''}</td>` : ''}${interna ? `<td class="c" style="font-size:10px">${x.comp || ''}</td>` : ''}</tr>`).join('')}
      <tr class="tot"><td></td><td></td><td style="text-align:right">TOTAL</td><td class="c">${num(totK)}</td>${USAR_PAQUETES ? `<td class="c">${num(totP)}</td>` : ''}${interna ? '<td></td>' : ''}</tr></table>
    <div class="est">ESTIBAS ENTREGADAS: <span></span> ARAÑITAS ENTREGADAS: <span></span></div>
    <table class="cwp"><tr><th colspan="2">INICIO DE DESPACHO</th><th colspan="2">TERMINACIÓN DE DESPACHO</th></tr>
      <tr><td>FECHA: <b>${fdia(r.inicio_despacho)}</b></td><td>HORA: <b>${hora(r.inicio_despacho)}</b></td><td>FECHA: <b>${fdia(r.fin_despacho)}</b></td><td>HORA: <b>${hora(r.fin_despacho)}</b></td></tr>
      ${r.inicio_obs || r.fin_obs ? `<tr><td colspan="2" style="font-size:10px">${esc(r.inicio_obs || '')}</td><td colspan="2" style="font-size:10px">${esc(r.fin_obs || '')}</td></tr>` : ''}</table>
    ${interna && r.inicio_despacho ? `<div class="int">⏱ Último kit al 100 %: <b>${fc(ultimo100) || '—'}</b> · espera hasta el inicio: <b>${dur(minEntre(ultimo100, r.inicio_despacho))}</b>${r.fin_despacho ? ` · cargue: <b>${dur(minEntre(r.inicio_despacho, r.fin_despacho))}</b>` : ''}</div>` : ''}
    <div class="rec"><div class="rt">RECIBIDO: &nbsp; ☐ A CONFORMIDAD &nbsp;&nbsp; ☐ CON NOVEDAD <small>(faltantes, averías${USAR_PAQUETES ? ', paquetes de más o de menos' : ''})</small></div>
      <div class="ln"></div><div class="ln"></div>
      <div class="g"><div>NOMBRE:<span></span></div><div style="flex:.6">C.C.:<span></span></div></div>
      <div class="g"><div style="flex:.5">FECHA:<span></span></div><div style="flex:.5">HORA:<span></span></div><div>FIRMA Y SELLO:<span></span></div></div></div>
    <div class="firmas"><div><span></span>ENTREGA CWP (nombre y firma)</div>${r.entrega_directa ? '' : `<div><span>${esc(r.conductor || '')}${r.cedula ? ' · C.C. ' + esc(r.cedula) : ''}</span>CONDUCTOR (firma)</div>`}</div>
    </div>`;
  };
  const css = `@page{size:letter;margin:12mm 13mm}body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:0;font-size:11px}
    .hoja{max-width:720px;margin:0 auto 20px;position:relative;page-break-after:always}.hoja:last-child{page-break-after:auto}
    .top{display:flex;justify-content:space-between;align-items:flex-start}.logo{height:56px;margin:0 0 12px 10px}
    .num{text-align:right;font-size:14px}.num span{font-weight:bold}.num b{font-size:17px}.copia{font-size:10px;font-weight:bold;border:1.5px solid #111;padding:3px 8px;display:inline-block;margin-bottom:8px;letter-spacing:.5px}.num .copia+span{display:block}
    .cab{display:grid;grid-template-columns:110px 1fr;gap:3px 10px;font-weight:bold;font-size:10.5px;margin:0 0 4px 10px}.cab .az{color:#1f6fd1}
    .trans{margin:4px 0 0 10px;font-size:10.5px}
    table.it{width:100%;border-collapse:collapse;margin-top:16px}.it th{font-size:10px;border-bottom:1.5px solid #111;padding:4px 6px;text-align:left}
    .it td{padding:6px;font-size:11.5px;border-bottom:1px solid #ddd;height:16px}.it .c{text-align:center}.it .tot td{border-top:1.5px solid #111;border-bottom:none;font-weight:bold}
    .est{margin:12px 0 0;font-size:10px;font-weight:bold;display:flex;gap:8px;align-items:flex-end}.est span{flex:1;border-bottom:1px solid #111;height:14px}
    table.cwp{width:100%;border-collapse:collapse;font-size:10.5px;margin-top:14px}.cwp td,.cwp th{border:1.5px solid #111;padding:4px 6px;text-align:left}.cwp th{text-align:center;background:#f2f2f2}
    .int{font-size:9.5px;margin-top:5px;color:#333}.pend{margin:10px 0 0;border:2px solid #b00;color:#b00;font-weight:bold;text-align:center;padding:6px;font-size:12px}
    .rec{border:1.5px solid #111;margin-top:14px;padding:8px 10px}.rt{font-weight:bold;font-size:11px}.rt small{font-weight:normal;font-size:9px}
    .ln{border-bottom:1px solid #999;height:20px}.g{display:flex;gap:14px;margin-top:12px;font-weight:bold;font-size:10px}.g div{flex:1;display:flex;gap:6px;align-items:flex-end}.g span{flex:1;border-bottom:1px solid #111;height:14px}
    .firmas{display:flex;gap:30px;margin-top:34px;font-size:9.5px;font-weight:bold}.firmas div{flex:1;text-align:center}.firmas span{display:block;border-bottom:1.5px solid #111;min-height:14px;margin-bottom:3px;font-weight:normal;font-size:10px}
    .anulada{position:absolute;top:280px;left:0;right:0;text-align:center;font-size:110px;color:rgba(200,0,0,.18);transform:rotate(-25deg);font-weight:900}
    .bar{position:sticky;top:0;z-index:5;background:#3b2a1a;padding:10px;text-align:center;margin-bottom:10px;color:#fff;font-size:12px}.bar button{font-size:16px;padding:10px 18px;border:0;border-radius:8px;background:#f2c200;font-weight:bold;cursor:pointer;margin:0 5px 6px}
    @media print{.bar{display:none}.hoja{margin:0 auto}}`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>REM ${esc(r.codigo)} - ${esc(r.entrega_a || r.cliente)}</title><style>${css}</style></head><body>
    <div class="bar"><button onclick="compartirPDF(this)" style="background:#25d366;color:#fff">📤 Compartir PDF (WhatsApp)</button><button onclick="print()">🖨️ Imprimir</button><br><span>El PDF lleva solo el original del cliente · al imprimir salen original y copia CWP</span></div>
    ${hoja(false)}${hoja(true)}
    <script src="${new URL('lib/html2pdf.bundle.min.js?v=0101', location.href).href}"><\/script>
    <script>
    const NOMBRE = ${JSON.stringify(`REM ${r.codigo} - ${r.entrega_a || r.cliente}`.replace(/[^\p{L}\p{N} ._-]/gu, '') + '.pdf')};
    const TEXTO = ${JSON.stringify(`Remisión REM ${r.codigo} · ${r.cliente}${r.entrega_a ? ' → ' + r.entrega_a : ''} · despacho ${fTxt}`)};
    function descargar(b) { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = NOMBRE; a.click(); }
    async function compartirPDF(btn) {
      const t = btn.textContent; btn.disabled = true; btn.textContent = 'Generando PDF…';
      try {
        const b = await html2pdf().set({margin: [6, 6, 6, 6], image: {type: 'jpeg', quality: .95}, html2canvas: {scale: 2, useCORS: true}, jsPDF: {unit: 'mm', format: 'letter'}})
          .from(document.querySelector('.hoja')).outputPdf('blob');
        const f = new File([b], NOMBRE, {type: 'application/pdf'});
        if (navigator.canShare && navigator.canShare({files: [f]})) {
          try { await navigator.share({files: [f], title: NOMBRE, text: TEXTO}); }
          catch (e) { if (e.name !== 'AbortError') { descargar(b); alert('No se pudo abrir compartir. El PDF quedó descargado: adjúntelo en WhatsApp.'); } }
        } else { descargar(b); alert('El PDF quedó descargado. Ábralo desde WhatsApp para enviarlo.'); }
      } catch (e) { alert('No se pudo generar el PDF: ' + e.message); }
      finally { btn.disabled = false; btn.textContent = t; }
    }
    ${compartir ? '' : "const im=document.querySelector('img');im.complete ? setTimeout(()=>print(),400) : im.onload=()=>setTimeout(()=>print(),300);"}
    <\/script></body></html>`;
  w.document.open(); w.document.write(html); w.document.close();
}

/* =====================================================================
   RECEPCIÓN PARCIAL, DEVOLUCIONES Y CALIDAD
   ===================================================================== */
const chipRem = r => r.estado === 'RECIBIDA' ? '<span class="chip COMPLETA">✍️ RECIBIDA</span>' : r.estado === 'PENDIENTE' ? '<span class="chip INCOMPLETA">⏳ PENDIENTE POR DEVOLUCIÓN</span>' : '';
const ahoraLocal = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 16);
const conZona = v => v ? v + ':00-05:00' : null;
const hh = h => h == null ? '—' : `${Number(h).toLocaleString('es-CO', {maximumFractionDigits: 1})} h`;
const COLOR_ESTADO = {'ESPERANDO PIEZAS': '', PENDIENTE: 'EN ALISTAMIENTO', VENCIDA: 'INCOMPLETA', RESUELTA: 'COMPLETA', 'RESUELTA (VENCIDA)': 'INCOMPLETA', 'NO ACEPTADA': ''};
const chipDev = e => `<span class="chip ${COLOR_ESTADO[e] ?? ''}" ${/VENCIDA/.test(e) ? 'style="background:var(--rojo);color:#fff"' : ''}>${esc(e)}</span>`;
const cm = x => x == null ? '—' : Number(x).toLocaleString('es-CO', {maximumFractionDigits: 1});
const isoHoy = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
async function catalogos(forzar = false) {
  if (CACHE.cat && !forzar) return CACHE.cat;
  const [causales, operarios] = await Promise.all([q(sb.from('causal').select('*').order('nombre')), q(sb.from('operario').select('*').order('nombre'))]);
  const m = await maestros();
  return CACHE.cat = {causales, operarios, zonas: m.zonas};
}
const opciones = (xs, id, nom, sel, vacio = '— escoja —') => `<option value="">${vacio}</option>` + xs.map(x => `<option value="${x[id]}" ${String(x[id]) === String(sel ?? '') ? 'selected' : ''}>${esc(x[nom])}</option>`).join('');

// --- recepción de la remisión ---
ACC.recepcion = el => {
  const id = Number(el.dataset.id), r = CACHE.rem.rems[id], ab = Number(el.dataset.ab);
  abrirModal(`<h3>✍️ Remisión recibida · REM ${esc(r.codigo)}</h3><p>${esc(r.entrega_a || r.cliente)} recibió y firmó la remisión.</p>
    ${ab ? `<div class="aviso amarillo">Tiene ${ab} devolución(es) abierta(s). Si se resuelven en <b>menos de 24 horas</b>, la remisión queda igual: márquela recibida. Si se van a demorar, use mejor <b>✂️ Partir remisión</b> para dejar por fuera los kits afectados.</div>` : ''}
    <label>Nombre de quien recibe</label><input id="rcNom" placeholder="opcional">
    <button class="boton verde" data-acc="guardarRecepcion" data-id="${id}">Marcar recibida</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
};
ACC.partir = async el => {
  const id = Number(el.dataset.id), r = CACHE.rem.rems[id];
  const items = CACHE.rem.rl.filter(x => x.remision?.remision_id === id).map(x => ({...x, l: CACHE.rem.ls.find(l => l.linea_id === x.linea_id)})).filter(x => x.l);
  const devs = await q(sb.from('v_devoluciones').select('linea_id,pieza,cant_devolucion,productos_afectados,estado').eq('remision_id', id));
  const abiertas = devs.filter(d => ['PENDIENTE', 'VENCIDA', 'ESPERANDO PIEZAS'].includes(d.estado));
  abrirModal(`<h3>✂️ Partir REM ${esc(r.codigo)}</h3>
    <p class="nota">Úselo cuando la devolución se va a demorar. Escriba cuántos kits quedan <b>por fuera</b> en cada referencia: la REM ${esc(r.codigo)} se anula y salen dos nuevas, una con lo que el cliente recibe (firmada) y otra con los kits afectados, que se firma cuando se resuelva.</p>
    <ul class="lista">${items.map(x => { const d = x.kits ?? x.l.kits, ds = abiertas.filter(v => v.linea_id === x.linea_id), af = Math.min(d, ds.reduce((a, v) => Math.max(a, v.productos_afectados || 0), 0));
      return `<li><div class="crece"><b>${esc(x.l.referencia)}</b><br><span class="nota">Despachados: ${num(d)} kits${ds.length ? ' · devoluciones abiertas: ' + ds.map(v => esc(v.pieza) + ' ×' + v.cant_devolucion).join(', ') : ''}</span></div>
      <span style="width:84px;text-align:center"><small class="nota">Por fuera</small><input class="ptK" data-l="${x.linea_id}" data-d="${d}" inputmode="numeric" value="${af}" style="padding:8px;text-align:center"></span></li>`; }).join('')}</ul>
    <label>Nombre de quien recibe lo demás</label><input id="ptNom" placeholder="opcional">
    <button class="boton" data-acc="guardarParticion" data-id="${id}">✂️ Partir remisión</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
};
ACC.guardarParticion = btn => {
  const xs = [...document.querySelectorAll('.ptK')].map(i => ({linea_id: Number(i.dataset.l), fuera: Number(i.value), d: Number(i.dataset.d)}));
  if (xs.some(x => !Number.isInteger(x.fuera) || x.fuera < 0 || x.fuera > x.d)) return toast('Revise los kits por fuera (entre 0 y lo despachado)', 'alerta');
  if (!xs.some(x => x.fuera > 0)) return toast('Escriba cuántos kits quedan por fuera', 'alerta');
  document.getElementById('rcNom')?.remove();
  btn.insertAdjacentHTML('beforebegin', `<input type="hidden" id="rcNom" value="${esc(val('ptNom'))}">`);
  btn.dataset.rec = JSON.stringify(xs.map(x => ({linea_id: x.linea_id, kits: x.d - x.fuera})));
  ACC.guardarRecepcion(btn);
};
ACC.guardarRecepcion = btn => conBoton(btn, async () => {
  const rec = btn.dataset.rec ? JSON.parse(btn.dataset.rec) : [];
  const [res] = await rpc('recibir_remision', {p_id: Number(btn.dataset.id), p_recibidos: rec, p_recibe: val('rcNom')});
  cerrarModal();
  if (!res.pendiente_id) { toast('Remisión recibida a conformidad'); return vRemisiones(CACHE.rem.f); }
  await vRemisiones(CACHE.rem.f);
  abrirModal(`<h3>✂️ Remisión partida</h3>
    ${res.recibida_codigo ? `<p>✅ <b>REM ${esc(res.recibida_codigo)}</b>: lo recibido, ya firmada.</p>` : ''}
    <p>⏳ <b>REM ${esc(res.pendiente_codigo)}</b>: kits pendientes. No se firma hasta resolver la devolución.</p>
    <p class="nota">Imprima las dos remisiones nuevas. Las devoluciones de los kits por fuera pasaron a la pendiente.</p>
    <button class="boton sec" data-acc="verRemision" data-id="${res.pendiente_id}">🖨️ Imprimir pendiente</button>
    ${res.recibida_id ? `<button class="boton sec" data-acc="verRemision" data-id="${res.recibida_id}">🖨️ Imprimir recibida</button>` : ''}
    <button class="boton sec" data-acc="cerrar">Cerrar</button>`);
});
ACC.firmarPendiente = el => {
  if (Number(el.dataset.ab)) return toast('Primero resuelva las devoluciones abiertas de esta remisión (módulo Devoluciones y calidad)', 'alerta', 6000);
  abrirModal(`<h3>✍️ Firmar remisión pendiente</h3><p>Las devoluciones están resueltas. ¿El cliente recibió y firmó?</p>
    <label>Nombre de quien recibe</label><input id="fpNom">
    <button class="boton verde" data-acc="confirmarFirma" data-id="${el.dataset.id}">Sí, quedó recibida</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
};
ACC.confirmarFirma = btn => conBoton(btn, async () => {
  await rpc('firmar_pendiente', {p_id: Number(btn.dataset.id), p_recibe: val('fpNom')});
  cerrarModal(); toast('Remisión recibida'); location.hash.startsWith('#/calidad') ? vCalidad(CACHE.cal?.sub) : vRemisiones(CACHE.rem.f);
});

// --- registrar devolución ---
ACC.nuevaDevolucion = async el => {
  const id = Number(el.dataset.id);
  const [[r], rl] = await Promise.all([q(sb.from('remision').select('*').eq('remision_id', id)), q(sb.from('remision_linea').select('linea_id,kits').eq('remision_id', id))]);
  const ls = await q(sb.from('v_avance_linea').select('linea_id,referencia_id,referencia,kits').in('linea_id', rl.map(x => x.linea_id)));
  const {causales} = await catalogos();
  CACHE.dev = {r, ls};
  abrirModal(`<h3>↩️ Devolución · REM ${esc(r.codigo)}</h3><p class="nota">${esc(r.entrega_a || r.cliente)}</p>
    <label>Referencia</label><select id="dvL">${ls.map(l => `<option value="${l.linea_id}" data-ref="${l.referencia_id}">${esc(l.referencia)} · ${num(rl.find(x => x.linea_id === l.linea_id)?.kits ?? l.kits)} kits</option>`).join('')}</select>
    <label>Fecha y hora en que el cliente informa</label><input id="dvF" type="datetime-local" value="${ahoraLocal()}" max="${ahoraLocal()}">
    <label style="display:flex;gap:10px;align-items:center;margin-top:12px"><input type="checkbox" id="dvYa" style="width:22px;height:22px"> Las piezas ya llegaron a CWP</label>
    <div id="dvPzBox" style="display:none"><label>Fecha y hora de llegada de las piezas</label><input id="dvPz" type="datetime-local" value="${ahoraLocal()}" max="${ahoraLocal()}"></div>
    <p class="nota">Las <b>24 horas hábiles</b> para resolver se cuentan desde que llegan las piezas.</p>
    <p class="nota" style="margin-top:8px">Una fila por cada medida devuelta: cada una se revisa, se asigna su responsable y se resuelve por separado.</p>
    <div id="dvFilas"></div>
    <button class="boton sec chico" type="button" id="dvMas">＋ Agregar otra medida</button>
    <button class="boton" data-acc="guardarDevolucion">Registrar devolución</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
  const causOpts = opciones(causales.filter(c => c.activa), 'causal_id', 'nombre', null, 'Causal');
  let piezasHTML = '';
  const fila = () => { const d = document.createElement('div'); d.className = 'tarjeta dvFila'; d.style.marginTop = '8px';
    d.innerHTML = `<select class="dvP">${piezasHTML}</select><input class="dvPT" placeholder="Escriba la pieza" style="display:none;margin-top:6px">
      <div class="fila" style="margin-top:6px"><input class="dvC" inputmode="numeric" placeholder="Piezas" style="flex:0 0 30%"><select class="dvCa">${causOpts}</select></div>
      <input class="dvD" placeholder="Descripción (ej. corcho en la cara vista)" style="margin-top:6px">
      ${document.querySelectorAll('.dvFila').length ? '<button class="enlace" type="button" data-q>Quitar esta medida</button>' : ''}`;
    d.querySelector('.dvP').onchange = e => d.querySelector('.dvPT').style.display = e.target.value === 'otra' ? '' : 'none';
    d.querySelector('[data-q]')?.addEventListener('click', () => d.remove());
    document.getElementById('dvFilas').appendChild(d); };
  document.getElementById('dvMas').onclick = fila;
  document.getElementById('dvYa').onchange = e => document.getElementById('dvPzBox').style.display = e.target.checked ? '' : 'none';
  const cargarPiezas = async () => {
    const ref = document.querySelector('#dvL option:checked').dataset.ref;
    const ps = await q(sb.from('pieza').select('pieza_id,num,nombre,parte,largo,ancho,espesor,cantidad').eq('referencia_id', ref).order('num'));
    piezasHTML = '<option value="">— pieza de la carta —</option>' + ps.map(p => `<option value="${p.pieza_id}">${esc(p.parte || '')} · ${esc(p.nombre || 'Pieza ' + p.num)} · ${[p.largo, p.ancho, p.espesor].filter(x => x != null).map(cm).join('×')} · ${num(p.cantidad)}/kit</option>`).join('') + '<option value="otra">Otra (no está en la carta)</option>';
    document.getElementById('dvFilas').innerHTML = ''; fila();
  };
  document.getElementById('dvL').onchange = cargarPiezas;
  cargarPiezas();
};
ACC.guardarDevolucion = btn => conBoton(btn, async () => {
  const filas = [...document.querySelectorAll('.dvFila')].map(d => ({p: d.querySelector('.dvP').value, pt: d.querySelector('.dvPT').value.trim(), c: Number(d.querySelector('.dvC').value), ca: d.querySelector('.dvCa').value, de: d.querySelector('.dvD').value}));
  for (const [k, f] of filas.entries()) {
    if (!f.p || (f.p === 'otra' && !f.pt)) return toast(`Medida ${k + 1}: escoja la pieza`, 'alerta');
    if (!(f.c > 0)) return toast(`Medida ${k + 1}: escriba cuántas piezas`, 'alerta');
    if (!f.ca) return toast(`Medida ${k + 1}: escoja la causal`, 'alerta');
  }
  if (!val('dvF')) return toast('Escriba la fecha y hora en que el cliente informó', 'alerta');
  const pz = document.getElementById('dvYa').checked ? val('dvPz') : null;
  if (pz && pz < val('dvF')) return toast('Las piezas no pueden llegar antes del reclamo', 'alerta');
  for (const f of filas) await rpc('crear_devolucion', {p_remision: CACHE.dev.r.remision_id, p_linea: Number(val('dvL')), p_pieza: f.p === 'otra' ? null : Number(f.p), p_pieza_texto: f.p === 'otra' ? f.pt : null,
    p_cantidad: f.c, p_momento: conZona(val('dvF')), p_causal: Number(f.ca), p_descripcion: f.de, p_piezas: conZona(pz)});
  cerrarModal(); toast(`${filas.length} medida(s) registrada(s). Revíselas en Devoluciones y calidad.`, 'ok', 6000);
  location.hash.startsWith('#/calidad') ? vCalidad(CACHE.cal?.sub) : vRemisiones(CACHE.rem.f);
});

// --- retraso por causa del cliente ---
ACC.retraso = el => {
  const id = Number(el.dataset.l), l = CACHE.rem.ls.find(x => x.linea_id === id), r = CACHE.rem.retDe(id);
  abrirModal(`<h3>⏸️ Retraso por causa del cliente</h3><p class="nota">${esc(l.referencia)} · ${num(l.kits)} kits · programado ${fecha(l.fecha)}</p>
    <p>Si el producto está listo en fábrica y el cliente no recoge o no recibe, regístrelo aquí: <b>no cuenta como incumplimiento</b> de CWP.</p>
    <label>Causa</label><select id="rtC">${['CLIENTE NO RECOGE', 'CLIENTE NO RECIBE', 'OTRA CAUSA DEL CLIENTE'].map(c => `<option ${r.retraso_causa === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
    <label>Detalle</label><input id="rtN" value="${esc(r.retraso_nota || '')}" placeholder="ej. el cliente no envió el camión, bodega llena…">
    <button class="boton" data-acc="guardarRetraso" data-l="${id}">Guardar</button>
    ${r.retraso_causa ? `<button class="boton sec" data-acc="quitarRetraso" data-l="${id}">Quitar la causa</button>` : ''}
    <button class="boton sec" data-acc="cerrar">Cancelar</button>`);
};
ACC.guardarRetraso = btn => conBoton(btn, async () => {
  if (!val('rtN')) return toast('Escriba el detalle', 'alerta');
  await rpc('marcar_retraso', {p_linea: Number(btn.dataset.l), p_causa: val('rtC'), p_nota: val('rtN')});
  cerrarModal(); toast('Retraso del cliente registrado'); vRemisiones(CACHE.rem.f);
});
ACC.quitarRetraso = btn => conBoton(btn, async () => {
  await rpc('marcar_retraso', {p_linea: Number(btn.dataset.l), p_causa: null, p_nota: null});
  cerrarModal(); toast('Causa retirada'); vRemisiones(CACHE.rem.f);
});

// --- historial ---
function lineaTiempo(xs) {
  if (!xs.length) return '<p class="nota">Sin movimientos registrados.</p>';
  return `<ul class="tl">${xs.map(h => `<li><div class="tlf">${fechaHora(h.momento)}${h.usuario_nombre ? ' · ' + esc(h.usuario_nombre) : ''}</div>
    <b>${esc(h.evento)}</b>${h.detalle ? `<div class="nota">${esc(h.detalle)}</div>` : ''}
    ${h.remision_codigo && !/^REM/.test(h.detalle || '') ? `<div class="nota">REM ${esc(h.remision_codigo)}${h.referencia ? ' · ' + esc(h.referencia) : ''}</div>` : h.referencia ? `<div class="nota">${esc(h.referencia)}</div>` : ''}</li>`).join('')}</ul>`;
}
async function cadenaRemision(id) {   // la remisión, su origen y las que salieron de ella
  const ids = new Set([id]);
  for (let k = 0; k < 4; k++) {
    const rs = await q(sb.from('remision').select('remision_id,origen_id').or(`remision_id.in.(${[...ids].join(',')}),origen_id.in.(${[...ids].join(',')})`));
    const n = ids.size; rs.forEach(r => { ids.add(r.remision_id); if (r.origen_id) ids.add(r.origen_id); }); if (ids.size === n) break;
  }
  return [...ids];
}
ACC.historialRem = async el => {
  const id = Number(el.dataset.id), ids = await cadenaRemision(id);
  const lin = await q(sb.from('remision_linea').select('linea_id').in('remision_id', ids));
  const [a, b] = await Promise.all([q(sb.from('v_historial').select('*').in('remision_id', ids)),
    lin.length ? q(sb.from('v_historial').select('*').in('linea_id', [...new Set(lin.map(x => x.linea_id))]).eq('entidad', 'REFERENCIA')) : []]);
  const xs = [...new Map([...a, ...b].map(x => [x.hist_id, x])).values()].sort((x, y) => x.momento.localeCompare(y.momento));
  abrirModal(`<h3>📜 Historial</h3><p class="nota">Incluye las remisiones partidas de esta y sus devoluciones.</p>${lineaTiempo(xs)}<button class="boton sec" data-acc="cerrar">Cerrar</button>`);
};
ACC.historialDev = async el => {
  const xs = await q(sb.from('v_historial').select('*').eq('devolucion_id', Number(el.dataset.id)).order('momento'));
  abrirModal(`<h3>📜 Historial de la devolución</h3>${lineaTiempo(xs)}<button class="boton sec" data-acc="cerrar">Cerrar</button>`);
};
async function vHistorial(sub) {
  const hoy = isoHoy(), d = CACHE.hist?.d || new Date(Date.now() - 7 * 864e5 - 5 * 3600e3).toISOString().slice(0, 10), h = CACHE.hist?.h || hoy, t = CACHE.hist?.t || '';
  CACHE.hist = {d, h, t};
  const xs = await q(sb.from('v_historial').select('*').gte('momento', d + 'T00:00:00-05:00').lte('momento', h + 'T23:59:59-05:00').order('momento', {ascending: false}).limit(1000));
  const n = norm(t), ys = n ? xs.filter(x => norm([x.evento, x.detalle, x.remision_codigo, x.remision_cliente, x.referencia, x.usuario_nombre].join(' ')).includes(n)) : xs;
  $app.innerHTML = `<div class="fila"><div><label>Desde</label><input id="hD" type="date" value="${d}"></div><div><label>Hasta</label><input id="hH" type="date" value="${h}"></div></div>
    <label>Buscar</label><input id="hT" value="${esc(t)}" placeholder="REM, cliente, referencia, usuario, devolución…">
    <div class="fila" style="margin-top:8px"><button class="boton chico" data-acc="filtrarHist">Ver</button><button class="boton sec chico" data-acc="excelHist">📥 Excel</button></div>
    <p class="nota" style="margin-top:8px">${ys.length} movimiento(s)${xs.length === 1000 ? ' (se muestran los 1.000 más recientes; acorte el rango)' : ''}</p>
    <div class="tarjeta">${lineaTiempo(ys)}</div>`;
  CACHE.hist.ys = ys;
}
ACC.filtrarHist = () => { CACHE.hist = {d: val('hD'), h: val('hH'), t: val('hT')}; vHistorial(); };
ACC.excelHist = () => {
  const ys = CACHE.hist?.ys || []; if (!ys.length) return toast('No hay movimientos', 'alerta');
  const filas = ys.map(x => ({'Fecha y hora': new Date(x.momento).toLocaleString('es-CO'), 'Usuario': x.usuario_nombre || '', 'Tipo': x.entidad, 'Movimiento': x.evento, 'Detalle': x.detalle || '',
    'Remisión': x.remision_codigo || '', 'Cliente / entrega': x.remision_cliente || '', 'Referencia': x.referencia || ''}));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, hojaFormato(filas), 'Historial');
  XLSX.writeFile(wb, `Historial ${CACHE.hist.d} a ${CACHE.hist.h}.xlsx`);
};

// --- módulo Devoluciones y calidad ---
async function vCalidad(sub) {
  const ver = sub || 'abiertas';
  const xs = await q(sb.from('v_devoluciones').select('*').order('fecha_reclamo', {ascending: false}).order('devolucion_id', {ascending: false}).limit(ver === 'todas' ? 500 : 300));
  const abiertas = xs.filter(d => ['PENDIENTE', 'VENCIDA', 'ESPERANDO PIEZAS'].includes(d.estado));
  const lista = ver === 'todas' ? xs : abiertas;
  const pend = await q(sb.from('remision').select('remision_id,codigo,cliente,entrega_a,fecha').eq('estado', 'PENDIENTE').eq('anulada', false).order('fecha'));
  CACHE.cal = {sub: ver, xs};
  const hoy = isoHoy(), ini = hoy.slice(0, 8) + '01';
  $app.innerHTML = pestanas([['abiertas', `Abiertas (${abiertas.length})`], ['todas', 'Todas']], ver, 'calidad') + `
    <div class="fila" style="margin-top:6px;text-align:center">
      <div class="tarjeta"><div style="font-size:24px;font-weight:800">${abiertas.length}</div><span class="nota">abiertas</span></div>
      <div class="tarjeta"><div style="font-size:24px;font-weight:800;color:var(--rojo)">${xs.filter(d => d.estado === 'VENCIDA').length}</div><span class="nota">vencidas (+24 h hábiles)</span></div>
      <div class="tarjeta"><div style="font-size:24px;font-weight:800">${pend.length}</div><span class="nota">remisiones sin firmar</span></div></div>
    ${pend.length ? `<div class="tarjeta" style="margin-top:10px"><b>⏳ Remisiones pendientes por devolución</b><ul class="lista">${pend.map(r => { const n = xs.filter(d => d.remision_id === r.remision_id && ['PENDIENTE', 'VENCIDA', 'ESPERANDO PIEZAS'].includes(d.estado)).length;
      return `<li><div class="crece"><b>REM ${esc(r.codigo)}</b> · ${esc(r.entrega_a || r.cliente)}<br><span class="nota">despacho ${fecha(r.fecha)} · ${n ? n + ' devolución(es) abiertas' : 'devoluciones resueltas: ya se puede firmar'}</span></div>
      ${tengo('DESPACHO', 'PLANEACION') ? `<button class="boton chico ${n ? 'sec' : 'verde'}" style="flex:0 0 auto" data-acc="firmarPendiente" data-id="${r.remision_id}" data-ab="${n}">✍️ Firmar</button>` : ''}</li>`; }).join('')}</ul></div>` : ''}
    <div class="tarjeta" style="margin-top:10px"><b>📥 Reportes en Excel</b>
      <div class="fila" style="margin-top:6px"><div><label>Desde</label><input id="rpD" type="date" value="${ini}"></div><div><label>Hasta</label><input id="rpH" type="date" value="${hoy}"></div></div>
      <div class="fila" style="margin-top:8px"><button class="boton chico" data-acc="reporteCalidad">Reporte de calidad</button><button class="boton sec chico" data-acc="reporteCumplimiento">Reporte de cumplimiento</button></div></div>
    ${lista.length ? lista.map(tarjetaDev).join('') : `<p class="nota" style="margin-top:14px">${ver === 'todas' ? 'Todavía no hay devoluciones registradas.' : 'No hay devoluciones abiertas. 👍'} Las devoluciones se registran desde la remisión (botón ↩️ Devolución).</p>`}`;
}
function tarjetaDev(d) {
  const puedeRev = tengo('DESPACHO', 'PLANEACION'), puedeResp = tengo('DESPACHO', 'PLANEACION', 'PRODUCCION');
  const paso = d.decision === 'PENDIENTE' ? 'revisar' : d.decision === 'NO ACEPTADA' ? null : !d.accion || !d.proceso ? 'responsables' : !d.fecha_resolucion ? 'resolver' : null;
  return `<div class="tarjeta" style="margin-top:10px"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
    <div><b>${esc(d.pieza || '')}</b> × ${num(d.cant_devolucion)} <span class="nota">· ${esc(d.zona_parte || '')}${d.medida ? ' · ' + esc(d.medida) : ''}</span><br>
    <span class="nota">${esc(d.referencia)} · REM ${esc(d.remision)} · ${esc(d.empresa)}</span></div>${chipDev(d.estado)}</div>
    <div class="tiempos"><span>Causal: <b>${esc(d.causal || '—')}</b></span><span>📣 Informó: <b>${fechaHora(d.reclamo_momento)}</b> (${num(d.dias_hasta_reclamo)} d después del despacho)</span>
      <span>📦 Piezas: <b>${d.piezas_recibidas ? fechaHora(d.piezas_recibidas) + '</b> (' + hh(d.horas_hasta_piezas) + ' después)' : 'no han llegado</b> · el reloj de 24 h no ha empezado'}</span>
      ${d.horas_corriendo != null ? `<span>⏱️ <b>${hh(d.horas_corriendo)}</b> hábiles de 24${d.horas_corriendo > 24 ? ' · <b style="color:var(--rojo)">vencida</b>' : ' · quedan ' + hh(24 - d.horas_corriendo)}</span>` : ''}
      <span>Revisión: <b>${esc(d.decision)}</b></span>${d.accion ? `<span>Acción: <b>${esc(d.accion)}</b></span>` : ''}
      ${d.proceso ? `<span>Falló: <b>${esc(d.proceso)}</b>${d.operario_falla ? ' · ' + esc(d.operario_falla) : ''}</span>` : ''}
      ${d.accion === 'REEMPLAZO TOTAL' || d.zona_reproceso || d.operario_reproceso ? `<span>${d.accion === 'REEMPLAZO TOTAL' ? '🔁 Reemplazo total · ' : ''}Reprocesa: <b>${esc([zonaRep(d), d.operario_reproceso].filter(Boolean).join(' · '))}</b></span>` : ''}
      ${d.fecha_resolucion ? `<span>Resuelta: <b>${d.resolucion_momento ? fechaHora(d.resolucion_momento) : fecha(d.fecha_resolucion)}</b>${d.decision === 'ACEPTADA' ? ' · ' + hh(d.horas_habiles) + ' hábiles' : ''}${d.cant_entregada != null ? ' · ' + num(d.cant_entregada) + ' pzas entregadas' : ''}</span>` : ''}</div>
    ${d.descripcion ? `<p class="nota" style="margin:6px 0 0">📝 ${esc(d.descripcion)}</p>` : ''}${d.revision_nota ? `<p class="nota" style="margin:4px 0 0">🔍 ${esc(d.revision_nota)}</p>` : ''}
    <div class="fila" style="margin-top:8px">
      ${!d.piezas_recibidas && !d.fecha_resolucion && d.decision !== 'NO ACEPTADA' && puedeResp ? `<button class="boton chico verde" data-acc="piezasDev" data-id="${d.devolucion_id}">📦 Llegaron las piezas</button>` : ''}
      ${paso === 'revisar' && puedeRev ? `<button class="boton chico azul" data-acc="revisarDev" data-id="${d.devolucion_id}">🔍 Revisar contra la carta</button>` : ''}
      ${paso === 'responsables' && puedeResp ? `<button class="boton chico azul" data-acc="respDev" data-id="${d.devolucion_id}">👷 Operación y responsables</button>` : ''}
      ${paso === 'resolver' && puedeResp && d.piezas_recibidas ? `<button class="boton chico verde" data-acc="resolverDev" data-id="${d.devolucion_id}">✅ Resolver</button>` : ''}
      ${d.decision !== 'PENDIENTE' && puedeRev && !d.fecha_resolucion ? `<button class="boton chico sec" data-acc="revisarDev" data-id="${d.devolucion_id}">Cambiar revisión</button>` : ''}
      ${d.decision === 'ACEPTADA' && d.accion && puedeResp ? `<button class="boton chico sec" data-acc="respDev" data-id="${d.devolucion_id}">✏️ Responsables</button>` : ''}
      <button class="boton chico sec" data-acc="historialDev" data-id="${d.devolucion_id}">📜</button>
    </div></div>`;
}
const devDe = id => CACHE.cal.xs.find(d => d.devolucion_id === Number(id));
ACC.piezasDev = el => {
  const d = devDe(el.dataset.id);
  const otras = CACHE.cal.xs.filter(x => x.remision_id === d.remision_id && !x.piezas_recibidas && !x.fecha_resolucion && x.decision !== 'NO ACEPTADA');
  abrirModal(`<h3>📦 Llegaron las piezas devueltas</h3><p class="nota">REM ${esc(d.remision)} · ${esc(d.empresa)} · informó ${fechaHora(d.reclamo_momento)}</p>
    <label>Fecha y hora de llegada a CWP</label><input id="pzM" type="datetime-local" value="${ahoraLocal()}" max="${ahoraLocal()}">
    <p class="nota">Desde este momento corren las <b>24 horas hábiles</b> para resolver.</p>
    <label>Medidas que llegaron</label><ul class="lista">${otras.map(x => `<li><label style="margin:0;display:flex;gap:10px;align-items:center;width:100%"><input type="checkbox" class="pzId" value="${x.devolucion_id}" ${x.devolucion_id === d.devolucion_id ? 'checked' : 'checked'} style="width:22px;height:22px">
      <span><b>${esc(x.pieza)}</b> × ${num(x.cant_devolucion)}<br><span class="nota">${esc(x.referencia)} · ${esc(x.causal || '')}</span></span></label></li>`).join('')}</ul>
    <label>Nota</label><input id="pzN" placeholder="ej. llegaron en el camión de Metalmad">
    <button class="boton verde" data-acc="guardarPiezas">Registrar llegada</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
};
ACC.guardarPiezas = btn => conBoton(btn, async () => {
  const ids = [...document.querySelectorAll('.pzId:checked')].map(c => Number(c.value));
  if (!ids.length) return toast('Marque las medidas que llegaron', 'alerta');
  if (!val('pzM')) return toast('Escriba la fecha y hora', 'alerta');
  await rpc('recibir_piezas_devolucion', {p_ids: ids, p_momento: conZona(val('pzM')), p_nota: val('pzN')});
  cerrarModal(); toast('Llegada registrada: corren las 24 horas hábiles'); vCalidad(CACHE.cal.sub);
});
ACC.revisarDev = async el => {
  const d = devDe(el.dataset.id);
  const [dv] = await q(sb.from('devolucion').select('pieza_id').eq('devolucion_id', d.devolucion_id));
  const p = dv?.pieza_id ? (await q(sb.from('pieza').select('*').eq('pieza_id', dv.pieza_id)))[0] : null;
  const [ref] = await q(sb.from('referencia').select('referencia_id,nombre,plano').eq('referencia_id', d.referencia_id));
  abrirModal(`<h3>🔍 Revisar contra la carta</h3><p class="nota">${esc(d.referencia)} · REM ${esc(d.remision)}</p>
    <div class="tarjeta"><b>Según la carta</b>${p ? `<div class="tiempos"><span>Parte: <b>${esc(p.parte || '—')}</b></span><span>Pieza: <b>${esc(p.nombre || '')}</b></span>
      <span>Medida (L×A×E): <b>${[p.largo, p.ancho, p.espesor].map(cm).join(' × ')} cm</b></span><span>Cantidad por kit: <b>${num(p.cantidad)}</b></span></div>` : '<p class="nota">La pieza no está en la carta: ' + esc(d.pieza || '') + '</p>'}
      ${ref?.plano ? `<button class="boton sec chico" style="margin-top:6px" data-acc="verPlano" data-r="${ref.referencia_id}">📐 Ver plano</button>` : ''}</div>
    <div class="tarjeta" style="margin-top:8px"><b>Reclamo del cliente</b><div class="tiempos"><span>${num(d.cant_devolucion)} pzas · <b>${esc(d.causal || '')}</b></span>${d.descripcion ? `<span>${esc(d.descripcion)}</span>` : ''}</div></div>
    <label>Nota de la revisión</label><input id="rvN" value="${esc(d.revision_nota || '')}" placeholder="ej. la pieza cumple la medida de la carta">
    <div class="fila" style="margin-top:10px"><button class="boton verde" data-acc="decidirDev" data-id="${d.devolucion_id}" data-d="ACEPTADA">Se acepta</button>
      <button class="boton rojo" data-acc="decidirDev" data-id="${d.devolucion_id}" data-d="NO ACEPTADA">No se acepta</button></div>
    ${d.decision !== 'PENDIENTE' ? `<button class="boton sec" data-acc="decidirDev" data-id="${d.devolucion_id}" data-d="PENDIENTE">Volver a pendiente</button>` : ''}
    <button class="boton sec" data-acc="cerrar">Cancelar</button>`);
};
ACC.decidirDev = btn => conBoton(btn, async () => {
  if (btn.dataset.d === 'NO ACEPTADA' && !val('rvN')) return toast('Escriba por qué no se acepta (ej. la pieza cumple la carta)', 'alerta');
  await rpc('revisar_devolucion', {p_id: Number(btn.dataset.id), p_decision: btn.dataset.d, p_nota: val('rvN')});
  cerrarModal(); toast(btn.dataset.d === 'ACEPTADA' ? 'Aceptada: ahora registre la operación y los responsables' : btn.dataset.d === 'NO ACEPTADA' ? 'Devolución no aceptada' : 'Devolución pendiente');
  await vCalidad(CACHE.cal.sub);
  if (btn.dataset.d === 'ACEPTADA' && tengo('DESPACHO', 'PLANEACION', 'PRODUCCION')) ACC.respDev({dataset: {id: btn.dataset.id}});
});
ACC.respDev = async el => {
  const d = devDe(el.dataset.id);
  const [dv] = await q(sb.from('devolucion').select('*').eq('devolucion_id', d.devolucion_id));
  const {zonas, operarios} = await catalogos(true);
  const ops = operarios.filter(o => o.activo);
  abrirModal(`<h3>👷 Operación y responsables</h3><p class="nota">${esc(d.pieza || '')} × ${num(d.cant_devolucion)} · ${esc(d.causal || '')}</p>
    <label>Operación que falló</label><select id="rsZ">${opciones(zonas, 'zona_id', 'nombre', dv.zona_falla_id)}</select>
    <label>Operario que falló</label><select id="rsO">${opciones(ops, 'operario_id', 'nombre', dv.operario_falla_id, '— sin identificar —')}</select>
    <label>¿Qué se hace?</label><div class="fila" id="rsA">
      <button class="boton ${dv.accion === 'REPROCESO' ? '' : 'sec'}" data-v="REPROCESO" type="button">🔧 Reprocesar</button>
      <button class="boton ${dv.accion === 'REEMPLAZO' ? '' : 'sec'}" data-v="REEMPLAZO" type="button">🪵 Reemplazar (sacar de nuevo)</button>
      <button class="boton ${dv.accion === 'REEMPLAZO TOTAL' ? '' : 'sec'}" data-v="REEMPLAZO TOTAL" type="button" style="flex-basis:100%">🔁 Reemplazo total · todo el proceso</button></div>
    <p class="nota" id="rsNota">${notaAccion(dv.accion)}</p>
    <label>Dónde se reprocesa / vuelve a fabricar</label><select id="rsZR" ${dv.accion === 'REEMPLAZO TOTAL' ? 'disabled' : ''}>${dv.accion === 'REEMPLAZO TOTAL' ? '<option value="">Todo el proceso</option>' : opciones(zonas, 'zona_id', 'nombre', dv.zona_reproceso_id)}</select>
    <label>Quién hace el reproceso</label><select id="rsOR">${opciones(ops, 'operario_id', 'nombre', dv.operario_reproceso_id)}</select>
    <div class="fila" style="margin-top:6px;align-items:end"><div><label>¿El operario no está en la lista?</label><input id="rsNuevo" placeholder="Nombre del operario"></div>
      <button class="boton sec chico" style="flex:0 0 auto" data-acc="nuevoOperario">Agregar</button></div>
    <button class="boton" data-acc="guardarResp" data-id="${d.devolucion_id}" data-a="${dv.accion || ''}">Guardar</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
  document.querySelectorAll('#rsA button').forEach(b => b.onclick = () => {
    document.querySelectorAll('#rsA button').forEach(x => x.className = 'boton sec'); b.className = 'boton';
    document.querySelector('[data-acc=guardarResp]').dataset.a = b.dataset.v;
    document.getElementById('rsNota').textContent = notaAccion(b.dataset.v);
    const zr = document.getElementById('rsZR'), total = b.dataset.v === 'REEMPLAZO TOTAL';
    zr.disabled = total;
    zr.innerHTML = total ? '<option value="">Todo el proceso</option>' : opciones(zonas, 'zona_id', 'nombre', dv.zona_reproceso_id);
  });
};
const zonaRep = d => d.accion === 'REEMPLAZO TOTAL' ? 'Todo el proceso' : d.zona_reproceso;
const notaAccion = a => a === 'REEMPLAZO TOTAL' ? 'La pieza se reemplaza completa y vuelve a pasar por TODO el proceso, desde corte.'
  : a === 'REEMPLAZO' ? 'Las piezas nuevas pasan otra vez por todo el proceso.' : '';
ACC.nuevoOperario = btn => conBoton(btn, async () => {
  const n = val('rsNuevo').trim(); if (!n) return toast('Escriba el nombre', 'alerta');
  const [o] = await q(sb.from('operario').insert({nombre: n}).select());
  CACHE.cat = null;
  for (const id of ['rsO', 'rsOR']) document.getElementById(id).insertAdjacentHTML('beforeend', `<option value="${o.operario_id}">${esc(o.nombre)}</option>`);
  document.getElementById('rsNuevo').value = ''; toast('Operario agregado: escójalo en la lista');
});
ACC.guardarResp = btn => conBoton(btn, async () => {
  if (!val('rsZ')) return toast('Escoja la operación que falló', 'alerta');
  if (!btn.dataset.a) return toast('Escoja si se reprocesa o se reemplaza', 'alerta');
  const n = s => val(s) ? Number(val(s)) : null;
  const {error} = await sb.rpc('responsables_devolucion', {p_id: Number(btn.dataset.id), p_zona_falla: n('rsZ'), p_operario_falla: n('rsO'), p_accion: btn.dataset.a,
    p_zona_reproceso: btn.dataset.a === 'REEMPLAZO TOTAL' ? null : n('rsZR'), p_operario_reproceso: n('rsOR')});
  if (error) return toast(/accion_check/.test(error.message) ? 'Para "Reemplazo total" falta correr el PASO 16 en Supabase' : error.message, 'alerta', 7000);
  cerrarModal(); toast('Responsables guardados'); vCalidad(CACHE.cal.sub);
});
ACC.resolverDev = el => {
  const d = devDe(el.dataset.id);
  abrirModal(`<h3>✅ Resolver devolución</h3><p class="nota">${esc(d.pieza || '')} × ${num(d.cant_devolucion)} · ${esc(d.accion || '')}</p>
    <div class="fila"><div><label>Piezas entregadas al cliente</label><input id="rvE" inputmode="numeric" value="${d.cant_devolucion}"></div>
    <div><label>Fecha y hora de resolución</label><input id="rvF" type="datetime-local" value="${ahoraLocal()}" max="${ahoraLocal()}"></div></div>
    <p class="nota">Meta: <b>24 horas hábiles</b> desde la llegada de las piezas (${d.piezas_recibidas ? fechaHora(d.piezas_recibidas) : 'sin registrar: se toma la hora del reclamo'}).</p>
    <button class="boton verde" data-acc="guardarResolucion" data-id="${d.devolucion_id}">Guardar</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
};
ACC.guardarResolucion = btn => conBoton(btn, async () => {
  const e = Number(val('rvE')); if (!(e >= 0) || !val('rvF')) return toast('Escriba las piezas entregadas y la fecha', 'alerta');
  await rpc('resolver_devolucion', {p_id: Number(btn.dataset.id), p_entregadas: e, p_momento: conZona(val('rvF'))});
  cerrarModal(); toast('Devolución resuelta'); vCalidad(CACHE.cal.sub);
});

// --- catálogos en Configuración ---
async function vCatalogo(sub, t) {
  const op = sub === 'operarios';
  const {operarios, causales, zonas} = await catalogos(true);
  const xs = op ? operarios : causales;
  $app.innerHTML = t + `<div class="fila"><input id="ctN" placeholder="${op ? 'Nombre del operario' : 'Nueva causal'}">
    ${op ? `<select id="ctZ" style="flex:0 0 40%">${opciones(zonas, 'zona_id', 'nombre', null, 'Operación habitual')}</select>` : ''}
    <button class="boton chico" style="flex:0 0 auto" data-acc="agregarCat" data-t="${sub}">Agregar</button></div>
    <ul class="lista">${xs.map(x => `<li><div class="crece">${esc(x.nombre)}${op && x.zona_id ? `<br><span class="nota">${esc(zonas.find(z => z.zona_id === x.zona_id)?.nombre || '')}</span>` : ''}</div>
      <label style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" class="ctAct" data-t="${sub}" data-id="${op ? x.operario_id : x.causal_id}" ${(op ? x.activo : x.activa) ? 'checked' : ''}>${op ? 'Activo' : 'Activa'}</label></li>`).join('') || '<p class="nota">Todavía no hay registros.</p>'}</ul>`;
  document.querySelectorAll('.ctAct').forEach(c => c.onchange = async () => {
    const tb = c.dataset.t === 'operarios' ? 'operario' : 'causal', k = tb === 'operario' ? 'operario_id' : 'causal_id';
    await q(sb.from(tb).update({[tb === 'operario' ? 'activo' : 'activa']: c.checked}).eq(k, c.dataset.id)); CACHE.cat = null; toast('Guardado');
  });
}
ACC.agregarCat = btn => conBoton(btn, async () => {
  const n = val('ctN').trim(); if (!n) return toast('Escriba el nombre', 'alerta');
  if (btn.dataset.t === 'operarios') await q(sb.from('operario').insert({nombre: n, zona_id: val('ctZ') ? Number(val('ctZ')) : null}));
  else await q(sb.from('causal').insert({nombre: n}));
  CACHE.cat = null; toast('Agregado'); vConfig(btn.dataset.t);
});

// --- reportes en Excel (mismas columnas de los reportes actuales) ---
const tipoProducto = n => { const w = (n || '').replace(/^\d+\s*/, '').replace(/^KIT\s+(ROBLE\s+)?/i, '').trim().split(/\s+/)[0] || ''; const t = w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); return t === 'Silla' ? 'Sillas' : t; };
const designacion = n => /color/i.test(n || '') ? 'Color' : /\bnat/i.test(n || '') ? 'Natural' : '';
const semanaISO = s => { const d = new Date(s + 'T12:00'); const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const dn = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - dn); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y0) / 86400000 + 1) / 7); };
const fx = s => s ? new Date(s + 'T12:00') : null;
function hojaFormato(filas, formatos = {}) {   // formatos: {nombreColumna: 'fmt'}
  const ws = XLSX.utils.json_to_sheet(filas, {cellDates: true});
  const cols = Object.keys(filas[0] || {});
  cols.forEach((c, j) => { const f = formatos[c]; if (!f) return; for (let i = 1; i <= filas.length; i++) { const cell = ws[XLSX.utils.encode_cell({r: i, c: j})]; if (cell) cell.z = f; } });
  ws['!cols'] = cols.map(c => ({wch: Math.min(45, Math.max(10, c.length + 2, ...filas.slice(0, 200).map(f => String(f[c] ?? '').length + 1)))}));
  return ws;
}
const rango = () => ({d: document.getElementById('rpD')?.value, h: document.getElementById('rpH')?.value});
ACC.reporteCalidad = btn => conBoton(btn, async () => {
  const {d, h} = rango(); if (!d || !h) return toast('Escoja el rango de fechas', 'alerta');
  const [xs, cum] = await Promise.all([
    q(sb.from('v_devoluciones').select('*').gte('fecha_reclamo', d).lte('fecha_reclamo', h).order('fecha_reclamo').order('devolucion_id')),
    q(sb.from('v_cumplimiento').select('*').gte('despacho_programado', d).lte('despacho_programado', h))]);
  const filas = xs.map((x, i) => ({'N°': i + 1, 'Empresa': x.empresa, '# Remisión': Number(x.remision) || x.remision, 'Fecha Entrega Kit': fx(x.fecha_entrega), '# Kits Despachados': x.kits_despachados,
    'Código Kit': x.codigo_kit, 'Referencia': x.referencia, 'Zona': x.zona_parte, 'Pieza': x.pieza, 'Medida (LxAxE cm)': x.medida, 'Cant/Kit': x.cant_kit, 'Total Pzas x Kit': x.total_pzas_kit,
    'Fecha Reclamo': fx(x.fecha_reclamo), 'Días hasta Reclamo': x.dias_hasta_reclamo, 'Proceso': x.proceso, 'Causal': x.causal, 'Cant Devolución': x.cant_devolucion, 'Total Pzas Lote Entregado': x.total_pzas_lote,
    '% Pzas Afectadas': x.pct_pzas, 'Total Pzas Entregadas': x.cant_entregada, 'Fecha Resolución': fx(x.fecha_resolucion), 'Días Hábiles Resolución': x.dias_habiles_resolucion, 'Estado': x.estado,
    'Fecha/hora cliente informa': x.reclamo_momento ? new Date(x.reclamo_momento) : null, 'Fecha/hora llegada piezas': x.piezas_recibidas ? new Date(x.piezas_recibidas) : null, 'Horas hasta llegada piezas': x.horas_hasta_piezas,
    'Fecha/hora resolución': x.resolucion_momento ? new Date(x.resolucion_momento) : null, 'Horas hábiles resolución (meta 24)': x.horas_habiles,
    'Total Productos Afectados': x.productos_afectados, '% Afectación por Productos': x.pct_productos,
    'Revisión vs carta': x.decision, 'Nota revisión': x.revision_nota, 'Acción': x.accion, 'Operario que falló': x.operario_falla, 'Reproceso en': zonaRep(x), 'Quién reprocesa': x.operario_reproceso, 'OP': x.op, 'Descripción': x.descripcion}));
  if (!filas.length) filas.push({'N°': '', 'Empresa': 'Sin devoluciones en el rango'});
  // resumen por cliente (empresa que recibe)
  const emp = [...new Set([...cum.map(c => c.empresa), ...xs.map(x => x.empresa)])].sort();
  const res = emp.map(e => { const c = cum.filter(x => x.empresa === e), v = xs.filter(x => x.empresa === e && x.decision !== 'NO ACEPTADA');
    const u = c.reduce((a, x) => a + x.cantidad, 0), p = c.reduce((a, x) => a + (x.piezas || 0), 0), ua = v.reduce((a, x) => a + (x.productos_afectados || 0), 0), pa = v.reduce((a, x) => a + x.cant_devolucion, 0);
    return {'Cliente': e, 'Despachos': new Set(c.map(x => x.remision)).size, 'Unidades': u, 'Unidades afectadas': ua, '% afectación unidades': u ? ua / u : null, 'Piezas': p, 'Piezas afectadas': pa, '% afectación piezas': p ? pa / p : null,
      'Devoluciones': xs.filter(x => x.empresa === e).length, 'No aceptadas': xs.filter(x => x.empresa === e && x.decision === 'NO ACEPTADA').length, 'Vencidas': xs.filter(x => x.empresa === e && /VENCIDA/.test(x.estado)).length}; });
  const porProceso = Object.entries(xs.filter(x => x.decision === 'ACEPTADA').reduce((g, x) => { const k = (x.proceso || 'Sin asignar') + '|' + (x.operario_falla || 'Sin identificar'); (g[k] ||= {n: 0, p: 0}); g[k].n++; g[k].p += x.cant_devolucion; return g; }, {}))
    .map(([k, v]) => ({'Operación que falló': k.split('|')[0], 'Operario': k.split('|')[1], 'Devoluciones': v.n, 'Piezas': v.p})).sort((a, b) => b.Piezas - a.Piezas);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, hojaFormato(filas, {'Fecha Entrega Kit': 'dd/mm/yyyy', 'Fecha Reclamo': 'dd/mm/yyyy', 'Fecha Resolución': 'dd/mm/yyyy', 'Fecha/hora cliente informa': 'dd/mm/yyyy hh:mm AM/PM', 'Fecha/hora llegada piezas': 'dd/mm/yyyy hh:mm AM/PM', 'Fecha/hora resolución': 'dd/mm/yyyy hh:mm AM/PM', '% Pzas Afectadas': '0.00%', '% Afectación por Productos': '0.00%'}), `REPORTE ${d.slice(8)}-${h.slice(8)}`);
  XLSX.utils.book_append_sheet(wb, hojaFormato(res.length ? res : [{'Cliente': 'Sin despachos en el rango'}], {'% afectación unidades': '0.00%', '% afectación piezas': '0.00%'}), 'TABLA');
  XLSX.utils.book_append_sheet(wb, hojaFormato(porProceso.length ? porProceso : [{'Operación que falló': 'Sin devoluciones aceptadas'}]), 'POR OPERACIÓN');
  XLSX.writeFile(wb, `Reporte de calidad ${d} a ${h}.xlsx`);
});
ACC.reporteCumplimiento = btn => conBoton(btn, async () => {
  let {d, h} = rango();
  if (!d && btn.dataset.f) { d = btn.dataset.f.slice(0, 8) + '01'; const f = new Date(btn.dataset.f + 'T12:00'); h = new Date(f.getFullYear(), f.getMonth() + 1, 0).toISOString().slice(0, 10); }
  if (!d || !h) return toast('Escoja el rango de fechas', 'alerta');
  const xs = await q(sb.from('v_cumplimiento').select('*').gte('despacho_programado', d).lte('despacho_programado', h).order('despacho_programado').order('remision'));
  if (!xs.length) return toast('No hay despachos programados en ese rango', 'alerta');
  const wb = XLSX.utils.book_new(), resumen = [];
  const grupos = xs.reduce((g, x) => ((g[x.empresa] ||= []).push(x), g), {});
  for (const [e, ys] of Object.entries(grupos)) {
    const SI = {'A TIEMPO': 'Sí', 'A TIEMPO (CAUSA CLIENTE)': 'Sí (causa cliente)', 'EN PLAZO': 'En plazo', 'NO': 'No'};
    const filas = ys.map(x => ({'Cliente': e, 'Referencia': tipoProducto(x.producto), 'Designacion': designacion(x.producto), 'Producto/Kit': x.producto, 'Cantidad': x.cantidad, 'Remision': x.remision ? Number(x.remision) || x.remision : 'Sin despachar',
      'Despacho programado': fx(x.despacho_programado), 'Listo en fábrica': fx(x.listo_fabrica), 'Despacho realizado': fx(x.despacho_realizado), 'Dif. Entrega real': x.dif_dias,
      'Entregado a tiempo?': SI[x.cumplimiento] || x.cumplimiento, 'Causa del cliente': x.retraso_causa || '', 'Semana Despacho': semanaISO(x.despacho_programado), 'Año Despacho': Number(x.despacho_programado.slice(0, 4)),
      'Estado remisión': x.estado, 'OP': x.op, 'OBSERVACIONES': [x.retraso_nota, x.observaciones].filter(Boolean).join(' · ')}));
    XLSX.utils.book_append_sheet(wb, hojaFormato(filas, {'Despacho programado': 'dd/mm/yyyy', 'Listo en fábrica': 'dd/mm/yyyy', 'Despacho realizado': 'dd/mm/yyyy'}), e.slice(0, 31).replace(/[\\/?*\[\]:]/g, ''));
    const ev = ys.filter(x => x.cumplimiento !== 'EN PLAZO'), c = k => ev.filter(x => x.cumplimiento === k).length;
    resumen.push({'Cliente': e, 'Ítems': ys.length, 'Unidades': ys.reduce((a, x) => a + x.cantidad, 0), 'A tiempo': c('A TIEMPO'), 'A tiempo (causa cliente)': c('A TIEMPO (CAUSA CLIENTE)'),
      'Incumplidos CWP': c('NO'), 'Sin despachar': ys.filter(x => !x.remision).length, '% cumplimiento CWP': ev.length ? (c('A TIEMPO') + c('A TIEMPO (CAUSA CLIENTE)')) / ev.length : null});
  }
  XLSX.utils.book_append_sheet(wb, hojaFormato(resumen, {'% cumplimiento CWP': '0.0%'}), 'RESUMEN');
  wb.SheetNames.unshift(wb.SheetNames.pop());
  XLSX.writeFile(wb, `Reporte de cumplimiento ${d} a ${h}.xlsx`);
});

/* ---------- acta de despacho: carta con anotaciones e historial de faltantes ---------- */
async function imprimirActa(lineaId, compartir = false) {
  const w = window.open('', '_blank');
  if (!w) return toast('Permita las ventanas emergentes para abrir el acta', 'alerta');
  w.document.write('<p style="font-family:Arial">Preparando acta…</p>');
  const m = await maestros();
  const [[l], items, perf] = await Promise.all([
    q(sb.from('v_avance_linea').select('*').eq('linea_id', lineaId)),
    q(sb.from('alistamiento').select('*,pieza(*)').eq('linea_id', lineaId)),
    q(sb.from('perfiles').select('id,nombre'))]);
  const logs = items.length ? await todo('alistamiento_log', '*', x => x.in('alist_id', items.map(a => a.alist_id)).order('momento')) : [];
  logs.sort((a, b) => a.momento < b.momento ? -1 : 1);
  const zonas = Object.fromEntries(m.zonas.map(z => [z.zona_id, z.nombre])), quien = Object.fromEntries(perf.map(p => [p.id, p.nombre]));
  const ordenParte = Object.fromEntries(m.partes.map(p => [p.nombre, p.orden]));
  items.sort((a, b) => (ordenParte[a.pieza.parte] ?? 999) - (ordenParte[b.pieza.parte] ?? 999) || a.pieza.num - b.pieza.num);
  const porAlist = Object.fromEntries(items.map(a => [a.alist_id, a]));
  const nov = [];
  for (const g of logs) {
    const a = porAlist[g.alist_id]; if (!a) continue;
    if (g.montadas_despues < a.requeridas && (g.zona_id || g.zonas?.length))
      nov.push({a, g, faltan: a.requeridas - g.montadas_despues, zs: g.zonas?.length ? g.zonas : [{z: g.zona_id, c: a.requeridas - g.montadas_despues}], sol: logs.find(x => x.alist_id === g.alist_id && x.momento > g.momento && x.montadas_despues >= a.requeridas)});
  }
  const fin = logs.length ? logs[logs.length - 1].momento : null;
  const alistadores = [...new Set(logs.map(g => quien[g.usuario]).filter(Boolean))].join(', ');
  const css = `body{font-family:Arial,sans-serif;margin:14px;color:#111;font-size:12px}h1{font-size:18px;margin:0}h2{font-size:14px;margin:16px 0 6px;border-bottom:2px solid #333}
    table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 5px;text-align:left}th{background:#eee}.ok{color:#1a7f37;font-weight:bold}.mal{color:#b3261e;font-weight:bold}
    .cab{display:flex;justify-content:space-between;align-items:flex-start;border:2px solid #333;padding:8px;margin:8px 0}.cab div{line-height:1.6}.firmas{display:flex;gap:30px;margin-top:40px}.firmas div{flex:1;border-top:1px solid #333;padding-top:4px;text-align:center}
    .bar{position:sticky;top:0;z-index:5;background:#3b2a1a;padding:10px;text-align:center;margin:-14px -14px 10px;color:#fff;font-size:12px}.bar button{font-size:16px;padding:10px 18px;border:0;border-radius:8px;background:#f2c200;font-weight:bold;cursor:pointer;margin:0 5px 6px}
    tr{page-break-inside:avoid}
    @media print{.bar{display:none}}`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Acta de despacho - ${esc(l.referencia)}</title><style>${css}</style></head><body>
    <div class="bar"><button onclick="compartirPDF(this)" style="background:#25d366;color:#fff">📤 Compartir PDF (WhatsApp)</button><button onclick="print()">🖨️ Imprimir</button></div>
    <div class="hoja"><h1>ACTA DE ALISTAMIENTO Y DESPACHO</h1><div>Colombian Woods Premium S.A.</div>
    <div class="cab"><div><b>Referencia:</b> ${esc(l.referencia)}<br><b>Cliente:</b> ${esc(l.cliente || '')}<br><b>OP:</b> ${esc(l.op || '—')}</div>
      <div><b>Fecha de despacho:</b> ${fecha(l.fecha)}<br><b>Kits:</b> ${num(l.kits)}${USAR_ESTIBA ? `<br><b>Estiba N.º:</b> ${esc(l.estiba || '______')}` : ''}</div>
      <div><b>Avance:</b> <span class="${l.estado === 'COMPLETA' ? 'ok' : 'mal'}">${pct(l.piezas_montadas, l.piezas_requeridas)}% ${l.estado === 'COMPLETA' ? '— COMPLETO' : '— INCOMPLETO'}</span><br>
      <b>Piezas:</b> ${num(l.piezas_montadas)} de ${num(l.piezas_requeridas)}<br><b>Cierre:</b> ${fin ? fechaHora(fin) : '—'}</div></div>
    <h2>Carta de producción — piezas montadas</h2>
    <table><tr><th>Parte</th><th>#</th><th>Pieza</th><th>Medidas (cm)</th><th>Por kit</th><th>Requeridas</th><th>Montadas</th><th>Novedad</th></tr>
    ${items.map(a => { const n = nov.filter(x => x.a === a); return `<tr><td>${esc(a.pieza.parte || '')}</td><td>${a.pieza.num}</td><td>${esc(a.pieza.nombre || '')}</td><td>${medidas(a.pieza)}</td>
      <td>${num(a.pieza.cantidad, 2)}</td><td>${num(a.requeridas)}</td><td class="${a.montadas >= a.requeridas ? 'ok' : 'mal'}">${num(a.montadas)}${a.montadas >= a.requeridas ? ' ✓' : ''}</td>
      <td>${n.map(x => zonasTxt(x.zs, zonas)).join('; ')}</td></tr>`; }).join('')}</table>
    <h2>Novedades: piezas que pasaron por resane, reproceso u otra zona (${nov.length})</h2>
    ${nov.length ? `<table><tr><th>Reportado</th><th>Pieza</th><th>Medidas</th><th>Faltaron</th><th>Zona</th><th>Nota</th><th>Reportó</th><th>Completada</th></tr>
      ${nov.map(x => `<tr><td>${fechaHora(x.g.momento)}</td><td>${esc(x.a.pieza.nombre || '#' + x.a.pieza.num)}</td><td>${medidas(x.a.pieza)}</td><td>${num(x.faltan)}</td>
      <td><b>${zonasTxt(x.zs, zonas)}</b></td><td>${esc(x.g.nota || '')}</td><td>${esc(quien[x.g.usuario] || '')}</td><td>${x.sol ? fechaHora(x.sol.momento) : '<span class="mal">pendiente</span>'}</td></tr>`).join('')}</table>`
      : '<p>Sin novedades: todas las piezas se montaron completas al primer alistamiento.</p>'}
    <p style="margin-top:10px"><b>Alistó:</b> ${esc(alistadores || '')} &nbsp; · &nbsp; <b>Impreso:</b> ${fechaHora(new Date().toISOString())}</p>
    <div class="firmas"><div>Alistó</div><div>Revisó calidad</div><div>Despachó</div><div>Recibió transportador</div></div></div>
    <script src="${new URL('lib/html2pdf.bundle.min.js?v=0101', location.href).href}"><\/script>
    <script>
    const NOMBRE = ${JSON.stringify(`Acta ${l.referencia} - ${l.cliente || ''} ${fecha(l.fecha)}`.replace(/[^\p{L}\p{N} ._-]/gu, ' ').replace(/\s+/g, ' ').trim() + '.pdf')};
    const TEXTO = ${JSON.stringify(`Acta de despacho · ${l.referencia} · ${l.cliente || ''} · ${num(l.kits)} kits · ${fecha(l.fecha)}`)};
    function descargar(b) { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = NOMBRE; a.click(); }
    async function compartirPDF(btn) {
      const t = btn.textContent; btn.disabled = true; btn.textContent = 'Generando PDF…';
      try {
        const b = await html2pdf().set({margin: [8, 6, 8, 6], image: {type: 'jpeg', quality: .95}, html2canvas: {scale: 2}, pagebreak: {mode: ['css', 'legacy'], avoid: 'tr'}, jsPDF: {unit: 'mm', format: 'letter'}})
          .from(document.querySelector('.hoja')).outputPdf('blob');
        const f = new File([b], NOMBRE, {type: 'application/pdf'});
        if (navigator.canShare && navigator.canShare({files: [f]})) {
          try { await navigator.share({files: [f], title: NOMBRE, text: TEXTO}); }
          catch (e) { if (e.name !== 'AbortError') { descargar(b); alert('No se pudo abrir compartir. El PDF quedó descargado: adjúntelo en WhatsApp.'); } }
        } else { descargar(b); alert('El PDF quedó descargado. Ábralo desde WhatsApp para enviarlo.'); }
      } catch (e) { alert('No se pudo generar el PDF: ' + e.message); }
      finally { btn.disabled = false; btn.textContent = t; }
    }
    ${compartir ? '' : 'setTimeout(()=>print(),500)'}
    <\/script></body></html>`;
  w.document.open(); w.document.write(html); w.document.close();
}
ACC.acta = el => imprimirActa(Number(el.dataset.id));
ACC.actaPdf = el => imprimirActa(Number(el.dataset.id), true);
function avisoCompleta(l) {
  abrirModal(`<div style="text-align:center"><div style="font-size:64px">✅</div><h2>¡${esc(l.referencia)} al 100%!</h2>
    <p>${num(l.piezas_requeridas)} piezas montadas${USAR_ESTIBA && l.estiba ? ' en la estiba ' + esc(l.estiba) : ''}.</p>
    <p class="nota">Envíe el acta en PDF por WhatsApp o imprímala para pegarla en la estiba y archivarla.</p></div>
    <button class="boton" style="background:#25d366;color:#fff" data-acc="actaPdf" data-id="${l.linea_id}">📤 Enviar acta en PDF por WhatsApp</button>
    <button class="boton verde" data-acc="acta" data-id="${l.linea_id}">🖨️ Imprimir acta de despacho</button>
    <button class="boton azul" data-acc="ir" data-ruta="remisiones/${l.fecha}">🚚 Ir a la remisión de despacho</button>
    <button class="boton sec" data-acc="cerrar">Más tarde</button>`);
}
ACC.filtroPend = el => { CACHE.soloPend = el.dataset.v === '1'; vLinea(Number(el.dataset.id), CACHE.soloPend); };
ACC.guardarEstiba = btn => conBoton(btn, async () => {
  await q(sb.from('plan_linea').update({estiba: val('lEstiba') || null}).eq('linea_id', Number(btn.dataset.id)));
  toast('Estiba guardada');
});
const itemDe = id => CACHE.linea.items.find(a => a.alist_id === Number(id));
const recargarLinea = () => vLinea(CACHE.linea.l.linea_id, CACHE.soloPend ?? false);
ACC.chulear = async el => {
  if (!tengo('ALISTADOR', 'PLANEACION')) return toast('Su rol solo puede consultar', 'alerta');
  const a = itemDe(el.dataset.id);
  if (a.estado === 'COMPLETA') {
    if (!confirm(`¿Quitar el chulo de "${a.pieza.nombre || 'Pieza ' + a.pieza.num}"?`)) return;
    await rpc('desmarcar_pieza', {p_alist: a.alist_id});
  } else {
    await rpc('marcar_pieza', {p_alist: a.alist_id, p_montadas: a.requeridas, p_zona: null, p_nota: null});
  }
  recargarLinea();
};
ACC.incompleta = async el => {
  if (!tengo('ALISTADOR', 'PLANEACION')) return;
  const a = itemDe(el.dataset.id), m = await maestros();
  abrirModal(`<h3>${esc(a.pieza.nombre || 'Pieza ' + a.pieza.num)}</h3><p class="nota">${esc(a.pieza.parte || '')} · ${medidas(a.pieza)} · Se necesitan <b>${num(a.requeridas)}</b></p>
    ${camposZonas(m, a.estado === 'INCOMPLETA' ? zonasDe(a) : [], a.requeridas)}
    <label>Nota (opcional)</label><input id="iNota" value="${esc(a.nota || '')}" placeholder="ej. rotas, mal perforadas">
    <button class="boton" data-acc="guardarIncompleta" data-id="${a.alist_id}">Guardar faltante</button>
    ${a.estado !== 'PENDIENTE' ? `<button class="boton verde" data-acc="completarDesdeModal" data-id="${a.alist_id}">Ya llegaron todas: completa</button>` : ''}
    <button class="boton sec" data-acc="cerrar">Cancelar</button>`);

};
ACC.elegirZona = el => {
  document.querySelectorAll('#iZona button').forEach(b => b.classList.toggle('activo', b === el));
  document.getElementById('iZona').dataset.valor = el.dataset.v;
};
ACC.guardarIncompleta = btn => conBoton(btn, async () => {
  const a = itemDe(btn.dataset.id), {zs, total} = leerZonas();
  if (!(total >= 1 && total <= a.requeridas)) return toast(`Escriba cuántas faltan en cada zona (total 1 a ${a.requeridas})`, 'alerta');
  await marcarZonas(a, zs, val('iNota') || null);
  cerrarModal(); toast(`Faltante registrado: ${total}`); recargarLinea();
});
ACC.completarDesdeModal = btn => conBoton(btn, async () => {
  const a = itemDe(btn.dataset.id);
  await rpc('marcar_pieza', {p_alist: a.alist_id, p_montadas: a.requeridas, p_zona: null, p_nota: null});
  cerrarModal(); recargarLinea();
});
ACC.imprimirLinea = async () => {
  const {l, items} = CACHE.linea, m = await maestros();
  const zonas = Object.fromEntries(m.zonas.map(z => [z.zona_id, z.nombre]));
  imprimir('Alistamiento ' + l.referencia, `<h1>${esc(l.referencia)} — ${num(l.kits)} kits</h1>
    <p>${esc(l.cliente || '')} · Despacho ${fecha(l.fecha)}${l.op ? ' · OP ' + esc(l.op) : ''}${USAR_ESTIBA ? ' · Estiba: ' + esc(l.estiba || '______') : ''}</p>
    <table><tr><th class="c">✓</th><th>Parte</th><th>#</th><th>Pieza</th><th>Medidas (cm)</th><th>Requeridas</th><th>Faltan</th><th>Zona</th></tr>
    ${items.map(a => `<tr><td class="c">${a.estado === 'COMPLETA' ? '✓' : ''}</td><td>${esc(a.pieza.parte || '')}</td><td>${a.pieza.num}</td><td>${esc(a.pieza.nombre || '')}</td>
    <td>${medidas(a.pieza)}</td><td>${num(a.requeridas)}</td><td>${a.estado === 'INCOMPLETA' ? num(a.faltan) : ''}</td><td>${a.estado === 'INCOMPLETA' ? zonasTxt(zonasDe(a), zonas) : ''}</td></tr>`).join('')}</table>
    <p style="margin-top:30px">Alistó: ____________________ &nbsp;&nbsp; Revisó: ____________________</p>`);
};

/* =====================================================================
   FALTANTES Y AVANCE
   ===================================================================== */
async function vFaltantes(sub) {
  const f = sub || '';
  let consulta = sb.from('v_faltantes').select('*').order('zona_orden').order('fecha');
  if (f) consulta = consulta.eq('fecha', f);
  const fs = await q(consulta.limit(2000));
  const porZona = {};
  fs.forEach(x => (porZona[x.zona || 'Sin zona'] ||= []).push(x));
  $app.innerHTML = `<label>Fecha de despacho (vacío = todas)</label><input id="fFecha" type="date" value="${f}">
    <div class="cifras" style="margin:12px 0">${Object.entries(porZona).map(([z, xs]) =>
      `<div class="cifra"><b>${num(xs.reduce((s, x) => s + x.faltan, 0))}</b><span>piezas en ${esc(z)}</span></div>`).join('') || '<div class="aviso verde">No hay piezas faltantes 🎉</div>'}</div>
    ${Object.entries(porZona).map(([z, xs]) => `<h3>${esc(z)}</h3><div class="desliza"><table class="tabla">
      <tr><th>Despacho</th><th>Referencia</th><th>Parte</th><th>Pieza</th><th>Medidas</th><th class="derecha">Faltan</th><th>Nota</th><th>Reportó</th></tr>
      ${xs.map(x => `<tr><td>${fecha(x.fecha)}</td><td>${esc(x.referencia)}${USAR_ESTIBA && x.estiba ? ' · E' + esc(x.estiba) : ''}</td><td>${esc(x.parte || '')}</td><td>${esc(x.pieza || '#' + x.num)}</td>
      <td>${medidas(x)}</td><td class="derecha"><b>${num(x.faltan)}</b></td><td>${esc(x.nota || '')}</td><td>${esc(x.reportado_por || '')} ${fechaHora(x.actualizado)}</td></tr>`).join('')}
      </table></div>`).join('')}`;
  document.getElementById('fFecha').onchange = e => location.hash = '#/faltantes/' + e.target.value;
}

async function vAvance(sub, extra) {
  if (sub === 'linea') return vLinea(Number(extra));   // detalle de solo lectura para consulta, producción y despacho
  const f = sub || hoyISO();
  const ls = await lineasDe(f);
  const t = ls.reduce((s, l) => ({r: s.r + l.piezas_requeridas, m: s.m + l.piezas_montadas, k: s.k + l.kits, c: s.c + (l.estado === 'COMPLETA')}), {r: 0, m: 0, k: 0, c: 0});
  $app.innerHTML = `<label>Fecha de despacho</label><input id="vFecha" type="date" value="${f}">
    <div class="cifras" style="margin:12px 0"><div class="cifra"><b>${ls.length}</b><span>referencias</span></div><div class="cifra"><b>${num(t.k)}</b><span>kits</span></div>
    <div class="cifra"><b>${t.c} / ${ls.length}</b><span>referencias completas</span></div><div class="cifra"><b style="color:${colorPct(pct(t.m, t.r))}">${pct(t.m, t.r)}%</b><span>avance del despacho</span></div></div>
    <ul class="lista">${ls.map(l => tarjetaLinea(l, (tengo('ALISTADOR', 'PLANEACION') ? 'alistar' : 'avance') + '/linea/' + l.linea_id)).join('')}</ul>`;
  document.getElementById('vFecha').onchange = e => location.hash = '#/avance/' + e.target.value;
  clearTimeout(CACHE.refresco);
  CACHE.refresco = setTimeout(() => { if (location.hash.startsWith('#/avance')) vAvance(f); }, 20000);
}

/* ---------- tablero: solo porcentajes, pensado para pantalla grande ---------- */
async function vTablero(sub) {
  const f = sub || hoyISO();
  const ls = await lineasDe(f);
  const tr = ls.reduce((s, l) => s + l.piezas_requeridas, 0), tm = ls.reduce((s, l) => s + l.piezas_montadas, 0);
  ls.sort((a, b) => pct(a.piezas_montadas, a.piezas_requeridas) - pct(b.piezas_montadas, b.piezas_requeridas));
  $app.innerHTML = `<div class="fila" style="align-items:center"><input id="tFecha" type="date" value="${f}" style="max-width:200px">
    <span class="nota" style="flex:1">Se actualiza solo cada 15 s · ${new Date().toLocaleTimeString('es-CO', {hour:'2-digit', minute:'2-digit'})}</span>
    <button class="boton sec chico" style="flex:0 0 auto" data-acc="pantallaCompleta">⛶ Pantalla completa</button></div>
    <div class="tab-total" style="background:${colorPct(pct(tm, tr))}">DESPACHO ${fecha(f).toUpperCase()} · <b>${pct(tm, tr)}%</b> · ${ls.filter(l => l.estado === 'COMPLETA').length}/${ls.length} completas</div>
    ${ls.length ? `<div class="tablero">${ls.map(l => { const p = pct(l.piezas_montadas, l.piezas_requeridas);
      return `<div class="tab" style="--p:${p}%;--c:${colorPct(p)}"><div class="tab-p">${p}%</div><div class="tab-n">${esc(l.referencia)}</div>
      <div class="tab-s">${esc(l.cliente || '')}${USAR_ESTIBA && l.estiba ? ' · Estiba ' + esc(l.estiba) : ''}${l.incompletas ? ' · ⚠ ' + l.incompletas + ' con faltantes' : ''}</div></div>`; }).join('')}</div>`
      : '<div class="aviso amarillo">No hay plan de despacho para esta fecha.</div>'}`;
  document.getElementById('tFecha').onchange = e => location.hash = '#/tablero/' + e.target.value;
  clearTimeout(CACHE.refresco);
  CACHE.refresco = setTimeout(() => { if (location.hash.startsWith('#/tablero')) vTablero(sub); }, 15000);
}
ACC.pantallaCompleta = () => { document.documentElement.requestFullscreen?.(); };

/* =====================================================================
   PLAN DE DESPACHO (planeación)
   ===================================================================== */
async function vPlan(sub) {
  const f = sub || hoyISO();
  const [ls, m] = await Promise.all([lineasDe(f), maestros()]);
  $app.innerHTML = `<label>Fecha de despacho</label><input id="pFecha" type="date" value="${f}">
    <div class="fila"><button class="boton" data-acc="nuevaLinea">+ Agregar referencia</button><button class="boton azul" data-acc="subirPlan">📄 Subir Excel del plan</button></div>
    <h3>${ls.length} referencias para ${fecha(f)}</h3>
    <ul class="lista">${ls.map(l => `<li><div class="crece"><b>${esc(l.referencia)}</b> ${chip(l.estado)}<br>
      <span class="nota">${esc(l.cliente || '')}${l.op ? ' · OP ' + esc(l.op) : ''} · ${num(l.piezas_requeridas)} piezas</span></div>
      <input class="kitsLinea" data-id="${l.linea_id}" type="number" value="${l.kits}" style="width:80px;padding:8px" aria-label="Kits">
      <button class="boton chico" data-acc="guardarKits" data-id="${l.linea_id}">✔</button>
      <button class="boton rojo chico" data-acc="borrarLinea" data-id="${l.linea_id}">✘</button></li>`).join('')}</ul>
    ${!m.referencias.length ? '<div class="aviso rojo">Todavía no hay cartas cargadas. Cárguelas en "Cartas de producción".</div>' : ''}`;
  document.getElementById('pFecha').onchange = e => location.hash = '#/plan/' + e.target.value;
}
async function planDe(f, cliente) {
  let qy = sb.from('plan_despacho').select('plan_id').eq('fecha', f);
  qy = cliente ? qy.eq('cliente', cliente) : qy.is('cliente', null);
  const [p] = await q(qy.limit(1));
  if (p) return p.plan_id;
  const [n] = await q(sb.from('plan_despacho').insert({fecha: f, cliente: cliente || null}).select('plan_id'));
  return n.plan_id;
}
const opcionesRef = refs => refs.filter(r => r.activa).map(r => `<option value="${r.referencia_id}">${esc(r.nombre)}${r.codigo ? ' · ' + esc(r.codigo) : ''}</option>`).join('');
ACC.nuevaLinea = async () => {
  const m = await maestros();
  abrirModal(`<h3>Agregar al plan del ${fecha(val('pFecha'))}</h3>
    <label>Buscar referencia</label><input id="nlBuscar" placeholder="ej. fox 1,40">
    <select id="nlRef" size="8" style="margin-top:6px">${opcionesRef(m.referencias)}</select>
    <div class="fila"><div><label>Kits</label><input id="nlKits" type="number" inputmode="numeric"></div><div><label>OP / pedido (opcional)</label><input id="nlOp"></div></div>
    <button class="boton" data-acc="guardarLinea">Agregar</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
  document.getElementById('nlBuscar').oninput = e => {
    const t = norm(e.target.value).split(' ');
    document.getElementById('nlRef').innerHTML = opcionesRef(m.referencias.filter(r => t.every(w => norm(r.nombre + ' ' + (r.codigo || '')).includes(w))));
  };
};
ACC.guardarLinea = btn => conBoton(btn, async () => {
  const m = await maestros(), rid = Number(val('nlRef')), kits = numVal('nlKits');
  if (!rid) return toast('Escoja la referencia', 'alerta');
  if (!(kits > 0)) return toast('Escriba los kits', 'alerta');
  const r = m.referencias.find(x => x.referencia_id === rid);
  const pid = await planDe(val('pFecha'), r.cliente);
  await q(sb.from('plan_linea').insert({plan_id: pid, referencia_id: rid, kits: Math.round(kits), op: val('nlOp') || null}));
  cerrarModal(); toast('Referencia agregada'); vPlan(val('pFecha'));
});
ACC.guardarKits = btn => conBoton(btn, async () => {
  const k = Number(document.querySelector(`.kitsLinea[data-id="${btn.dataset.id}"]`).value);
  if (!(k > 0)) return toast('Kits inválidos', 'alerta');
  await q(sb.from('plan_linea').update({kits: Math.round(k)}).eq('linea_id', Number(btn.dataset.id)));
  toast('Kits actualizados: el listado se recalculó'); vPlan(val('pFecha'));
});
ACC.borrarLinea = btn => conBoton(btn, async () => {
  if (!confirm('¿Quitar esta referencia del plan? Se borra también lo que se haya chuleado.')) return;
  await q(sb.from('plan_linea').delete().eq('linea_id', Number(btn.dataset.id)));
  toast('Referencia quitada'); vPlan(val('pFecha'));
});

/* --- subir el Excel del plan --- */
function leerExcel(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = e => { try { res(XLSX.read(e.target.result, {type: 'array', cellDates: true})); } catch (x) { rej(x); } };
    r.onerror = rej; r.readAsArrayBuffer(file);
  });
}
function filasConEncabezado(ws, pistas) {
  const rows = XLSX.utils.sheet_to_json(ws, {header: 1, defval: ''});
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const h = rows[i].map(norm);
    const idx = {};
    for (const [k, rx] of Object.entries(pistas)) idx[k] = h.findIndex(c => rx.test(c));
    if (idx.cantidad >= 0 && (idx.codigo >= 0 || idx.referencia >= 0)) return {idx, filas: rows.slice(i + 1)};
  }
  return null;
}
const isoDe = v => {
  if (v instanceof Date) return new Date(v.getTime() - v.getTimezoneOffset() * 60000 + 12 * 3600000).toISOString().slice(0, 10);
  const m = String(v).match(/(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const m2 = String(v).match(/(\d{4})-(\d{2})-(\d{2})/); return m2 ? m2[0] : '';
};
ACC.subirPlan = () => {
  abrirModal(`<h3>Subir plan de producción / despacho</h3>
  <p class="nota">Columnas que lee la app: <b>código</b> y/o <b>descripción</b>, <b>cantidad</b>; opcionales <b>cliente</b>, <b>OP</b> y <b>fecha</b>. Se lee la primera hoja.</p>
  <input id="plArchivo" type="file" accept=".xlsx,.xls,.csv"><div id="plVista"></div>
  <button class="boton sec" data-acc="cerrar">Cerrar</button>`);
  document.getElementById('plArchivo').onchange = previsualizarPlan;
};
async function previsualizarPlan(e) {
  const m = await maestros(true);
  const cods = await todo('referencia_codigo', 'codigo,referencia_id');
  const wb = await leerExcel(e.target.files[0]);
  const r = filasConEncabezado(wb.Sheets[wb.SheetNames[0]], {codigo: /^cod|codigo|item/, referencia: /referencia|descrip|producto|nombre/, cantidad: /^cant|kits|unid/, cliente: /cliente/, op: /^#? ?op$|orden|pedido/, fecha: /fecha|entrega|despacho/});
  if (!r) return toast('No encontré las columnas de código/descripción y cantidad', 'error', 7000);
  const porId = Object.fromEntries(m.referencias.map(x => [x.referencia_id, x]));
  const porCodigo = Object.fromEntries(cods.map(x => [norm(x.codigo), porId[x.referencia_id]]));
  m.referencias.filter(x => x.codigo).forEach(x => porCodigo[norm(x.codigo)] ||= x);
  const porNombre = Object.fromEntries(m.referencias.map(x => [norm(x.nombre), x]));
  const lineas = r.filas.map(f => {
    const cod = r.idx.codigo >= 0 ? String(f[r.idx.codigo]).trim() : '', nom = r.idx.referencia >= 0 ? String(f[r.idx.referencia]).trim() : '';
    const cant = Number(String(f[r.idx.cantidad]).replace(',', '.'));
    if (!(cant > 0) || (!cod && !nom)) return null;
    const op = r.idx.op >= 0 ? String(f[r.idx.op]).trim() : '';
    return {cod, nom, cant: Math.round(cant), ref: porCodigo[norm(cod)] || porNombre[norm(nom)] || null,
      cliente: r.idx.cliente >= 0 ? String(f[r.idx.cliente]).trim() : '', op: op.startsWith('#') ? '' : op,
      fecha: r.idx.fecha >= 0 ? isoDe(f[r.idx.fecha]) : ''};
  }).filter(Boolean);
  CACHE.planExcel = lineas;
  const conFecha = lineas.some(x => x.fecha), ok = lineas.filter(x => x.ref).length;
  document.getElementById('plVista').innerHTML = `<h3>${lineas.length} líneas leídas · ${ok} reconocidas</h3>
    ${conFecha ? `<label style="display:flex;gap:8px;align-items:center"><input type="radio" name="plModo" value="cada" checked> Cada línea en su fecha del Excel</label>
      <label style="display:flex;gap:8px;align-items:center;margin-top:0"><input type="radio" name="plModo" value="sel"> Solo las líneas del ${fecha(val('pFecha'))}</label>` : ''}
    <div class="desliza"><table class="tabla"><tr><th>Fecha</th><th>En el Excel</th><th>Cant.</th><th>Referencia en la app</th></tr>
    ${lineas.map((x, i) => `<tr><td>${x.fecha ? fecha(x.fecha) : ''}</td><td>${esc(x.cod)} ${esc(x.nom)}</td><td>${x.cant}</td><td><select class="plRef" data-i="${i}" style="padding:6px;font-size:14px;max-width:260px">
      <option value="">— No cargar —</option>${opcionesRef(m.referencias).replace(`value="${x.ref?.referencia_id}"`, `value="${x.ref?.referencia_id}" selected`)}</select></td></tr>`).join('')}</table></div>
    <p class="nota">Las que quedaron en "No cargar" no tienen carta (o no las reconocí): escoja la referencia si corresponde. La app recuerda el código para la próxima vez.</p>
    <button class="boton" data-acc="cargarPlanExcel">Cargar al plan</button>`;
}
ACC.cargarPlanExcel = btn => conBoton(btn, async () => {
  const m = await maestros(), fsel = val('pFecha');
  const modo = document.querySelector('input[name="plModo"]:checked')?.value || 'sel';
  let n = 0, rep = 0, nuevos = [];
  const existentes = {};
  for (const s of document.querySelectorAll('.plRef')) {
    if (!s.value) continue;
    const x = CACHE.planExcel[Number(s.dataset.i)], ref = m.referencias.find(r => r.referencia_id === Number(s.value));
    const f = modo === 'cada' && x.fecha ? x.fecha : fsel;
    if (modo === 'sel' && x.fecha && x.fecha !== fsel) continue;
    if (x.cod && (!x.ref || x.ref.referencia_id !== ref.referencia_id)) nuevos.push({codigo: x.cod, referencia_id: ref.referencia_id, descripcion: x.nom || null});
    existentes[f] ||= await lineasDe(f);
    if (existentes[f].some(l => l.referencia_id === ref.referencia_id && l.kits === x.cant && (l.op || '') === (x.op || ''))) { rep++; continue; }
    const pid = await planDe(f, ref.cliente || x.cliente);
    await q(sb.from('plan_linea').insert({plan_id: pid, referencia_id: ref.referencia_id, kits: x.cant, op: x.op || null}));
    existentes[f].push({referencia_id: ref.referencia_id, kits: x.cant, op: x.op}); n++;
  }
  if (nuevos.length) await q(sb.from('referencia_codigo').upsert(nuevos, {onConflict: 'codigo'}));
  cerrarModal(); toast(`${n} líneas cargadas${rep ? ` · ${rep} ya estaban (no se duplicaron)` : ''}`, 'ok', 7000); vPlan(fsel);
});

/* =====================================================================
   CARTAS DE PRODUCCIÓN (piezas por kit)
   ===================================================================== */
async function vCartas(sub) {
  if (sub) return vCarta(Number(sub));
  const m = await maestros(true);
  const conteo = {};
  (await todo('pieza', 'referencia_id,nombre,parte')).forEach(p => {
    const c = conteo[p.referencia_id] ||= {n: 0, sin: 0}; c.n++; if (!p.nombre || !p.parte) c.sin++;
  });
  $app.innerHTML = `<div class="fila"><button class="boton" data-acc="subirCartas">📄 Subir cartas (Excel)</button><button class="boton sec" data-acc="bajarPlantilla">Descargar plantilla</button><button class="boton azul" data-acc="subirPlanos">📐 Subir planos (PDF)</button></div>
    <label>Buscar</label><input id="cBuscar" placeholder="nombre o código">
    <ul class="lista" id="cLista" style="margin-top:10px">${m.referencias.map(r => `<li data-acc="ir" data-ruta="cartas/${r.referencia_id}" data-t="${esc(norm(r.nombre + ' ' + (r.codigo || '')))}" style="cursor:pointer">
      <div class="crece"><b>${esc(r.nombre)}</b>${r.activa ? '' : ' <span class="chip gris">inactiva</span>'}<br><span class="nota">${esc(r.cliente || '')}${r.codigo ? ' · ' + esc(r.codigo) : ''} · ${conteo[r.referencia_id]?.n || 0} piezas${r.plano ? ' · 📐 plano' : ' · <span style="color:var(--rojo)">sin plano</span>'}
      ${conteo[r.referencia_id]?.sin ? ` · <b style="color:var(--rojo)">${conteo[r.referencia_id].sin} sin nombre o parte</b>` : ''}</span></div><span>›</span></li>`).join('')}</ul>`;
  document.getElementById('cBuscar').oninput = e => {
    const t = norm(e.target.value).split(' ');
    document.querySelectorAll('#cLista li').forEach(li => li.style.display = t.every(w => li.dataset.t.includes(w)) ? '' : 'none');
  };
}
async function vCarta(id) {
  const m = await maestros();
  const r = m.referencias.find(x => x.referencia_id === id);
  const ps = await q(sb.from('pieza').select('*').eq('referencia_id', id).order('num'));
  const optPartes = sel => `<option value="">—</option>` + m.partes.map(p => `<option ${p.nombre === sel ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('');
  $app.innerHTML = `<div class="tarjeta"><b style="font-size:18px">${esc(r.nombre)}</b><br><span class="nota">${esc(r.cliente || '')}${r.codigo ? ' · código ' + esc(r.codigo) : ''}${r.version_carta ? ' · carta ' + esc(r.version_carta) : ''}</span>
    <div class="fila"><div><label>Código del cliente</label><input id="crCodigo" value="${esc(r.codigo || '')}"></div><div><label>Cliente</label><select id="crCliente"><option value="">—</option>${CLIENTES.map(c => `<option ${c === r.cliente ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="crActiva" ${r.activa ? 'checked' : ''}> Activa</label>
    <button class="boton sec" data-acc="guardarRef" data-id="${id}">Guardar datos de la referencia</button></div>
    <h3>${ps.length} piezas por kit · ${num(ps.reduce((s, p) => s + Number(p.cantidad), 0))} unidades</h3>
    <div class="desliza"><table class="tabla"><tr><th>#</th><th>Nombre de la pieza</th><th>Parte</th><th>Medidas (cm)</th><th>Cant./kit</th></tr>
    ${ps.map(p => `<tr><td>${p.num}</td><td><input class="pzNom" data-id="${p.pieza_id}" value="${esc(p.nombre || '')}" style="min-width:170px;padding:6px;font-size:14px"></td>
      <td><select class="pzParte" data-id="${p.pieza_id}" style="padding:6px;font-size:14px">${optPartes(p.parte)}</select></td>
      <td>${medidas(p)}</td><td><input class="pzCant" data-id="${p.pieza_id}" value="${Number(p.cantidad)}" style="width:70px;padding:6px;font-size:14px"></td></tr>`).join('')}</table></div>
    <button class="boton" data-acc="guardarPiezas" data-id="${id}">Guardar piezas</button>
    <p class="nota">Si cambia la cantidad por kit, los planes ya cargados no se recalculan solos: abra el plan y vuelva a guardar los kits.</p>`;
}
ACC.guardarRef = btn => conBoton(btn, async () => {
  await q(sb.from('referencia').update({codigo: val('crCodigo') || null, cliente: val('crCliente') || null, activa: document.getElementById('crActiva').checked}).eq('referencia_id', Number(btn.dataset.id)));
  CACHE.m = null; toast('Referencia actualizada');
});
ACC.guardarPiezas = btn => conBoton(btn, async () => {
  for (const i of document.querySelectorAll('.pzNom')) {
    const id = Number(i.dataset.id);
    const cant = Number(document.querySelector(`.pzCant[data-id="${id}"]`).value.replace(',', '.'));
    if (!(cant > 0)) return toast('Hay una cantidad inválida', 'alerta');
    await q(sb.from('pieza').update({nombre: i.value.trim() || null, parte: document.querySelector(`.pzParte[data-id="${id}"]`).value || null, cantidad: cant}).eq('pieza_id', id));
  }
  toast('Piezas guardadas');
});
const COLS_CARTA = ['Codigo referencia', 'Referencia', 'Cliente', 'Version carta', '#', 'Pieza', 'Parte', 'Espesor cm', 'Ancho cm', 'Largo cm', 'Cantidad por kit'];
ACC.bajarPlantilla = () => {
  const ws = XLSX.utils.aoa_to_sheet([COLS_CARTA, ['7046784', 'Cama Fox 1,40 Natural', 'MUEBLES TAMARA', '2026-12', 1, 'Pata cabecero', 'Cabecero', 3.5, 14, 86.7, 2]]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Cartas'); XLSX.writeFile(wb, 'Plantilla cartas alistamiento.xlsx');
};
ACC.subirCartas = () => {
  abrirModal(`<h3>Subir cartas de producción</h3><p class="nota">Use la plantilla: una fila por pieza. Si la referencia ya existe, sus piezas se reemplazan por las del archivo.</p>
    <input id="caArchivo" type="file" accept=".xlsx,.xls"><div id="caVista"></div><button class="boton sec" data-acc="cerrar">Cerrar</button>`);
  document.getElementById('caArchivo').onchange = async e => {
    const wb = await leerExcel(e.target.files[0]);
    const filas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {defval: ''});
    const g = {};
    for (const f of filas) {
      const k = String(f['Referencia']).trim(); if (!k) continue;
      (g[k] ||= {codigo: String(f['Codigo referencia']).trim() || null, nombre: k, cliente: String(f['Cliente']).trim() || null, version_carta: String(f['Version carta']).trim() || null, piezas: []})
        .piezas.push({num: Number(f['#']), nombre: String(f['Pieza']).trim() || null, parte: String(f['Parte']).trim() || null,
          espesor: Number(f['Espesor cm']) || null, ancho: Number(f['Ancho cm']) || null, largo: Number(f['Largo cm']) || null, cantidad: Number(f['Cantidad por kit'])});
    }
    CACHE.cartasExcel = Object.values(g);
    const malas = CACHE.cartasExcel.flatMap(r => r.piezas.filter(p => !(p.num > 0) || !(p.cantidad > 0)).map(() => r.nombre));
    document.getElementById('caVista').innerHTML = `<div class="aviso ${malas.length ? 'rojo' : 'verde'}">${CACHE.cartasExcel.length} referencias · ${CACHE.cartasExcel.reduce((s, r) => s + r.piezas.length, 0)} piezas
      ${malas.length ? `<br>${malas.length} filas sin # o sin cantidad (se omiten)` : ''}</div><button class="boton" data-acc="cargarCartas">Cargar</button>`;
  };
};
ACC.cargarCartas = btn => conBoton(btn, async () => {
  const m = await maestros(true), partes = new Set(m.partes.map(p => p.nombre));
  const nuevas = [...new Set(CACHE.cartasExcel.flatMap(r => r.piezas.map(p => p.parte)).filter(p => p && !partes.has(p)))];
  if (nuevas.length) await q(sb.from('parte').insert(nuevas.map(n => ({nombre: n}))));
  for (const r of CACHE.cartasExcel) {
    const {piezas, ...datos} = r;
    const [ref] = await q(sb.from('referencia').upsert(datos, {onConflict: 'nombre'}).select('referencia_id'));
    const ok = piezas.filter(p => p.num > 0 && p.cantidad > 0).map(p => ({...p, referencia_id: ref.referencia_id}));
    await q(sb.from('pieza').upsert(ok, {onConflict: 'referencia_id,num'}));
    const nums = ok.map(p => p.num);
    if (nums.length) await q(sb.from('pieza').delete().eq('referencia_id', ref.referencia_id).not('num', 'in', `(${nums.join(',')})`));
  }
  cerrarModal(); CACHE.m = null; toast('Cartas cargadas'); vCartas();
});

/* =====================================================================
   CONFIGURACIÓN (administradora)
   ===================================================================== */
async function vConfig(sub = 'usuarios') {
  const t = pestanas([['usuarios', 'Usuarios'], ['zonas', 'Zonas'], ['partes', 'Partes'], ['remision', '🚚 Remisión'], ['operarios', '👷 Operarios'], ['causales', '↩️ Causales'], ['respaldo', '💾 Respaldo']], sub, 'config');
  if (sub === 'operarios' || sub === 'causales') return vCatalogo(sub, t);
  if (sub === 'remision') {
    const p = await parametros();
    const [ult] = await q(sb.from('remision').select('codigo,creado').order('numero', {ascending: false}).limit(1));
    $app.innerHTML = t + `<div class="tarjeta"><h3>Consecutivo de remisiones</h3>
      <label>Prefijo (opcional)</label><input id="cfPref" value="${esc(p.remision_prefijo || '')}" placeholder="vacío = solo el número">
      <label>Siguiente número</label><input id="cfSig" inputmode="numeric" value="${esc(p.remision_siguiente || '')}">
      <p class="nota">${ult ? `Última remisión generada: <b>${esc(ult.codigo)}</b> (${fechaHora(ult.creado)}).` : 'Todavía no se ha generado ninguna remisión en la app.'}
      La siguiente saldrá como <b id="cfEj">${esc((p.remision_prefijo || '') + (p.remision_siguiente || ''))}</b>. Si sube el número no se repite; nunca baja de la última usada.</p>
      <button class="boton" data-acc="guardarConsecutivo">Guardar</button></div>`;
    const ej = () => document.getElementById('cfEj').textContent = val('cfPref') + val('cfSig');
    document.getElementById('cfPref').oninput = ej; document.getElementById('cfSig').oninput = ej;
    return;
  }
  if (sub === 'respaldo') {
    const ult = LS.get('ultimoRespaldo');
    const dias = ult ? Math.floor((Date.now() - Number(ult)) / 86400000) : null;
    $app.innerHTML = t + `<div class="tarjeta"><h3>Respaldo de la información</h3>
      <p>Descarga un Excel con toda la información de la app: cartas, piezas, códigos, planes, alistamientos, novedades, avisos, remisiones (con OC y tiempos de despacho), consecutivo, devoluciones, causales, operarios, historial, zonas, partes y usuarios (una hoja por tabla).</p>
      <p class="nota">${ult ? `Último respaldo desde este equipo: <b>${fechaHora(new Date(Number(ult)).toISOString())}</b> (hace ${dias} día${dias === 1 ? '' : 's'})` : 'Todavía no se ha descargado ningún respaldo desde este equipo.'}</p>
      ${dias === null || dias >= 7 ? '<div class="aviso amarillo">Se recomienda descargar un respaldo cada semana y guardarlo en el disco externo o en Drive.</div>' : ''}
      <button class="boton" data-acc="respaldo">💾 Descargar respaldo ahora</button>
      <p class="nota" style="margin-top:10px">Los planos PDF no van en el Excel: el original está en la carpeta PROVEEDORES del disco externo.</p></div>`;
    return;
  }
  const m = await maestros(true);
  if (sub === 'zonas' || sub === 'partes') {
    const lista = sub === 'zonas' ? m.zonas : m.partes;
    $app.innerHTML = t + `<div class="fila"><input id="nuevoNombre" placeholder="Nueva ${sub === 'zonas' ? 'zona' : 'parte'}"><button class="boton chico" style="flex:0 0 auto" data-acc="agregarMaestro" data-t="${sub}">Agregar</button></div>
      <ul class="lista" style="margin-top:10px">${lista.map(x => `<li><div class="crece"><b>${esc(x.nombre)}</b></div>
      ${sub === 'zonas' ? `<label style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" class="zAct" data-id="${x.zona_id}" ${x.activa ? 'checked' : ''}>Activa</label>` : ''}</li>`).join('')}</ul>`;
    document.querySelectorAll('.zAct').forEach(c => c.onchange = async () => { await q(sb.from('zona').update({activa: c.checked}).eq('zona_id', Number(c.dataset.id))); CACHE.m = null; toast('Zona actualizada'); });
    return;
  }
  const u = await q(sb.from('perfiles').select('*').order('creado'));
  $app.innerHTML = t + `<button class="boton" data-acc="crearUsuario">+ Crear usuario para un operario</button>
    <p class="nota">Las personas sin rol no ven nada. Para quitar el acceso, desmarque "Activo".</p>
    <ul class="lista">${u.map(x => `<li><div class="crece"><b>${esc(x.nombre)}</b> · <span class="nota">usuario: ${esc(x.usuario)}</span>
    <div class="fila" style="margin-top:6px"><select class="uRol" data-id="${x.id}"><option value="">Sin rol</option>${Object.entries(ROLES).map(([k, v]) => `<option value="${k}" ${x.rol === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <label style="flex:0 0 auto;margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" class="uAct" data-id="${x.id}" ${x.activo ? 'checked' : ''}>Activo</label></div></div>
    <button class="boton chico" data-acc="guardarUsuario" data-id="${x.id}">Guardar</button></li>`).join('')}</ul>`;
}
ACC.agregarMaestro = btn => conBoton(btn, async () => {
  if (!val('nuevoNombre')) return;
  await q(sb.from(btn.dataset.t === 'zonas' ? 'zona' : 'parte').insert({nombre: val('nuevoNombre')}));
  CACHE.m = null; vConfig(btn.dataset.t);
});
ACC.guardarUsuario = btn => conBoton(btn, async () => {
  const id = btn.dataset.id;
  await q(sb.from('perfiles').update({rol: document.querySelector(`.uRol[data-id="${id}"]`).value || null, activo: document.querySelector(`.uAct[data-id="${id}"]`).checked}).eq('id', id));
  toast('Usuario actualizado');
});
ACC.crearUsuario = () => abrirModal(`<h3>Crear usuario</h3><label>Nombre completo</label><input id="cuNombre"><label>Usuario (para entrar)</label><input id="cuUsuario" autocapitalize="none" placeholder="ej. juan.perez">
  <label>Contraseña inicial (mínimo 6)</label><input id="cuClave"><label>Rol</label><select id="cuRol">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}" ${k === 'ALISTADOR' ? 'selected' : ''}>${v}</option>`).join('')}</select>
  <button class="boton" data-acc="guardarNuevoUsuario">Crear</button><button class="boton sec" data-acc="cerrar">Cancelar</button>`);
ACC.guardarNuevoUsuario = btn => conBoton(btn, async () => {
  if (!val('cuNombre') || !val('cuUsuario') || val('cuClave').length < 6) return toast('Complete nombre, usuario y contraseña de 6+ caracteres', 'alerta');
  const tmp = supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {auth: {persistSession: false, autoRefreshToken: false, storageKey: 'tmp-alta'}});
  const {error} = await tmp.auth.signUp({email: emailDe(val('cuUsuario')), password: val('cuClave'), options: {data: {nombre: val('cuNombre')}}});
  if (error) return toast(error.message.includes('registered') ? 'Ese usuario ya existe' : error.message, 'error');
  const usuario = emailDe(val('cuUsuario')).split('@')[0];
  await q(sb.from('perfiles').update({rol: val('cuRol')}).eq('usuario', usuario));
  cerrarModal(); toast(`Usuario creado: "${usuario}"`, 'ok', 8000); vConfig('usuarios');
});

/* ---------- arranque ---------- */
if (!C.SUPABASE_URL || C.SUPABASE_URL.startsWith('PEGAR')) {
  $app.innerHTML = '<div class="aviso rojo">Falta configurar la conexión a Supabase en config.js</div>';
} else {
  iniciar();
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
