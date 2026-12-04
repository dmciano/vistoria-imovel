/* =========================================================
   Vistoria de Imóvel — lógica do app
   Dados: IndexedDB (vistorias + fotos), só neste aparelho.
   ========================================================= */
(function(){
'use strict';

/* ---------------- Utilitários ---------------- */
function uid(p){ return p + Date.now().toString(36) + Math.random().toString(36).slice(2,8); }
function pad(n){ return String(n).padStart(2,'0'); }
function todayISO(){ var d=new Date(); return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()); }
function fmtDateBR(iso){ if(!iso) return '—'; var p=iso.split('-'); return p.length===3 ? p[2]+'/'+p[1]+'/'+p[0] : iso; }
function fmtDateTime(d){ return pad(d.getDate())+'/'+pad(d.getMonth()+1)+'/'+d.getFullYear()+' '+pad(d.getHours())+':'+pad(d.getMinutes())+':'+pad(d.getSeconds()); }
function tzLabel(d){ var o=-d.getTimezoneOffset(), s=o>=0?'+':'-'; o=Math.abs(o); return 'UTC'+s+pad(Math.floor(o/60))+':'+pad(o%60); }
function plural(n, one, many){ return n + ' ' + (n===1 ? one : many); }
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
function icon(n, cls){ return '<svg class="ic'+(cls?' '+cls:'')+'" aria-hidden="true"><use href="#i-'+n+'"/></svg>'; }
function $(id){ return document.getElementById(id); }
function slug(s){ return String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40); }
function fmtBytes(b){ return b > 1048576 ? (b/1048576).toFixed(1).replace('.',',')+' MB' : Math.max(1,Math.round(b/1024))+' KB'; }
var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
var finePointer = window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches;
function haptic(){ if(navigator.vibrate) try{ navigator.vibrate(8); }catch(e){} }
function fmtDT(iso){ if(!iso) return ''; var d = new Date(iso); return pad(d.getDate())+'/'+pad(d.getMonth()+1)+'/'+d.getFullYear()+' '+pad(d.getHours())+':'+pad(d.getMinutes()); }
function daysAgo(iso){ return iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null; }
function agoText(iso){
  var d = daysAgo(iso); if(d == null) return '';
  return d <= 0 ? 'hoje' : d === 1 ? 'ontem' : 'há ' + d + ' dias';
}
// Impressão digital simples (FNV-1a) de um texto
function hash(s){ var h = 0x811c9dc5; for(var i=0;i<s.length;i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h>>>0).toString(36); }

/* ---------------- Blobs e imagens ---------------- */
function dataUrlToBlob(d){
  var p = d.split(','), mime = (p[0].match(/:(.*?);/) || [])[1] || 'image/jpeg', bin = atob(p[1]), n = bin.length, u = new Uint8Array(n);
  for(var i=0; i<n; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], {type:mime});
}
function blobToDataUrl(b){
  return new Promise(function(res, rej){ var r = new FileReader(); r.onload = function(){ res(r.result); }; r.onerror = function(){ rej(r.error); }; r.readAsDataURL(b); });
}
function blobToBytes(b){
  if(b.arrayBuffer) return b.arrayBuffer().then(function(a){ return new Uint8Array(a); });
  return new Promise(function(res, rej){ var r = new FileReader(); r.onload = function(){ res(new Uint8Array(r.result)); }; r.onerror = function(){ rej(r.error); }; r.readAsArrayBuffer(b); });
}
function canvasToBlob(c, q){
  return new Promise(function(res){
    if(c.toBlob) c.toBlob(function(b){ res(b || dataUrlToBlob(c.toDataURL('image/jpeg', q))); }, 'image/jpeg', q);
    else res(dataUrlToBlob(c.toDataURL('image/jpeg', q)));
  });
}
function loadImage(src){
  return new Promise(function(res, rej){
    var isBlob = typeof src !== 'string', url = isBlob ? URL.createObjectURL(src) : src, img = new Image();
    img.onload = function(){ res({img:img, url:url, revoke:function(){ if(isBlob) URL.revokeObjectURL(url); }}); };
    img.onerror = function(){ if(isBlob) URL.revokeObjectURL(url); rej(new Error('imagem inválida')); };
    img.src = url;
  });
}
// Miniatura JPEG (lado maior = size)
function makeThumb(src, size){
  return loadImage(src).then(function(r){
    var w = r.img.naturalWidth, h = r.img.naturalHeight, k = Math.min(1, (size||360) / Math.max(w, h));
    var c = document.createElement('canvas'); c.width = Math.round(w*k); c.height = Math.round(h*k);
    c.getContext('2d').drawImage(r.img, 0, 0, c.width, c.height); r.revoke();
    return canvasToBlob(c, 0.7);
  });
}

