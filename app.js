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
  delMany: function(store, ids){ return tx(store, 'readwrite', function(s){ ids.forEach(function(id){ s.delete(id); }); return null; }); }
};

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
    meta: { imovel:'', endereco:'', data: todayISO(), responsavel: (localStorage.getItem('vistoria_last_name')||''), construtora:'' },
    observacoes: '',
    signatures: { vistoriador: null, construtora: null },
    sections: sections || defaultSections()
  };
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
function statusText(st){ return st==='aprovado'?'Aprovado':st==='reprovado'?'Reprovado':st==='na'?'Não se aplica':'Pendente'; }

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
function scheduleSave(){
  if(!cur) return;
  setSaveState('saving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
}
function saveNow(){
  clearTimeout(saveTimer);
  if(!cur) return Promise.resolve();
  cur.updatedAt = new Date().toISOString();
  return DB.put('inspections', cur).then(function(){ setSaveState('saved'); }, function(e){ console.error(e); setSaveState('error'); });
}
window.addEventListener('pagehide', function(){ if(saveTimer) saveNow(); });
document.addEventListener('visibilitychange', function(){ if(document.visibilityState==='hidden' && saveTimer) saveNow(); });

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
  sh.hidden = false; bd.hidden = false;
  sh.scrollTop = 0;
  requestAnimationFrame(function(){ requestAnimationFrame(function(){ sh.classList.add('is-open'); bd.classList.add('is-open'); }); });
  if(onMount) onMount($('sheetBody').firstChild);
}
function closeSheet(){
  var sh = $('sheet'), bd = $('sheetBackdrop');
  if(sh.hidden) return;
  sh.classList.remove('is-open'); bd.classList.remove('is-open');
  var cb = sheetOnClose; sheetOnClose = null;
  setTimeout(function(){ if(!sh.classList.contains('is-open')){ sh.hidden = true; bd.hidden = true; $('sheetBody').innerHTML=''; } }, reduceMotion ? 0 : 320);
  if(cb) cb();
}
$('sheetBackdrop').addEventListener('click', closeSheet);
document.addEventListener('keydown', function(e){ if(e.key==='Escape'){ if(!$('viewer').hidden) closeViewer(); else closeSheet(); } });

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
function renderList(){
  return DB.all('inspections').then(function(list){
    list.sort(function(a,b){ return (b.updatedAt||'').localeCompare(a.updatedAt||''); });
    var ul = $('inspList');
    $('listEmpty').hidden = list.length > 0;
    ul.innerHTML = list.map(function(v){
      var s = statsOf(v), pct = s.total ? s.done/s.total*100 : 0;
      var sub = [fmtDateBR(v.meta.data), v.meta.endereco].filter(Boolean).join(' · ');
      return '<li class="insp-row" data-id="'+esc(v.id)+'">'+
        '<button type="button" class="insp-open" data-act="open">'+
          '<span class="insp-name">'+esc(v.meta.imovel || 'Vistoria sem nome')+'</span>'+
          '<span class="insp-sub">'+esc(sub)+'</span>'+
          '<span class="insp-meter"><span class="progress-bar"><span class="seg seg-ok" style="width:'+(s.ok/(s.total||1)*100)+'%"></span><span class="seg seg-bad" style="width:'+(s.bad/(s.total||1)*100)+'%"></span><span class="seg seg-na" style="width:'+(s.na/(s.total||1)*100)+'%"></span></span>'+
          '<span>'+s.done+'/'+s.total+(s.bad?', '+plural(s.bad,'reprovado','reprovados'):'')+'</span></span>'+
        '</button>'+
        '<button type="button" class="insp-del" data-act="del" aria-label="Excluir vistoria">'+icon('trash')+'</button>'+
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
function deleteInspection(id){
  Promise.all([DB.get('inspections', id), DB.photosOf(id)]).then(function(r){
    var insp = r[0], photos = r[1]; if(!insp) return;
    return Promise.all([DB.del('inspections', id), DB.delMany('photos', photos.map(function(p){ return p.id; }))]).then(function(){
      renderList();
      toast('Vistoria “' + (insp.meta.imovel || 'sem nome') + '” excluída', function(){
        Promise.all([DB.put('inspections', insp), DB.putMany('photos', photos)]).then(renderList);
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
        '<button class="menu-item" data-m="import" type="button">'+icon('upload')+'<span>Importar backup<small>Abrir um arquivo .json exportado por este app</small></span></button>'+
        '<button class="menu-item" data-m="theme" type="button">'+icon(dark?'sun':'moon')+'<span>'+(dark?'Usar tema claro':'Usar tema escuro')+'</span></button>'+
      '</div>',
      function(body){
        body.addEventListener('click', function(e){
          var b = e.target.closest('[data-m]'); if(!b) return;
          var m = b.getAttribute('data-m');
          if(m==='import'){ closeSheet(); $('importInput').click(); }
          if(m==='theme'){ applyTheme(dark?'light':'dark'); closeSheet(); }
          if(m==='tpl') openTemplateManager();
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
    if(!r[0]){ location.hash = '#/vistorias'; return; }
    cur = r[0];
    if(!cur.signatures) cur.signatures = {vistoriador:null, construtora:null};
    if(cur.meta.construtora == null) cur.meta.construtora = '';
    photoCache = new Map(); r[1].forEach(function(p){ photoCache.set(p.id, p); });
    editMode = false; openNotes = new Set();
    collapsed = new Set();
    cur.sections.forEach(function(sec){ var s = secStats(sec); if(s.total && s.done===s.total) collapsed.add(sec.id); });
    bindMeta();
    renderInsp();
    setSaveState('saved');
    showView('insp');
    window.scrollTo(0,0);
  });
}
function bindMeta(){
  var map = {metaImovel:'imovel', metaEndereco:'endereco', metaData:'data', metaResponsavel:'responsavel', metaConstrutora:'construtora'};
  Object.keys(map).forEach(function(id){ $(id).value = cur.meta[map[id]] || ''; });
  $('observacoes').value = cur.observacoes || '';
}
(function(){
  var map = {metaImovel:'imovel', metaEndereco:'endereco', metaData:'data', metaResponsavel:'responsavel', metaConstrutora:'construtora'};
  Object.keys(map).forEach(function(id){
    $(id).addEventListener('input', function(){
      if(!cur) return;
      cur.meta[map[id]] = this.value;
      if(id==='metaImovel') $('inspTitle').textContent = this.value || 'Vistoria sem nome';
      if(id==='metaResponsavel') try{ localStorage.setItem('vistoria_last_name', this.value); }catch(e){}
      scheduleSave();
    });
  });
  $('observacoes').addEventListener('input', function(){ if(!cur) return; cur.observacoes = this.value; scheduleSave(); });
})();

function renderInsp(){
  $('inspTitle').textContent = cur.meta.imovel || 'Vistoria sem nome';
  $('editBanner').hidden = !editMode;
  $('btnAddSection').hidden = !editMode;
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
  if(s.bad) txt += ', ' + plural(s.bad, 'reprovado', 'reprovados');
  if(s.na) txt += ', ' + s.na + ' não se aplica' + (s.na>1?'m':'');
  $('progressText').innerHTML = txt;
}

/* ---------- Render dos ambientes e itens ---------- */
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
  var s = secStats(sec), isCol = collapsed.has(sec.id) && !editMode;
  if(editMode){
    return '<div class="sec-head">'+
      '<span class="sec-num">'+(si+1)+'</span>'+
      '<input class="sec-title-input" data-f="sectitle" value="'+esc(sec.title)+'" aria-label="Nome do ambiente" enterkeyhint="done">'+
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
function itemHTML(sec, si, it, ii){
  var code = (si+1)+'.'+(ii+1);
  var st = it.status || 'pendente';
  var photos = (it.photos||[]).filter(function(p){ return photoCache.has(p); });
  var noteOpen = it.status==='reprovado' || !!it.comment || openNotes.has(it.id);
  var h = '<div class="item st-'+st+'" id="it-'+it.id+'" data-i="'+it.id+'">';
  h += '<div class="item-top"><span class="item-num">'+code+'</span>';
  if(editMode){
    h += '<textarea class="item-label-input" rows="1" data-f="label" aria-label="Descrição do item '+code+'" enterkeyhint="done">'+esc(it.label)+'</textarea>'+
         '<button type="button" class="item-del" data-act="delitem" aria-label="Excluir item '+code+'">'+icon('trash')+'</button>';
  } else {
    h += '<div class="item-label">'+(it.label ? esc(it.label) : '<i style="color:var(--ink-3)">Item sem descrição</i>')+'</div>';
  }
  h += '</div>';
  if(!editMode){
    h += '<div class="stamps" role="group" aria-label="Status do item '+code+'">'+
      '<button type="button" class="stamp stamp-ok'+(it.status==='aprovado'?' is-on':'')+'" data-act="st" data-v="aprovado" aria-pressed="'+(it.status==='aprovado')+'">'+icon('check')+'Aprovado</button>'+
      '<button type="button" class="stamp stamp-bad'+(it.status==='reprovado'?' is-on':'')+'" data-act="st" data-v="reprovado" aria-pressed="'+(it.status==='reprovado')+'">'+icon('x')+'Reprovado</button>'+
      '<button type="button" class="stamp stamp-na'+(it.status==='na'?' is-on':'')+'" data-act="st" data-v="na" aria-pressed="'+(it.status==='na')+'" aria-label="Não se aplica">N/A</button>'+
    '</div>';
    h += '<div class="item-tools">'+
      '<button type="button" class="chip'+(it.comment?' has-content':'')+'" data-act="note">'+icon('note')+'Anotação</button>'+
      '<button type="button" class="chip'+(photos.length?' has-content':'')+'" data-act="photo">'+icon('camera')+'Foto'+(photos.length?' ('+photos.length+')':'')+'</button>'+
    '</div>';
    if(noteOpen){
      h += '<textarea class="item-note" data-f="note" rows="2" placeholder="'+(it.status==='reprovado'?'Descreva o problema encontrado…':'Anotação sobre este item…')+'">'+esc(it.comment)+'</textarea>';
    }
    if(photos.length){
      h += '<div class="photos">'+photos.map(function(pid, n){
        return '<button type="button" class="thumb" data-act="viewphoto" data-p="'+pid+'" aria-label="Ver foto '+(n+1)+'"><img src="'+photoCache.get(pid).data+'" alt=""></button>';
      }).join('')+'</div>';
    }
  }
  h += '</div>';
  return h;
}
function secHTML(sec, si){
  var isCol = collapsed.has(sec.id) && !editMode;
  return '<section class="sec'+(isCol?' is-collapsed':'')+'" id="sec-'+sec.id+'" data-s="'+sec.id+'">'+
    secHeadHTML(sec, si)+
    '<div class="sec-body">'+
      sec.items.map(function(it, ii){ return itemHTML(sec, si, it, ii); }).join('')+
      '<button type="button" class="item-add" data-act="additem">'+icon('plus')+'Adicionar item</button>'+
    '</div>'+
  '</section>';
}
function renderSections(){
  $('sections').innerHTML = cur.sections.map(secHTML).join('');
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
}
function refreshSection(sid){
  var f = findSec(sid), el = $('sec-'+sid); if(!f || !el) return;
  var tmp = document.createElement('div'); tmp.innerHTML = secHTML(f.sec, f.si);
  el.replaceWith(tmp.firstChild);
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
  if(before.done < before.total && after.done === after.total){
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
  else if(act==='photo') startPhoto(sid, iid);
  else if(act==='viewphoto') openViewer(sid, iid, b.getAttribute('data-p'));
  else if(act==='additem') addItem(sid);
  else if(act==='delitem') deleteItem(sid, iid);
  else if(act==='delsec') deleteSection(sid);
  else if(act==='dupsec') duplicateSection(sid);
});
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
function startPhoto(sid, iid){
  photoTarget = {sid:sid, iid:iid};
  beginCapture($('photoInput'));
}
// Espera a posição (até 10 s) e carimba a foto. opts: context (última linha), max, quality, thumb.
function processCapture(file, opts){
  var lp = locPromise || Promise.resolve({error:'indisponível'});
  var timeout = new Promise(function(r){ setTimeout(function(){ r({error:'indisponível'}); }, 10000); });
  return Promise.race([lp, timeout]).then(function(loc){
    var now = Date.now();
    // Foto da câmera: lastModified é o momento da captura. Se vier de outro lugar, usa o horário do arquivo.
    var taken = (file.lastModified && file.lastModified <= now + 60000) ? new Date(file.lastModified) : new Date(now);
    return stampPhoto(file, {when:taken, loc:loc, context:opts.context, max:opts.max, quality:opts.quality, thumb:opts.thumb}).then(function(res){
      return {res:res, taken:taken, loc:loc};
    });
  });
}
$('photoInput').addEventListener('change', function(e){
  var file = e.target.files && e.target.files[0];
  e.target.value = '';
  var target = photoTarget; photoTarget = null;
  if(!file || !target || !cur) return;
  var f = findItem(target.sid, target.iid); if(!f) return;
  toast('Processando foto…');
  // Última linha do carimbo: imóvel – ambiente
  var context = [cur.meta.imovel, f.sec.title].filter(function(x){ return x && String(x).trim(); }).join(' – ');
  processCapture(file, {context:context, max:1600, quality:0.72}).then(function(r){
    var loc = r.loc;
    var rec = { id: uid('p_'), insp: cur.id, data: r.res.data, takenAt: r.taken.toISOString(),
      lat: loc.lat==null?null:loc.lat, lng: loc.lng==null?null:loc.lng, acc: loc.acc==null?null:loc.acc, address: loc.address||'', item: (f.si+1)+'.'+(f.ii+1) };
    return DB.put('photos', rec).then(function(){
      photoCache.set(rec.id, rec);
      var g = findItem(target.sid, target.iid); if(!g) return;
      g.item.photos = g.item.photos || []; g.item.photos.push(rec.id);
      refreshItem(target.sid, target.iid); scheduleSave(); hideToast();
    });
  }).catch(function(err){ console.error(err); toast('Não foi possível salvar a foto. Tente de novo.'); });
});
function loadImage(file){
  return new Promise(function(res, rej){
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function(){ res({img:img, url:url}); };
    img.onerror = function(){ URL.revokeObjectURL(url); rej(new Error('imagem inválida')); };
    img.src = url;
  });
}
function dataUrlToBlob(d){
  var p = d.split(','), mime = (p[0].match(/:(.*?);/) || [])[1] || 'image/jpeg', bin = atob(p[1]), n = bin.length, u = new Uint8Array(n);
  for(var i=0; i<n; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], {type:mime});
}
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
// Desenha o carimbo no canto da foto. Retorna {data, thumb?}.
function stampPhoto(file, info){
  return loadImage(file).then(function(r){
    var img = r.img, max = info.max || 1600, w = img.naturalWidth, h = img.naturalHeight;
    var k = Math.min(1, max / Math.max(w, h)); w = Math.round(w*k); h = Math.round(h*k);
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    URL.revokeObjectURL(r.url);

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

    var out = { data: withExif(c.toDataURL('image/jpeg', info.quality || 0.72), info.when, L) };
    if(info.thumb){
      var tk = Math.min(1, 360 / Math.max(w, h)), tc = document.createElement('canvas');
      tc.width = Math.round(w*tk); tc.height = Math.round(h*tk);
      tc.getContext('2d').drawImage(c, 0, 0, tc.width, tc.height);
      out.thumb = tc.toDataURL('image/jpeg', 0.7);
    }
    return out;
  });
}

/* ---------- Visualizador de foto ---------- */
var viewing = null, viewerUrl = null;
function showViewer(src){ $('viewerImg').src = src; $('viewer').hidden = false; }
function openViewer(sid, iid, pid){
  var p = photoCache.get(pid); if(!p) return;
  viewing = {kind:'item', sid:sid, iid:iid, pid:pid};
  showViewer(p.data);
}
function openShotViewer(id){
  var s = shotsCache.get(id); if(!s) return;
  viewing = {kind:'shot', id:id};
  viewerUrl = URL.createObjectURL(s.blob);
  showViewer(viewerUrl);
}
function closeViewer(){
  $('viewer').hidden = true; $('viewerImg').src = '';
  if(viewerUrl){ URL.revokeObjectURL(viewerUrl); viewerUrl = null; }
  viewing = null;
}
$('viewerClose').addEventListener('click', closeViewer);
$('viewerDelete').addEventListener('click', function(){
  if(!viewing) return;
  var v = viewing;
  closeViewer();
  if(v.kind==='shot'){ removeShots([shotsCache.get(v.id)].filter(Boolean), 'Foto excluída'); return; }
  var f = findItem(v.sid, v.iid), rec = photoCache.get(v.pid);
  if(!f || !rec) return;
  var idx = f.item.photos.indexOf(v.pid);
  f.item.photos.splice(idx, 1); photoCache.delete(v.pid);
  DB.del('photos', v.pid);
  refreshItem(v.sid, v.iid); scheduleSave();
  toast('Foto excluída', function(){
    var g = findItem(v.sid, v.iid); if(!g) return;
    g.item.photos.splice(Math.min(idx, g.item.photos.length), 0, v.pid);
    photoCache.set(rec.id, rec); DB.put('photos', rec);
    refreshItem(v.sid, v.iid); scheduleSave();
  });
});

/* ---------- Assinaturas ---------- */
var SIG_LABEL = { vistoriador:'Vistoriador', construtora:'Representante da construtora' };
function renderSignatures(){
  document.querySelectorAll('.sig-box').forEach(function(b){
    var k = b.getAttribute('data-sig'), data = cur.signatures[k];
    var who = k==='vistoriador' ? cur.meta.responsavel : cur.meta.construtora;
    b.classList.toggle('is-signed', !!data);
    b.querySelector('.sig-img').innerHTML = data ? '<img src="'+data+'" alt="Assinatura">' : icon('sign')+'&nbsp;Tocar para assinar';
    b.querySelector('.sig-label').textContent = (who ? who + ' · ' : '') + (k==='vistoriador'?'Vistoriador':'Construtora');
  });
}
document.querySelectorAll('.sig-box').forEach(function(b){
  b.addEventListener('click', function(){ openSignature(b.getAttribute('data-sig')); });
});
function openSignature(key){
  var has = !!cur.signatures[key];
  openSheet(
    '<h3>Assinatura — '+SIG_LABEL[key]+'</h3>'+
    '<p class="sheet-sub">Assine com o dedo dentro do quadro.</p>'+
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
      if(has){
        var im = new Image(); im.onload = function(){ var r = cv.getBoundingClientRect(); ctx.drawImage(im, 0, 0, r.width, r.height); }; im.src = cur.signatures[key];
      }
      function pt(e){ var r = cv.getBoundingClientRect(); return {x:e.clientX-r.left, y:e.clientY-r.top}; }
      cv.addEventListener('pointerdown', function(e){ cv.setPointerCapture(e.pointerId); last = pt(e); drawn = true; ctx.beginPath(); ctx.arc(last.x, last.y, 1.1, 0, Math.PI*2); ctx.fillStyle='#17202B'; ctx.fill(); });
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
          if(drawn || has){ cur.signatures[key] = drawn ? cv.toDataURL('image/png') : cur.signatures[key]; renderSignatures(); scheduleSave(); }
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
      '<button class="menu-item" data-m="expand" type="button">'+icon('chevron')+'<span>Abrir todos os ambientes</span></button>'+
      '<button class="menu-item" data-m="collapse" type="button">'+icon('chevron')+'<span>Recolher ambientes concluídos</span></button>'+
      '<button class="menu-item" data-m="gallery" type="button">'+icon('download')+'<span>Salvar fotos na galeria<small>'+(nPhotos ? plural(nPhotos,'foto','fotos') : 'Nenhuma foto ainda')+'</small></span></button>'+
      '<button class="menu-item" data-m="backup" type="button">'+icon('download')+'<span>Exportar backup<small>Arquivo .json com respostas, fotos e assinaturas</small></span></button>'+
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
function showReady(title, blob, name, mime){
  var file = new File([blob], name, {type:mime});
  var share = canShareFile(file);
  $('sheetBody').innerHTML =
    '<h3>'+esc(title)+'</h3>'+
    '<p class="sheet-sub">'+esc(name)+' · '+fmtBytes(blob.size)+'</p>'+
    '<div class="sheet-actions">'+
      (share ? '<button type="button" class="btn btn-quiet" data-x="dl">'+icon('download')+'<span>Baixar</span></button><button type="button" class="btn btn-primary" data-x="share">'+icon('share')+'<span>Compartilhar</span></button>'
             : '<button type="button" class="btn btn-quiet" data-x="close">Fechar</button><button type="button" class="btn btn-primary" data-x="dl">'+icon('download')+'<span>Baixar</span></button>')+
    '</div>'+
    (share ? '<p class="sheet-sub" style="margin-top:12px">Em Compartilhar dá para salvar em Arquivos, mandar por WhatsApp ou e-mail.</p>' : '');
  $('sheetBody').onclick = function(e){
    var b = e.target.closest('[data-x]'); if(!b) return;
    var x = b.getAttribute('data-x');
    if(x==='close') closeSheet();
    if(x==='dl') downloadBlob(blob, name);
    if(x==='share') navigator.share({files:[file], title:name}).catch(function(err){ if(err && err.name!=='AbortError') downloadBlob(blob, name); });
  };
}
function busy(msg){ $('sheetBody').onclick = null; $('sheetBody').innerHTML = '<div class="report-busy"><span class="spinner"></span>'+esc(msg)+'</div>'; }
function baseName(){ return 'vistoria-' + (slug(cur.meta.imovel) || 'imovel') + '-' + (cur.meta.data || todayISO()); }

/* ---------- Backup ---------- */
function exportBackup(){
  saveNow();
  if($('sheet').hidden) openSheet('');
  busy('Preparando backup…');
  var photos = [];
  photoCache.forEach(function(p){ photos.push(p); });
  setTimeout(function(){
    var data = JSON.stringify({ app:'vistoria-imovel', version:2, exportedAt:new Date().toISOString(), inspection:cur, photos:photos });
    var blob = new Blob([data], {type:'application/json'});
    showReady('Backup pronto', blob, baseName() + '.json', 'application/json');
  }, 30);
}
$('importInput').addEventListener('change', function(e){
  var file = e.target.files && e.target.files[0]; e.target.value = '';
  if(!file) return;
  file.text().then(function(txt){
    var d = JSON.parse(txt);
    if(!d || d.app!=='vistoria-imovel' || !d.inspection || !Array.isArray(d.inspection.sections)) throw new Error('formato');
    var insp = d.inspection, newId = uid('v_'), idMap = {};
    var photos = (d.photos||[]).map(function(p){ var nid = uid('p_'); idMap[p.id] = nid; return Object.assign({}, p, {id:nid, insp:newId}); });
    insp.id = newId;
    insp.sections.forEach(function(s){ s.items.forEach(function(it){ it.photos = (it.photos||[]).map(function(p){ return idMap[p]; }).filter(Boolean); }); });
    insp.updatedAt = new Date().toISOString();
    return Promise.all([DB.put('inspections', insp), DB.putMany('photos', photos)]).then(function(){
      toast('Backup importado: ' + (insp.meta.imovel || 'vistoria sem nome'));
      renderList();
    });
  }).catch(function(err){ console.error(err); toast('Este arquivo não é um backup válido deste app.'); });
});

/* =========================================================
   RELATÓRIO
   ========================================================= */
$('btnReport').addEventListener('click', function(){
  saveNow();
  var s = statsOf(cur);
  openSheet(
    '<h3>Gerar relatório</h3>'+
    '<div class="report-stats">'+
      '<span class="pill ok">'+plural(s.ok,'aprovado','aprovados')+'</span>'+
      '<span class="pill bad">'+plural(s.bad,'reprovado','reprovados')+'</span>'+
      (s.na?'<span class="pill">'+s.na+' N/A</span>':'')+
      (s.pend?'<span class="pill">'+plural(s.pend,'pendente','pendentes')+'</span>':'')+
    '</div>'+
    (s.pend ? '<p class="sheet-sub">Os itens pendentes entram no relatório como “pendente”.</p>' : '')+
    '<div class="menu">'+
      '<button class="menu-item" data-r="pdf" type="button">'+icon('file')+'<span>PDF<small>Para enviar à construtora e imprimir</small></span></button>'+
      '<button class="menu-item" data-r="docx" type="button">'+icon('pencil')+'<span>Word (DOCX)<small>Para editar o texto antes de enviar</small></span></button>'+
    '</div>',
    function(body){
      body.addEventListener('click', function(e){
        var b = e.target.closest('[data-r]'); if(!b) return;
        var kind = b.getAttribute('data-r');
        busy(kind==='pdf' ? 'Montando o PDF…' : 'Montando o DOCX…');
        setTimeout(function(){
          try{
            if(kind==='pdf') showReady('Relatório pronto', buildPDF(), baseName()+'.pdf', 'application/pdf');
            else showReady('Relatório pronto', buildDOCX(), baseName()+'.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
          }catch(err){
            console.error(err);
            $('sheetBody').innerHTML = '<h3>Não foi possível gerar o relatório</h3><p class="sheet-sub">'+esc(String(err && err.message || err))+'</p><div class="sheet-actions"><button class="btn btn-quiet" type="button" data-x="close">Fechar</button></div>';
            $('sheetBody').onclick = function(ev){ if(ev.target.closest('[data-x="close"]')) closeSheet(); };
          }
        }, 40);
      });
    });
});

/* Itens agrupados para o relatório */
function reportModel(){
  var rows = [], bad = [];
  cur.sections.forEach(function(sec, si){
    var items = sec.items.map(function(it, ii){
      var r = { code:(si+1)+'.'+(ii+1), label:it.label||'(sem descrição)', status:it.status, comment:it.comment||'',
        photos:(it.photos||[]).map(function(p){ return photoCache.get(p); }).filter(Boolean), section:sec.title };
      if(it.status==='reprovado') bad.push(r);
      return r;
    });
    rows.push({ n:si+1, title:sec.title||'Ambiente sem nome', stats:secStats(sec), items:items });
  });
  return { sections:rows, bad:bad, stats:statsOf(cur) };
}
// Fontes padrão do PDF só têm Latin-1/WinAnsi
function pdfSafe(s){
  return String(s==null?'':s).replace(/[—–]/g,'-').replace(/…/g,'...').replace(/[‘’]/g,"'").replace(/[“”]/g,'"')
    .replace(/[^\x00-\xFF]/g,'');
}

function buildPDF(){
  var jsPDF = window.jspdf && window.jspdf.jsPDF;
  if(!jsPDF) throw new Error('Biblioteca de PDF não carregou. Recarregue a página.');
  var doc = new jsPDF({unit:'pt', format:'a4'});
  var PW = doc.internal.pageSize.getWidth(), PH = doc.internal.pageSize.getHeight();
  var M = 42, W = PW - M*2, BOTTOM = PH - 48, y = M;
  var C = { ink:[23,32,43], ink2:[75,86,101], ink3:[122,132,147], line:[212,218,225], fill:[243,245,248],
            accent:[31,79,163], ok:[22,119,74], bad:[191,49,40], na:[90,101,116], okbg:[226,241,232], badbg:[251,230,227] };
  var model = reportModel(), st = model.stats;

  function color(c){ doc.setTextColor(c[0],c[1],c[2]); }
  function font(style, size){ doc.setFont('helvetica', style||'normal'); doc.setFontSize(size||10); }
  function ensure(h){ if(y + h > BOTTOM){ doc.addPage(); y = M; return true; } return false; }
  function hr(c){ doc.setDrawColor.apply(doc, c||C.line); doc.setLineWidth(.6); doc.line(M, y, M+W, y); }
  function wrap(t, w){ return doc.splitTextToSize(pdfSafe(t), w); }
  function heading(t){
    ensure(40); y += 6;
    font('bold', 13); color(C.ink); doc.text(pdfSafe(t), M, y + 10); y += 22;
  }

  // Cabeçalho
  font('bold', 9); color(C.accent); doc.text('RELATÓRIO DE VISTORIA DE IMÓVEL', M, y + 8);
  y += 26;
  font('bold', 19); color(C.ink);
  wrap(cur.meta.imovel || 'Imóvel sem identificação', W).forEach(function(l){ doc.text(l, M, y); y += 23; });
  y += 2;
  var meta = [
    ['Endereço', cur.meta.endereco || '-'],
    ['Data da vistoria', fmtDateBR(cur.meta.data)],
    ['Vistoriador', cur.meta.responsavel || '-'],
    ['Representante da construtora', cur.meta.construtora || '-']
  ];
  meta.forEach(function(r){
    var lines = wrap(r[1], W - 170);
    ensure(lines.length*13 + 4);
    font('normal', 9.5); color(C.ink3); doc.text(pdfSafe(r[0]), M, y + 9);
    font('normal', 10.5); color(C.ink); lines.forEach(function(l, i){ doc.text(l, M + 170, y + 9 + i*13); });
    y += lines.length*13 + 4;
  });
  y += 10;

  // Resumo em caixas
  var boxes = [['Itens', st.total, C.ink], ['Aprovados', st.ok, C.ok], ['Reprovados', st.bad, C.bad], ['Não se aplica', st.na, C.na], ['Pendentes', st.pend, C.ink2]];
  var bw = (W - 4*8) / 5, bh = 48;
  ensure(bh + 10);
  boxes.forEach(function(b, i){
    var x = M + i*(bw+8);
    doc.setFillColor.apply(doc, C.fill); doc.roundedRect(x, y, bw, bh, 4, 4, 'F');
    font('bold', 18); color(b[2]); doc.text(String(b[1]), x + 10, y + 24);
    font('normal', 8.5); color(C.ink2); doc.text(pdfSafe(b[0]), x + 10, y + 39);
  });
  y += bh + 18;

  // Tabela de reprovações
  heading('Itens reprovados (' + model.bad.length + ')');
  if(!model.bad.length){
    font('normal', 10.5); color(C.ink2); doc.text('Nenhum item reprovado.', M, y + 4); y += 18;
  } else {
    var cx = [M, M + 40, M + 230], cw = [36, 182, W - 230];
    function head(){
      doc.setFillColor.apply(doc, C.fill); doc.rect(M, y, W, 20, 'F');
      font('bold', 8.5); color(C.ink2);
      doc.text('Nº', cx[0]+6, y + 13); doc.text('Ambiente / item', cx[1], y + 13); doc.text('Problema encontrado', cx[2], y + 13);
      y += 20;
    }
    head();
    model.bad.forEach(function(r){
      font('bold', 9.5); var l1 = wrap(r.section, cw[1]-6);
      font('normal', 9.5); var l1b = wrap(r.label, cw[1]-6);
      var obs = (r.comment || 'Sem descrição.') + (r.photos.length ? '  (' + plural(r.photos.length, 'foto', 'fotos') + ' no item ' + r.code + ')' : '');
      var l2 = wrap(obs, cw[2]-6);
      var h = Math.max(l1.length + l1b.length, l2.length) * 12 + 10;
      if(ensure(h)) head();
      font('bold', 9); color(C.bad); doc.text(r.code, cx[0]+6, y + 13);
      font('bold', 9.5); color(C.ink); l1.forEach(function(l, i){ doc.text(l, cx[1], y + 13 + i*12); });
      font('normal', 9.5); color(C.ink); l1b.forEach(function(l, i){ doc.text(l, cx[1], y + 13 + (l1.length+i)*12); });
      font('normal', 9.5); color(C.ink2); l2.forEach(function(l, i){ doc.text(l, cx[2], y + 13 + i*12); });
      y += h; hr();
    });
    y += 8;
  }

  // Checklist completo
  heading('Checklist completo');
  font('italic', 8.5); color(C.ink3);
  doc.text('As fotos têm data, hora e localização gravadas na imagem no momento da captura.', M, y); y += 14;

  model.sections.forEach(function(sec){
    ensure(56);
    doc.setFillColor.apply(doc, C.fill); doc.rect(M, y, W, 24, 'F');
    font('bold', 11); color(C.ink); doc.text(pdfSafe(sec.n + '. ' + sec.title), M + 8, y + 16);
    font('normal', 9); color(C.ink2); doc.text(sec.stats.done + '/' + sec.stats.total, M + W - 8, y + 16, {align:'right'});
    y += 30;
    sec.items.forEach(function(r){
      var stColor = r.status==='aprovado'?C.ok : r.status==='reprovado'?C.bad : r.status==='na'?C.na : C.ink3;
      var stTxt = r.status==='aprovado'?'APROVADO' : r.status==='reprovado'?'REPROVADO' : r.status==='na'?'N/A' : 'PENDENTE';
      font('normal', 10); var lab = wrap(r.label, W - 40 - 90);
      ensure(lab.length*13 + 8);
      font('normal', 8.5); color(C.ink3); doc.text(r.code, M + 6, y + 9);
      font('normal', 10); color(C.ink); lab.forEach(function(l, i){ doc.text(l, M + 40, y + 9 + i*13); });
      font('bold', 8.5); color(stColor); doc.text(stTxt, M + W - 6, y + 9, {align:'right'});
      y += lab.length*13 + 4;
      if(r.comment){
        font('italic', 9.5); var cl = wrap(r.comment, W - 40 - 20);
        cl.forEach(function(l){ ensure(13); color(C.ink2); doc.text(l, M + 40, y + 8); y += 12.5; });
        y += 2;
      }
      if(r.photos.length){
        var gap = 8, perRow = 3, cellW = (W - 40 - gap*(perRow-1)) / perRow, maxH = 150;
        for(var i=0; i<r.photos.length; i += perRow){
          var row = r.photos.slice(i, i+perRow), dims = row.map(function(p){
            var pr = doc.getImageProperties(p.data), ratio = pr.width/pr.height, w = cellW, h = w/ratio;
            if(h > maxH){ h = maxH; w = h*ratio; }
            return {w:w, h:h};
          });
          var rh = Math.max.apply(null, dims.map(function(d){ return d.h; }));
          ensure(rh + 8);
          row.forEach(function(p, j){
            try{ doc.addImage(p.data, 'JPEG', M + 40 + j*(cellW+gap), y + 2, dims[j].w, dims[j].h, undefined, 'FAST'); }catch(e){}
          });
          y += rh + 8;
        }
      }
      doc.setDrawColor.apply(doc, C.line); doc.setLineWidth(.4); doc.line(M + 40, y + 2, M + W, y + 2);
      y += 8;
    });
    y += 8;
  });

  if(cur.observacoes){
    heading('Observações gerais');
    font('normal', 10.5); color(C.ink);
    wrap(cur.observacoes, W).forEach(function(l){ ensure(14); doc.text(l, M, y + 4); y += 14; });
    y += 8;
  }

  // Assinaturas
  ensure(150);
  heading('Assinaturas');
  var colW = (W - 30) / 2;
  [['vistoriador', cur.meta.responsavel, 'Vistoriador'], ['construtora', cur.meta.construtora, 'Representante da construtora']].forEach(function(s, i){
    var x = M + i*(colW + 30), sig = cur.signatures[s[0]];
    if(sig){
      try{
        var pr = doc.getImageProperties(sig), ratio = pr.width/pr.height, h = 64, w = h*ratio;
        if(w > colW){ w = colW; h = w/ratio; }
        doc.addImage(sig, 'PNG', x, y + 70 - h, w, h);
      }catch(e){}
    }
    doc.setDrawColor.apply(doc, C.ink3); doc.setLineWidth(.7); doc.line(x, y + 74, x + colW, y + 74);
    font('bold', 10); color(C.ink); doc.text(pdfSafe(s[1] || ' '), x, y + 89);
    font('normal', 9); color(C.ink2); doc.text(pdfSafe(s[2]), x, y + 102);
  });
  y += 110;

  // Rodapé com páginas
  var n = doc.internal.getNumberOfPages();
  var footL = pdfSafe('Vistoria - ' + (cur.meta.imovel || 'imovel') + ' - ' + fmtDateBR(cur.meta.data));
  for(var p=1; p<=n; p++){
    doc.setPage(p);
    doc.setDrawColor.apply(doc, C.line); doc.setLineWidth(.5); doc.line(M, PH - 32, M + W, PH - 32);
    font('normal', 8); color(C.ink3);
    doc.text(footL, M, PH - 20);
    doc.text('Página ' + p + ' de ' + n, M + W, PH - 20, {align:'right'});
  }
  return doc.output('blob');
}

function buildDOCX(){
  if(!window.htmlDocx) throw new Error('Biblioteca de DOCX não carregou. Recarregue a página.');
  var model = reportModel(), st = model.stats;
  var col = { aprovado:'#16774A', reprovado:'#BF3128', na:'#5A6574', pendente:'#7A8493' };
  var lbl = { aprovado:'APROVADO', reprovado:'REPROVADO', na:'N/A', pendente:'PENDENTE' };
  var h = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>'+
    'body{font-family:Calibri,Arial,sans-serif;color:#17202B;font-size:11pt;}'+
    'h1{font-size:20pt;margin:0 0 6pt;} h2{font-size:14pt;margin:18pt 0 6pt;} h3{font-size:12pt;margin:14pt 0 4pt;background:#F3F5F8;padding:4pt 6pt;}'+
    'table{border-collapse:collapse;width:100%;} td,th{padding:4pt 6pt;vertical-align:top;font-size:10.5pt;text-align:left;}'+
    '.meta td.k{color:#4B5665;width:170pt;} .bad th{background:#F3F5F8;border-bottom:1pt solid #D4DAE1;} .bad td{border-bottom:1pt solid #E4E8ED;}'+
    '.it td{border-bottom:1pt solid #E4E8ED;} .code{color:#7A8493;font-family:Consolas,monospace;width:34pt;} .st{font-weight:bold;width:80pt;text-align:right;}'+
    '.cm{color:#4B5665;font-style:italic;} .small{color:#7A8493;font-size:9pt;}'+
    '</style></head><body>';
  h += '<p class="small" style="color:#1F4FA3;font-weight:bold">RELATÓRIO DE VISTORIA DE IMÓVEL</p>';
  h += '<h1>' + esc(cur.meta.imovel || 'Imóvel sem identificação') + '</h1>';
  h += '<table class="meta">' +
    '<tr><td class="k">Endereço</td><td>' + esc(cur.meta.endereco || '—') + '</td></tr>' +
    '<tr><td class="k">Data da vistoria</td><td>' + esc(fmtDateBR(cur.meta.data)) + '</td></tr>' +
    '<tr><td class="k">Vistoriador</td><td>' + esc(cur.meta.responsavel || '—') + '</td></tr>' +
    '<tr><td class="k">Representante da construtora</td><td>' + esc(cur.meta.construtora || '—') + '</td></tr>' +
    '<tr><td class="k">Resumo</td><td>' + st.total + ' itens: ' + plural(st.ok,'aprovado','aprovados') + ', ' + plural(st.bad,'reprovado','reprovados') + ', ' + st.na + ' não se aplica, ' + plural(st.pend,'pendente','pendentes') + '</td></tr>' +
  '</table>';
  h += '<h2>Itens reprovados (' + model.bad.length + ')</h2>';
  if(!model.bad.length) h += '<p>Nenhum item reprovado.</p>';
  else {
    h += '<table class="bad"><tr><th>Nº</th><th>Ambiente / item</th><th>Problema encontrado</th></tr>';
    model.bad.forEach(function(r){
      h += '<tr><td style="color:#BF3128;font-weight:bold">' + r.code + '</td><td><b>' + esc(r.section) + '</b><br>' + esc(r.label) + '</td><td>' + esc(r.comment || 'Sem descrição.') + (r.photos.length ? ' <span class="small">(' + plural(r.photos.length,'foto','fotos') + ' no item ' + r.code + ')</span>' : '') + '</td></tr>';
    });
    h += '</table>';
  }
  h += '<h2>Checklist completo</h2><p class="small">As fotos têm data, hora e localização gravadas na imagem no momento da captura.</p>';
  model.sections.forEach(function(sec){
    h += '<h3>' + sec.n + '. ' + esc(sec.title) + ' (' + sec.stats.done + '/' + sec.stats.total + ')</h3><table class="it">';
    sec.items.forEach(function(r){
      var k = r.status || 'pendente';
      h += '<tr><td class="code">' + r.code + '</td><td>' + esc(r.label);
      if(r.comment) h += '<br><span class="cm">' + esc(r.comment) + '</span>';
      if(r.photos.length){
        h += '<br>' + r.photos.map(function(p){ return '<img src="' + p.data + '" width="200" style="width:150pt;margin:4pt 4pt 0 0">'; }).join(' ');
      }
      h += '</td><td class="st" style="color:' + col[k] + '">' + lbl[k] + '</td></tr>';
    });
    h += '</table>';
  });
  if(cur.observacoes) h += '<h2>Observações gerais</h2><p>' + esc(cur.observacoes).replace(/\n/g,'<br>') + '</p>';
  h += '<h2>Assinaturas</h2><table><tr>';
  [['vistoriador', cur.meta.responsavel, 'Vistoriador'], ['construtora', cur.meta.construtora, 'Representante da construtora']].forEach(function(s){
    var sig = cur.signatures[s[0]];
    h += '<td style="width:50%;padding-right:24pt">' + (sig ? '<img src="' + sig + '" width="220" style="width:160pt">' : '<br><br><br>') +
      '<div style="border-top:1pt solid #7A8493;padding-top:4pt"><b>' + esc(s[1] || '') + '</b><br><span class="small">' + s[2] + '</span></div></td>';
  });
  h += '</tr></table></body></html>';
  return window.htmlDocx.asBlob(h);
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
  recs.sort(function(a,b){ return (a.takenAt||'').localeCompare(b.takenAt||''); });
  var base = 'vistoria-' + (slug(cur.meta.imovel) || 'imovel');
  openGallerySheet(recs.map(function(p, i){
    var d = p.takenAt ? new Date(p.takenAt) : new Date();
    return { name: base + '-' + (p.item ? p.item + '-' : '') + stampName(d) + '-' + (i+1) + '.jpg', blob: dataUrlToBlob(p.data) };
  }));
}

/* =========================================================
   CÂMERA: sessão de fotos com carimbo
   ========================================================= */
var shotsCache = new Map();
function renderCam(){
  $('camLabel').value = lsGet('vistoria_cam_label') || '';
  return DB.all('shots').then(function(list){
    list.sort(function(a,b){ return (b.takenAt||'').localeCompare(a.takenAt||''); });
    shotsCache = new Map(); list.forEach(function(s){ shotsCache.set(s.id, s); });
    var pending = list.filter(function(s){ return !s.saved; }).length;
    $('camState').textContent = list.length ? plural(list.length,'foto','fotos') + (pending ? ' · ' + pending + ' para salvar' : ' · todas salvas') : 'Nenhuma foto';
    $('camEmpty').hidden = list.length > 0;
    $('shotGrid').innerHTML = list.map(function(s){
      return '<button type="button" class="shot'+(s.saved?' is-saved':'')+'" data-id="'+esc(s.id)+'" aria-label="Ver foto de '+esc(fmtDateTime(new Date(s.takenAt)))+(s.saved?' (já salva na galeria)':'')+'"><img src="'+s.thumb+'" alt="">'+(s.saved?'<span class="badge">'+icon('check')+'</span>':'')+'</button>';
    }).join('');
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
  toast('Processando foto…');
  processCapture(file, {context:label, max:2560, quality:0.86, thumb:true}).then(function(r){
    var loc = r.loc;
    var rec = { id: uid('c_'), blob: dataUrlToBlob(r.res.data), thumb: r.res.thumb, takenAt: r.taken.toISOString(),
      lat: loc.lat==null?null:loc.lat, lng: loc.lng==null?null:loc.lng, acc: loc.acc==null?null:loc.acc, address: loc.address||'', label: label, saved: false };
    return DB.put('shots', rec).then(function(){ hideToast(); haptic(); if(location.hash==='#/camera') return renderCam(); });
  }).catch(function(err){ console.error(err); toast('Não foi possível salvar a foto. Tente de novo.'); });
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
    var n = r[0].length, p = r[1].filter(function(s){ return !s.saved; }).length;
    $('homeInspMeta').textContent = n ? plural(n,'vistoria salva','vistorias salvas') : 'Nenhuma vistoria ainda';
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
        var ids = (it.photos||[]).map(function(d){ var id = uid('p_'); photos.push({id:id, insp:insp.id, data:d, takenAt:null}); return id; });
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
  closeSheet(); closeViewer(); hideToast();
  if(!m){ if(cur) saveNow(); cur = null; editMode = false; window.scrollTo(0, 0); }
  if(m) openInspection(decodeURIComponent(m[1]));
  else if(h==='#/vistorias'){ showView('list'); renderList(); }
  else if(h==='#/camera'){ showView('cam'); renderCam(); }
  else { showView('home'); renderHome(); }
}
window.addEventListener('hashchange', route);

migrateLegacy().then(route).catch(function(err){
  console.error(err);
  document.body.insertAdjacentHTML('afterbegin', '<p style="padding:16px;color:#BF3128">Não foi possível abrir o armazenamento do aparelho. Se estiver em aba privada, abra numa aba normal.</p>');
});

if(navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function(){});
if('serviceWorker' in navigator && location.protocol !== 'file:'){
  window.addEventListener('load', function(){ navigator.serviceWorker.register('sw.js').catch(function(){}); });
}

})();