/* ---------------- ZIP (sem compressão: JPEG já é comprimido) ---------------- */
var CRC_T = (function(){ var t = new Uint32Array(256); for(var n=0;n<256;n++){ var c = n; for(var k=0;k<8;k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u){ var c = 0xFFFFFFFF; for(var i=0;i<u.length;i++) c = CRC_T[(c ^ u[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function u16(n){ return [n & 255, (n >>> 8) & 255]; }
function u32(n){ return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; }
// files: [{name, data: Uint8Array}] -> Blob
function makeZip(files){
  var parts = [], central = [], offset = 0, enc = new TextEncoder(), now = new Date();
  var dt = ((now.getHours()<<11) | (now.getMinutes()<<5) | (now.getSeconds()>>1)), dd = (((now.getFullYear()-1980)<<9) | ((now.getMonth()+1)<<5) | now.getDate());
  files.forEach(function(f){
    var name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    var head = new Uint8Array([].concat([0x50,0x4b,0x03,0x04], u16(20), u16(0x0800), u16(0), u16(dt), u16(dd), u32(crc), u32(size), u32(size), u16(name.length), u16(0)));
    parts.push(head, name, f.data);
    central.push(new Uint8Array([].concat([0x50,0x4b,0x01,0x02], u16(20), u16(20), u16(0x0800), u16(0), u16(dt), u16(dd), u32(crc), u32(size), u32(size), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset))), name);
    offset += head.length + name.length + size;
  });
  var cdSize = central.reduce(function(s, p){ return s + p.length; }, 0);
  var end = new Uint8Array([].concat([0x50,0x4b,0x05,0x06], u16(0), u16(0), u16(files.length), u16(files.length), u32(cdSize), u32(offset), u16(0)));
  return new Blob(parts.concat(central, [end]), {type:'application/zip'});
}
// Lê um ZIP (sem compressão ou deflate). Retorna Promise<{nome: Uint8Array}>
function readZip(bytes){
  var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), dec = new TextDecoder(), eocd = -1;
  for(var i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--){ if(dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; } }
  if(eocd < 0) return Promise.reject(new Error('zip inválido'));
  var n = dv.getUint16(eocd + 10, true), p = dv.getUint32(eocd + 16, true), jobs = [], out = {};
  for(var k=0; k<n; k++){
    if(dv.getUint32(p, true) !== 0x02014b50) return Promise.reject(new Error('zip inválido'));
    var method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true),
        elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    var name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    var start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), raw = bytes.subarray(start, start + csize);
    if(method === 0) out[name] = raw;
    else if(method === 8){
      if(!window.DecompressionStream) return Promise.reject(new Error('Este aparelho não consegue abrir ZIP compactado.'));
      jobs.push((function(nm, r){ return new Response(new Blob([r]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer().then(function(a){ out[nm] = new Uint8Array(a); }); })(name, raw));
    }
    p += 46 + nlen + elen + clen;
  }
  return Promise.all(jobs).then(function(){ return out; });
}

/* ---------------- Banco de dados (IndexedDB) ---------------- */
var DB_NAME = 'vistoria-imovel', DB_VER = 2, dbp = null;
function db(){
  if(dbp) return dbp;
  dbp = new Promise(function(res, rej){
    var r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = function(){
      var d = r.result;
      if(!d.objectStoreNames.contains('inspections')) d.createObjectStore('inspections', {keyPath:'id'});
      if(!d.objectStoreNames.contains('photos')){
        var ps = d.createObjectStore('photos', {keyPath:'id'});
        ps.createIndex('insp', 'insp', {unique:false});
      }
      if(!d.objectStoreNames.contains('templates')) d.createObjectStore('templates', {keyPath:'id'});
      if(!d.objectStoreNames.contains('shots')) d.createObjectStore('shots', {keyPath:'id'});
    };
    r.onsuccess = function(){ res(r.result); };
    r.onerror = function(){ rej(r.error); };
  });
  return dbp;
}
function tx(store, mode, fn){
  return db().then(function(d){
    return new Promise(function(res, rej){
      var t = d.transaction(store, mode), s = t.objectStore(store), out;
      var r = fn(s);
      if(r) r.onsuccess = function(){ out = r.result; };
      t.oncomplete = function(){ res(out); };
      t.onerror = t.onabort = function(){ rej(t.error); };
    });
  });
}
var DB = {
  all: function(store){ return tx(store, 'readonly', function(s){ return s.getAll(); }); },
  get: function(store, id){ return tx(store, 'readonly', function(s){ return s.get(id); }); },
  put: function(store, v){ return tx(store, 'readwrite', function(s){ return s.put(v); }); },
  del: function(store, id){ return tx(store, 'readwrite', function(s){ return s.delete(id); }); },
  photosOf: function(inspId){ return tx('photos', 'readonly', function(s){ return s.index('insp').getAll(inspId); }); },
  putMany: function(store, list){ return tx(store, 'readwrite', function(s){ list.forEach(function(v){ s.put(v); }); return null; }); },
  delMany: function(store, ids){ return tx(store, 'readwrite', function(s){ ids.forEach(function(id){ s.delete(id); }); return null; }); },
  keys: function(store){ return tx(store, 'readonly', function(s){ return s.getAllKeys(); }); }
};

/* Fotos antigas eram guardadas como texto (data URL). Converte para arquivo de imagem + miniatura, uma por vez. */
function migratePhotoBlobs(){
  return DB.keys('photos').then(function(keys){
    var i = 0, shown = false;
    function next(){
      if(i >= keys.length){ if(shown) hideBoot(); return Promise.resolve(); }
      var id = keys[i++];
      return DB.get('photos', id).then(function(p){
        if(!p || p.blob || !p.data) return;
        if(!shown){ shown = true; showBoot('Atualizando o formato das fotos…'); }
        var blob = dataUrlToBlob(p.data);
        return makeThumb(blob, 360).then(function(t){
          delete p.data; p.blob = blob; p.thumb = t;
          return DB.put('photos', p);
        }).catch(function(){ p.blob = blob; delete p.data; return DB.put('photos', p); });
      }).then(next);
    }
    return next();
  });
}
function showBoot(msg){ var el = $('boot'); if(!el){ el = document.createElement('div'); el.id = 'boot'; el.className = 'boot'; document.body.appendChild(el); } el.innerHTML = '<span class="spinner"></span>' + esc(msg); }
function hideBoot(){ var el = $('boot'); if(el) el.remove(); }

/* URLs das imagens (miniatura e foto inteira) para a vistoria aberta */
var urlCache = new Map();
function photoUrl(p, full){
  var k = p.id + (full ? ':f' : ':t'), u = urlCache.get(k);
  if(u) return u;
  var b = full ? p.blob : (p.thumb || p.blob);
  if(!b) return '';
  u = URL.createObjectURL(b); urlCache.set(k, u); return u;
}
function forgetUrl(id){ [':f', ':t'].forEach(function(s){ var u = urlCache.get(id+s); if(u){ URL.revokeObjectURL(u); urlCache.delete(id+s); } }); }
function revokeAllUrls(){ urlCache.forEach(function(u){ URL.revokeObjectURL(u); }); urlCache.clear(); }

/* ---------------- Checklist padrão ---------------- */
function makeItem(label){ return { id: uid('i_'), label: label, status: null, comment: '', photos: [] }; }
function makeSection(title, labels){ return { id: uid('s_'), title: title, items: (labels||[]).map(makeItem) }; }
function defaultSections(){
  return [
    makeSection('Sala de estar', ['Piso (nivelamento, riscos, manchas)','Paredes e teto (pintura, trincas, umidade)','Rodapés','Janelas e vidros','Portas e fechaduras','Tomadas e interruptores','Pontos de iluminação']),
    makeSection('Cozinha', ['Piso e rejuntes','Paredes e revestimentos','Bancada e cuba','Torneira e sifão','Armários / gabinetes (se entregues)','Tomadas 110V / 220V','Ponto para exaustor ou coifa','Ralo e escoamento']),
    makeSection('Quarto 1', ['Piso','Paredes e teto','Janelas','Portas e fechaduras','Tomadas e interruptores','Armário embutido (se houver)']),
    makeSection('Banheiro 1', ['Piso e rejuntes','Box e vedação','Vaso sanitário','Pia, torneira e sifão','Chuveiro e registro','Ralo','Ventilação / exaustor','Espelho e acessórios']),
    makeSection('Área de serviço', ['Piso','Tanque','Ponto para máquina de lavar (água e esgoto)','Tomadas','Ventilação']),
    makeSection('Varanda / sacada', ['Piso','Guarda-corpo','Impermeabilização','Ralo']),
    makeSection('Instalações elétricas gerais', ['Quadro de disjuntores (identificação)','Interfone / campainha','Aterramento visível']),
    makeSection('Instalações hidráulicas gerais', ['Registro geral de água','Caixa d’água / pressão','Vazamentos aparentes']),
    makeSection('Esquadrias e porta de entrada', ['Porta de entrada','Fechadura e chaves','Vedação e batente']),
    makeSection('Itens de entrega', ['Manual do proprietário / memorial descritivo','Quantidade de chaves','Certidões e garantias','Vistoria de áreas comuns (se condomínio)'])
  ];
}
function newInspection(sections){
  var now = new Date().toISOString();
  return {
    id: uid('v_'), createdAt: now, updatedAt: now,
    meta: { imovel:'', bloco:'', endereco:'', comprador:'', contrato:'', chaves:'', data: todayISO(), responsavel: (localStorage.getItem('vistoria_last_name')||''), construtora:'' },
    meters: emptyMeters(),
    observacoes: '',
    signatures: { vistoriador: null, construtora: null },
    sections: sections || defaultSections()
  };
}
var METERS = [ {k:'agua', t:'Água'}, {k:'energia', t:'Energia'}, {k:'gas', t:'Gás'} ];
function emptyMeters(){ var m = {}; METERS.forEach(function(x){ m[x.k] = {reading:'', photos:[]}; }); return m; }
// Completa campos que vistorias antigas não tinham
function normalize(v){
  v.meta = Object.assign({ imovel:'', bloco:'', endereco:'', comprador:'', contrato:'', chaves:'', data:'', responsavel:'', construtora:'' }, v.meta || {});
  v.meters = Object.assign(emptyMeters(), v.meters || {});
  if(!v.signatures) v.signatures = {vistoriador:null, construtora:null};
  ['vistoriador','construtora'].forEach(function(k){ if(typeof v.signatures[k] === 'string') v.signatures[k] = {img: v.signatures[k], at: null, fp: null}; });
  return v;
}
function isRevist(v){ return (v || cur) && (v || cur).kind === 'revistoria'; }
// Impressão digital do conteúdo assinável: muda se qualquer item, foto, dado ou observação mudar
function contentFp(v){
  return hash(JSON.stringify([v.meta, v.meters, v.observacoes, v.sections.map(function(s){ return [s.title, s.items.map(function(i){ return [i.label, i.status, i.comment, i.photos]; })]; })]));
}

/* ---------------- Estatísticas ---------------- */
function statsOf(insp){
  var s = {total:0, ok:0, bad:0, na:0, pend:0};
  insp.sections.forEach(function(sec){ sec.items.forEach(function(it){
    s.total++;
    if(it.status==='aprovado') s.ok++; else if(it.status==='reprovado') s.bad++; else if(it.status==='na') s.na++; else s.pend++;
  }); });
  s.done = s.total - s.pend;
  return s;
}
function secStats(sec){
  var s = {total:sec.items.length, done:0, bad:0};
  sec.items.forEach(function(it){ if(it.status) s.done++; if(it.status==='reprovado') s.bad++; });
  return s;
}
function statusText(st){
  if(isRevist()) return st==='aprovado'?'Corrigido':st==='reprovado'?'Não corrigido':st==='na'?'Não se aplica':'Pendente';
  return st==='aprovado'?'Aprovado':st==='reprovado'?'Reprovado':st==='na'?'Não se aplica':'Pendente';
}
function okWord(n){ return isRevist() ? plural(n,'corrigido','corrigidos') : plural(n,'aprovado','aprovados'); }
function badWord(n){ return isRevist() ? n + ' não corrigido' + (n===1?'':'s') : plural(n,'reprovado','reprovados'); }

/* ---------------- Estado da sessão ---------------- */
var cur = null;              // vistoria aberta
var photoCache = new Map();  // id -> registro da foto (da vistoria aberta)
var collapsed = new Set();
var openNotes = new Set();
var editMode = false;
var saveTimer = null;

function setSaveState(mode){
  var el = $('saveState'); if(!el) return;
  el.classList.toggle('is-error', mode==='error');
  el.textContent = mode==='saving' ? 'Salvando…' : mode==='error' ? 'Erro ao salvar — exporte um backup' : 'Salvo neste aparelho';
}
var dirty = false;
function scheduleSave(){
  if(!cur) return;
  dirty = true;
  setSaveState('saving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
  refreshSigWarnings();
}
// Só grava (e muda a data de alteração) se algo mudou
function saveNow(){
  clearTimeout(saveTimer); saveTimer = null;
  if(!cur || !dirty) return Promise.resolve();
  dirty = false;
  cur.updatedAt = new Date().toISOString();
  return DB.put('inspections', cur).then(function(){ setSaveState('saved'); }, function(e){ console.error(e); dirty = true; setSaveState('error'); });
}
window.addEventListener('pagehide', function(){ if(dirty) saveNow(); });
document.addEventListener('visibilitychange', function(){ if(document.visibilityState==='hidden' && dirty) saveNow(); });

/* ---------------- Tema ---------------- */
function currentTheme(){ return document.documentElement.getAttribute('data-theme') || 'light'; }
function applyTheme(t){
  document.documentElement.setAttribute('data-theme', t);
  try{ localStorage.setItem('vistoria_theme', t); }catch(e){}
  var m = document.querySelector('meta[name="theme-color"]');
  if(m) m.setAttribute('content', t==='dark' ? '#11151B' : '#E9EDF1');
}
applyTheme(currentTheme());

/* ---------------- Folha inferior ---------------- */
var sheetOnClose = null;
function openSheet(html, onMount, onClose){
  var sh = $('sheet'), bd = $('sheetBackdrop');
  $('sheetBody').onclick = null;
  $('sheetBody').innerHTML = '<div class="sheet-content">' + html + '</div>';
  sheetOnClose = onClose || null;
  sh.hidden = false; bd.hidden = false; document.body.classList.add('sheet-open');
  sh.scrollTop = 0;
  requestAnimationFrame(function(){ requestAnimationFrame(function(){ sh.classList.add('is-open'); bd.classList.add('is-open'); }); });
  if(onMount) onMount($('sheetBody').firstChild);
}
function closeSheet(){
  var sh = $('sheet'), bd = $('sheetBackdrop');
  if(sh.hidden) return;
  sh.classList.remove('is-open'); bd.classList.remove('is-open'); document.body.classList.remove('sheet-open');
  var cb = sheetOnClose; sheetOnClose = null;
  setTimeout(function(){ if(!sh.classList.contains('is-open')){ sh.hidden = true; bd.hidden = true; $('sheetBody').innerHTML=''; } }, reduceMotion ? 0 : 320);
  if(cb) cb();
}
$('sheetBackdrop').addEventListener('click', closeSheet);
document.addEventListener('keydown', function(e){ if(e.key==='Escape'){ if(!$('editor').hidden) closeEditor(); else if(!$('viewer').hidden) closeViewer(); else closeSheet(); } });

/* ---------------- Toast com desfazer ---------------- */
var toastTimer = null;
function toast(msg, undoFn){
  var wrap = $('toastWrap');
  clearTimeout(toastTimer);
  wrap.innerHTML = '<div class="toast"><span>'+esc(msg)+'</span>'+(undoFn?'<button type="button">Desfazer</button>':'')+'</div>';
  var t = wrap.firstChild;
  requestAnimationFrame(function(){ t.classList.add('is-in'); });
  if(undoFn) t.querySelector('button').addEventListener('click', function(){ hideToast(); undoFn(); });
  toastTimer = setTimeout(hideToast, undoFn ? 6000 : 3000);
}
function hideToast(){
  var t = $('toastWrap').firstChild; if(!t) return;
  t.classList.remove('is-in');
  setTimeout(function(){ if(t.parentNode) t.parentNode.removeChild(t); }, 240);
}

/* =========================================================
   LISTA DE VISTORIAS
   ========================================================= */
function showView(name){
  $('viewHome').hidden = name !== 'home';
  $('viewList').hidden = name !== 'list';
  $('viewInsp').hidden = name !== 'insp';
  $('viewCam').hidden = name !== 'cam';
}
var TRASH_DAYS = 30;
function needsBackup(v){ return !v.backupAt || (v.updatedAt || '') > v.backupAt; }
function renderList(){
  return DB.all('inspections').then(function(all){
    var list = all.filter(function(v){ return !v.deletedAt; }), trash = all.length - list.length;
    list.sort(function(a,b){ return (b.updatedAt||'').localeCompare(a.updatedAt||''); });
    var ul = $('inspList');
    $('listEmpty').hidden = list.length > 0;
    // Lembrete de backup
    var pend = list.filter(needsBackup), oldest = null;
    list.forEach(function(v){ if(v.backupAt && (!oldest || v.backupAt < oldest)) oldest = v.backupAt; });
    var bn = $('backupNudge');
    if(pend.length){
      bn.hidden = false;
      bn.querySelector('.nudge-text').innerHTML = '<b>' + (pend.length===1 ? '1 vistoria tem alterações sem backup' : pend.length + ' vistorias têm alterações sem backup') + '.</b> As vistorias ficam só neste iPhone.';
    } else bn.hidden = true;
    $('trashLink').hidden = !trash;
    $('trashLink').querySelector('span').textContent = 'Lixeira (' + trash + ')';
    ul.innerHTML = list.map(function(v){
      var s = statsOf(v);
      var sub = [fmtDateBR(v.meta.data), v.meta.endereco].filter(Boolean).join(' · ');
      var bk = v.backupAt ? 'Backup ' + agoText(v.backupAt) + (needsBackup(v) ? ', com alterações depois' : '') : 'Sem backup';
      var rv = v.kind === 'revistoria';
      return '<li class="insp-row" data-id="'+esc(v.id)+'">'+
        '<button type="button" class="insp-open" data-act="open">'+
          '<span class="insp-name">'+(rv ? '<span class="tag">Re-vistoria</span>' : '')+esc(v.meta.imovel || 'Vistoria sem nome')+'</span>'+
          '<span class="insp-sub">'+esc(sub)+'</span>'+
          '<span class="insp-meter"><span class="progress-bar"><span class="seg seg-ok" style="width:'+(s.ok/(s.total||1)*100)+'%"></span><span class="seg seg-bad" style="width:'+(s.bad/(s.total||1)*100)+'%"></span><span class="seg seg-na" style="width:'+(s.na/(s.total||1)*100)+'%"></span></span>'+
          '<span>'+s.done+'/'+s.total+(s.bad?', '+(rv ? s.bad+' não corrigido'+(s.bad>1?'s':'') : plural(s.bad,'reprovado','reprovados')):'')+'</span></span>'+
          '<span class="insp-bk'+(needsBackup(v)?' is-warn':'')+'">'+esc(bk)+'</span>'+
        '</button>'+
        '<button type="button" class="insp-del" data-act="del" aria-label="Mover vistoria para a lixeira">'+icon('trash')+'</button>'+
      '</li>';
    }).join('');
  });
}
$('inspList').addEventListener('click', function(e){
  var b = e.target.closest('[data-act]'); if(!b) return;
  var id = b.closest('.insp-row').getAttribute('data-id');
  if(b.getAttribute('data-act')==='open') location.hash = '#/v/' + id;
  else deleteInspection(id);
});
$('btnNudgeBackup').addEventListener('click', function(){
  DB.all('inspections').then(function(all){ exportBackup(all.filter(function(v){ return !v.deletedAt; })); });
});
$('trashLink').addEventListener('click', openTrash);
// Excluir = mover para a lixeira (fica 30 dias), com confirmação
function deleteInspection(id){
  DB.get('inspections', id).then(function(insp){
    if(!insp) return;
    var name = insp.meta.imovel || 'Vistoria sem nome', s = statsOf(insp);
    openSheet(
      '<h3>Mover para a lixeira?</h3>'+
      '<p class="sheet-sub"><b>'+esc(name)+'</b> ('+s.done+'/'+s.total+' itens). Ela fica '+TRASH_DAYS+' dias na lixeira e pode ser restaurada nesse período.</p>'+
      '<div class="sheet-actions"><button type="button" class="btn btn-quiet" data-x="no">Cancelar</button><button type="button" class="btn btn-danger" data-x="yes">Mover para a lixeira</button></div>',
      function(body){
        body.addEventListener('click', function(e){
          var x = e.target.closest('[data-x]'); if(!x) return;
          closeSheet();
          if(x.getAttribute('data-x') !== 'yes') return;
          insp.deletedAt = new Date().toISOString();
          DB.put('inspections', insp).then(function(){
            renderList();
            toast('“' + name + '” foi para a lixeira', function(){ delete insp.deletedAt; DB.put('inspections', insp).then(renderList); });
          });
        });
      });
  });
}
function purgeTrash(){
  return DB.all('inspections').then(function(all){
    var old = all.filter(function(v){ return v.deletedAt && daysAgo(v.deletedAt) >= TRASH_DAYS; });
    return Promise.all(old.map(function(v){ return destroyInspection(v.id); }));
  });
}
function destroyInspection(id){
  return DB.photosOf(id).then(function(ph){ return Promise.all([DB.del('inspections', id), DB.delMany('photos', ph.map(function(p){ return p.id; }))]); });
}
function openTrash(){
  DB.all('inspections').then(function(all){
    var list = all.filter(function(v){ return v.deletedAt; }).sort(function(a,b){ return b.deletedAt.localeCompare(a.deletedAt); });
    if(!list.length){ closeSheet(); renderList(); return; }
    openSheet(
      '<h3>Lixeira</h3><p class="sheet-sub">Vistorias excluídas ficam aqui por '+TRASH_DAYS+' dias e depois são apagadas.</p>'+
      '<div>'+list.map(function(v){
        var left = Math.max(0, TRASH_DAYS - daysAgo(v.deletedAt));
        return '<div class="tpl-row" data-id="'+esc(v.id)+'"><div class="tpl-name"><b>'+esc(v.meta.imovel || 'Vistoria sem nome')+'</b><small>Excluída '+agoText(v.deletedAt)+' · apagada em '+plural(left,'dia','dias')+'</small></div>'+
          '<button type="button" class="btn btn-quiet btn-sm" data-a="restore">Restaurar</button>'+
          '<button type="button" class="icon-btn" data-a="destroy" aria-label="Apagar definitivamente" style="color:var(--bad)">'+icon('trash')+'</button></div>';
      }).join('')+'</div>'+
      '<div class="sheet-actions"><button type="button" class="btn btn-quiet" data-a="close">Fechar</button></div>',
      function(body){
        body.addEventListener('click', function(e){
          var b = e.target.closest('[data-a]'); if(!b) return;
          var a = b.getAttribute('data-a'), row = b.closest('.tpl-row'), id = row && row.getAttribute('data-id');
          var v = list.filter(function(x){ return x.id === id; })[0];
          if(a === 'close'){ closeSheet(); return; }
          if(a === 'restore' && v){ delete v.deletedAt; DB.put('inspections', v).then(function(){ toast('“'+(v.meta.imovel||'Vistoria sem nome')+'” restaurada'); renderList(); openTrash(); }); }
          if(a === 'destroy' && v){
            openSheet('<h3>Apagar definitivamente?</h3><p class="sheet-sub"><b>'+esc(v.meta.imovel || 'Vistoria sem nome')+'</b> e todas as fotos dela serão apagadas deste aparelho. Isso não pode ser desfeito.</p>'+
              '<div class="sheet-actions"><button type="button" class="btn btn-quiet" data-y="no">Cancelar</button><button type="button" class="btn btn-danger" data-y="yes">Apagar</button></div>',
              function(bd){ bd.addEventListener('click', function(ev){
                var y = ev.target.closest('[data-y]'); if(!y) return;
                if(y.getAttribute('data-y') === 'yes') destroyInspection(v.id).then(function(){ renderList(); openTrash(); });
                else openTrash();
              }); });
          }
        });
      });
  });
}
function createInspection(sections){
  var v = newInspection(sections);
  DB.put('inspections', v).then(function(){ location.hash = '#/v/' + v.id; });
}
function countItems(secs){ var n = 0; secs.forEach(function(x){ n += x.items.length; }); return n; }
function tplInfo(t){ return plural(t.sections.length,'ambiente','ambientes') + ', ' + plural(countItems(t.sections),'item','itens'); }
function sectionsFromTemplate(t){ return t.sections.map(function(x){ return makeSection(x.title, x.items); }); }
$('btnNewInsp').addEventListener('click', function(){
  DB.all('templates').then(function(list){
    if(!list.length){ createInspection(); return; }
    list.sort(function(a,b){ return a.name.localeCompare(b.name, 'pt-BR'); });
    var def = defaultSections();
    openSheet(
      '<h3>Novo checklist</h3><p class="sheet-sub">Comece pelo padrão ou por um dos seus modelos.</p>'+
      '<div class="menu">'+
        '<button class="menu-item" data-t="__default" type="button">'+icon('house')+'<span>Checklist padrão<small>'+plural(def.length,'ambiente','ambientes')+', '+plural(countItems(def),'item','itens')+'</small></span></button>'+
        list.map(function(t){ return '<button class="menu-item" data-t="'+esc(t.id)+'" type="button">'+icon('tpl')+'<span>'+esc(t.name)+'<small>'+tplInfo(t)+'</small></span></button>'; }).join('')+
      '</div>',
      function(body){
        body.addEventListener('click', function(e){
          var b = e.target.closest('[data-t]'); if(!b) return;
          var id = b.getAttribute('data-t'), t = list.filter(function(x){ return x.id===id; })[0];
          closeSheet(); createInspection(t ? sectionsFromTemplate(t) : undefined);
        });
      });
  });
});
$('btnListMenu').addEventListener('click', function(){
  var dark = currentTheme()==='dark';
  DB.all('templates').then(function(tpls){
    openSheet(
      '<div class="menu">'+
        '<button class="menu-item" data-m="tpl" type="button">'+icon('tpl')+'<span>Modelos de checklist<small>'+(tpls.length ? plural(tpls.length,'modelo salvo','modelos salvos') : 'Nenhum modelo salvo')+'</small></span></button>'+
        '<button class="menu-item" data-m="backupall" type="button">'+icon('download')+'<span>Backup de todas as vistorias<small>Um arquivo .zip com respostas, fotos e assinaturas</small></span></button>'+
        '<button class="menu-item" data-m="import" type="button">'+icon('upload')+'<span>Importar backup<small>Arquivo .zip (ou .json antigo) exportado por este app</small></span></button>'+
        '<button class="menu-item" data-m="trash" type="button">'+icon('trash')+'<span>Lixeira<small>Vistorias excluídas nos últimos '+TRASH_DAYS+' dias</small></span></button>'+
        '<button class="menu-item" data-m="theme" type="button">'+icon(dark?'sun':'moon')+'<span>'+(dark?'Usar tema claro':'Usar tema escuro')+'</span></button>'+
      '</div>',
      function(body){
        body.addEventListener('click', function(e){
          var b = e.target.closest('[data-m]'); if(!b) return;
          var m = b.getAttribute('data-m');
          if(m==='import'){ closeSheet(); $('importInput').click(); }
          if(m==='theme'){ applyTheme(dark?'light':'dark'); closeSheet(); }
          if(m==='tpl') openTemplateManager();
          if(m==='trash') openTrash();
          if(m==='backupall') DB.all('inspections').then(function(all){
            var l = all.filter(function(v){ return !v.deletedAt; });
            if(!l.length){ closeSheet(); toast('Nenhuma vistoria para salvar'); return; }
            exportBackup(l);
          });
        });
      });
  });
});

/* ---------- Modelos de checklist ---------- */
function openTemplateManager(){
  DB.all('templates').then(function(list){
    list.sort(function(a,b){ return a.name.localeCompare(b.name, 'pt-BR'); });
    var h = '<h3>Modelos de checklist</h3>';
    if(!list.length) h += '<p class="sheet-sub">Nenhum modelo salvo. Abra uma vistoria, ajuste o checklist e use <b>Salvar checklist como modelo</b> no menu.</p>';
    else h += '<div>'+list.map(function(t){
      return '<div class="tpl-row" data-id="'+esc(t.id)+'"><div class="tpl-name"><b>'+esc(t.name)+'</b><small>'+tplInfo(t)+'</small></div>'+
        '<button type="button" class="icon-btn" data-a="rename" aria-label="Renomear modelo">'+icon('pencil')+'</button>'+
        '<button type="button" class="icon-btn" data-a="del" aria-label="Excluir modelo" style="color:var(--bad)">'+icon('trash')+'</button></div>';
    }).join('')+'</div>';
    h += '<div class="sheet-actions"><button type="button" class="btn btn-quiet" data-a="close">Fechar</button></div>';
    openSheet(h, function(body){
      body.addEventListener('click', function(e){
        var b = e.target.closest('[data-a]'); if(!b) return;
        var a = b.getAttribute('data-a'), row = b.closest('.tpl-row'), id = row && row.getAttribute('data-id');
        var t = list.filter(function(x){ return x.id===id; })[0];
        if(a==='close') closeSheet();
        if(a==='del' && t) DB.del('templates', id).then(function(){
          openTemplateManager();
          toast('Modelo “'+t.name+'” excluído', function(){ DB.put('templates', t).then(function(){ if(!$('sheet').hidden) openTemplateManager(); }); });
        });
        if(a==='rename' && t) askTemplateName('Renomear modelo', t.name, function(name){
          t.name = name; DB.put('templates', t).then(openTemplateManager);
        }, openTemplateManager);
      });
    });
  });
}
function askTemplateName(title, value, onOk, onCancel){
  openSheet(
    '<h3>'+esc(title)+'</h3>'+
    '<div class="field"><label for="tplName">Nome do modelo</label><input type="text" id="tplName" placeholder="Ex.: Apto 2 quartos" enterkeyhint="done" autocomplete="off" value="'+esc(value||'')+'"></div>'+
    '<div class="sheet-actions"><button type="button" class="btn btn-quiet" data-x="cancel">Cancelar</button><button type="button" class="btn btn-primary" data-x="ok">Salvar</button></div>',
    function(body){
      var inp = body.querySelector('#tplName');
      setTimeout(function(){ inp.focus(); inp.select(); }, 80);
      function commit(){ var v = inp.value.trim(); if(!v){ inp.focus(); return; } onOk(v); }
      inp.addEventListener('keydown', function(e){ if(e.key==='Enter'){ e.preventDefault(); commit(); } });
      body.addEventListener('click', function(e){
        var b = e.target.closest('[data-x]'); if(!b) return;
        if(b.getAttribute('data-x')==='ok') commit(); else { if(onCancel) onCancel(); else closeSheet(); }
      });
    });
}
function saveAsTemplate(){
  askTemplateName('Salvar checklist como modelo', '', function(name){
    var secs = cur.sections.map(function(x){
      return { title: x.title, items: x.items.map(function(i){ return i.label; }).filter(function(l){ return l && l.trim(); }) };
    });
    DB.all('templates').then(function(list){
      var same = list.filter(function(t){ return t.name.toLowerCase()===name.toLowerCase(); })[0];
      var t = { id: same ? same.id : uid('t_'), name: name, sections: secs, createdAt: same ? same.createdAt : new Date().toISOString() };
      return DB.put('templates', t).then(function(){ closeSheet(); toast(same ? 'Modelo “'+name+'” atualizado' : 'Modelo “'+name+'” salvo'); });
    });
  });
}

/* =========================================================
   VISTORIA ABERTA
   ========================================================= */
function openInspection(id){
  return Promise.all([DB.get('inspections', id), DB.photosOf(id)]).then(function(r){
    if(!r[0] || r[0].deletedAt){ location.hash = '#/vistorias'; return; }
    revokeAllUrls();
    cur = normalize(r[0]); dirty = false;
    photoCache = new Map(); r[1].forEach(function(p){ photoCache.set(p.id, p); });
    editMode = false; openNotes = new Set(); openDetails = new Set(); filter = 'all';
    collapsed = new Set();
    cur.sections.forEach(function(sec){ var s = secStats(sec); if(s.total && s.done===s.total) collapsed.add(sec.id); });
    bindMeta();
    renderInsp();
    setSaveState('saved');
    showView('insp');
    window.scrollTo(0,0);
  });
}
var META_MAP = {metaImovel:'imovel', metaBloco:'bloco', metaEndereco:'endereco', metaComprador:'comprador', metaContrato:'contrato', metaChaves:'chaves', metaData:'data', metaResponsavel:'responsavel', metaConstrutora:'construtora'};
function bindMeta(){
  Object.keys(META_MAP).forEach(function(id){ $(id).value = cur.meta[META_MAP[id]] || ''; });
  $('observacoes').value = cur.observacoes || '';
}
(function(){
  Object.keys(META_MAP).forEach(function(id){
    $(id).addEventListener('input', function(){
      if(!cur) return;
      cur.meta[META_MAP[id]] = this.value;
      if(id==='metaImovel') $('inspTitle').textContent = this.value || 'Vistoria sem nome';
      if(id==='metaResponsavel') try{ localStorage.setItem('vistoria_last_name', this.value); }catch(e){}
      if(id==='metaResponsavel' || id==='metaConstrutora') renderSignatures();
      scheduleSave();
    });
  });
  $('observacoes').addEventListener('input', function(){ if(!cur) return; cur.observacoes = this.value; scheduleSave(); });
})();

/* ---------- Medidores (água, energia, gás): leitura + foto ---------- */
function renderMeters(){
  $('meters').innerHTML = METERS.map(function(m){
    var d = cur.meters[m.k], photos = d.photos.filter(function(p){ return photoCache.has(p); });
    var busyN = processing.get('m:' + m.k) || 0;
    return '<div class="meter" data-mk="'+m.k+'">'+
      '<label class="meter-name" for="meter-'+m.k+'">'+m.t+'</label>'+
      '<input type="text" inputmode="decimal" id="meter-'+m.k+'" data-f="reading" placeholder="Leitura" value="'+esc(d.reading)+'" autocomplete="off" enterkeyhint="done">'+
      '<button type="button" class="icon-btn meter-cam'+(photos.length?' has-content':'')+'" data-act="mphoto" aria-label="Foto do medidor de '+m.t.toLowerCase()+'">'+icon('camera')+'</button>'+
      ((photos.length || busyN) ? '<div class="photos meter-photos">'+photos.map(function(pid, n){
        return '<button type="button" class="thumb" data-act="mview" data-p="'+pid+'" aria-label="Ver foto '+(n+1)+' do medidor"><img src="'+photoUrl(photoCache.get(pid))+'" alt=""></button>';
      }).join('') + busyThumbs(busyN) + '</div>' : '')+
    '</div>';
  }).join('');
}
$('meters').addEventListener('input', function(e){
  var t = e.target; if(t.getAttribute('data-f') !== 'reading' || !cur) return;
  cur.meters[t.closest('.meter').getAttribute('data-mk')].reading = t.value; scheduleSave();
});
$('meters').addEventListener('keydown', function(e){ if(e.key === 'Enter') e.target.blur(); });
$('meters').addEventListener('click', function(e){
  var b = e.target.closest('[data-act]'); if(!b) return;
  var k = b.closest('.meter').getAttribute('data-mk');
  if(b.getAttribute('data-act') === 'mphoto') startPhoto({kind:'meter', key:k});
  else openViewer({kind:'meter', key:k}, b.getAttribute('data-p'));
});
function busyThumbs(n){ var h = ''; for(var i=0;i<n;i++) h += '<span class="thumb is-busy" aria-label="Processando foto"><span class="spinner"></span></span>'; return h; }

function renderInsp(){
  $('inspTitle').textContent = cur.meta.imovel || 'Vistoria sem nome';
  $('editBanner').hidden = !editMode;
  $('btnAddSection').hidden = !editMode;
  $('filterBar').hidden = editMode;
  $('revBanner').hidden = !isRevist();
  if(isRevist()) $('revBanner').querySelector('span').textContent = 'Re-vistoria das pendências de ' + (cur.parentDate ? fmtDateBR(cur.parentDate) : 'uma vistoria anterior');
  renderMeters();
  renderSections();
  renderSignatures();
  updateProgress();
}
function updateProgress(){
  var s = statsOf(cur), t = s.total || 1;
  $('barOk').style.width = (s.ok/t*100)+'%';
  $('barBad').style.width = (s.bad/t*100)+'%';
  $('barNa').style.width = (s.na/t*100)+'%';
  var txt = '<b>'+s.done+' de '+s.total+'</b> vistoriados';
  if(s.bad) txt += ', ' + badWord(s.bad);
  if(s.na) txt += ', ' + s.na + ' não se aplica' + (s.na>1?'m':'');
  $('progressText').innerHTML = txt;
  $('fcPend').textContent = s.pend;
  $('fcBad').textContent = s.bad;
  $('fBadLabel').textContent = isRevist() ? 'Não corrigidos' : 'Reprovados';
}

/* ---------- Filtro: todos / pendentes / reprovados ---------- */
var filter = 'all';
$('filterBar').addEventListener('click', function(e){
  var b = e.target.closest('[data-flt]'); if(!b) return;
  setFilter(b.getAttribute('data-flt'));
});
function setFilter(f){
  filter = f;
  document.querySelectorAll('#filterBar [data-flt]').forEach(function(b){ var on = b.getAttribute('data-flt') === f; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
  renderSections();
  var first = document.querySelector('#sections .sec');
  if(first && f !== 'all'){ var top = first.getBoundingClientRect().top - headerBottom() - 12; if(top < 0) window.scrollBy(0, top); }
}
function matchesFilter(it){
  if(filter === 'pend') return !it.status;
  if(filter === 'bad') return it.status === 'reprovado';
  return true;
}

/* ---------- Render dos ambientes e itens ---------- */
var compact = lsGet('vistoria_compact') !== '0';
var openDetails = new Set();          // itens com detalhes abertos (modo compacto)
var processing = new Map();           // fotos sendo processadas: chave do alvo -> quantidade
function findSec(id){ for(var i=0;i<cur.sections.length;i++) if(cur.sections[i].id===id) return {sec:cur.sections[i], si:i}; return null; }
function findItem(sid, iid){
  var f = findSec(sid); if(!f) return null;
  for(var i=0;i<f.sec.items.length;i++) if(f.sec.items[i].id===iid) return {sec:f.sec, si:f.si, item:f.sec.items[i], ii:i};
  return null;
}
function dotClass(sec){
  var s = secStats(sec);
  if(s.bad) return 'has-bad';
  if(s.total && s.done===s.total) return 'is-done';
  if(s.done) return 'is-partial';
  return '';
}
function secHeadHTML(sec, si){
  var s = secStats(sec), isCol = collapsed.has(sec.id) && !editMode && filter === 'all';
  if(editMode){
    var last = si === cur.sections.length - 1;
    return '<div class="sec-head is-edit">'+
      '<span class="sec-num">'+(si+1)+'</span>'+
      '<input class="sec-title-input" data-f="sectitle" value="'+esc(sec.title)+'" aria-label="Nome do ambiente" enterkeyhint="done">'+
      '<span class="sec-break"></span>'+
      '<button type="button" class="icon-btn mv-btn" data-act="secup" aria-label="Mover ambiente para cima"'+(si===0?' disabled':'')+'>'+icon('up')+'</button>'+
      '<button type="button" class="icon-btn mv-btn" data-act="secdown" aria-label="Mover ambiente para baixo"'+(last?' disabled':'')+'>'+icon('chevron')+'</button>'+
      '<button type="button" class="icon-btn" data-act="dupsec" aria-label="Duplicar ambiente">'+icon('copy')+'</button>'+
      '<button type="button" class="icon-btn" data-act="delsec" aria-label="Excluir ambiente" style="color:var(--bad)">'+icon('trash')+'</button>'+
    '</div>';
  }
  return '<div class="sec-head">'+
    '<button type="button" class="sec-toggle" data-act="toggle" aria-expanded="'+(!isCol)+'">'+
      '<span class="sec-dot '+dotClass(sec)+'"></span>'+
      '<span class="sec-title">'+(si+1)+'. '+esc(sec.title || 'Ambiente sem nome')+'</span>'+
      '<span class="sec-count">'+s.done+'/'+s.total+'</span>'+
      '<span class="sec-chev">'+icon('chevron')+'</span>'+
    '</button>'+
  '</div>';
}
function stampLabels(){
  return isRevist() ? {ok:'Corrigido', bad:'Não corrigido'} : {ok:'Aprovado', bad:'Reprovado'};
}
function photosHTML(ids, key, act){
  var photos = (ids||[]).filter(function(p){ return photoCache.has(p); }), busyN = processing.get(key) || 0;
  if(!photos.length && !busyN) return '';
  return '<div class="photos">'+photos.map(function(pid, n){
    var p = photoCache.get(pid);
    return '<button type="button" class="thumb'+(p.orig?' is-marked':'')+'" data-act="'+(act||'viewphoto')+'" data-p="'+pid+'" aria-label="Ver foto '+(n+1)+'"><img src="'+photoUrl(p)+'" alt=""></button>';
  }).join('') + busyThumbs(busyN) + '</div>';
}
function prevHTML(it){
  if(!it.prev) return '';
  return '<div class="prev"><span class="prev-tag">Antes'+(cur.parentDate ? ' · '+fmtDateBR(cur.parentDate) : '')+'</span>'+
    '<span class="prev-text">'+(it.prev.comment ? esc(it.prev.comment) : '<i>Sem descrição</i>')+'</span>'+
    photosHTML(it.prev.photos, 'prev', 'viewprev')+'</div>';
}
function itemHTML(sec, si, it, ii){
  var code = (si+1)+'.'+(ii+1), st = it.status || 'pendente', L = stampLabels();
  var photos = (it.photos||[]).filter(function(p){ return photoCache.has(p); });
  var key = 'i:' + it.id, busyN = processing.get(key) || 0;
  var noteOpen = it.status==='reprovado' || !!it.comment || openNotes.has(it.id);
  var h = '<div class="item st-'+st+(compact && !editMode ? ' is-compact' : '')+'" id="it-'+it.id+'" data-i="'+it.id+'">';
  if(editMode){
    h += '<div class="item-top"><button type="button" class="drag" data-act="drag" aria-label="Arrastar para reordenar o item '+code+'">'+icon('grip')+'</button><span class="item-num">'+code+'</span>'+
         '<textarea class="item-label-input" rows="1" data-f="label" aria-label="Descrição do item '+code+'" enterkeyhint="done">'+esc(it.label)+'</textarea>'+
         '<button type="button" class="item-del" data-act="delitem" aria-label="Excluir item '+code+'">'+icon('trash')+'</button></div></div>';
    return h;
  }
  var stamps = function(cls){
    return '<div class="'+cls+'" role="group" aria-label="Status do item '+code+'">'+
      '<button type="button" class="stamp stamp-ok'+(it.status==='aprovado'?' is-on':'')+'" data-act="st" data-v="aprovado" aria-pressed="'+(it.status==='aprovado')+'" aria-label="'+L.ok+'">'+icon('check')+'<span>'+L.ok+'</span></button>'+
      '<button type="button" class="stamp stamp-bad'+(it.status==='reprovado'?' is-on':'')+'" data-act="st" data-v="reprovado" aria-pressed="'+(it.status==='reprovado')+'" aria-label="'+L.bad+'">'+icon('x')+'<span>'+L.bad+'</span></button>'+
      '<button type="button" class="stamp stamp-na'+(it.status==='na'?' is-on':'')+'" data-act="st" data-v="na" aria-pressed="'+(it.status==='na')+'" aria-label="Não se aplica">N/A</button>'+
    '</div>';
  };
  var tools = '<div class="item-tools">'+
      '<button type="button" class="chip'+(it.comment?' has-content':'')+'" data-act="note">'+icon('note')+'Anotação</button>'+
      '<button type="button" class="chip'+(photos.length?' has-content':'')+'" data-act="photo">'+icon('camera')+'Foto'+(photos.length?' ('+photos.length+')':'')+'</button>'+
    '</div>';
  var note = noteOpen ? '<textarea class="item-note" data-f="note" rows="2" placeholder="'+(it.status==='reprovado'?(isRevist()?'O que ainda falta corrigir…':'Descreva o problema encontrado…'):'Anotação sobre este item…')+'">'+esc(it.comment)+'</textarea>' : '';
  var label = it.label ? esc(it.label) : '<i style="color:var(--ink-3)">Item sem descrição</i>';
  if(compact){
    var open = it.status === 'reprovado' || openDetails.has(it.id) || busyN > 0;
    var badges = (it.comment ? '<span class="badge-ic" aria-label="Tem anotação">'+icon('note')+'</span>' : '') +
                 (photos.length ? '<span class="badge-ic" aria-label="'+plural(photos.length,'foto','fotos')+'">'+icon('camera')+photos.length+'</span>' : '');
    h += '<div class="item-row">'+
      '<button type="button" class="item-main" data-act="details" aria-expanded="'+open+'">'+
        '<span class="item-num">'+code+'</span><span class="item-label">'+label+'</span>'+(badges && !open ? '<span class="item-badges">'+badges+'</span>' : '')+
      '</button>'+ stamps('stamps-mini') +
    '</div>';
    if(it.prev) h += prevHTML(it);
    if(open) h += '<div class="item-details">'+tools+note+photosHTML(it.photos, key)+'</div>';
  } else {
    h += '<div class="item-top"><span class="item-num">'+code+'</span><div class="item-label">'+label+'</div></div>';
    if(it.prev) h += prevHTML(it);
    h += stamps('stamps') + tools + note + photosHTML(it.photos, key);
  }
  h += '</div>';
  return h;
}
function secHTML(sec, si){
  var filtering = filter !== 'all' && !editMode;
  var items = sec.items.map(function(it, ii){ return {it:it, ii:ii}; }).filter(function(x){ return !filtering || matchesFilter(x.it); });
  if(filtering && !items.length) return '';
  var isCol = collapsed.has(sec.id) && !editMode && !filtering;
  var pend = sec.items.filter(function(it){ return !it.status; }).length;
  var bulk = (!editMode && pend > 0 && pend < sec.items.length)
    ? '<button type="button" class="item-add bulk" data-act="bulkok">'+icon('check')+(isRevist() ? 'Marcar os '+pend+' restantes como corrigidos' : (pend === 1 ? 'Aprovar o item restante' : 'Aprovar os '+pend+' restantes'))+'</button>' : '';
  return '<section class="sec'+(isCol?' is-collapsed':'')+'" id="sec-'+sec.id+'" data-s="'+sec.id+'">'+
    secHeadHTML(sec, si)+
    '<div class="sec-body">'+
      items.map(function(x){ return itemHTML(sec, si, x.it, x.ii); }).join('')+
      bulk+
      (filtering ? '' : '<button type="button" class="item-add" data-act="additem">'+icon('plus')+'Adicionar item</button>')+
    '</div>'+
  '</section>';
}
function renderSections(){
  var html = cur.sections.map(secHTML).join('');
  if(!html && filter !== 'all') html = '<div class="empty filter-empty"><p>'+(filter === 'pend' ? 'Nenhum item pendente.' : (isRevist() ? 'Nenhum item não corrigido.' : 'Nenhum item reprovado.'))+'</p><button type="button" class="link-btn" data-act="clearfilter">Mostrar todos</button></div>';
  $('sections').innerHTML = html;
  if(editMode) document.querySelectorAll('.item-label-input').forEach(autosize);
}
function refreshItem(sid, iid, opts){
  var f = findItem(sid, iid); var node = $('it-'+iid);
  if(!f || !node) return;
  var tmp = document.createElement('div');
  tmp.innerHTML = itemHTML(f.sec, f.si, f.item, f.ii);
  var nn = tmp.firstChild;
  node.replaceWith(nn);
  if(opts && opts.stamp){
    var b = nn.querySelector('.stamp.is-on'); if(b) b.classList.add('just-on');
  }
  refreshSecHead(sid);
  return nn;
}
function refreshSecHead(sid){
  var f = findSec(sid), el = $('sec-'+sid); if(!f || !el) return;
  var head = el.querySelector('.sec-head');
  var tmp = document.createElement('div'); tmp.innerHTML = secHeadHTML(f.sec, f.si);
  head.replaceWith(tmp.firstChild);
  // botão "aprovar restantes" acompanha o número de pendentes
  var pend = f.sec.items.filter(function(it){ return !it.status; }).length, bulk = el.querySelector('.bulk');
  if(bulk && (pend === 0 || pend === f.sec.items.length)) bulk.remove();
  else if(bulk) bulk.lastChild.textContent = isRevist() ? 'Marcar os '+pend+' restantes como corrigidos' : (pend === 1 ? 'Aprovar o item restante' : 'Aprovar os '+pend+' restantes');
  else if(pend > 0 && pend < f.sec.items.length && !editMode){
    var t2 = document.createElement('div'); t2.innerHTML = '<button type="button" class="item-add bulk" data-act="bulkok">'+icon('check')+'<span></span></button>';
    var nb = t2.firstChild; nb.lastChild.textContent = isRevist() ? 'Marcar os '+pend+' restantes como corrigidos' : (pend === 1 ? 'Aprovar o item restante' : 'Aprovar os '+pend+' restantes');
    var add = el.querySelector('[data-act="additem"]'), body = el.querySelector('.sec-body');
    if(add) body.insertBefore(nb, add); else body.appendChild(nb);
  }
}
function refreshSection(sid){
  var f = findSec(sid), el = $('sec-'+sid); if(!f || !el) return;
  var tmp = document.createElement('div'); tmp.innerHTML = secHTML(f.sec, f.si);
  if(tmp.firstChild) el.replaceWith(tmp.firstChild); else el.remove();
  if(editMode) document.querySelectorAll('#sec-'+sid+' .item-label-input').forEach(autosize);
}
function autosize(ta){ ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px'; }

/* ---------- Ações nos itens ---------- */
function setCollapsed(sid, col){
  if(col) collapsed.add(sid); else collapsed.delete(sid);
  var el = $('sec-'+sid); if(!el) return;
  el.classList.toggle('is-collapsed', col);
  var t = el.querySelector('.sec-toggle'); if(t) t.setAttribute('aria-expanded', String(!col));
}
function setStatus(sid, iid, v){
  var f = findItem(sid, iid); if(!f) return;
  var before = secStats(f.sec);
  f.item.status = f.item.status === v ? null : v;
  haptic();
  refreshItem(sid, iid, {stamp:true});
  if(f.item.status==='reprovado' && !f.item.comment){
    var ta = document.querySelector('#it-'+iid+' .item-note');
    // não abre o teclado sozinho: só deixa o campo visível
    if(ta) ta.scrollIntoView({block:'nearest', behavior: reduceMotion?'auto':'smooth'});
  }
  updateProgress();
  scheduleSave();
  var after = secStats(f.sec);
  // Ambiente acabou de ficar completo: recolhe e mostra o cabeçalho
  if(before.done < before.total && after.done === after.total && filter === 'all'){
    setTimeout(function(){
      setCollapsed(sid, true);
      var el = $('sec-'+sid);
      if(el && el.getBoundingClientRect().top < headerBottom()) el.scrollIntoView({block:'start'});
      toast('“'+f.sec.title+'” concluído');
    }, 550);
  }
}
function headerBottom(){ var h = document.querySelector('#viewInsp .topbar'); return h ? h.getBoundingClientRect().bottom : 0; }

$('sections').addEventListener('click', function(e){
  var b = e.target.closest('[data-act]'); if(!b) return;
  var act = b.getAttribute('data-act');
  var secEl = b.closest('.sec'), sid = secEl && secEl.getAttribute('data-s');
  var itEl = b.closest('.item'), iid = itEl && itEl.getAttribute('data-i');
  if(act==='toggle') setCollapsed(sid, !collapsed.has(sid));
  else if(act==='st') setStatus(sid, iid, b.getAttribute('data-v'));
  else if(act==='note'){
    var f = findItem(sid, iid); if(!f) return;
    openNotes.add(iid);
    var node = $('it-'+iid).querySelector('.item-note') ? $('it-'+iid) : refreshItem(sid, iid);
    var ta = node.querySelector('.item-note'); if(ta) ta.focus();
  }
  else if(act==='photo') startPhoto({kind:'item', sid:sid, iid:iid});
  else if(act==='viewphoto') openViewer({kind:'item', sid:sid, iid:iid}, b.getAttribute('data-p'));
  else if(act==='viewprev') openViewer({kind:'prev', sid:sid, iid:iid}, b.getAttribute('data-p'));
  else if(act==='details'){
    if(openDetails.has(iid)) openDetails.delete(iid); else openDetails.add(iid);
    refreshItem(sid, iid);
  }
  else if(act==='bulkok') bulkApprove(sid);
  else if(act==='clearfilter') setFilter('all');
  else if(act==='additem') addItem(sid);
  else if(act==='delitem') deleteItem(sid, iid);
  else if(act==='delsec') deleteSection(sid);
  else if(act==='dupsec') duplicateSection(sid);
  else if(act==='secup' || act==='secdown') moveSection(sid, act==='secup' ? -1 : 1);
});
// Marca como aprovado (ou corrigido) todos os itens ainda pendentes do ambiente
function bulkApprove(sid){
  var f = findSec(sid); if(!f) return;
  var changed = f.sec.items.filter(function(it){ return !it.status; });
  if(!changed.length) return;
  changed.forEach(function(it){ it.status = 'aprovado'; });
  haptic(); scheduleSave(); updateProgress();
  if(filter === 'all') collapsed.add(sid);
  refreshSection(sid);
  var el = $('sec-'+sid); if(el && el.getBoundingClientRect().top < headerBottom()) el.scrollIntoView({block:'start'});
  toast((isRevist() ? plural(changed.length,'item marcado como corrigido','itens marcados como corrigidos') : plural(changed.length,'item aprovado','itens aprovados')) + ' em “' + f.sec.title + '”', function(){
    changed.forEach(function(it){ it.status = null; });
    collapsed.delete(sid); refreshSection(sid); updateProgress(); scheduleSave();
  });
}
function moveSection(sid, dir){
  var f = findSec(sid); if(!f) return;
  var j = f.si + dir; if(j < 0 || j >= cur.sections.length) return;
  cur.sections.splice(f.si, 1); cur.sections.splice(j, 0, f.sec);
  renderSections(); scheduleSave();
  var el = $('sec-'+sid); if(el){ el.scrollIntoView({block:'center'}); var btn = el.querySelector(dir < 0 ? '[data-act="secup"]' : '[data-act="secdown"]'); if(btn && !btn.disabled) btn.focus(); }
}

/* ---------- Arrastar itens (modo de edição) ---------- */
(function(){
  var drag = null;
  $('sections').addEventListener('pointerdown', function(e){
    var h = e.target.closest('[data-act="drag"]'); if(!h || !editMode) return;
    e.preventDefault();
    var itEl = h.closest('.item'), secEl = h.closest('.sec');
    var r = itEl.getBoundingClientRect();
    drag = { el:itEl, sid:secEl.getAttribute('data-s'), iid:itEl.getAttribute('data-i'), body:secEl.querySelector('.sec-body'), dy:e.clientY - r.top, y:e.clientY, h:r.height, raf:0 };
    var ph = document.createElement('div'); ph.className = 'drag-ph'; ph.style.height = r.height + 'px';
    itEl.parentNode.insertBefore(ph, itEl); drag.ph = ph;
    itEl.classList.add('is-dragging'); itEl.style.width = r.width + 'px'; itEl.style.left = r.left + 'px'; itEl.style.top = r.top + 'px';
    try{ h.setPointerCapture(e.pointerId); }catch(err){}
    haptic();
    function tick(){
      if(!drag) return;
      var edge = 70, vh = window.innerHeight, sp = 0, top = headerBottom();
      if(drag.y < top + edge) sp = -Math.ceil((top + edge - drag.y) / 6);
      else if(drag.y > vh - 90 - edge) sp = Math.ceil((drag.y - (vh - 90 - edge)) / 6);
      if(sp) { window.scrollBy(0, sp); place(); }
      drag.raf = requestAnimationFrame(tick);
    }
    drag.raf = requestAnimationFrame(tick);
  });
  function place(){
    drag.el.style.top = (drag.y - drag.dy) + 'px';
    var sibs = Array.prototype.filter.call(drag.body.children, function(n){ return n.classList.contains('item') && n !== drag.el; });
    var before = null;
    for(var i=0;i<sibs.length;i++){ var r = sibs[i].getBoundingClientRect(); if(drag.y < r.top + r.height/2){ before = sibs[i]; break; } }
    if(before) drag.body.insertBefore(drag.ph, before);
    else { var last = sibs[sibs.length-1]; if(last) drag.body.insertBefore(drag.ph, last.nextSibling); }
  }
  document.addEventListener('pointermove', function(e){ if(!drag) return; drag.y = e.clientY; place(); });
  function end(){
    if(!drag) return;
    var d = drag; drag = null; cancelAnimationFrame(d.raf);
    var order = [];
    Array.prototype.forEach.call(d.body.children, function(n){
      if(n === d.ph) order.push(d.iid);
      else if(n.classList.contains('item') && n !== d.el) order.push(n.getAttribute('data-i'));
    });
    var f = findSec(d.sid);
    if(f){
      var byId = {}; f.sec.items.forEach(function(it){ byId[it.id] = it; });
      f.sec.items = order.map(function(id){ return byId[id]; }).filter(Boolean);
      scheduleSave();
    }
    refreshSection(d.sid);
  }
  document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end);
})();
$('sections').addEventListener('input', function(e){
  var t = e.target, f = t.getAttribute('data-f'); if(!f) return;
  var secEl = t.closest('.sec'), sid = secEl.getAttribute('data-s');
  var itEl = t.closest('.item'), iid = itEl && itEl.getAttribute('data-i');
  if(f==='sectitle'){ findSec(sid).sec.title = t.value; }
  else if(f==='label'){ findItem(sid, iid).item.label = t.value; autosize(t); }
  else if(f==='note'){
    var fi = findItem(sid, iid); fi.item.comment = t.value;
    var chip = itEl.querySelector('[data-act="note"]'); if(chip) chip.classList.toggle('has-content', !!t.value);
  }
  scheduleSave();
});
$('sections').addEventListener('keydown', function(e){
  if(e.key==='Enter' && (e.target.getAttribute('data-f')==='label' || e.target.getAttribute('data-f')==='sectitle')){ e.preventDefault(); e.target.blur(); }
});
$('sections').addEventListener('focusout', function(e){
  var t = e.target;
  if(t.getAttribute('data-f')==='label' && !t.value.trim()){
    var sid = t.closest('.sec').getAttribute('data-s'), iid = t.closest('.item').getAttribute('data-i');
    var f = findItem(sid, iid);
    if(f && !f.item.status && !f.item.comment && !(f.item.photos||[]).length){
      setTimeout(function(){ // deixa o clique em outro botão acontecer antes
        var g = findItem(sid, iid); if(!g || g.item.label.trim()) return;
        g.sec.items.splice(g.ii, 1); refreshSection(sid); updateProgress(); scheduleSave();
      }, 150);
    }
  }
});

function addItem(sid){
  var f = findSec(sid); if(!f) return;
  var it = makeItem('');
  f.sec.items.push(it);
  var wasEdit = editMode;
  if(!wasEdit){
    // fora do modo de edição: pede o nome numa folha simples
    f.sec.items.pop();
    openSheet(
      '<h3>Novo item em “'+esc(f.sec.title)+'”</h3>'+
      '<div class="field"><label for="newItemLabel">Descrição</label><input type="text" id="newItemLabel" placeholder="Ex.: Infiltração no teto" enterkeyhint="done" autocomplete="off"></div>'+
      '<div class="sheet-actions"><button type="button" class="btn btn-quiet" data-x="cancel">Cancelar</button><button type="button" class="btn btn-primary" data-x="ok">Adicionar item</button></div>',
      function(body){
        var inp = body.querySelector('#newItemLabel');
        setTimeout(function(){ inp.focus(); }, 60);
        function commit(){
          var v = inp.value.trim(); if(!v){ inp.focus(); return; }
          it.label = v; f.sec.items.push(it); setCollapsed(sid, false);
          refreshSection(sid); updateProgress(); scheduleSave(); closeSheet();
          var n = $('it-'+it.id); if(n){ n.scrollIntoView({block:'center', behavior: reduceMotion?'auto':'smooth'}); flash(n); }
        }
        inp.addEventListener('keydown', function(e){ if(e.key==='Enter'){ e.preventDefault(); commit(); } });
        body.addEventListener('click', function(e){
          var b = e.target.closest('[data-x]'); if(!b) return;
          if(b.getAttribute('data-x')==='ok') commit(); else closeSheet();
        });
      });
    return;
  }
  refreshSection(sid); updateProgress(); scheduleSave();
  var ta = document.querySelector('#it-'+it.id+' .item-label-input'); if(ta) ta.focus();
}
function deleteItem(sid, iid){
  var f = findItem(sid, iid); if(!f) return;
  var item = f.item, idx = f.ii, sec = f.sec;
  var photos = (item.photos||[]).map(function(p){ return photoCache.get(p); }).filter(Boolean);
  sec.items.splice(idx, 1);
  photos.forEach(function(p){ photoCache.delete(p.id); });
  DB.delMany('photos', photos.map(function(p){ return p.id; }));
  refreshSection(sid); updateProgress(); scheduleSave();
  toast('Item “'+(item.label||'sem descrição')+'” excluído', function(){
    sec.items.splice(Math.min(idx, sec.items.length), 0, item);
    photos.forEach(function(p){ photoCache.set(p.id, p); });
    DB.putMany('photos', photos);
    refreshSection(sid); updateProgress(); scheduleSave();
  });
}
function deleteSection(sid){
  var f = findSec(sid); if(!f) return;
  var sec = f.sec, idx = f.si;
  var photos = [];
  sec.items.forEach(function(it){ (it.photos||[]).forEach(function(p){ if(photoCache.has(p)) photos.push(photoCache.get(p)); }); });
  cur.sections.splice(idx, 1);
  photos.forEach(function(p){ photoCache.delete(p.id); });
  DB.delMany('photos', photos.map(function(p){ return p.id; }));
  renderSections(); updateProgress(); scheduleSave();
  toast('Ambiente “'+(sec.title||'sem nome')+'” excluído', function(){
    cur.sections.splice(Math.min(idx, cur.sections.length), 0, sec);
    photos.forEach(function(p){ photoCache.set(p.id, p); });
    DB.putMany('photos', photos);
    renderSections(); updateProgress(); scheduleSave();
  });
}
function nextName(t){ var m = t.match(/^(.*?)(\d+)\s*$/); return m ? m[1] + (parseInt(m[2],10)+1) : t + ' 2'; }
function duplicateSection(sid){
  var f = findSec(sid); if(!f) return;
  var clone = makeSection(nextName(f.sec.title), f.sec.items.map(function(i){ return i.label; }));
  cur.sections.splice(f.si+1, 0, clone);
  renderSections(); updateProgress(); scheduleSave();
  var el = $('sec-'+clone.id); if(el){ el.scrollIntoView({block:'start', behavior: reduceMotion?'auto':'smooth'}); }
  toast('“'+clone.title+'” criado a partir de “'+f.sec.title+'”');
}
$('btnAddSection').addEventListener('click', function(){
  var sec = makeSection('Novo ambiente', ['']);
  cur.sections.push(sec);
  renderSections(); updateProgress(); scheduleSave();
  var inp = document.querySelector('#sec-'+sec.id+' .sec-title-input');
  if(inp){ inp.scrollIntoView({block:'center'}); inp.focus(); inp.select(); }
});
function setEditMode(on){
  editMode = on;
  renderInsp();
}
$('btnEditDone').addEventListener('click', function(){ setEditMode(false); });

function flash(node){ node.classList.remove('is-flash'); void node.offsetWidth; node.classList.add('is-flash'); }

/* ---------- Próximo pendente ---------- */
$('btnNextPending').addEventListener('click', function(){
  if(editMode) setEditMode(false);
  if(filter === 'bad') setFilter('all');
  var hb = headerBottom() + 8, candidates = [];
  cur.sections.forEach(function(sec){ sec.items.forEach(function(it){ if(!it.status) candidates.push({sec:sec, it:it}); }); });
  if(!candidates.length){ toast('Todos os itens foram vistoriados. Gere o relatório quando quiser.'); return; }
  function topOf(c){
    if(collapsed.has(c.sec.id)){ var s = $('sec-'+c.sec.id); return s ? s.getBoundingClientRect().top + 1 : 0; }
    var n = $('it-'+c.it.id); return n ? n.getBoundingClientRect().top : 0;
  }
  var target = null;
  for(var i=0;i<candidates.length;i++){ if(topOf(candidates[i]) > hb + 4){ target = candidates[i]; break; } }
  if(!target) target = candidates[0];
  setCollapsed(target.sec.id, false);
  var node = $('it-'+target.it.id);
  node.scrollIntoView({block:'start', behavior: reduceMotion?'auto':'smooth'});
  flash(node);
});

/* ---------- Fotos: data, hora, local e endereço ---------- */
var photoTarget = null, locPromise = null, geoPerm = 'unknown';
if(navigator.permissions && navigator.permissions.query){
  navigator.permissions.query({name:'geolocation'}).then(function(p){
    geoPerm = p.state; p.onchange = function(){ geoPerm = p.state; };
  }).catch(function(){});
}
function lsGet(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } }
function lsSet(k, v){ try{ localStorage.setItem(k, v); }catch(e){} }
function geoOff(){ return geoPerm==='denied' || lsGet('vistoria_geo_choice')==='skip'; }
function addrOff(){ return lsGet('vistoria_addr_choice')==='off'; }
function locate(){
  return new Promise(function(res){
    if(!('geolocation' in navigator) || !window.isSecureContext){ res({error:'indisponível'}); return; }
    navigator.geolocation.getCurrentPosition(function(p){
      res({lat:p.coords.latitude, lng:p.coords.longitude, acc:p.coords.accuracy, at:p.timestamp});
    }, function(err){
      res({error: err.code===1 ? 'não autorizada' : 'indisponível'});
    }, {enableHighAccuracy:true, timeout:15000, maximumAge:30000});
  });
}
function distM(a, b){
  var R = 6371000, rad = Math.PI/180, dLat = (b.lat-a.lat)*rad, dLng = (b.lng-a.lng)*rad;
  var x = Math.sin(dLat/2)*Math.sin(dLat/2) + Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(dLng/2)*Math.sin(dLng/2);
  return 2*R*Math.asin(Math.sqrt(x));
}
// "Rua, Bairro - Cidade". O número da casa fica de fora de propósito: com o erro do GPS dentro de prédio, ele pode ser o do vizinho.
function formatAddress(j){
  var a = (j && j.address) || {};
  var road = a.road || a.pedestrian || a.footway || a.path || a.residential || '';
  var bairro = a.suburb || a.neighbourhood || a.quarter || a.city_district || '';
  var cidade = a.city || a.town || a.village || a.municipality || '';
  var left = [road, bairro].filter(Boolean).join(', ');
  return [left, cidade].filter(Boolean).join(' - ');
}
var lastAddr = null; // reaproveita o endereço enquanto você estiver a menos de 50 m do último ponto consultado
function reverseGeocode(lat, lng){
  if(lastAddr && distM(lastAddr, {lat:lat, lng:lng}) < 50) return Promise.resolve(lastAddr.text);
  if(navigator.onLine === false) return Promise.resolve(null);
  var ctl = ('AbortController' in window) ? new AbortController() : null;
  var timer = setTimeout(function(){ if(ctl) ctl.abort(); }, 4500);
  var url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=pt-BR&lat=' + lat.toFixed(6) + '&lon=' + lng.toFixed(6);
  return fetch(url, ctl ? {signal: ctl.signal} : undefined).then(function(r){ return r.ok ? r.json() : null; }).then(function(j){
    clearTimeout(timer);
    var txt = j ? formatAddress(j) : '';
    if(txt){ lastAddr = {lat:lat, lng:lng, text:txt}; return txt; }
    return null;
  }).catch(function(){ clearTimeout(timer); return null; });
}
function locateFull(){
  if(geoOff()) return Promise.resolve({error:'não autorizada'});
  return locate().then(function(loc){
    if(loc.error || addrOff()) return loc;
    return reverseGeocode(loc.lat, loc.lng).then(function(a){ if(a) loc.address = a; return loc; });
  });
}
// Abre a câmera do sistema. Na primeira vez explica a localização e o endereço antes de o iPhone pedir permissão.
function beginCapture(input){
  var needGeo = !lsGet('vistoria_geo_asked') && geoPerm!=='granted' && geoPerm!=='denied';
  var needAddr = !lsGet('vistoria_addr_asked') && (needGeo || !geoOff());
  if(!needGeo && !needAddr){ locPromise = locateFull(); input.click(); return; }
  var txt = needGeo
    ? 'Cada foto recebe, num canto da imagem, a data, a hora, as coordenadas e o endereço (rua, bairro e cidade) de onde foi tirada. O iPhone vai pedir permissão de localização. Para escrever o endereço, o app envia as coordenadas da foto ao OpenStreetMap, um serviço público de mapas.'
    : 'Quer o endereço escrito (rua, bairro e cidade) no carimbo? Para isso o app envia as coordenadas da foto ao OpenStreetMap, um serviço público de mapas. Sem isso, a foto leva só as coordenadas.';
  openSheet(
    '<h3>'+(needGeo ? 'Foto com data, hora e local' : 'Endereço no carimbo')+'</h3>'+
    '<p class="sheet-sub">'+txt+'</p>'+
    '<div class="sheet-actions"><button type="button" class="btn btn-quiet" data-x="skip">Agora não</button><button type="button" class="btn btn-primary" data-x="allow">Permitir</button></div>',
    function(body){
      body.addEventListener('click', function(e){
        var b = e.target.closest('[data-x]'); if(!b) return;
        var allow = b.getAttribute('data-x')==='allow';
        if(needGeo){ lsSet('vistoria_geo_asked', '1'); lsSet('vistoria_geo_choice', allow ? 'allow' : 'skip'); }
        lsSet('vistoria_addr_asked', '1'); lsSet('vistoria_addr_choice', allow ? 'on' : 'off');
        if(needGeo && allow){
          b.disabled = true; b.innerHTML = '<span class="spinner"></span>Aguardando…';
          locate().then(function(loc){ cameraStep(!loc.error, input); });
        } else cameraStep(!geoOff(), input);
      });
    });
}
function cameraStep(ok, input){
  $('sheetBody').onclick = null;
  $('sheetBody').innerHTML =
    '<div class="sheet-content"><h3>'+(ok ? 'Tudo pronto' : 'Seguir sem localização')+'</h3>'+
    '<p class="sheet-sub">'+(ok ? 'As fotos vão sair com data, hora e local.' : 'As fotos vão sair com data e hora. Para incluir o local, permita a localização para este site nos Ajustes do iPhone.')+'</p>'+
    '<div class="sheet-actions"><button type="button" class="btn btn-primary" id="btnOpenCam">'+icon('camera')+'<span>Abrir câmera</span></button></div></div>';
  $('btnOpenCam').addEventListener('click', function(){
    locPromise = locateFull();
    closeSheet(); input.click();
  });
}
function targetKey(t){ return t.kind === 'meter' ? 'm:' + t.key : 'i:' + t.iid; }
function refreshTarget(t){
  if(t.kind === 'meter') renderMeters();
  else if(t.kind === 'item') refreshItem(t.sid, t.iid);
}
function targetPhotos(t){
  if(t.kind === 'meter') return cur.meters[t.key].photos;
  var f = findItem(t.sid, t.iid); if(!f) return null;
  if(t.kind === 'prev') return f.item.prev ? f.item.prev.photos : [];
  f.item.photos = f.item.photos || []; return f.item.photos;
}
function meterName(k){ var m = METERS.filter(function(x){ return x.k === k; })[0]; return m ? m.t : k; }
function startPhoto(target){
  photoTarget = target;
  beginCapture($('photoInput'));
}
// Espera a posição (até 10 s) e carimba a foto. opts: context (última linha), max, quality.
function processCapture(file, opts){
  var lp = locPromise || Promise.resolve({error:'indisponível'});
  var timeout = new Promise(function(r){ setTimeout(function(){ r({error:'indisponível'}); }, 10000); });
  return Promise.race([lp, timeout]).then(function(loc){
    var now = Date.now();
    // Foto da câmera: lastModified é o momento da captura. Se vier de outro lugar, usa o horário do arquivo.
    var taken = (file.lastModified && file.lastModified <= now + 60000) ? new Date(file.lastModified) : new Date(now);
    return stampPhoto(file, {when:taken, loc:loc, context:opts.context, max:opts.max, quality:opts.quality}).then(function(res){
      return {res:res, taken:taken, loc:loc};
    });
  });
}
$('photoInput').addEventListener('change', function(e){
  var file = e.target.files && e.target.files[0];
  e.target.value = '';
  var target = photoTarget; photoTarget = null;
  if(!file || !target || !cur) return;
  var context, code;
  if(target.kind === 'meter'){
    context = [cur.meta.imovel, 'Medidor de ' + meterName(target.key).toLowerCase()];
    code = 'medidor-' + target.key;
  } else {
    var f = findItem(target.sid, target.iid); if(!f) return;
    context = [cur.meta.imovel, f.sec.title]; code = (f.si+1)+'.'+(f.ii+1);
    openDetails.add(target.iid);
  }
  // Última linha do carimbo: imóvel – ambiente (ou medidor)
  context = context.filter(function(x){ return x && String(x).trim(); }).join(' – ');
  var key = targetKey(target), inspId = cur.id;
  processing.set(key, (processing.get(key) || 0) + 1);
  refreshTarget(target);
  function done(){ var n = (processing.get(key) || 1) - 1; if(n > 0) processing.set(key, n); else processing.delete(key); }
  processCapture(file, {context:context, max:1600, quality:0.72}).then(function(r){
    var loc = r.loc;
    var rec = { id: uid('p_'), insp: inspId, blob: r.res.blob, thumb: r.res.thumb, takenAt: r.taken.toISOString(),
      lat: loc.lat==null?null:loc.lat, lng: loc.lng==null?null:loc.lng, acc: loc.acc==null?null:loc.acc, address: loc.address||'', item: code };
    return DB.put('photos', rec).then(function(){
      done();
      if(!cur || cur.id !== inspId) return;
      photoCache.set(rec.id, rec);
      var list = targetPhotos(target); if(list) list.push(rec.id);
      refreshTarget(target); scheduleSave();
    });
  }).catch(function(err){
    console.error(err); done();
    if(cur && cur.id === inspId) refreshTarget(target);
    toast('Não foi possível salvar a foto. Tente de novo.');
  });
});
// Grava data e GPS nos metadados do JPEG, para a galeria colocar a foto no dia e no lugar certos.
function withExif(dataUrl, when, loc){
  try{
    var P = window.piexif; if(!P) return dataUrl;
    var z = {'0th':{}, 'Exif':{}, 'GPS':{}};
    var ds = when.getFullYear()+':'+pad(when.getMonth()+1)+':'+pad(when.getDate())+' '+pad(when.getHours())+':'+pad(when.getMinutes())+':'+pad(when.getSeconds());
    z['0th'][P.ImageIFD.Software] = 'Vistoria de Imovel';
    z['0th'][P.ImageIFD.DateTime] = ds;
    z['Exif'][P.ExifIFD.DateTimeOriginal] = ds;
    z['Exif'][P.ExifIFD.DateTimeDigitized] = ds;
    if(loc && loc.lat!=null && loc.lng!=null){
      z['GPS'][P.GPSIFD.GPSLatitudeRef] = loc.lat < 0 ? 'S' : 'N';
      z['GPS'][P.GPSIFD.GPSLatitude] = P.GPSHelper.degToDmsRational(Math.abs(loc.lat));
      z['GPS'][P.GPSIFD.GPSLongitudeRef] = loc.lng < 0 ? 'W' : 'E';
      z['GPS'][P.GPSIFD.GPSLongitude] = P.GPSHelper.degToDmsRational(Math.abs(loc.lng));
    }
    return P.insert(P.dump(z), dataUrl);
  }catch(e){ console.warn('EXIF', e); return dataUrl; }
}
// Canvas -> JPEG com EXIF -> {blob, thumb}
function finishCanvas(c, quality, when, loc){
  var blob = dataUrlToBlob(withExif(c.toDataURL('image/jpeg', quality), when, loc));
  var tk = Math.min(1, 360 / Math.max(c.width, c.height)), tc = document.createElement('canvas');
  tc.width = Math.round(c.width*tk); tc.height = Math.round(c.height*tk);
  tc.getContext('2d').drawImage(c, 0, 0, tc.width, tc.height);
  return canvasToBlob(tc, 0.7).then(function(t){ return {blob:blob, thumb:t}; });
}
// Desenha o carimbo no canto da foto. Retorna {blob, thumb}.
function stampPhoto(file, info){
  return loadImage(file).then(function(r){
    var img = r.img, max = info.max || 1600, w = img.naturalWidth, h = img.naturalHeight;
    var k = Math.min(1, max / Math.max(w, h)); w = Math.round(w*k); h = Math.round(h*k);
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    r.revoke();

    var L = info.loc || {};
    var lines = [
      { t: fmtDateTime(info.when) + '  (' + tzLabel(info.when) + ')', bold: true },
      { t: L.error ? 'Localização ' + L.error : 'Lat ' + L.lat.toFixed(6) + '  Lon ' + L.lng.toFixed(6) + '  ±' + Math.round(L.acc) + ' m' }
    ];
    if(L.address) lines.push({ t: L.address });
    if(info.context) lines.push({ t: info.context });

    var fs = Math.max(13, Math.round(Math.min(w, h) * 0.034));
    var lh = Math.round(fs * 1.32), padX = Math.round(fs*0.7), padY = Math.round(fs*0.55);
    var maxTextW = w - padX*2 - Math.round(fs*1.2);
    function font(b){ return (b?'700 ':'500 ') + fs + 'px -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif'; }
    lines.forEach(function(l){
      ctx.font = font(l.bold);
      if(ctx.measureText(l.t).width > maxTextW){
        var s = l.t; while(s.length > 4 && ctx.measureText(s + '…').width > maxTextW) s = s.slice(0, -1);
        l.t = s + '…';
      }
      l.w = ctx.measureText(l.t).width;
    });
    var boxW = Math.max.apply(null, lines.map(function(l){ return l.w; })) + padX*2;
    var boxH = lines.length * lh + padY*2 - (lh - fs);
    var m = Math.round(fs * 0.6), x = m, y = h - boxH - m;
    ctx.fillStyle = 'rgba(0,0,0,0.58)';
    if(ctx.roundRect){ ctx.beginPath(); ctx.roundRect(x, y, boxW, boxH, Math.round(fs*0.35)); ctx.fill(); } else ctx.fillRect(x, y, boxW, boxH);
    ctx.fillStyle = '#FFFFFF'; ctx.textBaseline = 'top';
    lines.forEach(function(l, i){ ctx.font = font(l.bold); ctx.fillText(l.t, x + padX, y + padY + i*lh); });

    return finishCanvas(c, info.quality || 0.72, info.when, L);
  });
}

/* ---------- Visualizador: deslizar entre fotos, zoom de pinça e duplo toque ---------- */
var viewing = null, viewerUrl = null;
var vz = {s:1, x:0, y:0};       // zoom e deslocamento da imagem
function viewerList(ctx){
  if(ctx.kind === 'shot'){ var l = []; shotsCache.forEach(function(s){ l.push(s); }); l.sort(function(a,b){ return (b.takenAt||'').localeCompare(a.takenAt||''); }); return l.map(function(s){ return s.id; }); }
  return (targetPhotos(ctx) || []).filter(function(id){ return photoCache.has(id); });
}
function viewerCaption(ctx){
  if(ctx.kind === 'shot') return 'Câmera';
  if(ctx.kind === 'meter') return 'Medidor de ' + meterName(ctx.key).toLowerCase();
  var f = findItem(ctx.sid, ctx.iid); if(!f) return '';
  return (ctx.kind === 'prev' ? 'Antes · ' : '') + (f.si+1)+'.'+(f.ii+1)+' '+(f.item.label || '');
}
function openViewer(ctx, pid){
  var list = viewerList(ctx), i = list.indexOf(pid); if(i < 0) return;
  viewing = {ctx:ctx, list:list, i:i};
  $('viewer').hidden = false;
  showViewerPhoto();
}
function openShotViewer(id){ openViewer({kind:'shot'}, id); }
function showViewerPhoto(dir){
  var v = viewing; if(!v) return;
  var id = v.list[v.i], img = $('viewerImg');
  if(viewerUrl){ URL.revokeObjectURL(viewerUrl); viewerUrl = null; }
  if(v.ctx.kind === 'shot'){ var s = shotsCache.get(id); viewerUrl = URL.createObjectURL(s.blob); img.src = viewerUrl; }
  else img.src = photoUrl(photoCache.get(id), true);
  vz = {s:1, x:0, y:0}; applyVz(false);
  if(dir && !reduceMotion){ img.classList.remove('slide-l','slide-r'); void img.offsetWidth; img.classList.add(dir > 0 ? 'slide-l' : 'slide-r'); }
  $('viewerCount').textContent = v.list.length > 1 ? (v.i+1) + ' de ' + v.list.length : '';
  $('viewerCap').textContent = viewerCaption(v.ctx);
  var p = v.ctx.kind !== 'shot' ? photoCache.get(id) : null;
  $('viewerMark').hidden = !(v.ctx.kind === 'item' || v.ctx.kind === 'meter');
  $('viewerMark').querySelector('span').textContent = p && p.orig ? 'Marcação' : 'Marcar';
  $('viewerDelete').hidden = v.ctx.kind === 'prev';
  $('viewerPrev').disabled = v.i === 0; $('viewerNext').disabled = v.i >= v.list.length - 1;
  $('viewerPrev').hidden = $('viewerNext').hidden = v.list.length < 2;
}
function viewerGo(d){
  var v = viewing; if(!v) return;
  var j = v.i + d; if(j < 0 || j >= v.list.length){ applyVz(true); return; }
  v.i = j; showViewerPhoto(d);
}
function applyVz(anim){
  var img = $('viewerImg');
  img.style.transition = anim && !reduceMotion ? 'transform .25s cubic-bezier(0.23,1,0.32,1)' : 'none';
  img.style.transform = 'translate(' + vz.x + 'px,' + vz.y + 'px) scale(' + vz.s + ')';
}
function clampVz(){
  var st = $('viewerStage').getBoundingClientRect(), img = $('viewerImg');
  var iw = img.naturalWidth || 1, ih = img.naturalHeight || 1, k = Math.min(st.width/iw, st.height/ih);
  var w = iw*k*vz.s, h = ih*k*vz.s, mx = Math.max(0, (w - st.width)/2), my = Math.max(0, (h - st.height)/2);
  vz.x = Math.max(-mx, Math.min(mx, vz.x)); vz.y = Math.max(-my, Math.min(my, vz.y));
}
(function(){
  var stage = $('viewerStage'), pts = new Map(), g = null, lastTap = 0;
  function center(){ var a = Array.from(pts.values()); return a.length > 1 ? {x:(a[0].x+a[1].x)/2, y:(a[0].y+a[1].y)/2, d:Math.hypot(a[0].x-a[1].x, a[0].y-a[1].y)} : {x:a[0].x, y:a[0].y, d:0}; }
  function rel(p){ var r = stage.getBoundingClientRect(); return {x:p.x - r.left - r.width/2, y:p.y - r.top - r.height/2}; }
  stage.addEventListener('pointerdown', function(e){
    if(e.target.closest('.viewer-nav')) return;
    try{ stage.setPointerCapture(e.pointerId); }catch(err){}
    pts.set(e.pointerId, {x:e.clientX, y:e.clientY});
    var c = center(); g = {c0:c, s0:vz.s, x0:vz.x, y0:vz.y, moved:false, t:Date.now()};
  });
  stage.addEventListener('pointermove', function(e){
    if(!pts.has(e.pointerId) || !g) return;
    pts.set(e.pointerId, {x:e.clientX, y:e.clientY});
    var c = center(), dx = c.x - g.c0.x, dy = c.y - g.c0.y;
    if(Math.abs(dx) + Math.abs(dy) > 6) g.moved = true;
    if(pts.size > 1 && g.c0.d){
      var s = Math.max(1, Math.min(5, g.s0 * c.d / g.c0.d)), p = rel(g.c0);
      vz.s = s; vz.x = p.x - (p.x - g.x0) * s / g.s0 + dx; vz.y = p.y - (p.y - g.y0) * s / g.s0 + dy;
      applyVz(false);
    } else if(vz.s > 1.01){
      vz.x = g.x0 + dx; vz.y = g.y0 + dy; clampVz(); applyVz(false);
    } else {
      vz.x = dx; vz.y = 0; applyVz(false);   // deslizar para a próxima foto
    }
  });
  function up(e){
    if(!pts.has(e.pointerId)) return;
    var wasMulti = pts.size > 1, c = center();
    pts.delete(e.pointerId);
    if(pts.size){ g = {c0:center(), s0:vz.s, x0:vz.x, y0:vz.y, moved:true, t:Date.now()}; return; }
    if(!g) return;
    var dx = c.x - g.c0.x;
    if(!wasMulti && vz.s <= 1.01 && g.moved){
      if(dx < -60) viewerGo(1); else if(dx > 60) viewerGo(-1); else { vz = {s:1,x:0,y:0}; applyVz(true); }
    } else if(!g.moved && Date.now() - g.t < 300){
      var now = Date.now();
      if(now - lastTap < 300){ // duplo toque: zoom 2,5x no ponto tocado, ou volta
        if(vz.s > 1.01) vz = {s:1, x:0, y:0};
        else { var p = rel(c); vz = {s:2.5, x:-p.x*1.5, y:-p.y*1.5}; clampVz(); }
        applyVz(true); lastTap = 0;
      } else lastTap = now;
    } else if(vz.s <= 1.01){ vz = {s:1,x:0,y:0}; applyVz(true); }
    else { clampVz(); applyVz(true); }
    g = null;
  }
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
})();
function closeViewer(){
  $('viewer').hidden = true; $('viewerImg').src = '';
  if(viewerUrl){ URL.revokeObjectURL(viewerUrl); viewerUrl = null; }
  viewing = null;
}
$('viewerClose').addEventListener('click', closeViewer);
$('viewerPrev').addEventListener('click', function(){ viewerGo(-1); });
$('viewerNext').addEventListener('click', function(){ viewerGo(1); });
document.addEventListener('keydown', function(e){ if(!viewing || !$('editor').hidden) return; if(e.key === 'ArrowLeft') viewerGo(-1); if(e.key === 'ArrowRight') viewerGo(1); });
$('viewerDelete').addEventListener('click', function(){
  if(!viewing) return;
  var v = viewing, id = v.list[v.i], ctx = v.ctx;
  closeViewer();
  if(ctx.kind==='shot'){ removeShots([shotsCache.get(id)].filter(Boolean), 'Foto excluída'); return; }
  var list = targetPhotos(ctx), rec = photoCache.get(id);
  if(!list || !rec) return;
  var idx = list.indexOf(id);
  list.splice(idx, 1); photoCache.delete(id); forgetUrl(id);
  DB.del('photos', id);
  refreshTarget(ctx); scheduleSave();
  toast('Foto excluída', function(){
    var l2 = targetPhotos(ctx); if(!l2) return;
    l2.splice(Math.min(idx, l2.length), 0, id);
    photoCache.set(rec.id, rec); DB.put('photos', rec);
    refreshTarget(ctx); scheduleSave();
  });
});

/* ---------- Marcar o defeito na foto (círculo, seta, traço) ---------- */
var ed = null;
$('viewerMark').addEventListener('click', function(){
  if(!viewing) return;
  var p = photoCache.get(viewing.list[viewing.i]); if(!p) return;
  openEditor(p);
});
function openEditor(p){
  var base = p.orig || p.blob;
  loadImage(base).then(function(r){
    ed = { p:p, img:r.img, revoke:r.revoke, shapes:(p.marks || []).map(function(s){ return JSON.parse(JSON.stringify(s)); }), tool: lsGet('vistoria_mark_tool') || 'circle', cur:null };
    $('editor').hidden = false; hideToast();
    setTool(ed.tool);
    requestAnimationFrame(sizeEditor);
  });
}
function sizeEditor(){
  if(!ed) return;
  var wrap = $('edStage').getBoundingClientRect(), iw = ed.img.naturalWidth, ih = ed.img.naturalHeight;
  var k = Math.min(wrap.width/iw, wrap.height/ih), w = Math.round(iw*k), h = Math.round(ih*k), dpr = Math.max(1, window.devicePixelRatio||1);
  var c = $('edCanvas'); c.style.width = w+'px'; c.style.height = h+'px'; c.width = Math.round(w*dpr); c.height = Math.round(h*dpr);
  ed.view = {w:w, h:h, dpr:dpr};
  drawEditor();
}
window.addEventListener('resize', function(){ if(ed) sizeEditor(); });
function setTool(t){
  if(!ed) return; ed.tool = t; lsSet('vistoria_mark_tool', t);
  document.querySelectorAll('#editor [data-tool]').forEach(function(b){ var on = b.getAttribute('data-tool') === t; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
}
// Desenha as marcações num contexto de largura W x H (coordenadas das formas vão de 0 a 1)
function drawShapes(ctx, shapes, W, H){
  var lw = Math.max(3, Math.min(W, H) * 0.008);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  function path(s){
    ctx.beginPath();
    if(s.t === 'circle'){
      var cx = (s.a.x + s.b.x)/2*W, cy = (s.a.y + s.b.y)/2*H, rx = Math.abs(s.b.x - s.a.x)/2*W, ry = Math.abs(s.b.y - s.a.y)/2*H;
      ctx.ellipse(cx, cy, Math.max(rx, 2), Math.max(ry, 2), 0, 0, Math.PI*2);
    } else if(s.t === 'arrow'){
      var ax = s.a.x*W, ay = s.a.y*H, bx = s.b.x*W, by = s.b.y*H, ang = Math.atan2(by-ay, bx-ax), hl = lw*5;
      ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
      ctx.moveTo(bx - hl*Math.cos(ang - 0.45), by - hl*Math.sin(ang - 0.45)); ctx.lineTo(bx, by); ctx.lineTo(bx - hl*Math.cos(ang + 0.45), by - hl*Math.sin(ang + 0.45));
    } else {
      s.pts.forEach(function(q, i){ if(i) ctx.lineTo(q.x*W, q.y*H); else ctx.moveTo(q.x*W, q.y*H); });
    }
  }
  shapes.forEach(function(s){
    path(s); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = lw * 1.9; ctx.stroke();
    path(s); ctx.strokeStyle = '#E5231B'; ctx.lineWidth = lw; ctx.stroke();
  });
}
function drawEditor(){
  var c = $('edCanvas'), ctx = c.getContext('2d'), v = ed.view;
  ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
  ctx.clearRect(0, 0, v.w, v.h);
  ctx.drawImage(ed.img, 0, 0, v.w, v.h);
  drawShapes(ctx, ed.shapes.concat(ed.cur ? [ed.cur] : []), v.w, v.h);
  $('edUndo').disabled = !ed.shapes.length;
}
(function(){
  var c = $('edCanvas');
  function pt(e){ var r = c.getBoundingClientRect(); return {x:Math.max(0, Math.min(1, (e.clientX - r.left)/r.width)), y:Math.max(0, Math.min(1, (e.clientY - r.top)/r.height))}; }
  c.addEventListener('pointerdown', function(e){
    if(!ed || ed.cur) return;
    try{ c.setPointerCapture(e.pointerId); }catch(err){}
    var p = pt(e);
    ed.cur = ed.tool === 'free' ? {t:'free', pts:[p]} : {t:ed.tool, a:p, b:p};
    drawEditor();
  });
  c.addEventListener('pointermove', function(e){
    if(!ed || !ed.cur) return;
    var p = pt(e);
    if(ed.cur.t === 'free') ed.cur.pts.push(p); else ed.cur.b = p;
    drawEditor();
  });
  function end(){
    if(!ed || !ed.cur) return;
    var s = ed.cur, big = s.t === 'free' ? s.pts.length > 2 : Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) > 0.02;
    if(big) ed.shapes.push(s);
    ed.cur = null; drawEditor();
  }
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
})();
$('editor').addEventListener('click', function(e){
  var b = e.target.closest('[data-tool],[data-ed]'); if(!b || !ed) return;
  if(b.hasAttribute('data-tool')) return setTool(b.getAttribute('data-tool'));
  var a = b.getAttribute('data-ed');
  if(a === 'undo'){ ed.shapes.pop(); drawEditor(); }
  if(a === 'cancel') closeEditor();
  if(a === 'save') saveMarks();
});
function closeEditor(){ if(ed && ed.revoke) ed.revoke(); ed = null; $('editor').hidden = true; }
function saveMarks(){
  var p = ed.p, shapes = ed.shapes, img = ed.img;
  $('edSave').disabled = true;
  var jobP;
  if(!shapes.length){
    // sem marcações: volta para a foto original
    jobP = p.orig ? makeThumb(p.orig, 360).then(function(t){ p.blob = p.orig; p.thumb = t; delete p.orig; delete p.marks; }) : Promise.resolve();
  } else {
    var c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    var ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0); drawShapes(ctx, shapes, c.width, c.height);
    var when = p.takenAt ? new Date(p.takenAt) : new Date();
    jobP = finishCanvas(c, 0.8, when, {lat:p.lat, lng:p.lng}).then(function(r){
      if(!p.orig) p.orig = p.blob;
      p.blob = r.blob; p.thumb = r.thumb; p.marks = shapes;
    });
  }
  jobP.then(function(){ return DB.put('photos', p); }).then(function(){
    $('edSave').disabled = false;
    forgetUrl(p.id); closeEditor();
    if(viewing){ refreshTarget(viewing.ctx); showViewerPhoto(); }
    scheduleSave();
    toast(shapes.length ? 'Marcação salva. A foto original continua guardada.' : 'Marcação removida');
  }).catch(function(err){ console.error(err); $('edSave').disabled = false; toast('Não foi possível salvar a marcação.'); });
}

/* ---------- Assinaturas ---------- */
var SIG_LABEL = { vistoriador:'Vistoriador', construtora:'Representante da construtora' };
// Assinatura vale para o conteúdo do momento em que foi feita. Se algo mudar depois, ela fica "desatualizada".
function sigStale(k){ var g = cur && cur.signatures[k]; return !!(g && g.fp && g.fp !== contentFp(cur)); }
function renderSignatures(){
  document.querySelectorAll('.sig-box').forEach(function(b){
    var k = b.getAttribute('data-sig'), sig = cur.signatures[k];
    var who = k==='vistoriador' ? cur.meta.responsavel : cur.meta.construtora;
    b.classList.toggle('is-signed', !!sig);
    b.querySelector('.sig-img').innerHTML = sig ? '<img src="'+sig.img+'" alt="Assinatura">' : icon('sign')+'&nbsp;Tocar para assinar';
    b.querySelector('.sig-label').textContent = (who ? who + ' · ' : '') + (k==='vistoriador'?'Vistoriador':'Construtora');
    b.querySelector('.sig-when').textContent = sig ? (sig.at ? 'Assinado em ' + fmtDT(sig.at) : 'Assinado') : '';
  });
  refreshSigWarnings();
}
function refreshSigWarnings(){
  if(!cur) return;
  document.querySelectorAll('.sig-box').forEach(function(b){
    var stale = sigStale(b.getAttribute('data-sig'));
    b.classList.toggle('is-stale', stale);
    b.querySelector('.sig-warn').hidden = !stale;
  });
}
document.querySelectorAll('.sig-box').forEach(function(b){
  b.addEventListener('click', function(){ openSignature(b.getAttribute('data-sig')); });
});
function openSignature(key){
  var has = !!cur.signatures[key], stale = sigStale(key);
  openSheet(
    '<h3>Assinatura — '+SIG_LABEL[key]+'</h3>'+
    (stale ? '<p class="sheet-sub warn">A vistoria mudou depois desta assinatura, por isso ela não vai no relatório. Assine de novo para confirmar a versão atual.</p>' : '<p class="sheet-sub">Assine com o dedo dentro do quadro. A data e a hora ficam registradas.</p>')+
    '<div class="sig-pad-wrap"><canvas class="sig-pad" id="sigPad"></canvas><div class="sig-baseline"></div><div class="sig-hint">'+esc((key==='vistoriador'?cur.meta.responsavel:cur.meta.construtora) || SIG_LABEL[key])+'</div></div>'+
    '<div class="sheet-actions">'+
      '<button type="button" class="btn btn-quiet" data-x="clear">'+(has?'Remover':'Limpar')+'</button>'+
      '<button type="button" class="btn btn-primary" data-x="save">Salvar assinatura</button>'+
    '</div>',
    function(body){
      var cv = body.querySelector('#sigPad'), ctx, drawn = false, last = null, dpr = Math.max(1, window.devicePixelRatio||1);
      function size(){
        var r = cv.getBoundingClientRect();
        cv.width = Math.round(r.width*dpr); cv.height = Math.round(r.height*dpr);
        ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#17202B'; ctx.lineWidth = 2.4;
      }
      size();
      if(has && !stale){
        var im = new Image(); im.onload = function(){ var r = cv.getBoundingClientRect(); ctx.drawImage(im, 0, 0, r.width, r.height); }; im.src = cur.signatures[key].img;
      }
      function pt(e){ var r = cv.getBoundingClientRect(); return {x:e.clientX-r.left, y:e.clientY-r.top}; }
      cv.addEventListener('pointerdown', function(e){ try{ cv.setPointerCapture(e.pointerId); }catch(err){} last = pt(e); drawn = true; ctx.beginPath(); ctx.arc(last.x, last.y, 1.1, 0, Math.PI*2); ctx.fillStyle='#17202B'; ctx.fill(); });
      cv.addEventListener('pointermove', function(e){
        if(!last) return;
        var evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        evs.forEach(function(ev){
          var p = pt(ev), mid = {x:(last.x+p.x)/2, y:(last.y+p.y)/2};
          ctx.beginPath(); ctx.moveTo(last.mx||last.x, last.my||last.y); ctx.quadraticCurveTo(last.x, last.y, mid.x, mid.y); ctx.stroke();
          last = {x:p.x, y:p.y, mx:mid.x, my:mid.y};
        });
      });
      function end(){ last = null; }
      cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
      body.addEventListener('click', function(e){
        var b = e.target.closest('[data-x]'); if(!b) return;
        if(b.getAttribute('data-x')==='clear'){
          if(has){ cur.signatures[key] = null; renderSignatures(); scheduleSave(); closeSheet(); return; }
          var r = cv.getBoundingClientRect(); ctx.clearRect(0,0,r.width,r.height); drawn = false;
        } else {
          if(drawn){
            cur.signatures[key] = { img: cv.toDataURL('image/png'), at: new Date().toISOString(), fp: null };
            cur.signatures[key].fp = contentFp(cur);
            renderSignatures(); scheduleSave();
          }
          closeSheet();
        }
      });
    });
}

/* ---------- Opções de localização e endereço (vistoria e câmera) ---------- */
function geoMenuHTML(){
  var geoSkip = lsGet('vistoria_geo_choice')==='skip', addrOffNow = addrOff();
  return '<button class="menu-item" data-m="geo" type="button">'+icon('camera')+'<span>'+(geoSkip ? 'Incluir localização nas fotos' : 'Tirar localização das fotos')+'<small>Data e hora sempre ficam gravadas na foto</small></span></button>'+
    '<button class="menu-item" data-m="addr" type="button">'+icon('house')+'<span>'+(addrOffNow ? 'Escrever o endereço nas fotos' : 'Não escrever o endereço nas fotos')+'<small>Rua, bairro e cidade, via OpenStreetMap (recebe as coordenadas)</small></span></button>';
}
function geoMenuAction(m){
  if(m==='geo'){
    var off = lsGet('vistoria_geo_choice')==='skip';
    lsSet('vistoria_geo_choice', off ? 'allow' : 'skip'); lsSet('vistoria_geo_asked', '1');
    closeSheet(); toast(off ? 'As próximas fotos terão localização' : 'As próximas fotos não terão localização');
    return true;
  }
  if(m==='addr'){
    var was = addrOff();
    lsSet('vistoria_addr_choice', was ? 'on' : 'off'); lsSet('vistoria_addr_asked', '1');
    closeSheet(); toast(was ? 'As próximas fotos terão o endereço escrito' : 'As próximas fotos não terão o endereço');
    return true;
  }
  return false;
}

/* ---------- Menu da vistoria ---------- */
$('btnBack').addEventListener('click', function(){ saveNow(); location.hash = '#/vistorias'; });
$('btnInspMenu').addEventListener('click', function(){
  var dark = currentTheme()==='dark', nPhotos = photoCache.size;
  openSheet(
    '<div class="menu">'+
      '<button class="menu-item" data-m="edit" type="button">'+icon('pencil')+'<span>'+(editMode?'Concluir edição':'Editar checklist')+'<small>Renomear, excluir e duplicar ambientes e itens</small></span></button>'+
      '<button class="menu-item" data-m="tpl" type="button">'+icon('tpl')+'<span>Salvar checklist como modelo<small>Reaproveitar este checklist em novas vistorias</small></span></button>'+
      '<button class="menu-item" data-m="rev" type="button">'+icon('redo')+'<span>Nova vistoria das pendências<small>Re-vistoria só com os itens '+(isRevist()?'não corrigidos':'reprovados')+', com as fotos de antes</small></span></button>'+
      '<button class="menu-item" data-m="compact" type="button">'+icon('rows')+'<span>'+(compact ? 'Usar itens detalhados' : 'Usar itens compactos')+'<small>'+(compact ? 'Botões grandes e anotação sempre à mostra' : 'Uma linha por item, detalhes ao tocar')+'</small></span></button>'+
      '<button class="menu-item" data-m="expand" type="button">'+icon('chevron')+'<span>Abrir todos os ambientes</span></button>'+
      '<button class="menu-item" data-m="collapse" type="button">'+icon('chevron')+'<span>Recolher ambientes concluídos</span></button>'+
      '<button class="menu-item" data-m="gallery" type="button">'+icon('download')+'<span>Salvar fotos na galeria<small>'+(nPhotos ? plural(nPhotos,'foto','fotos') : 'Nenhuma foto ainda')+'</small></span></button>'+
      '<button class="menu-item" data-m="backup" type="button">'+icon('download')+'<span>Exportar backup<small>'+(cur.backupAt ? 'Último: '+agoText(cur.backupAt)+(needsBackup(cur)?', com alterações depois':'') : 'Nunca feito')+' · arquivo .zip</small></span></button>'+
      geoMenuHTML()+
      '<button class="menu-item" data-m="theme" type="button">'+icon(dark?'sun':'moon')+'<span>'+(dark?'Usar tema claro':'Usar tema escuro')+'</span></button>'+
    '</div>',
    function(body){
      body.addEventListener('click', function(e){
        var b = e.target.closest('[data-m]'); if(!b) return;
        var m = b.getAttribute('data-m');
        if(geoMenuAction(m)) return;
        if(m==='edit'){ closeSheet(); setEditMode(!editMode); }
        if(m==='tpl') saveAsTemplate();
        if(m==='rev') startRevistoria();
        if(m==='compact'){ compact = !compact; lsSet('vistoria_compact', compact ? '1' : '0'); closeSheet(); renderSections(); }
        if(m==='expand'){ collapsed.clear(); renderSections(); closeSheet(); }
        if(m==='collapse'){ cur.sections.forEach(function(s){ var st = secStats(s); if(st.total && st.done===st.total) collapsed.add(s.id); }); renderSections(); closeSheet(); }
        if(m==='theme'){ applyTheme(dark?'light':'dark'); closeSheet(); }
        if(m==='backup'){ exportBackup(); }
        if(m==='gallery') galleryFromInspection();
      });
    });
});

/* =========================================================
   ARQUIVOS: entregar (compartilhar / baixar)
   ========================================================= */
function canShareFile(file){
  try{ return !finePointer && navigator.canShare && navigator.canShare({files:[file]}); }catch(e){ return false; }
}
function downloadBlob(blob, name){
  var url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function(){ URL.revokeObjectURL(url); }, 30000);
}
// onDone: chamado quando o arquivo foi baixado ou compartilhado
function showReady(title, blob, name, mime, onDone, extra){
  var file = new File([blob], name, {type:mime});
  var share = canShareFile(file);
  $('sheetBody').innerHTML =
    '<h3>'+esc(title)+'</h3>'+
    '<p class="sheet-sub">'+esc(name)+' · '+fmtBytes(blob.size)+(extra ? ' · '+esc(extra) : '')+'</p>'+
    '<div class="sheet-actions">'+
      (share ? '<button type="button" class="btn btn-quiet" data-x="dl">'+icon('download')+'<span>Baixar</span></button><button type="button" class="btn btn-primary" data-x="share">'+icon('share')+'<span>Compartilhar</span></button>'
             : '<button type="button" class="btn btn-quiet" data-x="close">Fechar</button><button type="button" class="btn btn-primary" data-x="dl">'+icon('download')+'<span>Baixar</span></button>')+
    '</div>'+
    (share ? '<p class="sheet-sub" style="margin-top:12px">Em Compartilhar dá para salvar em Arquivos, mandar por WhatsApp ou e-mail.</p>' : '');
  $('sheetBody').onclick = function(e){
    var b = e.target.closest('[data-x]'); if(!b) return;
    var x = b.getAttribute('data-x');
    if(x==='close') closeSheet();
    if(x==='dl'){ downloadBlob(blob, name); if(onDone) onDone(); }
    if(x==='share') navigator.share({files:[file], title:name}).then(function(){ if(onDone) onDone(); }).catch(function(err){ if(err && err.name!=='AbortError'){ downloadBlob(blob, name); if(onDone) onDone(); } });
  };
}
function busy(msg){ $('sheetBody').onclick = null; $('sheetBody').innerHTML = '<div class="report-busy"><span class="spinner"></span>'+esc(msg)+'</div>'; }
function baseName(){ return (isRevist() ? 're-vistoria-' : 'vistoria-') + (slug(cur.meta.imovel) || 'imovel') + '-' + (cur.meta.data || todayISO()); }

/* ---------- Backup (.zip com backup.json + fotos JPG) ---------- */
// list: vistorias a salvar (padrão: a aberta)
function exportBackup(list){
  var single = !list;
  var pre = single ? saveNow().then(function(){ return [cur]; }) : Promise.resolve(list);
  if($('sheet').hidden) openSheet('');
  busy('Preparando backup…');
  pre.then(function(insps){
    var files = [], manifest = { app:'vistoria-imovel', version:3, exportedAt:new Date().toISOString(), inspections:[] }, enc = new TextEncoder();
    return insps.reduce(function(chain, v, vi){
      return chain.then(function(){ return DB.photosOf(v.id); }).then(function(ph){
        var dir = 'fotos/' + pad(vi+1) + '-' + (slug(v.meta.imovel) || 'vistoria') + '/';
        var metas = [];
        return ph.reduce(function(c2, p, pi){
          return c2.then(function(){
            var m = Object.assign({}, p); delete m.blob; delete m.thumb; delete m.orig; delete m.data;
            var base = dir + (p.item ? String(p.item).replace(/[^\w.-]/g,'_') + '-' : '') + (pi+1);
            m.file = base + '.jpg';
            var jobs = [ p.blob ? blobToBytes(p.blob) : Promise.resolve(null) ];
            if(p.orig){ m.origFile = base + '-original.jpg'; jobs.push(blobToBytes(p.orig)); }
            return Promise.all(jobs).then(function(b){
              if(b[0]) files.push({name:m.file, data:b[0]});
              if(b[1]) files.push({name:m.origFile, data:b[1]});
              metas.push(m);
            });
          });
        }, Promise.resolve()).then(function(){ manifest.inspections.push({ inspection:v, photos:metas }); });
      });
    }, Promise.resolve()).then(function(){
      files.unshift({ name:'backup.json', data: enc.encode(JSON.stringify(manifest)) });
      var name = insps.length === 1
        ? 'backup-vistoria-' + (slug(insps[0].meta.imovel) || 'imovel') + '-' + todayISO() + '.zip'
        : 'backup-vistorias-' + todayISO() + '.zip';
      var ids = insps.map(function(v){ return v.id; });
      showReady('Backup pronto', makeZip(files), name, 'application/zip', function(){ markBackedUp(ids); },
        insps.length > 1 ? plural(insps.length,'vistoria','vistorias') : '');
    });
  }).catch(function(err){ console.error(err); $('sheetBody').innerHTML = '<h3>Não foi possível montar o backup</h3><p class="sheet-sub">'+esc(String(err && err.message || err))+'</p>'; });
}
function markBackedUp(ids){
  var at = new Date().toISOString();
  if(cur && ids.indexOf(cur.id) >= 0){ cur.backupAt = at; }
  return Promise.all(ids.map(function(id){
    return DB.get('inspections', id).then(function(v){ if(!v) return; v.backupAt = at; if(cur && cur.id === id) v = Object.assign(cur, {backupAt:at}); return DB.put('inspections', v); });
  })).then(function(){ if(location.hash === '#/vistorias') renderList(); });
}
$('importInput').addEventListener('change', function(e){
  var file = e.target.files && e.target.files[0]; e.target.value = '';
  if(!file) return;
  toast('Lendo o backup…');
  var isZip = /\.zip$/i.test(file.name) || file.type === 'application/zip';
  var p = isZip ? blobToBytes(file).then(readZip).then(function(z){
      if(!z['backup.json']) throw new Error('formato');
      return { manifest: JSON.parse(new TextDecoder().decode(z['backup.json'])), files: z };
    })
    : file.text().then(function(t){
      var d = JSON.parse(t);
      if(!d || d.app!=='vistoria-imovel' || !d.inspection) throw new Error('formato');
      return { manifest: { app:d.app, inspections:[{ inspection:d.inspection, photos:d.photos || [] }] }, files: {} };
    });
  p.then(function(r){
    var m = r.manifest;
    if(!m || m.app !== 'vistoria-imovel' || !Array.isArray(m.inspections)) throw new Error('formato');
    return m.inspections.reduce(function(chain, entry){
      return chain.then(function(){ return importOne(entry, r.files); });
    }, Promise.resolve()).then(function(){
      toast(m.inspections.length === 1 ? 'Backup importado: ' + (m.inspections[0].inspection.meta.imovel || 'vistoria sem nome') : plural(m.inspections.length,'vistoria importada','vistorias importadas'));
      renderList();
    });
  }).catch(function(err){ console.error(err); toast('Este arquivo não é um backup válido deste app.'); });
});
// Importa sempre como cópia nova (ids novos), para nunca sobrescrever o que já está no aparelho
function importOne(entry, files){
  var insp = normalize(entry.inspection);
  if(!Array.isArray(insp.sections)) return Promise.reject(new Error('formato'));
  var newId = uid('v_'), idMap = {}, now = new Date().toISOString();
  var jobs = (entry.photos || []).map(function(p){
    var nid = uid('p_'); idMap[p.id] = nid;
    var rec = Object.assign({}, p, {id:nid, insp:newId}); delete rec.file; delete rec.origFile; delete rec.data;
    var blob = p.file && files[p.file] ? new Blob([files[p.file]], {type:'image/jpeg'}) : p.data ? dataUrlToBlob(p.data) : null;
    if(!blob) return Promise.resolve(null);
    rec.blob = blob;
    if(p.origFile && files[p.origFile]) rec.orig = new Blob([files[p.origFile]], {type:'image/jpeg'});
    return makeThumb(blob, 360).then(function(t){ rec.thumb = t; return rec; }, function(){ return rec; });
  });
  return Promise.all(jobs).then(function(recs){
    recs = recs.filter(Boolean);
    function remap(arr){ return (arr||[]).map(function(x){ return idMap[x]; }).filter(Boolean); }
    insp.id = newId;
    insp.sections.forEach(function(s){ s.items.forEach(function(it){ it.photos = remap(it.photos); if(it.prev) it.prev.photos = remap(it.prev.photos); }); });
    Object.keys(insp.meters).forEach(function(k){ insp.meters[k].photos = remap(insp.meters[k].photos); });
    delete insp.deletedAt; insp.updatedAt = now; insp.backupAt = now;
    return Promise.all([DB.put('inspections', insp), DB.putMany('photos', recs)]);
  });
}

/* =========================================================
   RELATÓRIO
   ========================================================= */
var reportScope = 'full';
// Problemas que valem um aviso antes de gerar o relatório
function reportIssues(){
  var out = [];
  cur.sections.forEach(function(sec, si){ sec.items.forEach(function(it, ii){
    if(it.status !== 'reprovado') return;
    var ph = (it.photos||[]).filter(function(p){ return photoCache.has(p); }).length, miss = [];
    if(!(it.comment||'').trim()) miss.push('sem descrição');
    if(!ph) miss.push('sem foto');
    if(miss.length) out.push({sid:sec.id, iid:it.id, code:(si+1)+'.'+(ii+1), label:it.label, miss:miss, noText:!(it.comment||'').trim()});
  }); });
  return out;
}
function goToItem(sid, iid, focusNote){
  closeSheet();
  if(editMode) setEditMode(false);
  if(filter !== 'all') setFilter('all');
  openDetails.add(iid); openNotes.add(iid);
  setCollapsed(sid, false); refreshItem(sid, iid);
  var n = $('it-'+iid); if(!n) return;
  setTimeout(function(){
    n.scrollIntoView({block:'center', behavior: reduceMotion?'auto':'smooth'}); flash(n);
    var ta = n.querySelector('.item-note'); if(focusNote && ta) setTimeout(function(){ ta.focus(); }, reduceMotion ? 0 : 350);
  }, 340);
}
$('btnReport').addEventListener('click', openReportSheet);
function openReportSheet(){
  saveNow();
  var s = statsOf(cur), issues = reportIssues(), stale = ['vistoriador','construtora'].filter(sigStale), rv = isRevist();
  var h = '<h3>Gerar relatório</h3>'+
    '<div class="report-stats">'+
      '<span class="pill ok">'+okWord(s.ok)+'</span>'+
      '<span class="pill bad">'+badWord(s.bad)+'</span>'+
      (s.na?'<span class="pill">'+s.na+' N/A</span>':'')+
      (s.pend?'<span class="pill">'+plural(s.pend,'pendente','pendentes')+'</span>':'')+
    '</div>';
  if(s.pend) h += '<p class="sheet-sub">Os itens pendentes entram no relatório como “pendente”.</p>';
  if(issues.length){
    h += '<div class="issues"><p class="issues-title">'+icon('note')+(issues.length === 1 ? '1 item '+(rv?'não corrigido':'reprovado')+' está incompleto' : issues.length+' itens '+(rv?'não corrigidos':'reprovados')+' estão incompletos')+'</p>'+
      issues.slice(0, 8).map(function(x){
        return '<button type="button" class="issue" data-go="'+x.sid+'|'+x.iid+'|'+(x.noText?1:0)+'"><span class="issue-code">'+x.code+'</span><span class="issue-label">'+esc(x.label || 'Item sem descrição')+'<small>'+x.miss.join(' e ')+'</small></span>'+icon('arrow')+'</button>';
      }).join('') + (issues.length > 8 ? '<p class="sheet-sub" style="margin:6px 0 0">e mais '+(issues.length-8)+'.</p>' : '') + '</div>';
  }
  if(stale.length) h += '<p class="sheet-sub warn">'+(stale.length === 2 ? 'As duas assinaturas foram feitas' : 'A assinatura '+(stale[0]==='vistoriador'?'do vistoriador':'da construtora')+' foi feita')+' antes das últimas alterações e não vai no relatório. Assine de novo no fim da vistoria.</p>';
  h += '<div class="seg-ctl" role="group" aria-label="Conteúdo do relatório">'+
      '<button type="button" data-scope="full" aria-pressed="'+(reportScope==='full')+'" class="'+(reportScope==='full'?'is-on':'')+'">Completo</button>'+
      '<button type="button" data-scope="bad" aria-pressed="'+(reportScope==='bad')+'" class="'+(reportScope==='bad'?'is-on':'')+'">Só pendências</button>'+
    '</div>'+
    '<p class="sheet-sub scope-hint">'+(reportScope==='full' ? 'Dados, medidores, '+(rv?'itens não corrigidos':'itens reprovados')+' com fotos e o checklist inteiro.' : 'Só os '+(rv?'itens não corrigidos':'itens reprovados')+', com fotos grandes. Bom para mandar à construtora.')+'</p>'+
    '<div class="menu">'+
      '<button class="menu-item" data-r="pdf" type="button">'+icon('file')+'<span>PDF<small>Para enviar à construtora e imprimir</small></span></button>'+
      '<button class="menu-item" data-r="docx" type="button">'+icon('pencil')+'<span>Word (DOCX)<small>Para editar o texto antes de enviar</small></span></button>'+
    '</div>';
  openSheet(h, function(body){
    body.addEventListener('click', function(e){
      var g = e.target.closest('[data-go]');
      if(g){ var a = g.getAttribute('data-go').split('|'); goToItem(a[0], a[1], a[2] === '1'); return; }
      var sc = e.target.closest('[data-scope]');
      if(sc){ reportScope = sc.getAttribute('data-scope'); openReportSheet(); return; }
      var b = e.target.closest('[data-r]'); if(!b) return;
      var kind = b.getAttribute('data-r'), scope = reportScope;
      busy(kind==='pdf' ? 'Montando o PDF…' : 'Montando o DOCX…');
      setTimeout(function(){
        (kind==='pdf' ? buildPDF(scope) : buildDOCX(scope)).then(function(blob){
          var nm = baseName() + (scope==='bad' ? '-pendencias' : '') + (kind==='pdf' ? '.pdf' : '.docx');
          showReady('Relatório pronto', blob, nm, kind==='pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        }).catch(function(err){
          console.error(err); dropAssets();
          $('sheetBody').innerHTML = '<h3>Não foi possível gerar o relatório</h3><p class="sheet-sub">'+esc(String(err && err.message || err))+'</p><div class="sheet-actions"><button class="btn btn-quiet" type="button" data-x="close">Fechar</button></div>';
          $('sheetBody').onclick = function(ev){ if(ev.target.closest('[data-x="close"]')) closeSheet(); };
        });
      }, 40);
    });
  });
}

/* Itens agrupados para o relatório */
function reportModel(){
  var rows = [], bad = [];
  function ph(ids){ return (ids||[]).map(function(p){ return photoCache.get(p); }).filter(Boolean); }
  cur.sections.forEach(function(sec, si){
    var items = sec.items.map(function(it, ii){
      var r = { code:(si+1)+'.'+(ii+1), label:it.label||'(sem descrição)', status:it.status, comment:it.comment||'',
        photos:ph(it.photos), section:sec.title||'Ambiente sem nome',
        prev: it.prev ? { comment: it.prev.comment || '', photos: ph(it.prev.photos) } : null };
      if(it.status==='reprovado') bad.push(r);
      return r;
    });
    rows.push({ n:si+1, title:sec.title||'Ambiente sem nome', stats:secStats(sec), items:items });
  });
  var meters = METERS.map(function(m){ var d = cur.meters[m.k]; return { name:m.t, reading:d.reading||'', photos:ph(d.photos) }; })
    .filter(function(m){ return m.reading || m.photos.length; });
  return { sections:rows, bad:bad, stats:statsOf(cur), meters:meters };
}
function metaRows(){
  var m = cur.meta, rows = [];
  rows.push(['Imóvel / unidade', m.imovel || '-']);
  if(m.bloco) rows.push(['Bloco / torre', m.bloco]);
  rows.push(['Endereço', m.endereco || '-']);
  if(m.comprador) rows.push(['Comprador', m.comprador]);
  if(m.contrato) rows.push(['Nº do contrato', m.contrato]);
  rows.push([isRevist() ? 'Data da re-vistoria' : 'Data da vistoria', fmtDateBR(m.data)]);
  if(isRevist() && cur.parentDate) rows.push(['Vistoria original', fmtDateBR(cur.parentDate)]);
  rows.push(['Vistoriador', m.responsavel || '-']);
  rows.push(['Representante da construtora', m.construtora || '-']);
  if(m.chaves) rows.push(['Chaves entregues', m.chaves]);
  return rows;
}
// Fontes padrão do PDF só têm Latin-1/WinAnsi
function pdfSafe(s){
  return String(s==null?'':s).replace(/[—–]/g,'-').replace(/…/g,'...').replace(/[‘’]/g,"'").replace(/[“”]/g,'"')
    .replace(/[^\x00-\xFF]/g,'');
}
// Bytes e tamanho de cada foto, carregados uma vez
function photoAsset(p){
  if(p._asset) return Promise.resolve(p._asset);
  return Promise.all([blobToBytes(p.blob), loadImage(p.blob)]).then(function(r){
    var a = { bytes:r[0], w:r[1].img.naturalWidth, h:r[1].img.naturalHeight }; r[1].revoke();
    Object.defineProperty(p, '_asset', {value:a, enumerable:false, configurable:true, writable:true});
    return a;
  });
}
function dropAssets(){ photoCache.forEach(function(p){ if(p._asset) delete p._asset; }); }

async function buildPDF(scope){
  var jsPDF = window.jspdf && window.jspdf.jsPDF;
  if(!jsPDF) throw new Error('Biblioteca de PDF não carregou. Recarregue a página.');
  var doc = new jsPDF({unit:'pt', format:'a4', compress:true});
  var PW = doc.internal.pageSize.getWidth(), PH = doc.internal.pageSize.getHeight();
  var M = 42, W = PW - M*2, BOTTOM = PH - 48, y = M;
  var C = { ink:[23,32,43], ink2:[75,86,101], ink3:[122,132,147], line:[212,218,225], fill:[243,245,248],
            accent:[31,79,163], ok:[22,119,74], bad:[191,49,40], na:[90,101,116] };
  var model = reportModel(), st = model.stats, rv = isRevist(), onlyBad = scope === 'bad';
  var ST = rv ? {aprovado:'CORRIGIDO', reprovado:'NÃO CORRIGIDO', na:'N/A', pendente:'PENDENTE'} : {aprovado:'APROVADO', reprovado:'REPROVADO', na:'N/A', pendente:'PENDENTE'};

  function color(c){ doc.setTextColor(c[0],c[1],c[2]); }
  function font(style, size){ doc.setFont('helvetica', style||'normal'); doc.setFontSize(size||10); }
  function ensure(h){ if(y + h > BOTTOM){ doc.addPage(); y = M; return true; } return false; }
  function hr(c, x0){ doc.setDrawColor.apply(doc, c||C.line); doc.setLineWidth(.6); doc.line(x0 || M, y, M+W, y); }
  function wrap(t, w){ return doc.splitTextToSize(pdfSafe(t), w); }
  function heading(t, sub, need){
    ensure(need || 44); y += 8;
    font('bold', 13.5); color(C.ink); doc.text(pdfSafe(t), M, y + 10); y += 18;
    if(sub){ font('italic', 8.5); color(C.ink3); doc.text(pdfSafe(sub), M, y + 4); y += 12; }
    y += 4;
  }
  function textBlock(t, x, w, style, size, c, lh){
    font(style, size); color(c);
    wrap(t, w).forEach(function(l){ ensure(lh); doc.text(l, x, y + size*0.8); y += lh; });
  }
  // Fotos grandes, uma por linha
  function fit(a, x0, maxH){ var w = M + W - x0, h = w * a.h / a.w; if(h > maxH){ h = maxH; w = h * a.w / a.h; } return {w:w, h:h}; }
  async function photos(list, x0, caption, maxHt){
    var w0 = M + W - x0, maxH = maxHt || 380;
    for(var i=0; i<list.length; i++){
      var a = await photoAsset(list[i]), ratio = a.w / a.h, w = w0, h = w / ratio;
      if(h > maxH){ h = maxH; w = h * ratio; }
      ensure(h + 18);
      try{ doc.addImage(a.bytes, 'JPEG', x0, y + 2, w, h, 'p' + list[i].id, 'NONE'); }catch(e){ console.warn(e); }
      y += h + 4;
      font('normal', 7.5); color(C.ink3);
      doc.text(pdfSafe(caption + (list.length > 1 ? ' - foto ' + (i+1) + ' de ' + list.length : '') + (list[i].orig ? ' (com marcação)' : '')), x0, y + 7);
      y += 14;
    }
  }

  // Cabeçalho
  font('bold', 9); color(C.accent);
  doc.text(pdfSafe((rv ? 'RELATÓRIO DE RE-VISTORIA' : 'RELATÓRIO DE VISTORIA DE IMÓVEL') + (onlyBad ? ' - PENDÊNCIAS' : '')), M, y + 8);
  y += 26;
  font('bold', 19); color(C.ink);
  wrap(cur.meta.imovel || 'Imóvel sem identificação', W).forEach(function(l){ doc.text(l, M, y); y += 23; });
  y += 2;
  metaRows().forEach(function(r){
    font('normal', 10.5); var lines = wrap(r[1], W - 170);
    ensure(lines.length*13 + 4);
    font('normal', 9.5); color(C.ink3); doc.text(pdfSafe(r[0]), M, y + 9);
    font('normal', 10.5); color(C.ink); lines.forEach(function(l, i){ doc.text(l, M + 170, y + 9 + i*13); });
    y += lines.length*13 + 4;
  });
  y += 10;

  // Resumo em caixas
  var boxes = [['Itens', st.total, C.ink], [rv?'Corrigidos':'Aprovados', st.ok, C.ok], [rv?'Não corrigidos':'Reprovados', st.bad, C.bad], ['Não se aplica', st.na, C.na], ['Pendentes', st.pend, C.ink2]];
  var bw = (W - 4*8) / 5, bh = 48;
  ensure(bh + 10);
  boxes.forEach(function(b, i){
    var x = M + i*(bw+8);
    doc.setFillColor.apply(doc, C.fill); doc.roundedRect(x, y, bw, bh, 4, 4, 'F');
    font('bold', 18); color(b[2]); doc.text(String(b[1]), x + 10, y + 24);
    font('normal', 8.5); color(C.ink2); doc.text(pdfSafe(b[0]), x + 10, y + 39);
  });
  y += bh + 14;

  // Medidores
  if(!onlyBad && model.meters.length){
    heading('Leituras dos medidores');
    for(var mi=0; mi<model.meters.length; mi++){
      var mt = model.meters[mi];
      ensure(20);
      font('bold', 10.5); color(C.ink); doc.text(pdfSafe(mt.name), M, y + 9);
      font('normal', 10.5); doc.text(pdfSafe(mt.reading || 'Leitura não anotada'), M + 170, y + 9);
      y += 18;
      await photos(mt.photos, M, 'Medidor de ' + mt.name.toLowerCase(), 260);
      y += 2;
    }
  }

  // Pendências, com fotos grandes
  heading((rv ? 'Itens não corrigidos (' : 'Itens reprovados (') + model.bad.length + ')', model.bad.length ? 'As fotos têm data, hora e localização gravadas na imagem no momento da captura.' : '', model.bad.length ? 200 : 44);
  if(!model.bad.length){
    font('normal', 10.5); color(C.ink2); doc.text(rv ? 'Nenhum item ficou sem correção.' : 'Nenhum item reprovado.', M, y + 4); y += 18;
  } else {
    for(var bi=0; bi<model.bad.length; bi++){
      var r = model.bad[bi];
      // mantém o título do item junto da primeira foto
      var firstPh = (r.prev && r.prev.photos[0]) || r.photos[0], need = 70;
      if(firstPh){ font('normal', 10.5); need = 28 + wrap(r.comment || 'x', W - 46).length * 13.5 + 30 + fit(await photoAsset(firstPh), M + 46, 380).h; }
      if(need > BOTTOM - M) need = 70;
      ensure(need);
      doc.setFillColor(251,230,227); doc.rect(M, y, W, 22, 'F');
      font('bold', 10); color(C.bad); doc.text(r.code, M + 8, y + 15);
      font('bold', 10); color(C.ink); doc.text(wrap(r.section + ' - ' + r.label, W - 60)[0], M + 46, y + 15);
      y += 28;
      var lbl = wrap(r.section + ' - ' + r.label, W - 60);
      if(lbl.length > 1){ textBlock(lbl.slice(1).join(' '), M + 46, W - 60, 'bold', 10, C.ink, 13); }
      if(r.prev){
        textBlock('Antes' + (cur.parentDate ? ' (' + fmtDateBR(cur.parentDate) + ')' : '') + ': ' + (r.prev.comment || 'sem descrição'), M + 46, W - 46, 'italic', 9.5, C.ink2, 12.5);
        y += 4;
        await photos(r.prev.photos, M + 46, 'Antes - item ' + r.code);
        textBlock((rv ? 'Agora: ' : '') + (r.comment || 'Sem descrição.'), M + 46, W - 46, 'normal', 10.5, C.ink, 13.5);
      } else {
        textBlock(r.comment || 'Sem descrição.', M + 46, W - 46, 'normal', 10.5, C.ink, 13.5);
      }
      y += 6;
      await photos(r.photos, M + 46, 'Item ' + r.code);
      y += 6;
    }
  }

  // Checklist completo
  if(!onlyBad){
    heading('Checklist completo', 'As fotos dos itens ' + (rv ? 'não corrigidos' : 'reprovados') + ' estão na seção anterior.', 110);
    for(var si=0; si<model.sections.length; si++){
      var sec = model.sections[si];
      ensure(76);
      doc.setFillColor.apply(doc, C.fill); doc.rect(M, y, W, 24, 'F');
      font('bold', 11); color(C.ink); doc.text(pdfSafe(sec.n + '. ' + sec.title), M + 8, y + 16);
      font('normal', 9); color(C.ink2); doc.text(sec.stats.done + '/' + sec.stats.total, M + W - 8, y + 16, {align:'right'});
      y += 30;
      for(var ii=0; ii<sec.items.length; ii++){
        var it = sec.items[ii], k = it.status || 'pendente';
        var stColor = k==='aprovado'?C.ok : k==='reprovado'?C.bad : k==='na'?C.na : C.ink3;
        font('normal', 10); var lab = wrap(it.label, W - 40 - 100);
        ensure(lab.length*13 + 8);
        font('normal', 8.5); color(C.ink3); doc.text(it.code, M + 6, y + 9);
        font('normal', 10); color(C.ink); lab.forEach(function(l, i){ doc.text(l, M + 40, y + 9 + i*13); });
        font('bold', 8.5); color(stColor); doc.text(pdfSafe(ST[k]), M + W - 6, y + 9, {align:'right'});
        y += lab.length*13 + 4;
        if(it.prev && it.status !== 'reprovado' && it.prev.comment){ textBlock('Antes: ' + it.prev.comment, M + 40, W - 60, 'italic', 9, C.ink3, 12); }
        if(it.comment){ textBlock(it.comment, M + 40, W - 60, 'italic', 9.5, C.ink2, 12.5); y += 2; }
        if(it.photos.length && it.status !== 'reprovado'){ y += 2; await photos(it.photos, M + 40, 'Item ' + it.code); }
        doc.setDrawColor.apply(doc, C.line); doc.setLineWidth(.4); doc.line(M + 40, y + 2, M + W, y + 2);
        y += 8;
      }
      y += 8;
    }
  }

  if(cur.observacoes){
    heading('Observações gerais');
    textBlock(cur.observacoes, M, W, 'normal', 10.5, C.ink, 14);
    y += 8;
  }

  // Assinaturas (as feitas antes de alterações ficam de fora)
  ensure(160);
  heading('Assinaturas');
  var colW = (W - 30) / 2;
  [['vistoriador', cur.meta.responsavel, 'Vistoriador'], ['construtora', cur.meta.construtora, 'Representante da construtora']].forEach(function(s, i){
    var x = M + i*(colW + 30), sig = cur.signatures[s[0]], stale = sigStale(s[0]);
    if(sig && !stale){
      try{
        var pr = doc.getImageProperties(sig.img), ratio = pr.width/pr.height, h = 64, w = h*ratio;
        if(w > colW){ w = colW; h = w/ratio; }
        doc.addImage(sig.img, 'PNG', x, y + 70 - h, w, h);
      }catch(e){}
    }
    doc.setDrawColor.apply(doc, C.ink3); doc.setLineWidth(.7); doc.line(x, y + 74, x + colW, y + 74);
    font('bold', 10); color(C.ink); doc.text(pdfSafe(s[1] || ' '), x, y + 89);
    font('normal', 9); color(C.ink2); doc.text(pdfSafe(s[2]), x, y + 102);
    font('normal', 8); color(C.ink3);
    if(sig && !stale && sig.at) doc.text(pdfSafe('Assinado em ' + fmtDT(sig.at)), x, y + 114);
  });
  y += 124;

  // Rodapé com páginas
  var n = doc.internal.getNumberOfPages();
  var footL = pdfSafe((rv ? 'Re-vistoria - ' : 'Vistoria - ') + (cur.meta.imovel || 'imovel') + ' - ' + fmtDateBR(cur.meta.data));
  for(var p=1; p<=n; p++){
    doc.setPage(p);
    doc.setDrawColor.apply(doc, C.line); doc.setLineWidth(.5); doc.line(M, PH - 32, M + W, PH - 32);
    font('normal', 8); color(C.ink3);
    doc.text(footL, M, PH - 20);
    doc.text('Página ' + p + ' de ' + n, M + W, PH - 20, {align:'right'});
  }
  dropAssets();
  return doc.output('blob');
}

async function buildDOCX(scope){
  if(!window.htmlDocx) throw new Error('Biblioteca de DOCX não carregou. Recarregue a página.');
  var model = reportModel(), st = model.stats, rv = isRevist(), onlyBad = scope === 'bad';
  var col = { aprovado:'#16774A', reprovado:'#BF3128', na:'#5A6574', pendente:'#7A8493' };
  var lbl = rv ? { aprovado:'CORRIGIDO', reprovado:'NÃO CORRIGIDO', na:'N/A', pendente:'PENDENTE' } : { aprovado:'APROVADO', reprovado:'REPROVADO', na:'N/A', pendente:'PENDENTE' };
  // Uma foto por linha, ocupando a largura da página (até ~16 cm)
  async function imgs(list, caption){
    var out = '';
    for(var i=0; i<list.length; i++){
      var a = await photoAsset(list[i]), url = await blobToDataUrl(list[i].blob);
      var w = 600, h = Math.round(w * a.h / a.w);
      if(h > 520){ h = 520; w = Math.round(h * a.w / a.h); }
      out += '<p style="margin:6pt 0 0"><img src="' + url + '" width="' + w + '" height="' + h + '"></p>' +
        '<p class="small" style="margin:0 0 8pt">' + esc(caption + (list.length > 1 ? ' – foto ' + (i+1) + ' de ' + list.length : '') + (list[i].orig ? ' (com marcação)' : '')) + '</p>';
    }
    return out;
  }
  var h = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>'+
    'body{font-family:Calibri,Arial,sans-serif;color:#17202B;font-size:11pt;}'+
    'h1{font-size:20pt;margin:0 0 6pt;} h2{font-size:14pt;margin:18pt 0 6pt;} h3{font-size:12pt;margin:14pt 0 4pt;background:#F3F5F8;padding:4pt 6pt;}'+
    'h4{font-size:11.5pt;margin:14pt 0 4pt;background:#FBE6E3;padding:4pt 6pt;}'+
    'table{border-collapse:collapse;width:100%;} td,th{padding:4pt 6pt;vertical-align:top;font-size:10.5pt;text-align:left;}'+
    '.meta td.k{color:#4B5665;width:170pt;}'+
    '.it td{border-bottom:1pt solid #E4E8ED;} .code{color:#7A8493;font-family:Consolas,monospace;width:34pt;} .st{font-weight:bold;width:90pt;text-align:right;}'+
    '.cm{color:#4B5665;font-style:italic;} .small{color:#7A8493;font-size:9pt;}'+
    '</style></head><body>';
  h += '<p class="small" style="color:#1F4FA3;font-weight:bold">' + (rv ? 'RELATÓRIO DE RE-VISTORIA' : 'RELATÓRIO DE VISTORIA DE IMÓVEL') + (onlyBad ? ' – PENDÊNCIAS' : '') + '</p>';
  h += '<h1>' + esc(cur.meta.imovel || 'Imóvel sem identificação') + '</h1><table class="meta">';
  metaRows().forEach(function(r){ h += '<tr><td class="k">' + esc(r[0]) + '</td><td>' + esc(r[1] === '-' ? '—' : r[1]) + '</td></tr>'; });
  h += '<tr><td class="k">Resumo</td><td>' + st.total + ' itens: ' + okWord(st.ok) + ', ' + badWord(st.bad) + ', ' + st.na + ' não se aplica, ' + plural(st.pend,'pendente','pendentes') + '</td></tr></table>';
  if(!onlyBad && model.meters.length){
    h += '<h2>Leituras dos medidores</h2>';
    for(var mi=0; mi<model.meters.length; mi++){
      var mt = model.meters[mi];
      h += '<p><b>' + esc(mt.name) + ':</b> ' + esc(mt.reading || 'leitura não anotada') + '</p>' + await imgs(mt.photos, 'Medidor de ' + mt.name.toLowerCase());
    }
  }
  h += '<h2>' + (rv ? 'Itens não corrigidos (' : 'Itens reprovados (') + model.bad.length + ')</h2>';
  if(!model.bad.length) h += '<p>' + (rv ? 'Nenhum item ficou sem correção.' : 'Nenhum item reprovado.') + '</p>';
  else {
    h += '<p class="small">As fotos têm data, hora e localização gravadas na imagem no momento da captura.</p>';
    for(var bi=0; bi<model.bad.length; bi++){
      var r = model.bad[bi];
      h += '<h4><span style="color:#BF3128">' + r.code + '</span> &nbsp;' + esc(r.section) + ' – ' + esc(r.label) + '</h4>';
      if(r.prev){
        h += '<p class="cm">Antes' + (cur.parentDate ? ' (' + fmtDateBR(cur.parentDate) + ')' : '') + ': ' + esc(r.prev.comment || 'sem descrição') + '</p>' + await imgs(r.prev.photos, 'Antes – item ' + r.code);
        h += '<p>Agora: ' + esc(r.comment || 'Sem descrição.') + '</p>';
      } else h += '<p>' + esc(r.comment || 'Sem descrição.') + '</p>';
      h += await imgs(r.photos, 'Item ' + r.code);
    }
  }
  if(!onlyBad){
    h += '<h2>Checklist completo</h2><p class="small">As fotos dos itens ' + (rv ? 'não corrigidos' : 'reprovados') + ' estão na seção anterior.</p>';
    for(var si=0; si<model.sections.length; si++){
      var sec = model.sections[si];
      h += '<h3>' + sec.n + '. ' + esc(sec.title) + ' (' + sec.stats.done + '/' + sec.stats.total + ')</h3><table class="it">';
      for(var ii=0; ii<sec.items.length; ii++){
        var it = sec.items[ii], k = it.status || 'pendente';
        h += '<tr><td class="code">' + it.code + '</td><td>' + esc(it.label);
        if(it.prev && it.status !== 'reprovado' && it.prev.comment) h += '<br><span class="small">Antes: ' + esc(it.prev.comment) + '</span>';
        if(it.comment) h += '<br><span class="cm">' + esc(it.comment) + '</span>';
        h += '</td><td class="st" style="color:' + col[k] + '">' + lbl[k] + '</td></tr>';
        if(it.photos.length && it.status !== 'reprovado') h += '<tr><td></td><td colspan="2">' + await imgs(it.photos, 'Item ' + it.code) + '</td></tr>';
      }
      h += '</table>';
    }
  }
  if(cur.observacoes) h += '<h2>Observações gerais</h2><p>' + esc(cur.observacoes).replace(/\n/g,'<br>') + '</p>';
  h += '<h2>Assinaturas</h2><table><tr>';
  [['vistoriador', cur.meta.responsavel, 'Vistoriador'], ['construtora', cur.meta.construtora, 'Representante da construtora']].forEach(function(s){
    var sig = cur.signatures[s[0]], ok = sig && !sigStale(s[0]);
    h += '<td style="width:50%;padding-right:24pt">' + (ok ? '<img src="' + sig.img + '" width="220" height="80">' : '<br><br><br>') +
      '<div style="border-top:1pt solid #7A8493;padding-top:4pt"><b>' + esc(s[1] || '') + '</b><br><span class="small">' + s[2] + (ok && sig.at ? '<br>Assinado em ' + fmtDT(sig.at) : '') + '</span></div></td>';
  });
  h += '</tr></table></body></html>';
  dropAssets();
  return window.htmlDocx.asBlob(h);
}

/* =========================================================
   RE-VISTORIA: nova vistoria só com as pendências
   ========================================================= */
function startRevistoria(){
  saveNow();
  var bad = []; cur.sections.forEach(function(s){ s.items.forEach(function(it){ if(it.status === 'reprovado') bad.push(it); }); });
  if(!bad.length){ closeSheet(); toast(isRevist() ? 'Nenhum item ficou sem correção' : 'Esta vistoria não tem itens reprovados'); return; }
  openSheet(
    '<h3>Nova vistoria das pendências</h3>'+
    '<p class="sheet-sub">Cria uma re-vistoria com '+plural(bad.length,'item','itens')+' '+(isRevist()?'não corrigidos':'reprovados')+'. Cada item leva a descrição e as fotos de antes, e você marca <b>Corrigido</b> ou <b>Não corrigido</b>. Esta vistoria não muda.</p>'+
    '<div class="sheet-actions"><button type="button" class="btn btn-quiet" data-x="no">Cancelar</button><button type="button" class="btn btn-primary" data-x="yes">Criar re-vistoria</button></div>',
    function(body){ body.addEventListener('click', function(e){
      var x = e.target.closest('[data-x]'); if(!x) return;
      if(x.getAttribute('data-x') !== 'yes'){ closeSheet(); return; }
      busy('Copiando itens e fotos…');
      makeRevistoria().then(function(v){ closeSheet(); location.hash = '#/v/' + v.id; })
        .catch(function(err){ console.error(err); toast('Não foi possível criar a re-vistoria.'); });
    }); });
}
function makeRevistoria(){
  var src = cur, v = newInspection([]), copies = [];
  v.kind = 'revistoria'; v.parentId = src.id; v.parentDate = src.meta.data;
  v.meta = Object.assign({}, src.meta, { data: todayISO() });
  ['vistoriador','construtora'].forEach(function(k){ v.signatures[k] = null; });
  function copyPhotos(ids){
    return (ids||[]).map(function(id){
      var p = photoCache.get(id); if(!p) return null;
      var c = Object.assign({}, p, { id: uid('p_'), insp: v.id, before: true });
      copies.push(c); return c.id;
    }).filter(Boolean);
  }
  v.sections = src.sections.map(function(s){
    var items = s.items.filter(function(it){ return it.status === 'reprovado'; }).map(function(it){
      var n = makeItem(it.label);
      // Numa re-vistoria de re-vistoria, o "antes" é o histórico mais recente
      n.prev = { comment: it.comment || '', photos: copyPhotos(it.photos) };
      if(it.prev && !n.prev.photos.length) n.prev.photos = copyPhotos(it.prev.photos);
      return n;
    });
    return items.length ? { id: uid('s_'), title: s.title, items: items } : null;
  }).filter(Boolean);
  return Promise.all([DB.put('inspections', v), DB.putMany('photos', copies)]).then(function(){ return v; });
}

/* =========================================================
   GALERIA: salvar fotos no aparelho (folha de compartilhar)
   ========================================================= */
var GAL_BATCH = 20;
function downloadAll(files){
  files.forEach(function(f, i){ setTimeout(function(){ downloadBlob(f, f.name); }, i*350); });
}
// items: [{name, blob}]. opts: onSaved(lote), onRemove(todos) — onRemove só aparece quando informado.
function openGallerySheet(items, opts){
  opts = opts || {};
  var batches = [], files = [], done = [];
  for(var i=0; i<items.length; i+=GAL_BATCH) batches.push(items.slice(i, i+GAL_BATCH));
  // Os arquivos são montados antes do toque: o iPhone só abre a folha de compartilhar se o share() vier direto do toque.
  files = batches.map(function(b){ return b.map(function(it){ return new File([it.blob], it.name, {type:'image/jpeg'}); }); });
  done = batches.map(function(){ return false; });
  var multi = batches.length > 1;
  function html(){
    var h = '<h3>Salvar na galeria</h3><p class="sheet-sub">'+plural(items.length,'foto','fotos')+'. O iPhone vai abrir a folha de compartilhar: toque em <b>Salvar imagem</b> (ou <b>Salvar imagens</b>).'+(multi ? ' As fotos vão em '+batches.length+' lotes de até '+GAL_BATCH+'.' : '')+'</p>';
    if(!multi) h += '<div class="sheet-actions"><button type="button" class="btn btn-primary" data-b="0"'+(done[0]?' disabled':'')+'>'+icon(done[0]?'check':'share')+'<span>'+(done[0]?'Enviado':'Salvar '+plural(items.length,'foto','fotos'))+'</span></button></div>';
    else {
      var from = 1;
      h += '<div class="menu">'+batches.map(function(b, i){
        var line = '<button class="menu-item" data-b="'+i+'" type="button"'+(done[i]?' disabled':'')+'>'+icon(done[i]?'check':'share')+'<span>Lote '+(i+1)+': fotos '+from+' a '+(from+b.length-1)+'<small>'+(done[i]?'Enviado':'Toque para salvar')+'</small></span></button>';
        from += b.length; return line;
      }).join('')+'</div>';
    }
    if(done.every(Boolean)){
      h += '<p class="sheet-sub" style="margin-top:14px">Pronto. Se você tocou em “Salvar”, as fotos já estão na galeria.</p>';
      h += opts.onRemove
        ? '<div class="sheet-actions"><button type="button" class="btn btn-quiet" data-keep="1">Manter no app</button><button type="button" class="btn btn-primary" data-rm="1">Remover do app</button></div>'
        : '<div class="sheet-actions"><button type="button" class="btn btn-primary" data-keep="1">Fechar</button></div>';
    }
    return h;
  }
  openSheet(html(), function(body){
    function draw(){ body.innerHTML = html(); }
    body.addEventListener('click', function(e){
      if(e.target.closest('[data-rm]')){ closeSheet(); if(opts.onRemove) opts.onRemove(items); return; }
      if(e.target.closest('[data-keep]')){ closeSheet(); return; }
      var b = e.target.closest('[data-b]'); if(!b) return;
      var i = +b.getAttribute('data-b'), fl = files[i];
      function ok(){ done[i] = true; if(opts.onSaved) opts.onSaved(batches[i]); draw(); }
      var can = false;
      try{ can = !finePointer && navigator.canShare && navigator.canShare({files:fl}); }catch(err){}
      if(can){
        navigator.share({files:fl}).then(ok).catch(function(err){
          if(err && err.name==='AbortError') return;
          downloadAll(fl); ok();
        });
      } else { downloadAll(fl); ok(); }
    });
  });
}
function stampName(d){ return d.getFullYear()+pad(d.getMonth()+1)+pad(d.getDate())+'-'+pad(d.getHours())+pad(d.getMinutes())+pad(d.getSeconds()); }
function galleryFromInspection(){
  var recs = [];
  photoCache.forEach(function(p){ recs.push(p); });
  if(!recs.length){ closeSheet(); toast('Esta vistoria ainda não tem fotos'); return; }
  recs = recs.filter(function(p){ return p.blob && !p.before; });
  if(!recs.length){ closeSheet(); toast('Esta vistoria ainda não tem fotos novas'); return; }
  recs.sort(function(a,b){ return (a.takenAt||'').localeCompare(b.takenAt||''); });
  var base = 'vistoria-' + (slug(cur.meta.imovel) || 'imovel');
  openGallerySheet(recs.map(function(p, i){
    var d = p.takenAt ? new Date(p.takenAt) : new Date();
    return { name: base + '-' + (p.item ? p.item + '-' : '') + stampName(d) + '-' + (i+1) + '.jpg', blob: p.blob };
  }));
}

/* =========================================================
   CÂMERA: sessão de fotos com carimbo
   ========================================================= */
var shotsCache = new Map(), camBusy = 0, camUrls = [];
function renderCamBusy(){
  var g = $('shotGrid'); g.querySelectorAll('.shot.is-busy').forEach(function(n){ n.remove(); });
  for(var i=0;i<camBusy;i++) g.insertAdjacentHTML('afterbegin', '<span class="shot is-busy" aria-label="Processando foto"><span class="spinner"></span></span>');
  if(camBusy) $('camEmpty').hidden = true;
}
function shotThumb(s){
  if(typeof s.thumb === 'string') return s.thumb;            // fotos antigas: miniatura em texto
  var u = URL.createObjectURL(s.thumb || s.blob); camUrls.push(u); return u;
}
function renderCam(){
  $('camLabel').value = lsGet('vistoria_cam_label') || '';
  return DB.all('shots').then(function(list){
    list.sort(function(a,b){ return (b.takenAt||'').localeCompare(a.takenAt||''); });
    shotsCache = new Map(); list.forEach(function(s){ shotsCache.set(s.id, s); });
    var pending = list.filter(function(s){ return !s.saved; }).length;
    $('camState').textContent = list.length ? plural(list.length,'foto','fotos') + (pending ? ' · ' + pending + ' para salvar' : ' · todas salvas') : 'Nenhuma foto';
    $('camEmpty').hidden = list.length > 0;
    camUrls.forEach(function(u){ URL.revokeObjectURL(u); }); camUrls = [];
    $('shotGrid').innerHTML = list.map(function(s){
      return '<button type="button" class="shot'+(s.saved?' is-saved':'')+'" data-id="'+esc(s.id)+'" aria-label="Ver foto de '+esc(fmtDateTime(new Date(s.takenAt)))+(s.saved?' (já salva na galeria)':'')+'"><img src="'+shotThumb(s)+'" alt="">'+(s.saved?'<span class="badge">'+icon('check')+'</span>':'')+'</button>';
    }).join('');
    renderCamBusy();
    var g = $('btnGallery'); g.disabled = !pending;
    g.querySelector('span').textContent = pending ? 'Salvar (' + pending + ')' : 'Salvar';
  });
}
$('camLabel').addEventListener('input', function(){ lsSet('vistoria_cam_label', this.value); });
$('camLabel').addEventListener('keydown', function(e){ if(e.key==='Enter'){ e.preventDefault(); this.blur(); } });
$('btnShoot').addEventListener('click', function(){ beginCapture($('camInput')); });
$('camInput').addEventListener('change', function(e){
  var file = e.target.files && e.target.files[0];
  e.target.value = '';
  if(!file) return;
  var label = $('camLabel').value.trim();
  // miniatura provisória enquanto a foto é processada
  camBusy++; renderCamBusy();
  processCapture(file, {context:label, max:2560, quality:0.86}).then(function(r){
    camBusy--;
    var loc = r.loc;
    var rec = { id: uid('c_'), blob: r.res.blob, thumb: r.res.thumb, takenAt: r.taken.toISOString(),
      lat: loc.lat==null?null:loc.lat, lng: loc.lng==null?null:loc.lng, acc: loc.acc==null?null:loc.acc, address: loc.address||'', label: label, saved: false };
    return DB.put('shots', rec).then(function(){ haptic(); if(location.hash==='#/camera') return renderCam(); });
  }).catch(function(err){ console.error(err); camBusy = Math.max(0, camBusy-1); renderCamBusy(); toast('Não foi possível salvar a foto. Tente de novo.'); });
});
$('shotGrid').addEventListener('click', function(e){
  var b = e.target.closest('.shot'); if(b) openShotViewer(b.getAttribute('data-id'));
});
function removeShots(list, msg){
  if(!list.length) return Promise.resolve();
  return DB.delMany('shots', list.map(function(s){ return s.id; })).then(function(){
    renderCam();
    toast(msg, function(){ DB.putMany('shots', list).then(function(){ if(location.hash==='#/camera') renderCam(); else renderHome(); }); });
  });
}
$('btnGallery').addEventListener('click', function(){
  var pend = [];
  shotsCache.forEach(function(s){ if(!s.saved) pend.push(s); });
  if(!pend.length) return;
  pend.sort(function(a,b){ return (a.takenAt||'').localeCompare(b.takenAt||''); });
  openGallerySheet(pend.map(function(s, i){
    return { id: s.id, name: 'foto-' + (s.label ? (slug(s.label) || 'sessao') + '-' : '') + stampName(new Date(s.takenAt)) + '-' + (i+1) + '.jpg', blob: s.blob };
  }), {
    onSaved: function(batch){
      var ids = {}; batch.forEach(function(it){ ids[it.id] = true; });
      var upd = []; shotsCache.forEach(function(s){ if(ids[s.id]){ s.saved = true; upd.push(s); } });
      DB.putMany('shots', upd).then(renderCam);
    },
    onRemove: function(all){
      var rm = all.map(function(it){ return shotsCache.get(it.id); }).filter(Boolean);
      removeShots(rm, plural(rm.length,'foto removida','fotos removidas') + ' do app');
    }
  });
});
$('btnCamMenu').addEventListener('click', function(){
  var dark = currentTheme()==='dark', saved = [], all = [];
  shotsCache.forEach(function(s){ all.push(s); if(s.saved) saved.push(s); });
  openSheet(
    '<div class="menu">'+
      (saved.length ? '<button class="menu-item" data-m="rmsaved" type="button">'+icon('trash')+'<span>Remover fotos já salvas<small>'+plural(saved.length,'foto','fotos')+' deste app, sem mexer na galeria</small></span></button>' : '')+
      (all.length ? '<button class="menu-item is-danger" data-m="rmall" type="button">'+icon('trash')+'<span>Remover todas as fotos<small>'+plural(all.length,'foto','fotos')+' deste app</small></span></button>' : '')+
      geoMenuHTML()+
      '<button class="menu-item" data-m="theme" type="button">'+icon(dark?'sun':'moon')+'<span>'+(dark?'Usar tema claro':'Usar tema escuro')+'</span></button>'+
    '</div>',
    function(body){
      body.addEventListener('click', function(e){
        var b = e.target.closest('[data-m]'); if(!b) return;
        var m = b.getAttribute('data-m');
        if(geoMenuAction(m)) return;
        if(m==='theme'){ applyTheme(dark?'light':'dark'); closeSheet(); }
        if(m==='rmsaved'){ closeSheet(); removeShots(saved, plural(saved.length,'foto removida','fotos removidas')); }
        if(m==='rmall'){
          var pend = all.length - saved.length;
          openSheet(
            '<h3>Remover todas as fotos?</h3>'+
            '<p class="sheet-sub">'+(pend ? 'Há '+plural(pend,'foto que ainda não foi salva','fotos que ainda não foram salvas')+' na galeria. ' : '')+'Esta ação remove '+plural(all.length,'foto','fotos')+' do app.</p>'+
            '<div class="sheet-actions"><button type="button" class="btn btn-quiet" data-x="no">Cancelar</button><button type="button" class="btn btn-danger" data-x="yes">Remover</button></div>',
            function(bd){ bd.addEventListener('click', function(ev){
              var x = ev.target.closest('[data-x]'); if(!x) return;
              closeSheet(); if(x.getAttribute('data-x')==='yes') removeShots(all, plural(all.length,'foto removida','fotos removidas'));
            }); });
        }
      });
    });
});

/* =========================================================
   TELA INICIAL
   ========================================================= */
function renderHome(){
  $('homeThemeIc').innerHTML = '<use href="#i-' + (currentTheme()==='dark' ? 'sun' : 'moon') + '"/>';
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
  $('installTip').hidden = !!standalone;
  return Promise.all([DB.all('inspections'), DB.all('shots')]).then(function(r){
    var live = r[0].filter(function(v){ return !v.deletedAt; }), n = live.length, p = r[1].filter(function(s){ return !s.saved; }).length;
    var nb = live.filter(needsBackup).length, im = $('homeInspMeta');
    im.textContent = (n ? plural(n,'vistoria salva','vistorias salvas') : 'Nenhuma vistoria ainda') + (nb ? ' · ' + nb + ' sem backup atualizado' : '');
    im.classList.toggle('is-alert', nb > 0);
    var m = $('homeCamMeta'); m.textContent = p ? plural(p,'foto para salvar','fotos para salvar') : 'Nenhuma foto pendente';
    m.classList.toggle('is-alert', p > 0);
  });
}
$('btnHomeTheme').addEventListener('click', function(){ applyTheme(currentTheme()==='dark' ? 'light' : 'dark'); renderHome(); });

/* =========================================================
   Migração da versão antiga (localStorage) e rotas
   ========================================================= */
function migrateLegacy(){
  var KEY = 'vistoria_imovel_state_v1';
  var raw; try{ raw = localStorage.getItem(KEY); }catch(e){}
  if(!raw || localStorage.getItem('vistoria_migrated')) return Promise.resolve();
  try{
    var old = JSON.parse(raw), insp = newInspection(), photos = [];
    insp.meta = Object.assign(insp.meta, old.meta || {});
    insp.observacoes = old.observacoes || '';
    insp.sections = (old.sections||[]).map(function(s){
      return { id: s.id || uid('s_'), title: s.title, items: (s.items||[]).map(function(it){
        var ids = (it.photos||[]).map(function(d){ var id = uid('p_'); photos.push({id:id, insp:insp.id, blob:dataUrlToBlob(d), takenAt:null}); return id; });
        return { id: it.id || uid('i_'), label: it.label, status: it.status || null, comment: it.comment || '', photos: ids };
      }) };
    });
    return Promise.all([DB.put('inspections', insp), DB.putMany('photos', photos)]).then(function(){
      localStorage.setItem('vistoria_migrated', '1');
    });
  }catch(e){ console.error(e); return Promise.resolve(); }
}

function route(){
  var h = location.hash, m = h.match(/^#\/v\/(.+)$/);
  closeSheet(); closeViewer(); if(ed) closeEditor(); hideToast();
  if(cur && (!m || decodeURIComponent(m[1]) !== cur.id)) saveNow();
  if(!m){ cur = null; editMode = false; revokeAllUrls(); window.scrollTo(0, 0); }
  if(m) openInspection(decodeURIComponent(m[1]));
  else if(h==='#/vistorias'){ showView('list'); renderList(); }
  else if(h==='#/camera'){ showView('cam'); renderCam(); }
  else { showView('home'); renderHome(); }
}
window.addEventListener('hashchange', route);

migrateLegacy().then(migratePhotoBlobs).then(purgeTrash).then(route).catch(function(err){
  console.error(err); hideBoot();
  document.body.insertAdjacentHTML('afterbegin', '<p style="padding:16px;color:#BF3128">Não foi possível abrir o armazenamento do aparelho. Se estiver em aba privada, abra numa aba normal.</p>');
});

if(navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function(){});
/* Nova versão: o app abre sempre pela cópia guardada (rápido mesmo com sinal fraco).
   Quando uma versão nova termina de baixar, aparece um aviso para atualizar. */
if('serviceWorker' in navigator && location.protocol !== 'file:'){
  var reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', function(){ if(reloading) return; reloading = true; saveNow().then(function(){ location.reload(); }); });
  window.addEventListener('load', function(){
    navigator.serviceWorker.register('sw.js', {updateViaCache:'none'}).then(function(reg){
      function offer(w){
        if(!w || !navigator.serviceWorker.controller) return;
        showUpdate(function(){ w.postMessage('skipWaiting'); });
      }
      if(reg.waiting) offer(reg.waiting);
      reg.addEventListener('updatefound', function(){
        var w = reg.installing; if(!w) return;
        w.addEventListener('statechange', function(){ if(w.state === 'installed') offer(w); });
      });
      reg.update().catch(function(){});
      // procura versão nova ao voltar para o app
      document.addEventListener('visibilitychange', function(){ if(document.visibilityState === 'visible') reg.update().catch(function(){}); });
    }).catch(function(){});
  });
}
function showUpdate(apply){
  var el = $('updateBar'); el.hidden = false;
  el.querySelector('button').onclick = function(){ el.querySelector('button').disabled = true; apply(); };
}

})();
