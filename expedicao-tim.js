// ============================================================
// APP EXPEDIÇÃO TIM - MÓDULO INTEGRADO CTDI
// ============================================================

const STATE = {
  reportData: [],        // array of row objects from xlsx (mapped)
  rawData: [],           // raw rows from xlsx (original)
  rawHeaders: [],        // original column headers
  columnMap: {},         // { palletId, model, qty, boxes, ... }
  lots: [],              // array of lot objects
  currentLotId: null,
  selectedForGroup: [],  // pallet IDs pending grouping
  pendingRawData: null,  // raw xlsx before confirming import
  pendingHeaders: [],
  pendingFilename: '',
  currentImportId: null,
  currentImportFilename: '',
  importHistory: [],     // histórico permanente de planilhas importadas
};

const COL_KEYS = [
  { key: 'palletId', label: 'Pallet ID', icon: '🔖', required: true, desc: 'Coluna que identifica o Pallet (ex: PALLET)' },
  { key: 'boxId',    label: 'Caixa',     icon: '📦', required: true, desc: 'Coluna da Caixa (ex: CAIXA)' },
  { key: 'model',    label: 'Modelo',    icon: '🏷️', required: true, desc: 'Coluna do Modelo (ex: MODELO)' },
  { key: 'serial',   label: 'Nº Série',  icon: '🔑', required: false, desc: 'Coluna do Serial (ex: SERIAL)' },
  { key: 'dest',     label: 'Destino',   icon: '📍', required: false, desc: 'Coluna de Localidade/Destino (ex: LOCALIDADE)' },
];

// Logo oficial CTDI localizado na raiz da aplicação
const CTDI_LOGO_BASE64 = "logo.png";

// ============================================================
// PADRONIZAÇÃO DE PALLET ID: P000000000 (P + 9 DÍGITOS)
// ============================================================
function standardizePalletId(id) {
  if (!id) return '';
  const str = String(id).trim();
  const digits = str.replace(/\D/g, '');
  if (digits) {
    const num = parseInt(digits, 10);
    if (!isNaN(num)) {
      return 'P' + String(num).padStart(9, '0');
    }
  }
  return str.toUpperCase();
}

// ============================================================
// INDEXAÇÃO, ARQUIVO HISTÓRICO & CONSOLIDAÇÃO INTELIGENTE
// ============================================================
function buildPalletIndex() {
  if (!STATE.palletArchive) STATE.palletArchive = {};
  const index = {};
  const report = Array.isArray(STATE.reportData) ? STATE.reportData : [];

  for (let i = 0; i < report.length; i++) {
    const r = report[i];
    const rawId = String(r.palletId || '').trim();
    if (!rawId) continue;
    const stdId = standardizePalletId(rawId);

    if (!index[stdId]) {
      index[stdId] = {
        palletId: stdId,
        rawId: rawId,
        models: new Set(),
        boxes: new Set(),
        destinations: new Set(),
        seenSerials: new Set(),
        unitCount: 0,
        serials: []
      };
    }
    const p = index[stdId];
    const serial = r.serial ? String(r.serial).trim().toUpperCase() : '';
    if (serial) {
      if (p.seenSerials.has(serial)) continue;
      p.seenSerials.add(serial);
    }

    p.unitCount++;
    const box = r.boxId || r.boxes;
    if (box) p.boxes.add(String(box).trim());
    if (r.model) p.models.add(String(r.model).trim());
    if (r.dest) p.destinations.add(String(r.dest).trim());
    if (r.serial) p.serials.push(String(r.serial).trim());
  }

  // Sobrescreve o arquivo histórico com os dados consolidados desta última importação (nunca soma/duplica)
  Object.values(index).forEach(p => {
    STATE.palletArchive[p.palletId] = {
      palletId: p.palletId,
      rawId: p.rawId,
      model: [...p.models].join(', ') || '—',
      totalUnits: p.unitCount,
      totalBoxes: p.boxes.size,
      dest: [...p.destinations].join(', ') || '—',
      boxesList: [...p.boxes],
      serials: p.serials
    };
  });

  // Registra no arquivo histórico apenas pallets de lotes antigos que ainda não estão no arquivo
  if (Array.isArray(STATE.lots)) {
    STATE.lots.forEach(lot => {
      if (!lot || !Array.isArray(lot.groups)) return;
      lot.groups.forEach(g => {
        if (!g) return;
        if (Array.isArray(g.palletDetails)) {
          g.palletDetails.forEach(pd => {
            const sId = standardizePalletId(pd.palletId || pd.rawId);
            if (sId && !STATE.palletArchive[sId]) {
              STATE.palletArchive[sId] = {
                palletId: sId,
                rawId: pd.rawId || sId,
                model: pd.model || g.model || '—',
                totalUnits: pd.totalUnits || 0,
                totalBoxes: pd.totalBoxes || 0,
                dest: pd.dest || g.dest || '—',
                boxesList: pd.boxesList || [],
                serials: pd.serials || []
              };
            }
          });
        }
      });
    });
  }

  STATE.palletIndex = index;
}

function getPalletSummary(palletId) {
  if (!STATE.palletIndex) buildPalletIndex();
  const raw = String(palletId || '').trim();
  const std = standardizePalletId(raw);

  // 1. Busca no índice da planilha ativa
  const p = STATE.palletIndex[std] || STATE.palletIndex[raw];
  if (p) {
    return {
      palletId: p.palletId,
      rawId: p.rawId,
      model: [...p.models].join(', ') || '—',
      totalUnits: p.unitCount,
      totalBoxes: p.boxes.size,
      dest: [...p.destinations].join(', ') || '—',
      boxesList: [...p.boxes],
      serials: p.serials || []
    };
  }

  // 2. Busca no arquivo histórico de pallets (planilhas anteriores)
  if (STATE.palletArchive) {
    const arch = STATE.palletArchive[std] || STATE.palletArchive[raw];
    if (arch) {
      return {
        palletId: arch.palletId || std,
        rawId: arch.rawId || raw,
        model: arch.model || '—',
        totalUnits: arch.totalUnits || 0,
        totalBoxes: arch.totalBoxes || 0,
        dest: arch.dest || '—',
        boxesList: arch.boxesList || [],
        serials: arch.serials || []
      };
    }
  }

  // 3. Busca nos snapshots dos lotes existentes
  if (Array.isArray(STATE.lots)) {
    for (const lot of STATE.lots) {
      if (!lot || !Array.isArray(lot.groups)) continue;
      for (const g of lot.groups) {
        if (!g) continue;
        if (Array.isArray(g.palletDetails)) {
          const found = g.palletDetails.find(pd => standardizePalletId(pd.palletId || pd.rawId) === std);
          if (found) {
            return {
              palletId: found.palletId || std,
              rawId: found.rawId || raw,
              model: found.model || g.model || '—',
              totalUnits: found.totalUnits || 0,
              totalBoxes: found.totalBoxes || 0,
              dest: found.dest || g.dest || '—',
              boxesList: found.boxesList || [],
              serials: found.serials || []
            };
          }
        } else if (Array.isArray(g.palletIds) && g.palletIds.some(id => standardizePalletId(id) === std)) {
          if (g.totalUnits > 0 || g.totalBoxes > 0) {
            return {
              palletId: std,
              rawId: raw,
              model: g.model || '—',
              totalUnits: g.palletIds.length === 1 ? g.totalUnits : Math.round(g.totalUnits / g.palletIds.length),
              totalBoxes: g.palletIds.length === 1 ? g.totalBoxes : Math.max(1, Math.round(g.totalBoxes / g.palletIds.length)),
              dest: g.dest || '—',
              boxesList: [],
              serials: []
            };
          }
        }
      }
    }
  }

  return null;
}

function getGroupSummary(palletIds, groupFallback) {
  if (!STATE.palletIndex) buildPalletIndex();
  const models = new Set();
  const allBoxes = new Set();
  const destinations = new Set();
  let totalUnits = 0;
  let sumBoxesFromP = 0;

  (palletIds || []).forEach(id => {
    const p = getPalletSummary(id);
    if (p) {
      totalUnits += (p.totalUnits || 0);
      sumBoxesFromP += (p.totalBoxes || 0);
      (p.boxesList || []).forEach(b => allBoxes.add(b));
      if (p.model && p.model !== '—') {
        p.model.split(',').forEach(m => models.add(m.trim()));
      }
      if (p.dest && p.dest !== '—') {
        p.dest.split(',').forEach(d => destinations.add(d.trim()));
      }
    }
  });

  // Fallback seguro: se cálculo dinâmico deu 0 mas o grupo já tinha snapshot salvo
  if (totalUnits === 0 && groupFallback) {
    if (groupFallback.totalUnits > 0 || groupFallback.totalBoxes > 0) {
      return {
        totalUnits: groupFallback.totalUnits || 0,
        totalBoxes: groupFallback.totalBoxes || 0,
        model: groupFallback.model || '—',
        dest: groupFallback.dest || '—',
      };
    }
  }

  const effectiveBoxes = allBoxes.size > 0 ? allBoxes.size : sumBoxesFromP;

  return {
    totalUnits,
    totalBoxes: effectiveBoxes || (groupFallback && groupFallback.totalBoxes ? groupFallback.totalBoxes : 0),
    model: [...models].join(', ') || (groupFallback && groupFallback.model ? groupFallback.model : '—'),
    dest: [...destinations].join(', ') || (groupFallback && groupFallback.dest ? groupFallback.dest : '—'),
  };
}

// Consolidação imutável do lote completo
function getLotConsolidatedSummary(lot) {
  if (!lot || !Array.isArray(lot.groups)) {
    return { totalUnits: 0, totalBoxes: 0, model: '—', dest: '—' };
  }
  const allPalletIds = lot.groups.flatMap(g => (g && Array.isArray(g.palletIds)) ? g.palletIds : []);
  let sum = getGroupSummary(allPalletIds);

  if (sum.totalUnits === 0 && lot.groups.length > 0) {
    let u = 0, b = 0;
    const models = new Set();
    const dests = new Set();
    lot.groups.forEach(g => {
      const gSum = getGroupSummary(g.palletIds, g);
      u += (gSum.totalUnits || g.totalUnits || 0);
      b += (gSum.totalBoxes || g.totalBoxes || 0);
      if (gSum.model && gSum.model !== '—') models.add(gSum.model);
      else if (g.model && g.model !== '—') models.add(g.model);
      if (gSum.dest && gSum.dest !== '—') dests.add(gSum.dest);
      else if (g.dest && g.dest !== '—') dests.add(g.dest);
    });
    sum = {
      totalUnits: u,
      totalBoxes: b,
      model: [...models].join(', ') || '—',
      dest: [...dests].join(', ') || '—',
    };
  }
  return sum;
}

// ============================================================
// PERSISTÊNCIA COMPLETA (INDEXEDDB + LOCALSTORAGE + BACKUP JSON)
// ============================================================
const IDB_NAME = 'ExpedicaoTimDB';
const IDB_VERSION = 1;
const IDB_STORE = 'app_state';

function openAppIDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      return reject(new Error('IndexedDB indisponível neste navegador.'));
    }
    const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = (e) => reject(e.target.error);
  });
}

async function idbSaveState(payload) {
  try {
    const db = await openAppIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([IDB_STORE], 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(payload, 'main_state');
      tx.oncomplete = () => resolve(true);
      tx.onerror = (e) => reject(e.target.error);
    });
  } catch(e) {
    console.warn('IndexedDB save aviso:', e);
    return false;
  }
}

async function idbLoadState() {
  try {
    const db = await openAppIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([IDB_STORE], 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get('main_state');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = (e) => reject(e.target.error);
    });
  } catch(e) {
    console.warn('IndexedDB load aviso:', e);
    return null;
  }
}

async function idbClearState() {
  try {
    const db = await openAppIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([IDB_STORE], 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = (e) => reject(e.target.error);
    });
  } catch(e) {
    console.warn('IndexedDB clear aviso:', e);
    return false;
  }
}

function sanitizeLots() {
  if (!Array.isArray(STATE.lots)) STATE.lots = [];
  const globalSeenPallets = new Set();
  let foundAnyDuplicate = false;

  STATE.lots.forEach(lot => {
    if (!lot) return;
    if (!Array.isArray(lot.groups)) lot.groups = [];
    lot.groups.forEach((g, idx) => {
      if (!g) return;
      if (!Array.isArray(g.palletIds)) g.palletIds = [];
      if (!g.number) g.number = idx + 1;

      const cleanPalletIds = [];
      g.palletIds.forEach(rawId => {
        const stdId = standardizePalletId(rawId);
        if (!stdId) return;
        if (!globalSeenPallets.has(stdId)) {
          globalSeenPallets.add(stdId);
          cleanPalletIds.push(stdId);
        } else {
          foundAnyDuplicate = true;
          console.warn(`[Sanitize] Pallet duplicado purgado: ${stdId} no Grupo #${g.number} do Lote #${lot.number}`);
        }
      });
      g.palletIds = cleanPalletIds;

      // Preservar e auto-preencher snapshots imutáveis do grupo para nunca zerar
      if (g.totalUnits === undefined || g.totalUnits === 0) {
        const sum = getGroupSummary(g.palletIds, g);
        if (sum.totalUnits > 0 || sum.totalBoxes > 0) {
          g.totalUnits = sum.totalUnits || 0;
          g.totalBoxes = sum.totalBoxes || 0;
          g.model = sum.model || g.model || '—';
          g.dest = sum.dest || g.dest || '—';
        }
      }
      if (!Array.isArray(g.palletDetails) || g.palletDetails.length === 0) {
        g.palletDetails = g.palletIds.map(id => {
          const p = getPalletSummary(id);
          return {
            palletId: id,
            rawId: id,
            model: p ? p.model : (g.model || '—'),
            totalUnits: p ? p.totalUnits : (g.totalUnits || 0),
            totalBoxes: p ? p.totalBoxes : (g.totalBoxes || 0),
            dest: p ? p.dest : (g.dest || '—'),
            boxesList: p ? p.boxesList : []
          };
        });
      }
    });

    lot.groups = lot.groups.filter(g => Array.isArray(g.palletIds) && g.palletIds.length > 0);
    lot.groups.forEach((g, idx) => { g.number = idx + 1; });

    // Saneia também os pallets pendentes do próprio lote (remove duplicados ou já agrupados)
    if (!Array.isArray(lot.pendingPallets)) lot.pendingPallets = [];
    const cleanLotPending = [];
    const seenLotPending = new Set();
    lot.pendingPallets.forEach(rawId => {
      const stdId = standardizePalletId(rawId);
      if (!stdId || seenLotPending.has(stdId) || globalSeenPallets.has(stdId)) return;
      seenLotPending.add(stdId);
      cleanLotPending.push(stdId);
    });
    lot.pendingPallets = cleanLotPending;
  });

  // Sincroniza STATE.selectedForGroup com os pendentes do lote ativo no servidor
  const activeLot = STATE.currentLotId ? STATE.lots.find(l => l.id === STATE.currentLotId) : null;
  if (activeLot) {
    STATE.selectedForGroup = Array.isArray(activeLot.pendingPallets) ? [...activeLot.pendingPallets] : [];
  } else {
    STATE.selectedForGroup = [];
  }

  if (foundAnyDuplicate) {
    console.info('[Sanitize] Saneamento de pallets duplicados concluído.');
  }
}

let lastServerRevision = 0;
let sseConnected = false;
let realtimeRefreshTimer = null;
let isRefreshingLots = false;

function getCurrentOperatorName() {
  if (typeof currentUser !== 'undefined' && currentUser && currentUser.username) {
    return currentUser.username;
  }
  return localStorage.getItem('usuario') || 'ADMIN';
}

// Salva APENAS no cache local do navegador (NUNCA sobrescreve lotes de outros PCs no servidor)
function saveState() {
  try {
    localStorage.setItem('exp_lots', JSON.stringify(STATE.lots || []));
    localStorage.setItem('exp_colmap', JSON.stringify(STATE.columnMap || {}));
    localStorage.setItem('exp_cur_imp_id', STATE.currentImportId || '');
    localStorage.setItem('exp_cur_imp_file', STATE.currentImportFilename || '');
    localStorage.setItem('exp_last_saved', new Date().toISOString());
  } catch(e) {
    console.error('Erro ao salvar lotes no localStorage:', e);
  }

  try {
    localStorage.setItem('exp_report', JSON.stringify(STATE.reportData || []));
  } catch(quotaErr) {
    console.info('Relatório ultrapassa cota do localStorage (~5MB). Salvo com segurança no IndexedDB.');
  }

  try {
    localStorage.removeItem('exp_rawdata');
    localStorage.removeItem('exp_rawhdrs');
  } catch(e) {}

  const fullPayload = {
    savedAt: new Date().toISOString(),
    lots: STATE.lots || [],
    columnMap: STATE.columnMap || {},
    reportData: STATE.reportData || [],
    rawData: STATE.rawData || [],
    rawHeaders: STATE.rawHeaders || [],
    currentLotId: STATE.currentLotId || null,
    currentImportId: STATE.currentImportId || null,
    currentImportFilename: STATE.currentImportFilename || '',
    importHistory: (STATE.importHistory || []).map(h => ({
      id: h.id,
      nome_arquivo: h.nome_arquivo || h.nomeArquivo,
      total_linhas: h.total_linhas || h.totalLinhas,
      total_pallets: h.total_pallets || h.totalPallets,
      usuario: h.usuario,
      created_at: h.created_at || h.createdAt,
      column_map: h.column_map || h.columnMap,
      raw_headers: h.raw_headers || h.rawHeaders,
      lotes: h.lotes || []
    })),
    lastResponsavel: localStorage.getItem('last_exp_responsavel') || '',
    usuario: getCurrentOperatorName()
  };
  idbSaveState(fullPayload);

  buildPalletIndex();
  updateStorageBar();
}

// Envia APENAS a planilha ativa (usado no Remap, sem tocar nos lotes)
async function syncReportWithServer() {
  try {
    updateSaveIndicator('saving');
    const res = await fetch('/api/expedicao-tim/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reportData: STATE.reportData || [],
        rawData: STATE.rawData || [],
        rawHeaders: STATE.rawHeaders || [],
        columnMap: STATE.columnMap || {},
        importId: STATE.currentImportId || null,
        nomeArquivo: STATE.currentImportFilename || null,
        usuario: getCurrentOperatorName()
      })
    });
    updateSaveIndicator(res.ok ? 'server' : 'local');
  } catch (err) {
    console.warn('Erro ao enviar relatório ao servidor:', err);
    updateSaveIndicator('local');
  }
}

// Restauração explícita de backup completo (única rota que envia forceReplace: true)
async function restoreBackupToServer() {
  try {
    updateSaveIndicator('saving');
    const res = await fetch('/api/expedicao-tim/sync-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reportData: STATE.reportData || [],
        rawData: STATE.rawData || [],
        rawHeaders: STATE.rawHeaders || [],
        columnMap: STATE.columnMap || {},
        lots: STATE.lots || [],
        currentImportId: STATE.currentImportId || null,
        currentImportFilename: STATE.currentImportFilename || null,
        lastResponsavel: localStorage.getItem('last_exp_responsavel') || '',
        usuario: getCurrentOperatorName(),
        forceReplace: true
      })
    });
    updateSaveIndicator(res.ok ? 'server' : 'local');
    return res.ok;
  } catch (err) {
    console.warn('Erro ao restaurar backup no servidor:', err);
    updateSaveIndicator('local');
    return false;
  }
}

// Aplica lista autoritativa de lotes vinda do servidor e atualiza a tela ativa sem interromper digitação
function applyServerLots(lots, revision) {
  if (!Array.isArray(lots)) return;
  if (revision && revision > lastServerRevision) {
    lastServerRevision = revision;
  }

  const scanInput = document.getElementById('scan-input');
  const hadScanFocus = Boolean(scanInput && document.activeElement === scanInput);
  const scanVal = scanInput ? scanInput.value : '';

  STATE.lots = lots;
  sanitizeLots();
  saveState();
  updateSaveIndicator('server');

  renderDashboard();
  const activePage = document.querySelector('#expedicao-tim .page.active');
  if (activePage) {
    if (activePage.id === 'page-lots') renderLotsList();
    else if (activePage.id === 'page-report') renderReportTable();
    else if (activePage.id === 'page-lot-detail' && STATE.currentLotId) renderLotDetail();
    else if (activePage.id === 'page-import-history') renderImportHistory();
  }

  if (hadScanFocus) {
    const newScanInput = document.getElementById('scan-input');
    if (newScanInput) {
      if (scanVal && !newScanInput.value) newScanInput.value = scanVal;
      newScanInput.focus();
    }
  }
}

// Consulta ultraleve (~15 KB) apenas dos lotes atuais para sincronizar múltiplos PCs
async function refreshLotsFromServer(silent = true) {
  if (isRefreshingLots) return;
  isRefreshingLots = true;
  try {
    const res = await fetch('/api/expedicao-tim/lots', { cache: 'no-store' });
    if (!res.ok) {
      if (!silent) updateSaveIndicator('local');
      return;
    }
    const data = await res.json();
    if (!data || !data.success) return;

    // Se outro PC importou/reativou uma planilha diferente, puxa o estado completo com a planilha nova
    if (data.currentImportId && data.currentImportId !== STATE.currentImportId) {
      await loadStateFromServer();
      return;
    }

    if (Array.isArray(data.lots)) {
      applyServerLots(data.lots, data.revision);
    }
  } catch (err) {
    if (!silent) {
      console.warn('Falha ao atualizar lotes do servidor:', err);
      updateSaveIndicator('local');
    }
  } finally {
    isRefreshingLots = false;
  }
}

// Conexão em tempo real compartilhada (SSE) + polling de segurança a cada 5s quando a aba está visível
function initRealtimeSync() {
  if (typeof EventSource !== 'undefined') {
    if (!window.__PRE_ALERTA_SSE_LISTENERS) {
      window.__PRE_ALERTA_SSE_LISTENERS = new Set();
    }

    const onRealtimeMessage = (evt) => {
      try {
        const data = JSON.parse(evt.data);
        if (data.channel === 'expedicao-tim') {
          if (realtimeRefreshTimer) clearTimeout(realtimeRefreshTimer);
          realtimeRefreshTimer = setTimeout(() => {
            if (data.action === 'report_updated') {
              loadStateFromServer();
            } else {
              refreshLotsFromServer(true);
            }
          }, 120);
        }
      } catch (_) {}
    };

    window.__PRE_ALERTA_SSE_LISTENERS.add(onRealtimeMessage);

    if (!window.__PRE_ALERTA_SSE) {
      const connectSSE = () => {
        try {
          const es = new EventSource('/api/realtime/events');
          window.__PRE_ALERTA_SSE = es;
          es.addEventListener('connected', () => {
            sseConnected = true;
            updateSaveIndicator('server');
          });
          es.addEventListener('update', (evt) => {
            sseConnected = true;
            window.__PRE_ALERTA_SSE_LISTENERS.forEach(fn => {
              try { fn(evt); } catch (_) {}
            });
          });
          es.onerror = () => {
            sseConnected = false;
            updateSaveIndicator('server');
          };
        } catch (e) {
          console.warn('[SSE] Indisponível, usando polling de contingência:', e);
        }
      };
      connectSSE();
    }
  }

  // Contingência: a cada 5s enquanto a aba Expedição TIM estiver aberta e visível, garante sincronia mesmo atrás de proxies
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    const timSection = document.getElementById('expedicao-tim');
    if (!timSection || !timSection.classList.contains('active')) return;
    if (scanQueueRunning) return;
    refreshLotsFromServer(true);
  }, 5000);
}

async function loadStateFromServer() {
  try {
    const res = await fetch('/api/expedicao-tim/state', { cache: 'no-store' });
    if (!res.ok) {
      updateSaveIndicator('local');
      return;
    }
    const data = await res.json();
    if (!data || !data.success) {
      updateSaveIndicator('local');
      return;
    }

    if (data.revision) lastServerRevision = data.revision;

    if (data.currentImportId !== undefined) STATE.currentImportId = data.currentImportId;
    if (data.currentImportFilename !== undefined) STATE.currentImportFilename = data.currentImportFilename || '';

    if (Array.isArray(data.importacoes)) {
      STATE.importHistory = data.importacoes;
    }

    if (Array.isArray(data.reportData)) {
      STATE.reportData = data.reportData;
      STATE.rawData = data.rawData || [];
      STATE.rawHeaders = data.rawHeaders || [];
    }

    if (data.columnMap && typeof data.columnMap === 'object') {
      STATE.columnMap = data.columnMap;
    }

    if (Array.isArray(data.lots)) {
      STATE.lots = data.lots;
    }

    if (data.lastResponsavel) {
      localStorage.setItem('last_exp_responsavel', data.lastResponsavel);
    }

    if (data.palletLookup && typeof data.palletLookup === 'object') {
      // Substitui pelo catálogo deduplicado do servidor (sempre última importação de cada pallet)
      STATE.palletArchive = Object.assign({}, data.palletLookup);
    }

    buildPalletIndex();
    sanitizeLots();
    saveState();
    renderDashboard();
    updateSaveIndicator('server');

    const activePage = document.querySelector('#expedicao-tim .page.active');
    if (activePage) {
      if (activePage.id === 'page-lots') renderLotsList();
      else if (activePage.id === 'page-report') renderReportTable();
      else if (activePage.id === 'page-lot-detail' && STATE.currentLotId) renderLotDetail();
      else if (activePage.id === 'page-import-history') renderImportHistory();
    }
  } catch(err) {
    console.warn('Banco central indisponível no momento. Usando dados locais salvos:', err);
    updateSaveIndicator('local');
  }
}

function loadState() {
  try {
    STATE.lots       = JSON.parse(localStorage.getItem('exp_lots')   || '[]');
    STATE.columnMap  = JSON.parse(localStorage.getItem('exp_colmap') || '{}');
    STATE.reportData = JSON.parse(localStorage.getItem('exp_report') || '[]');
    STATE.currentImportId = localStorage.getItem('exp_cur_imp_id') || null;
    STATE.currentImportFilename = localStorage.getItem('exp_cur_imp_file') || '';
    localStorage.removeItem('exp_rawdata');
    localStorage.removeItem('exp_rawhdrs');
  } catch(e) {
    console.warn('Erro ao carregar do localStorage:', e);
  }

  sanitizeLots();
  buildPalletIndex();

  idbLoadState().then(saved => {
    if (!saved) return;
    let needsRefresh = false;

    if (saved.currentImportId) STATE.currentImportId = saved.currentImportId;
    if (saved.currentImportFilename) STATE.currentImportFilename = saved.currentImportFilename;

    if (Array.isArray(saved.importHistory) && saved.importHistory.length > 0) {
      if (!STATE.importHistory || STATE.importHistory.length === 0) {
        STATE.importHistory = saved.importHistory;
        needsRefresh = true;
      }
    }

    if (Array.isArray(saved.reportData) && saved.reportData.length > (STATE.reportData ? STATE.reportData.length : 0)) {
      STATE.reportData = saved.reportData;
      if (Array.isArray(saved.rawData) && saved.rawData.length > 0) {
        STATE.rawData = saved.rawData;
        STATE.rawHeaders = saved.rawHeaders || [];
      }
      needsRefresh = true;
    }

    if (saved.columnMap && Object.keys(saved.columnMap).length > Object.keys(STATE.columnMap || {}).length) {
      STATE.columnMap = saved.columnMap;
      needsRefresh = true;
    }

    if (Array.isArray(saved.lots) && saved.lots.length > 0) {
      if (!STATE.lots || STATE.lots.length === 0 || saved.lots.length >= STATE.lots.length) {
        STATE.lots = saved.lots;
        needsRefresh = true;
      }
    }

    if (saved.lastResponsavel && !localStorage.getItem('last_exp_responsavel')) {
      localStorage.setItem('last_exp_responsavel', saved.lastResponsavel);
    }

    if (needsRefresh) {
      sanitizeLots();
      buildPalletIndex();
      renderDashboard();
      updateStorageBar();

      const activePage = document.querySelector('#expedicao-tim .page.active');
      if (activePage) {
        if (activePage.id === 'page-lots') renderLotsList();
        else if (activePage.id === 'page-report') renderReportTable();
        else if (activePage.id === 'page-lot-detail' && STATE.currentLotId) renderLotDetail();
        else if (activePage.id === 'page-import-history') renderImportHistory();
      }
    }
  }).catch(err => {
    console.warn('IndexedDB load warning:', err);
  }).finally(() => {
    // Após carregar localmente, sincroniza com o banco central PostgreSQL
    loadStateFromServer();
  });
}

function updateStorageBar() {
  try {
    const lotsCount = (STATE.lots || []).length;
    const reportCount = (STATE.reportData || []).length;
    const reportStr = localStorage.getItem('exp_report') || '';
    const lotsStr   = localStorage.getItem('exp_lots') || '';
    const approxBytes = Math.max(reportStr.length + lotsStr.length, (reportCount * 120) + (lotsCount * 500));
    const kb = Math.round(approxBytes / 1024);

    const pctEl = document.getElementById('storage-pct');
    const fillEl = document.getElementById('storage-fill');
    const statusEl = document.getElementById('storage-status-text');

    if (pctEl) {
      if (kb < 1024) pctEl.textContent = `${kb} KB`;
      else pctEl.textContent = `${(kb / 1024).toFixed(1)} MB`;
    }
    if (fillEl) {
      const pct = Math.min(100, Math.max(approxBytes > 0 ? 12 : 0, Math.round((kb / 5000) * 100)));
      fillEl.style.width = pct + '%';
    }
    if (statusEl) {
      statusEl.textContent = `${lotsCount} lote(s) · ${reportCount} linha(s)`;
    }
  } catch(e) { console.warn(e); }
}

function updateSaveIndicator(mode) {
  const badge = document.getElementById('topbar-badge');
  if (badge) {
    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (mode === 'server') {
      const rtLabel = sseConnected ? 'Tempo Real' : 'Sincronizado';
      badge.innerHTML = `<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#10b981;margin-right:4px;"></span> ${rtLabel} (${timeStr})`;
      badge.title = 'Sincronizado em tempo real entre todos os PCs via PostgreSQL + MinIO!';
      badge.style.borderColor = 'rgba(16,185,129,0.4)';
      badge.style.color = '#6ee7b7';
    } else if (mode === 'saving') {
      badge.innerHTML = `<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#3b82f6;margin-right:4px;"></span> Salvando...`;
      badge.title = 'Gravando operação no servidor central...';
    } else if (mode === 'local') {
      badge.innerHTML = `<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#f59e0b;margin-right:4px;"></span> Offline (${timeStr})`;
      badge.title = 'Sem conexão com o servidor central no momento.';
      badge.style.borderColor = 'rgba(245,158,11,0.4)';
      badge.style.color = '#fcd34d';
    } else {
      badge.innerHTML = `<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#10b981;margin-right:4px;"></span> Sincronizado (${timeStr})`;
      badge.title = 'Sincronizado com o servidor central.';
    }
  }
}

// ============================================================
// BACKUP MANUAL & RESTAURAÇÃO (JSON)
// ============================================================
function exportDataBackup() {
  try {
    const backupObj = {
      app: 'APP EXPEDIÇÃO TIM',
      version: '1.0',
      exportedAt: new Date().toISOString(),
      reportData: STATE.reportData || [],
      rawData: STATE.rawData || [],
      rawHeaders: STATE.rawHeaders || [],
      columnMap: STATE.columnMap || {},
      lots: STATE.lots || [],
      currentLotId: STATE.currentLotId || null,
      lastResponsavel: localStorage.getItem('last_exp_responsavel') || ''
    };
    const jsonStr = JSON.stringify(backupObj, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStr = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `backup_expedicao_tim_${dateStr}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Backup baixado com sucesso!', 'success');
  } catch(err) {
    console.error('Erro ao exportar backup:', err);
    showToast('Falha ao exportar backup: ' + err.message, 'danger');
  }
}

function triggerRestoreBackup() {
  const input = document.getElementById('backup-file-input');
  if (input) {
    input.value = '';
    input.click();
  }
}

function importDataBackup(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const data = JSON.parse(e.target.result);
      if (!data || typeof data !== 'object') {
        throw new Error('Formato de arquivo JSON inválido.');
      }
      if (!confirm('Deseja restaurar as informações deste backup? Todos os lotes e relatórios serão carregados.')) {
        return;
      }

      if (Array.isArray(data.reportData)) STATE.reportData = data.reportData;
      if (Array.isArray(data.rawData)) STATE.rawData = data.rawData;
      if (Array.isArray(data.rawHeaders)) STATE.rawHeaders = data.rawHeaders;
      if (data.columnMap && typeof data.columnMap === 'object') STATE.columnMap = data.columnMap;
      if (Array.isArray(data.lots)) STATE.lots = data.lots;
      if (data.currentLotId) STATE.currentLotId = data.currentLotId;
      if (data.lastResponsavel) localStorage.setItem('last_exp_responsavel', data.lastResponsavel);

      sanitizeLots();
      buildPalletIndex();
      saveState();
      await restoreBackupToServer();

      renderDashboard();
      renderLotsList();
      if (STATE.reportData.length > 0) renderReportTable();
      updateStorageBar();

      showToast(`Backup restaurado com sucesso! (${STATE.lots.length} lotes carregados)`, 'success');
    } catch(err) {
      console.error('Erro ao restaurar backup:', err);
      showToast('Erro ao restaurar backup: ' + err.message, 'danger');
    }
  };
  reader.readAsText(file);
}

// ============================================================
// NAVIGATION (INTERNA DA EXPEDIÇÃO TIM)
// ============================================================
const PAGE_TITLES = {
  dashboard:  ['Dashboard', 'Visão geral do sistema de expedição'],
  import:     ['Importar Relatório', 'Carregue o arquivo de embalagem .xlsx'],
  report:     ['Dados Importados', 'Visão consolidada de pallets do relatório ativo'],
  lots:       ['Lotes de Expedição', 'Criação e gestão de lotes'],
  'lot-detail': ['Detalhe do Lote', 'Bipagem e agrupamento de pallets'],
  'import-history': ['Histórico de Importações', 'Histórico permanente de planilhas e lotes vinculados'],
};

function showPage(page) {
  const scope = document.getElementById('expedicao-tim');
  if (!scope) return;

  scope.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  scope.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  const el = scope.querySelector('#page-' + page);
  if (el) el.classList.add('active');

  const navEl = scope.querySelector('#nav-' + page);
  if (navEl) navEl.classList.add('active');

  const [title, sub] = PAGE_TITLES[page] || [page, ''];
  const tEl = document.getElementById('topbar-title');
  const sEl = document.getElementById('topbar-subtitle');
  if (tEl) tEl.textContent = title;
  if (sEl) sEl.textContent = sub;

  if (page === 'dashboard')        { renderDashboard(); refreshLotsFromServer(true); }
  if (page === 'report')           renderReportTable();
  if (page === 'lots')             { renderLotsList(); refreshLotsFromServer(true); }
  if (page === 'lot-detail')       { renderLotDetail(); refreshLotsFromServer(true); }
  if (page === 'import-history')   renderImportHistory();
}

// ============================================================
// AUDIO FEEDBACK & TOAST
// ============================================================
function playBeep(type = 'error') {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (type === 'error') {
      osc.frequency.setValueAtTime(260, ctx.currentTime);
      osc.frequency.setValueAtTime(180, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.35);
    } else if (type === 'success') {
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.25);
    }
  } catch(e) {
    // AudioContext silenciosamente ignorado se o navegador exigir interação prévia
  }
}

function showToast(msg, type = 'success') {
  const icons = { success:'✅', error:'❌', warning:'⚠️', info:'ℹ️' };
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.innerHTML = `<span class="toast-icon">${icons[type]||'ℹ️'}</span><span class="toast-msg">${msg}</span>`;
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

// ============================================================
// MODAL
// ============================================================
function openModal(id) { 
  const el = document.getElementById(id);
  if (el) el.classList.add('open'); 
}
function closeModal(id) { 
  const el = document.getElementById(id);
  if (el) el.classList.remove('open'); 
}

// ============================================================
// FILE IMPORT
// ============================================================
let UPLOAD_ZONE = null;

function handleFileUpload(e) {
  const file = e.target.files && e.target.files[0];
  if (file) processFile(file);
}

function processFile(file) {
  STATE.pendingFilename = file.name;
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const workbook = XLSX.read(e.target.result, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const raw = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });

      if (!raw.length) { showToast('Planilha vazia ou sem dados.', 'error'); return; }

      STATE.pendingRawData = raw;
      STATE.pendingHeaders = Object.keys(raw[0]);
      showImportPreview(file.name, raw);
    } catch(err) {
      showToast('Erro ao ler arquivo: ' + err.message, 'error');
    }
  };
  reader.readAsArrayBuffer(file);
}

function showImportPreview(filename, raw) {
  const fEl = document.getElementById('import-filename');
  const rEl = document.getElementById('import-rows-count');
  const prev = document.getElementById('import-preview');
  const upZ = document.getElementById('upload-zone');
  if (fEl) fEl.textContent = '📄 ' + filename;
  if (rEl) rEl.textContent = raw.length + ' linhas encontradas (seriais/peças)';
  if (prev) prev.style.display = 'block';
  if (upZ) upZ.style.display = 'none';

  buildColumnMapping(STATE.pendingHeaders);
  buildPreviewTable(raw.slice(0, 10), STATE.pendingHeaders);
}

function buildColumnMapping(headers) {
  const grid = document.getElementById('col-map-grid');
  if (!grid) return;
  grid.innerHTML = '';
  COL_KEYS.forEach(col => {
    const guessed = autoGuessColumn(col.key, headers);
    const sampleVal = (STATE.pendingRawData && STATE.pendingRawData[0])
      ? String(STATE.pendingRawData[0][guessed] || '').slice(0, 28)
      : '';
    grid.innerHTML += `
      <div class="form-group" style="margin:0">
        <label class="form-label">${col.icon} ${col.label}${col.required ? ' <span style="color:var(--exp-danger)">*</span>' : ''}</label>
        <div style="font-size:11px;color:var(--exp-text-muted);margin-bottom:4px;">${col.desc || ''}</div>
        <select class="form-select" id="colmap-${col.key}" onchange="updateColSample('${col.key}', this)">
          <option value="">-- Selecione --</option>
          ${headers.map(h => {
            const sv = (STATE.pendingRawData && STATE.pendingRawData[0]) ? String(STATE.pendingRawData[0][h]||'').slice(0,20) : '';
            return `<option value="${h}" ${h===guessed?'selected':''}>${h} ${sv ? '→ '+sv : ''}</option>`;
          }).join('')}
        </select>
        <div id="sample-${col.key}" style="font-size:11px;color:#93c5fd;margin-top:4px;min-height:16px;">${sampleVal ? '📄 Exemplo: '+sampleVal : ''}</div>
      </div>`;
  });
}

function updateColSample(colKey, sel) {
  const h = sel.value;
  const sampleDiv = document.getElementById('sample-' + colKey);
  if (!sampleDiv) return;
  if (!h) { sampleDiv.textContent = ''; return; }
  const raw = STATE.pendingRawData || STATE.rawData || [];
  const val = raw[0] ? String(raw[0][h] || '').slice(0, 40) : '';
  sampleDiv.textContent = val ? '📄 Exemplo: ' + val : '';
}

function autoGuessColumn(key, headers) {
  const patterns = {
    palletId: ['pallet', 'pallet id', 'pallet_id', 'id pallet', 'id_pallet', 'plt'],
    boxId:    ['caixa', 'caixas', 'box', 'boxes', 'id caixa', 'id_caixa', 'cod_caixa', 'volume', 'embalagem'],
    model:    ['modelo', 'model', 'cod produto', 'cod_produto', 'codigo produto', 'sku', 'referencia'],
    serial:   ['serial', 'serie', 'série', 'numero serie', 'nº serie', 'nr serie', 'mac'],
    dest:     ['localidade', 'destino', 'dest', 'destination', 'cliente', 'operadora', 'carrier'],
  };
  const lower = headers.map(h => h.toLowerCase().trim());
  const matches = patterns[key] || [];
  for (const p of matches) {
    const idx = lower.findIndex(h => h === p);
    if (idx >= 0) return headers[idx];
  }
  for (const p of matches) {
    const idx = lower.findIndex(h => h.includes(p));
    if (idx >= 0) return headers[idx];
  }
  return '';
}

function buildPreviewTable(rows, headers) {
  const table = document.getElementById('preview-table');
  if (!table) return;
  table.innerHTML = `
    <thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r=>`<tr>${headers.map(h=>`<td>${r[h]??''}</td>`).join('')}</tr>`).join('')}</tbody>`;
}

function cancelImport() {
  STATE.pendingRawData = null;
  STATE.pendingHeaders = [];
  const prev = document.getElementById('import-preview');
  const upZ = document.getElementById('upload-zone');
  const fInput = document.getElementById('file-input');
  if (prev) prev.style.display = 'none';
  if (upZ) upZ.style.display = 'block';
  if (fInput) fInput.value = '';
}

async function saveImportToBackend(payload) {
  try {
    const res = await fetch('/api/expedicao-tim/importacoes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data && data.success) {
      console.log('Importação salva no histórico central com sucesso:', payload.id);
    }
  } catch (err) {
    console.warn('Erro ao salvar importação no servidor (salvo localmente):', err);
  }
}

function confirmImport() {
  const map = {};
  let valid = true;
  COL_KEYS.forEach(col => {
    const sel = document.getElementById('colmap-' + col.key);
    if (sel) {
      map[col.key] = sel.value || null;
      if (col.required && !sel.value) valid = false;
    }
  });
  if (!valid) { showToast('Mapeie todas as colunas obrigatórias (*) antes de confirmar.', 'warning'); return; }

  const importId = 'IMP-' + Date.now();
  const filename = STATE.pendingFilename || ('relatorio_' + new Date().toISOString().slice(0, 10) + '.xlsx');
  const user = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : (localStorage.getItem('usuario') || 'ADMIN');

  STATE.columnMap = map;
  STATE.rawData    = STATE.pendingRawData;
  STATE.rawHeaders = STATE.pendingHeaders;
  STATE.reportData = applyMapToRaw(STATE.rawData, map);
  STATE.currentImportId = importId;
  STATE.currentImportFilename = filename;

  buildPalletIndex();

  const totalPallets = Object.keys(STATE.palletIndex || {}).length;

  const historyRecord = {
    id: importId,
    nome_arquivo: filename,
    nomeArquivo: filename,
    total_linhas: STATE.reportData.length,
    totalLinhas: STATE.reportData.length,
    total_pallets: totalPallets,
    totalPallets: totalPallets,
    usuario: user,
    created_at: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    column_map: STATE.columnMap,
    columnMap: STATE.columnMap,
    raw_headers: STATE.rawHeaders,
    rawHeaders: STATE.rawHeaders,
    report_data: STATE.reportData,
    rawData: STATE.rawData,
    lotes: []
  };

  if (!Array.isArray(STATE.importHistory)) STATE.importHistory = [];
  STATE.importHistory.unshift(historyRecord);

  saveState();

  // Enviar para backend salvar permanentemente no histórico
  saveImportToBackend({
    id: importId,
    nomeArquivo: filename,
    reportData: STATE.reportData,
    rawData: STATE.rawData,
    rawHeaders: STATE.rawHeaders,
    columnMap: STATE.columnMap,
    totalLinhas: STATE.reportData.length,
    totalPallets: totalPallets,
    usuario: user
  });

  showToast(`Histórico salvo: ${STATE.reportData.length} peças consolidadas em ${totalPallets} pallets!`, 'success');
  cancelImport();
  showPage('report');
}

function applyMapToRaw(rawRows, map) {
  return rawRows.map((row, idx) => {
    const obj = { _idx: idx };
    COL_KEYS.forEach(col => {
      obj[col.key] = map[col.key] ? (row[map[col.key]] ?? '') : '';
    });
    if (!obj.boxId && obj.boxes) obj.boxId = obj.boxes;
    return obj;
  }).filter(r => r.palletId !== '');
}

function openRemap() {
  if (!STATE.rawHeaders.length || !STATE.rawData.length) {
    const grid = document.getElementById('remap-col-grid');
    if (grid) grid.innerHTML = '';
    const samplesDiv = document.getElementById('remap-samples');
    if (samplesDiv) {
      samplesDiv.innerHTML = `
        <div style="background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.3);border-radius:var(--exp-radius-md);padding:14px;">
          <div style="font-size:13px;font-weight:700;color:#fcd34d;margin-bottom:6px;">⚠️ Reimportação Recomendada</div>
          <div style="font-size:12px;color:var(--exp-text-secondary);line-height:1.6;">
            Para aplicar o novo mapeamento com consolidação automática de caixas e peças,
            por favor <strong>reimporte o seu arquivo .xlsx</strong>.<br>
            O sistema já vai detectar automaticamente as colunas corretas (PALLET, CAIXA, MODELO, etc).
          </div>
          <div style="margin-top:14px;">
            <button class="btn btn-primary" onclick="closeModal('modal-remap');showPage('import')">📥 Ir para Importar Relatório</button>
          </div>
        </div>`;
    }
    openModal('modal-remap');
    return;
  }

  const grid = document.getElementById('remap-col-grid');
  if (!grid) return;
  grid.innerHTML = '';
  const sampleRow = STATE.rawData[0] || {};

  COL_KEYS.forEach(col => {
    const current = STATE.columnMap[col.key] || autoGuessColumn(col.key, STATE.rawHeaders);
    grid.innerHTML += `
      <div class="form-group" style="margin:0">
        <label class="form-label">${col.icon} ${col.label}${col.required ? ' <span style="color:var(--exp-danger)">*</span>' : ''}</label>
        <div style="font-size:10px;color:var(--exp-text-muted);margin-bottom:2px;">${col.desc || ''}</div>
        <select class="form-select" id="remap-${col.key}" onchange="updateColSample('remap-s-${col.key}', this)">
          <option value="">-- Nenhuma --</option>
          ${STATE.rawHeaders.map(h => {
            const sv = String(sampleRow[h]||'').slice(0,22);
            return `<option value="${h}" ${h===current?'selected':''}>${h}${sv?' → '+sv:''}</option>`;
          }).join('')}
        </select>
        <div id="remap-s-${col.key}" style="font-size:10px;color:#93c5fd;margin-top:3px;min-height:14px;">
          ${current && sampleRow[current] ? '📄 Ex: '+String(sampleRow[current]).slice(0,40) : ''}
        </div>
      </div>`;
  });

  const samplesDiv = document.getElementById('remap-samples');
  if (samplesDiv) {
    samplesDiv.innerHTML = `
      <div style="font-size:11px;font-weight:700;color:var(--exp-text-muted);margin-bottom:6px;">📋 Valores de exemplo (1ª linha do arquivo):</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        ${STATE.rawHeaders.map(h => `
          <div style="background:rgba(255,255,255,0.04);border:1px solid var(--exp-border);border-radius:6px;padding:4px 8px;">
            <span style="font-size:10px;color:var(--exp-text-muted);">${h}:</span>
            <span style="font-size:11px;font-weight:600;margin-left:4px;">${String(sampleRow[h]||'').slice(0,20)}</span>
          </div>`).join('')}
      </div>`;
  }

  openModal('modal-remap');
}

function applyRemap() {
  const map = {};
  let valid = true;
  COL_KEYS.forEach(col => {
    const sel = document.getElementById('remap-' + col.key);
    if (sel) {
      map[col.key] = sel.value || null;
      if (col.required && !sel.value) valid = false;
    }
  });
  if (!valid) { showToast('Mapeie todas as colunas obrigatórias (*).', 'warning'); return; }

  STATE.columnMap  = map;
  STATE.reportData = applyMapToRaw(STATE.rawData, map);
  buildPalletIndex();
  saveState();
  syncReportWithServer();
  closeModal('modal-remap');
  const totalPallets = Object.keys(STATE.palletIndex || {}).length;
  showToast(`Mapeamento atualizado! ${totalPallets} pallets consolidados.`, 'success');
  renderReportTable();
}

// ============================================================
// TABELA DE DADOS IMPORTADOS (CONSOLIDAÇÃO POR PALLET)
// ============================================================
function renderReportTable() {
  if (!STATE.palletIndex) buildPalletIndex();
  const wrap = document.getElementById('report-table-wrap');
  if (!wrap) return;
  const search = (document.getElementById('report-search')?.value || '').toLowerCase();
  const meta = document.getElementById('report-meta');

  const pallets = Object.values(STATE.palletIndex || {});
  if (!pallets.length) {
    wrap.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📋</div><h3>Nenhum dado importado</h3><p>Importe um relatório de embalagem primeiro.</p></div>`;
    if (meta) meta.textContent = '';
    const remapBtn = document.getElementById('btn-remap');
    if (remapBtn) remapBtn.style.display = 'none';
    return;
  }
  const remapBtn = document.getElementById('btn-remap');
  if (remapBtn) remapBtn.style.display = 'inline-flex';

  const filtered = search
    ? pallets.filter(p => p.palletId.toLowerCase().includes(search) || [...p.models].some(m => m.toLowerCase().includes(search)) || [...p.destinations].some(d => d.toLowerCase().includes(search)))
    : pallets;

  const totalUnits = pallets.reduce((acc, p) => acc + p.unitCount, 0);
  const totalBoxes = pallets.reduce((acc, p) => acc + p.boxes.size, 0);
  if (meta) {
    meta.textContent = `${filtered.length} de ${pallets.length} pallets consolidados (${totalUnits} peças, ${totalBoxes} caixas no total)`;
  }

  wrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>🔖 Pallet ID</th>
          <th>🏷️ Modelo</th>
          <th>🔢 Qtd. Peças (Unidades)</th>
          <th>📦 Qtd. Caixas</th>
          <th>📍 Destino / Localidade</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>${filtered.map(p => {
        const loc = findPalletGlobalLocation(p.palletId);
        const statusBadge = loc
          ? `<span class="badge badge-green font-mono" title="Lote #${loc.lotNumber} (${loc.lotStatus})">Lote #${loc.lotNumber}</span>`
          : '<span class="badge badge-blue">Disponível</span>';
        return `<tr ${loc ? 'style="opacity:.65"' : ''}>
          <td><span class="badge badge-blue font-mono">${p.palletId}</span></td>
          <td>${[...p.models].join(', ') || '—'}</td>
          <td><strong style="color:#6ee7b7">${p.unitCount}</strong></td>
          <td><strong style="color:#fcd34d">${p.boxes.size}</strong></td>
          <td>${[...p.destinations].join(', ') || '—'}</td>
          <td>${statusBadge}</td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
}

function findPalletGlobalLocation(rawPalletId) {
  const stdId = standardizePalletId(rawPalletId);
  if (!stdId) return null;

  // 1. Checa em todos os lotes: grupos E pendentes de agrupamento
  for (const lot of (STATE.lots || [])) {
    if (!lot) continue;
    const isCurrentLot = Boolean(STATE.currentLotId && lot.id === STATE.currentLotId);
    for (const grp of (lot.groups || [])) {
      if (!grp || !Array.isArray(grp.palletIds)) continue;
      const match = grp.palletIds.some(id => standardizePalletId(id) === stdId);
      if (match) {
        return {
          found: true,
          type: 'group',
          palletId: stdId,
          lotId: lot.id,
          lotNumber: lot.number,
          lotDest: lot.dest || '',
          lotStatus: lot.status || 'aberto',
          groupId: grp.id,
          groupNumber: grp.number,
          isCurrentLot
        };
      }
    }
    if (Array.isArray(lot.pendingPallets)) {
      const inLotPending = lot.pendingPallets.some(id => standardizePalletId(id) === stdId);
      if (inLotPending) {
        return {
          found: true,
          type: 'pending',
          palletId: stdId,
          lotId: lot.id,
          lotNumber: lot.number,
          lotDest: lot.dest || '',
          lotStatus: lot.status || 'aberto',
          isCurrentLot
        };
      }
    }
  }

  // 2. Fallback: checa seleção pendente local
  if (Array.isArray(STATE.selectedForGroup)) {
    const inPending = STATE.selectedForGroup.some(id => standardizePalletId(id) === stdId);
    if (inPending) {
      const curLot = getCurrentLot();
      return {
        found: true,
        type: 'pending',
        palletId: stdId,
        lotId: curLot ? curLot.id : null,
        lotNumber: curLot ? curLot.number : null,
        lotDest: curLot ? curLot.dest : '',
        lotStatus: curLot ? curLot.status : 'aberto',
        isCurrentLot: true
      };
    }
  }

  return null;
}

function isInAnyLot(palletId) {
  return findPalletGlobalLocation(palletId) !== null;
}

function clearReport() {
  if (!confirm('Tem certeza que deseja apagar todos os dados importados?')) return;
  STATE.reportData = [];
  STATE.rawData = [];
  STATE.rawHeaders = [];
  STATE.columnMap = {};
  STATE.palletIndex = {};
  saveState();
  fetch('/api/expedicao-tim/report', { method: 'DELETE' }).catch(err => console.warn('Erro ao limpar do banco:', err));
  renderReportTable();
  showToast('Dados do relatório removidos do banco e da tela.', 'warning');
}

// ============================================================
// LOTS
// ============================================================
function openNewLotModal() {
  const destEl = document.getElementById('lot-dest');
  const obsEl = document.getElementById('lot-obs');
  if (destEl) destEl.value = '';
  if (obsEl) obsEl.value = '';

  const selEl = document.getElementById('lot-import-select');
  if (selEl) {
    selEl.innerHTML = '';
    if (STATE.currentImportId) {
      selEl.innerHTML += `<option value="${STATE.currentImportId}" selected>⭐ Atual: ${STATE.currentImportFilename || 'Planilha Ativa'} (${(STATE.reportData || []).length} peças)</option>`;
    }
    (STATE.importHistory || []).forEach(imp => {
      const impId = imp.id;
      if (impId !== STATE.currentImportId) {
        const name = imp.nome_arquivo || imp.nomeArquivo || 'relatorio.xlsx';
        const lines = imp.total_linhas || imp.totalLinhas || 0;
        const dt = imp.created_at || imp.createdAt ? new Date(imp.created_at || imp.createdAt).toLocaleDateString('pt-BR') : '';
        selEl.innerHTML += `<option value="${impId}">📄 ${name} (${lines} peças - ${dt})</option>`;
      }
    });
    if (!selEl.children.length) {
      selEl.innerHTML = `<option value="">Nenhuma planilha importada</option>`;
    }
  }

  openModal('modal-new-lot');
}

async function createNewLot() {
  const destEl = document.getElementById('lot-dest');
  const dest = destEl ? destEl.value.trim() : '';
  if (!dest) { showToast('Informe o destino do lote.', 'warning'); return; }

  const obsEl = document.getElementById('lot-obs');
  const selEl = document.getElementById('lot-import-select');
  let chosenImpId = selEl ? selEl.value : null;
  let chosenImpName = '';

  if (chosenImpId) {
    if (chosenImpId === STATE.currentImportId) {
      chosenImpName = STATE.currentImportFilename;
    } else {
      const found = (STATE.importHistory || []).find(h => h.id === chosenImpId);
      if (found) chosenImpName = found.nome_arquivo || found.nomeArquivo || '';
    }
  } else if (STATE.currentImportId) {
    chosenImpId = STATE.currentImportId;
    chosenImpName = STATE.currentImportFilename;
  }

  try {
    updateSaveIndicator('saving');
    const res = await fetch('/api/expedicao-tim/lotes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dest,
        obs: obsEl ? obsEl.value.trim() : '',
        importacaoId: chosenImpId || null,
        importacaoArquivo: chosenImpName || null,
        usuario: getCurrentOperatorName()
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success || !data.lot) {
      playBeep('error');
      showToast(data.error || 'Erro ao criar lote no servidor.', 'error');
      updateSaveIndicator('local');
      return;
    }

    if (Array.isArray(data.lots)) {
      applyServerLots(data.lots, data.revision);
    }
    closeModal('modal-new-lot');
    showToast(`Lote #${data.lot.number} criado com sucesso!`, 'success');
    openLotDetail(data.lot.id);
  } catch (err) {
    console.error('Erro ao criar lote:', err);
    playBeep('error');
    showToast('Erro de conexão ao criar lote. Verifique a rede e tente novamente.', 'error');
    updateSaveIndicator('local');
  }
}

function openLotDetail(lotId) {
  STATE.currentLotId = lotId;
  const lot = STATE.lots.find(l => l.id === lotId);
  STATE.selectedForGroup = (lot && Array.isArray(lot.pendingPallets)) ? [...lot.pendingPallets] : [];
  if (typeof limparConsultaUnidadeLote === 'function') limparConsultaUnidadeLote();
  showPage('lot-detail');
}

function getCurrentLot() {
  return STATE.lots.find(l => l.id === STATE.currentLotId);
}

// ============================================================
// SCANNING (BIPAGEM COM FILA SEQUENCIAL & TRAVA ATÔMICA NO SERVIDOR)
// ============================================================
let scanDebounceTimer = null;
const scanQueue = [];
let scanQueueRunning = false;

function handleScanInput(e) {
  const val = e.target.value.trim();
  if (scanDebounceTimer) clearTimeout(scanDebounceTimer);
  if (!val) return;

  const stdVal = standardizePalletId(val);
  if (STATE.palletIndex && (STATE.palletIndex[val] || (stdVal && STATE.palletIndex[stdVal]))) {
    scanDebounceTimer = setTimeout(() => {
      processScan();
    }, 60);
    return;
  }

  if (val.length >= 3) {
    scanDebounceTimer = setTimeout(() => {
      processScan();
    }, 180);
  }
}

function handleScanKey(e) {
  if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault();
    if (scanDebounceTimer) clearTimeout(scanDebounceTimer);
    processScan();
  }
}

function processScan() {
  if (scanDebounceTimer) clearTimeout(scanDebounceTimer);

  const lot = getCurrentLot();
  if (!lot) return;
  if (lot.status !== 'aberto') {
    playBeep('error');
    showToast('Este lote já foi finalizado ou expedido.', 'warning');
    return;
  }

  const input = document.getElementById('scan-input');
  if (!input) return;
  const raw = input.value.trim();
  if (!raw) return;

  // IMEDIATO: Limpa o input no instante zero para não perder o próximo bipe do leitor
  input.value = '';
  const ids = raw.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
  if (!ids.length) return;

  scanQueue.push({ lotId: lot.id, ids });
  drainScanQueue();
}

async function drainScanQueue() {
  if (scanQueueRunning) return;
  scanQueueRunning = true;

  try {
    while (scanQueue.length > 0) {
      const item = scanQueue.shift();
      const { lotId, ids } = item;

      // Monta metadados dos pallets a partir da planilha local para o servidor gravar snapshot completo
      const palletInfos = {};
      const cleanIds = [];
      for (const rawId of ids) {
        const stdId = standardizePalletId(rawId);
        if (!stdId) continue;
        cleanIds.push(stdId);
        const p = getPalletSummary(stdId);
        if (p) {
          palletInfos[stdId] = {
            palletId: p.palletId || stdId,
            rawId: p.rawId || rawId,
            totalUnits: p.totalUnits || 0,
            totalBoxes: p.totalBoxes || 0,
            model: p.model || '—',
            dest: p.dest || '—',
            boxesList: p.boxesList || []
          };
        }
      }

      if (!cleanIds.length) continue;

      try {
        updateSaveIndicator('saving');
        const res = await fetch(`/api/expedicao-tim/lote/${encodeURIComponent(lotId)}/bipar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            palletIds: cleanIds,
            palletInfos,
            usuario: getCurrentOperatorName()
          })
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
          playBeep('error');
          showToast(data.error || 'Não foi possível registrar a bipagem no servidor.', 'error');
          if (Array.isArray(data.lots)) applyServerLots(data.lots, data.revision);
          continue;
        }

        if (Array.isArray(data.lots)) {
          applyServerLots(data.lots, data.revision);
        }

        const results = Array.isArray(data.results) ? data.results : [];
        let hasError = false;
        let hasSuccess = false;

        for (const r of results) {
          if (r.status === 'duplicate_batch') {
            hasError = true;
            showToast(`⚠️ Pallet ${r.palletId} duplicado na mesma leitura.`, 'warning');
          } else if (r.status === 'duplicate' && r.location) {
            hasError = true;
            const loc = r.location;
            if (loc.isCurrentLot) {
              if (loc.type === 'pending') {
                showToast(`⚠️ Pallet ${r.palletId} já está na área de agrupamento deste lote!`, 'warning');
              } else {
                showToast(`⚠️ Pallet ${r.palletId} já está adicionado ao Grupo #${loc.groupNumber} deste lote!`, 'warning');
              }
            } else {
              const stMap = { aberto: 'Em Aberto', finalizado: 'Finalizado', expedido: 'Expedido' };
              const st = stMap[loc.lotStatus] || loc.lotStatus;
              const onde = loc.type === 'pending' ? ' (aguardando agrupamento)' : '';
              showToast(`🚫 Bloqueado: Pallet ${r.palletId} já foi bipado no Lote #${loc.lotNumber} (${loc.lotDest || 'Sem destino'} · ${st})${onde}!`, 'error');
            }
          } else if (r.status === 'added_group') {
            hasSuccess = true;
            showToast(`✅ Pallet completo ${r.palletId} (${r.totalBoxes} caixas) adicionado automaticamente ao lote!`, 'success');
          } else if (r.status === 'added_pending') {
            hasSuccess = true;
            if (!r.foundInReport && STATE.reportData.length > 0) {
              showToast(`Pallet ${r.palletId} não encontrado no relatório importado.`, 'info');
            }
            showToast(`📦 Pallet ${r.palletId} com ${r.totalBoxes || 0} caixa(s) adicionado à área de agrupamento.`, 'info');
          }
        }

        if (hasError) playBeep('error');
        else if (hasSuccess) playBeep('success');
      } catch (err) {
        console.error('Erro de rede na bipagem:', err);
        playBeep('error');
        showToast('❌ Sem conexão com o servidor. Bipagem não registrada — tente novamente.', 'error');
        updateSaveIndicator('local');
      }
    }
  } finally {
    scanQueueRunning = false;
    setTimeout(() => {
      const inp = document.getElementById('scan-input');
      if (inp) inp.focus();
    }, 40);
  }
}

async function toggleGroupSelection(palletId) {
  const lot = getCurrentLot();
  if (!lot) return;
  const stdId = standardizePalletId(palletId);
  if (!stdId) return;

  try {
    updateSaveIndicator('saving');
    const res = await fetch(`/api/expedicao-tim/lote/${encodeURIComponent(lot.id)}/pendentes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'toggle',
        palletId: stdId,
        usuario: getCurrentOperatorName()
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      playBeep('error');
      showToast(data.error || 'Erro ao alterar seleção pendente.', 'warning');
      if (Array.isArray(data.lots)) applyServerLots(data.lots, data.revision);
      return;
    }
    if (Array.isArray(data.lots)) applyServerLots(data.lots, data.revision);
  } catch (err) {
    console.error('Erro ao atualizar seleção pendente:', err);
    playBeep('error');
    showToast('Erro de conexão ao atualizar pallets pendentes.', 'error');
    updateSaveIndicator('local');
  }
}

async function clearSelection() {
  const lot = getCurrentLot();
  if (!lot) return;
  try {
    updateSaveIndicator('saving');
    const res = await fetch(`/api/expedicao-tim/lote/${encodeURIComponent(lot.id)}/pendentes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'clear',
        usuario: getCurrentOperatorName()
      })
    });
    const data = await res.json();
    if (res.ok && data.success && Array.isArray(data.lots)) {
      applyServerLots(data.lots, data.revision);
    } else {
      showToast(data.error || 'Erro ao limpar pendentes.', 'warning');
    }
  } catch (err) {
    console.error('Erro ao limpar seleção pendente:', err);
    showToast('Erro de conexão ao limpar seleção.', 'error');
    updateSaveIndicator('local');
  }
}

async function createGroup() {
  const lot = getCurrentLot();
  const pendingIds = (lot && Array.isArray(lot.pendingPallets) && lot.pendingPallets.length > 0)
    ? lot.pendingPallets
    : (STATE.selectedForGroup || []);
  if (!lot || pendingIds.length === 0) return;

  const uniqueIds = [...new Set(pendingIds.map(standardizePalletId).filter(Boolean))];
  if (uniqueIds.length === 0) return;

  const sum = getGroupSummary(uniqueIds);
  if (sum.totalBoxes > 30) {
    if (!confirm(`Atenção: A soma das caixas selecionadas (${sum.totalBoxes} caixas) ultrapassa o limite padrão de 30 caixas por pallet físico. Deseja agrupar mesmo assim?`)) {
      return;
    }
  }

  const palletInfos = {};
  uniqueIds.forEach(id => {
    const p = getPalletSummary(id);
    if (p) {
      palletInfos[id] = {
        palletId: p.palletId || id,
        rawId: p.rawId || id,
        model: p.model || '—',
        totalUnits: p.totalUnits || 0,
        totalBoxes: p.totalBoxes || 0,
        dest: p.dest || '—',
        boxesList: p.boxesList || []
      };
    }
  });

  try {
    updateSaveIndicator('saving');
    const res = await fetch(`/api/expedicao-tim/lote/${encodeURIComponent(lot.id)}/agrupar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        palletIds: uniqueIds,
        palletInfos,
        usuario: getCurrentOperatorName()
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      playBeep('error');
      showToast(data.error || 'Erro ao formar grupo no servidor.', 'warning');
      if (Array.isArray(data.lots)) applyServerLots(data.lots, data.revision);
      return;
    }

    if (Array.isArray(data.lots)) applyServerLots(data.lots, data.revision);
    playBeep('success');
    const g = data.group;
    showToast(`Grupo #${g.number} formado com ${g.palletIds.length} pallet(s) (${g.totalBoxes} caixas, ${g.totalUnits} peças).`, 'success');
  } catch (err) {
    console.error('Erro ao agrupar:', err);
    playBeep('error');
    showToast('Erro de conexão ao formar grupo. Tente novamente.', 'error');
    updateSaveIndicator('local');
  }
}

async function ungroup(groupId) {
  const lot = getCurrentLot();
  if (!lot) return;

  try {
    updateSaveIndicator('saving');
    const res = await fetch(`/api/expedicao-tim/lote/${encodeURIComponent(lot.id)}/desagrupar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        groupId,
        usuario: getCurrentOperatorName()
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.error || 'Erro ao desagrupar.', 'warning');
      if (Array.isArray(data.lots)) applyServerLots(data.lots, data.revision);
      return;
    }

    if (Array.isArray(data.lots)) applyServerLots(data.lots, data.revision);
    showToast(`Grupo #${data.removedGroupNumber || ''} desagrupado! Os pallets voltaram para a seleção pendente.`, 'info');
  } catch (err) {
    console.error('Erro ao desagrupar:', err);
    showToast('Erro de conexão ao desagrupar.', 'error');
    updateSaveIndicator('local');
  }
}

async function removeGroup(groupId) {
  const lot = getCurrentLot();
  if (!lot) return;
  if (!confirm('Deseja remover este grupo do lote?')) return;

  try {
    updateSaveIndicator('saving');
    const res = await fetch(`/api/expedicao-tim/lote/${encodeURIComponent(lot.id)}/grupo/${encodeURIComponent(groupId)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: getCurrentOperatorName() })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.error || 'Erro ao remover grupo.', 'warning');
      if (Array.isArray(data.lots)) applyServerLots(data.lots, data.revision);
      return;
    }

    if (Array.isArray(data.lots)) applyServerLots(data.lots, data.revision);
    showToast('Grupo removido do lote.', 'warning');
  } catch (err) {
    console.error('Erro ao remover grupo:', err);
    showToast('Erro de conexão ao remover grupo.', 'error');
    updateSaveIndicator('local');
  }
}

async function finalizeLot() {
  const lot = getCurrentLot();
  if (!lot) return;
  if (!lot.groups.length) { showToast('Adicione ao menos um grupo antes de finalizar.', 'warning'); return; }
  if (!confirm(`Finalizar o lote #${lot.number}? Não será possível adicionar mais pallets diretamente.`)) return;

  try {
    updateSaveIndicator('saving');
    const res = await fetch(`/api/expedicao-tim/lote/${encodeURIComponent(lot.id)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'finalizado', usuario: getCurrentOperatorName() })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.error || 'Erro ao finalizar lote.', 'warning');
      return;
    }
    if (Array.isArray(data.lots)) applyServerLots(data.lots, data.revision);
    showToast(`Lote #${lot.number} finalizado com sucesso! Agora você pode expedir este lote.`, 'success');
  } catch (err) {
    console.error('Erro ao finalizar lote:', err);
    showToast('Erro de conexão ao finalizar lote.', 'error');
    updateSaveIndicator('local');
  }
}

async function reopenLot(lotId) {
  const lot = lotId ? STATE.lots.find(l => l.id === lotId) : getCurrentLot();
  if (!lot) return;
  if (!confirm(`Reabrir o lote #${lot.number}? O status voltará para "Em Aberto" e permitirá adicionar pallets.`)) return;

  try {
    updateSaveIndicator('saving');
    const res = await fetch(`/api/expedicao-tim/lote/${encodeURIComponent(lot.id)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'aberto', usuario: getCurrentOperatorName() })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.error || 'Erro ao reabrir lote.', 'warning');
      return;
    }
    if (Array.isArray(data.lots)) applyServerLots(data.lots, data.revision);
    showToast(`Lote #${lot.number} reaberto com sucesso.`, 'info');
  } catch (err) {
    console.error('Erro ao reabrir lote:', err);
    showToast('Erro de conexão ao reabrir lote.', 'error');
    updateSaveIndicator('local');
  }
}

async function revertExpedicao(lotId) {
  const lot = lotId ? STATE.lots.find(l => l.id === lotId) : getCurrentLot();
  if (!lot) return;
  if (!confirm(`Deseja estornar a expedição do lote #${lot.number}? O status voltará para "Finalizado".`)) return;

  const allPalletIds = (lot.groups || []).flatMap(g => (g.palletIds || []).map(standardizePalletId));
  const palletSet = new Set(allPalletIds);
  const lotSerials = new Set();
  allPalletIds.forEach(pId => {
    const p = STATE.palletIndex ? STATE.palletIndex[pId] : null;
    if (p && Array.isArray(p.serials)) {
      p.serials.forEach(s => { const c = String(s||'').trim(); if (c) lotSerials.add(c); });
    }
  });
  (STATE.reportData || []).forEach(r => {
    if (palletSet.has(standardizePalletId(r.palletId)) && r.serial) {
      const c = String(r.serial).trim();
      if (c) lotSerials.add(c);
    }
  });

  const loteIdent = (lot.expeditionData && lot.expeditionData.loteIdent) ? lot.expeditionData.loteIdent : `${lot.number}_${new Date().getFullYear().toString().slice(-2)}`;

  try {
    updateSaveIndicator('saving');
    const res = await fetch(`/api/expedicao-tim/lote/${encodeURIComponent(lot.id)}/estornar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        loteIdent,
        serials: Array.from(lotSerials),
        usuario: getCurrentOperatorName()
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.error || 'Erro ao estornar expedição no servidor.', 'error');
      return;
    }
    if (Array.isArray(data.lots)) applyServerLots(data.lots, data.revision);
    if (data.revertedUnits !== undefined) {
      console.info(`[Estorno] ${data.revertedUnits} unidades retornadas para 'Recebida'.`);
    }
    showToast(`Expedição do lote #${lot.number} estornada.`, 'warning');
  } catch (err) {
    console.error('Erro ao estornar lote:', err);
    showToast('Erro de conexão ao estornar lote.', 'error');
    updateSaveIndicator('local');
  }
}

let CURRENT_EXP_LOT_ID = null;
let CURRENT_ROMANEIO_LOT_ID = null;

function openExpedirModal(lotId) {
  const lot = lotId ? STATE.lots.find(l => l.id === lotId) : getCurrentLot();
  if (!lot) return;
  CURRENT_EXP_LOT_ID = lot.id;

  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const defaultDataHora = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}  ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const yearSuffix = now.getFullYear().toString().slice(-2);
  const defaultLoteIdent = `${lot.number}_${yearSuffix}`;
  const numG = (lot.groups || []).length;
  const defaultVolume = `${pad(numG)} ${numG === 1 ? 'PALLET' : 'PALLETS'}`;

  const exp = lot.expeditionData || {};
  const lastResp = localStorage.getItem('last_exp_responsavel') || '';

  let currentVolume = exp.volume ? String(exp.volume).trim() : '';
  if (!currentVolume || currentVolume.includes('___') || currentVolume.endsWith('/ PALLETS') || currentVolume.endsWith('/ _PALLETS')) {
    currentVolume = defaultVolume;
  }

  const respEl = document.getElementById('exp-responsavel');
  const dtEl = document.getElementById('exp-datahora');
  const cliEl = document.getElementById('exp-cliente');
  const destEl = document.getElementById('exp-destino');
  const nfEl = document.getElementById('exp-nf');
  const natEl = document.getElementById('exp-natureza');
  const volEl = document.getElementById('exp-volume');
  const identEl = document.getElementById('exp-lote-ident');
  const transpEl = document.getElementById('exp-transportadora');
  const motEl = document.getElementById('exp-motorista');
  const rgEl = document.getElementById('exp-rgcpf');
  const placaEl = document.getElementById('exp-placa');
  const ajudEl = document.getElementById('exp-ajudante');

  if (respEl) respEl.value = exp.responsavel || lastResp;
  if (dtEl) dtEl.value = exp.dataHora || defaultDataHora;
  if (cliEl) cliEl.value = exp.cliente || 'TIM';
  if (destEl) destEl.value = exp.destino || lot.dest || '';
  if (nfEl) nfEl.value = exp.nf || '';
  if (natEl) natEl.value = exp.natureza || 'RETORNO DE CONSERTO';
  if (volEl) volEl.value = currentVolume;
  if (identEl) identEl.value = exp.loteIdent || defaultLoteIdent;
  if (transpEl) transpEl.value = exp.transportadora || '';
  if (motEl) motEl.value = exp.motorista || '';
  if (rgEl) rgEl.value = exp.rgCpf || '';
  if (placaEl) placaEl.value = exp.placa || '';
  if (ajudEl) ajudEl.value = exp.ajudante || '';

  openModal('modal-expedir-lote');
}

async function confirmExpedicao() {
  const lot = CURRENT_EXP_LOT_ID ? STATE.lots.find(l => l.id === CURRENT_EXP_LOT_ID) : getCurrentLot();
  if (!lot) return;

  const responsavel = document.getElementById('exp-responsavel')?.value.trim() || '';
  const dataHora = document.getElementById('exp-datahora')?.value.trim() || '';
  const cliente = document.getElementById('exp-cliente')?.value.trim() || 'TIM';
  const destino = document.getElementById('exp-destino')?.value.trim() || lot.dest || '';
  const nf = document.getElementById('exp-nf')?.value.trim() || '';
  const natureza = document.getElementById('exp-natureza')?.value.trim() || 'RETORNO DE CONSERTO';
  const volume = document.getElementById('exp-volume')?.value.trim() || '';
  const loteIdent = document.getElementById('exp-lote-ident')?.value.trim() || `${lot.number}_${new Date().getFullYear().toString().slice(-2)}`;
  const transportadora = document.getElementById('exp-transportadora')?.value.trim() || '';
  const motorista = document.getElementById('exp-motorista')?.value.trim() || '';
  const rgCpf = document.getElementById('exp-rgcpf')?.value.trim() || '';
  const placa = document.getElementById('exp-placa')?.value.trim() || '';
  const ajudante = document.getElementById('exp-ajudante')?.value.trim() || '';

  if (responsavel) {
    localStorage.setItem('last_exp_responsavel', responsavel);
  }

  const expeditionData = {
    responsavel,
    dataHora,
    cliente,
    destino,
    nf,
    natureza,
    volume,
    loteIdent,
    transportadora,
    motorista,
    rgCpf,
    placa,
    ajudante,
    expedidoEm: new Date().toISOString()
  };

  // Coletar pallets e seriais de todas as unidades contidas no lote
  const allPalletIds = (lot.groups || []).flatMap(g => (g.palletIds || []).map(standardizePalletId));
  const palletSet = new Set(allPalletIds);
  const lotSerials = new Set();

  allPalletIds.forEach(pId => {
    const p = STATE.palletIndex ? STATE.palletIndex[pId] : null;
    if (p && Array.isArray(p.serials)) {
      p.serials.forEach(s => {
        const clean = String(s || '').trim();
        if (clean) lotSerials.add(clean);
      });
    }
  });

  (STATE.reportData || []).forEach(r => {
    if (palletSet.has(standardizePalletId(r.palletId)) && r.serial) {
      const clean = String(r.serial).trim();
      if (clean) lotSerials.add(clean);
    }
  });

  const serialsArray = Array.from(lotSerials);

  try {
    updateSaveIndicator('saving');
    const res = await fetch(`/api/expedicao-tim/lote/${encodeURIComponent(lot.id)}/expedir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expeditionData,
        serials: serialsArray,
        pallets: allPalletIds,
        usuario: getCurrentOperatorName()
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      playBeep('error');
      showToast(data.error || 'Erro ao expedir lote no servidor.', 'error');
      updateSaveIndicator('local');
      return;
    }

    if (data.updatedUnits !== undefined) {
      console.info(`[Expedição] ${data.updatedUnits} unidades marcadas com status 'Expedida' no banco de dados.`);
    }
    if (Array.isArray(data.lots)) {
      applyServerLots(data.lots, data.revision);
    }

    closeModal('modal-expedir-lote');
    showToast(`Lote #${lot.number} expedido com sucesso! Romaneio gerado.`, 'success');
    openRomaneioModal(lot.id);
  } catch (err) {
    console.error('Erro ao expedir lote:', err);
    playBeep('error');
    showToast('Erro de conexão ao expedir lote. Tente novamente.', 'error');
    updateSaveIndicator('local');
  }
}

function openRomaneioModal(lotId) {
  const lot = lotId ? STATE.lots.find(l => l.id === lotId) : getCurrentLot();
  if (!lot) return;
  CURRENT_ROMANEIO_LOT_ID = lot.id;

  const html = buildRomaneioHtml(lot);
  const preview = document.getElementById('romaneio-paper-preview');
  if (preview) {
    preview.innerHTML = html;
  }
  const printEl = document.getElementById('print-only-container');
  if (printEl) {
    printEl.innerHTML = html;
  }
  openModal('modal-romaneio');
}

function editCurrentExpedition() {
  closeModal('modal-romaneio');
  if (CURRENT_ROMANEIO_LOT_ID) {
    openExpedirModal(CURRENT_ROMANEIO_LOT_ID);
  }
}

function buildRomaneioHtml(lot) {
  const exp = lot.expeditionData || {};
  const yearSuffix = new Date().getFullYear().toString().slice(-2);
  const loteIdent = exp.loteIdent || `${lot.number}_${yearSuffix}`;
  const pad = n => String(n).padStart(2, '0');
  const numGroups = (lot.groups || []).length;
  const padNum = pad(numGroups);
  let volumeStr = exp.volume ? String(exp.volume).trim() : '';
  if (!volumeStr || volumeStr.includes('___') || volumeStr.endsWith('/ PALLETS') || volumeStr.endsWith('/ _PALLETS') || volumeStr === `${padNum} / PALLETS`) {
    volumeStr = `${padNum} ${numGroups === 1 ? 'PALLET' : 'PALLETS'}`;
  }

  let totalUnits = 0;
  let totalBoxes = 0;
  const allPalletIds = [];
  const modelMap = {};

  const rowsHtml = lot.groups.map((g, idx) => {
    const summary = getGroupSummary(g.palletIds, g);
    const units = summary.totalUnits || g.totalUnits || 0;
    const boxes = summary.totalBoxes || g.totalBoxes || 0;
    totalUnits += units;
    totalBoxes += boxes;

    const stdPalletIds = (g.palletIds || []).map(standardizePalletId);
    stdPalletIds.forEach(id => allPalletIds.push(id));
    const palletName = stdPalletIds.join('/');

    const mName = (summary.model && summary.model !== '—') ? summary.model : (g.model && g.model !== '—' ? g.model : 'MODELO NÃO ESPECIFICADO');
    if (!modelMap[mName]) {
      modelMap[mName] = { pallets: 0, boxes: 0, units: 0 };
    }
    modelMap[mName].pallets += 1;
    modelMap[mName].boxes += boxes;
    modelMap[mName].units += units;

    return `
      <tr>
        <td style="border:1px solid #000;padding:5px 6px;text-align:center;font-size:12px;font-weight:bold;color:#000;">${pad(g.number || idx + 1)}</td>
        <td class="pallet-code-cell" style="border:1px solid #000;padding:5px 8px;text-align:center;font-size:12px;font-family:monospace,Arial,sans-serif;font-weight:bold;color:#000;word-break:break-all;">${palletName}</td>
        <td style="border:1px solid #000;padding:5px 8px;text-align:center;font-size:11.5px;color:#000;">${mName}</td>
        <td style="border:1px solid #000;padding:5px 6px;text-align:center;font-size:12px;font-weight:bold;color:#92400e;">${boxes} cx</td>
        <td style="border:1px solid #000;padding:5px 8px;text-align:center;font-size:12px;font-weight:bold;color:#000;">${units > 0 ? units : (g.totalUnits > 0 ? g.totalUnits : 0)}</td>
      </tr>
    `;
  }).join('');

  const modelEntries = Object.entries(modelMap);
  const modelRowsHtml = modelEntries.map(([mName, mData]) => `
    <tr>
      <td style="border:1px solid #000;padding:5px 8px;font-size:11.5px;font-weight:600;color:#000;">${mName}</td>
      <td style="border:1px solid #000;padding:5px 6px;text-align:center;font-size:11.5px;color:#000;">${mData.pallets}</td>
      <td style="border:1px solid #000;padding:5px 6px;text-align:center;font-size:11.5px;font-weight:bold;color:#92400e;">${mData.boxes} cx</td>
      <td style="border:1px solid #000;padding:5px 8px;text-align:center;font-size:11.5px;font-weight:bold;color:#000;">${mData.units}</td>
    </tr>
  `).join('');

  return `
    <div class="romaneio-paper" id="romaneio-paper" style="background:#ffffff;color:#000000;padding:28px 36px;font-family:Arial,Helvetica,sans-serif;border-radius:4px;max-width:640px;margin:0 auto;box-shadow:0 4px 20px rgba(0,0,0,0.35);text-align:left;">
      <!-- CTDI Logo -->
      <div style="display:flex;justify-content:center;margin-bottom:18px;">
        <img src="${CTDI_LOGO_BASE64}" alt="CTDI" style="max-height:54px;max-width:260px;object-fit:contain;display:block;" />
      </div>

      <!-- Fields list -->
      <div style="font-size:12px;color:#000000;line-height:1.75;font-weight:bold;text-align:left;">
        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">RESPONSÁVEL EXPEDIÇÃO:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${exp.responsavel || ''}</span>
        </div>
        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">DATA E HORA:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${exp.dataHora || ''}</span>
        </div>
        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">CLIENTE:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${exp.cliente || 'TIM'}</span>
        </div>
        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">DESTINO:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${exp.destino || ''}</span>
        </div>
        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">NF:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${exp.nf || ''}</span>
        </div>

        <div style="height:8px;"></div>

        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">NATUREZA OPERAÇÃO:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${exp.natureza || 'RETORNO DE CONSERTO'}</span>
        </div>

        <div style="height:8px;"></div>

        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">VOLUME:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${volumeStr}</span>
        </div>
        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">TRANSPORTADORA:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${exp.transportadora || ''}</span>
        </div>
        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">MOTORISTA:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${exp.motorista || ''}</span>
        </div>
        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">RG/CPF:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${exp.rgCpf || ''}</span>
        </div>
        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">PLACA VEÍCULO:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${exp.placa || ''}</span>
        </div>
        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">AJUDANTE:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${exp.ajudante || ''}</span>
        </div>
        <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
          <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">ASSINATURA:</span>
          <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;"></span>
        </div>
      </div>

      <!-- Resumo Rápido (Cards de Doca) -->
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:16px;margin-bottom:12px;">
        <div style="border:1px solid #000;padding:5px;text-align:center;background:#f8fafc;border-radius:3px;">
          <div style="font-size:9.5px;font-weight:bold;text-transform:uppercase;color:#475569;">Pallets Físicos</div>
          <div style="font-size:15px;font-weight:900;color:#1e3a8a;">${pad(lot.groups.length)}</div>
        </div>
        <div style="border:1px solid #000;padding:5px;text-align:center;background:#f8fafc;border-radius:3px;">
          <div style="font-size:9.5px;font-weight:bold;text-transform:uppercase;color:#475569;">Pallet IDs</div>
          <div style="font-size:15px;font-weight:900;color:#581c87;">${pad(allPalletIds.length)}</div>
        </div>
        <div style="border:1px solid #000;padding:5px;text-align:center;background:#f8fafc;border-radius:3px;">
          <div style="font-size:9.5px;font-weight:bold;text-transform:uppercase;color:#475569;">Total Caixas</div>
          <div style="font-size:15px;font-weight:900;color:#92400e;">${totalBoxes}</div>
        </div>
        <div style="border:1px solid #000;padding:5px;text-align:center;background:#f8fafc;border-radius:3px;">
          <div style="font-size:9.5px;font-weight:bold;text-transform:uppercase;color:#475569;">Total Peças</div>
          <div style="font-size:15px;font-weight:900;color:#065f46;">${totalUnits}</div>
        </div>
      </div>

      <!-- Table Detalhada -->
      <div style="margin-top:8px;">
        <table style="width:100%;border-collapse:collapse;border:1.5px solid #000;font-family:Arial,Helvetica,sans-serif;">
          <thead>
            <tr style="background:#D9E1F2;">
              <th style="border:1px solid #000;padding:5px 4px;text-align:center;font-size:11.5px;font-weight:bold;color:#000;width:38px;">PLT</th>
              <th style="border:1px solid #000;padding:5px 8px;text-align:center;font-size:11.5px;font-weight:bold;color:#000;">PALLETS LOTE ${loteIdent}</th>
              <th style="border:1px solid #000;padding:5px 8px;text-align:center;font-size:11.5px;font-weight:bold;color:#000;">MODELO</th>
              <th style="border:1px solid #000;padding:5px 6px;text-align:center;font-size:11.5px;font-weight:bold;color:#000;width:55px;">CXS</th>
              <th style="border:1px solid #000;padding:5px 8px;text-align:center;font-size:11.5px;font-weight:bold;color:#000;width:65px;">QTD</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
            <tr style="background:#ffffff;font-weight:bold;">
              <td colspan="3" style="border:1.5px solid #000;padding:6px 8px;text-align:center;font-size:12px;color:#000;">TOTAL GERAL (${pad(lot.groups.length)} ${lot.groups.length === 1 ? 'VOLUME' : 'VOLUMES'})</td>
              <td style="border:1.5px solid #000;padding:6px 6px;text-align:center;font-size:12px;color:#92400e;">${totalBoxes} cx</td>
              <td style="border:1.5px solid #000;padding:6px 8px;text-align:center;font-size:12px;color:#000;">${totalUnits > 0 ? totalUnits : 0}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Resumo Consolidado por Modelo (Subtotal) -->
      ${modelEntries.length > 0 ? `
      <div style="margin-top:14px;border:1.5px solid #000;border-radius:3px;overflow:hidden;">
        <div style="background:#E2E8F0;padding:5px 10px;font-size:11px;font-weight:bold;color:#000;border-bottom:1px solid #000;">
          📋 RESUMO CONSOLIDADO POR MODELO DE EQUIPAMENTO (AUDITORIA / NOTA FISCAL):
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:11.5px;color:#000;font-family:Arial,Helvetica,sans-serif;">
          <thead>
            <tr style="background:#f8fafc;border-bottom:1px solid #000;">
              <th style="border:1px solid #000;padding:5px 8px;text-align:left;font-weight:bold;color:#000;">MODELO / EQUIPAMENTO</th>
              <th style="border:1px solid #000;padding:5px 6px;text-align:center;font-weight:bold;width:75px;color:#000;">PALLETS</th>
              <th style="border:1px solid #000;padding:5px 6px;text-align:center;font-weight:bold;width:75px;color:#000;">CAIXAS</th>
              <th style="border:1px solid #000;padding:5px 8px;text-align:center;font-weight:bold;width:85px;color:#000;">TOTAL PEÇAS</th>
            </tr>
          </thead>
          <tbody>
            ${modelRowsHtml}
            <tr style="font-weight:bold;background:#ffffff;border-top:1.5px solid #000;">
              <td style="border:1px solid #000;padding:5px 8px;color:#000;">TOTAL GERAL DO LOTE</td>
              <td style="border:1px solid #000;padding:5px 6px;text-align:center;color:#000;">${pad(lot.groups.length)}</td>
              <td style="border:1px solid #000;padding:5px 6px;text-align:center;color:#92400e;">${totalBoxes} cx</td>
              <td style="border:1px solid #000;padding:5px 8px;text-align:center;color:#000;">${totalUnits}</td>
            </tr>
          </tbody>
        </table>
      </div>
      ` : ''}

    </div>
  `;
}

function printRomaneio(lotId) {
  const lot = lotId ? STATE.lots.find(l => l.id === lotId) : (CURRENT_ROMANEIO_LOT_ID ? STATE.lots.find(l => l.id === CURRENT_ROMANEIO_LOT_ID) : getCurrentLot());
  if (!lot) return;

  const html = buildRomaneioHtml(lot);
  const printEl = document.getElementById('print-only-container');
  if (printEl) {
    printEl.innerHTML = html;
  }
  window.print();
}

function exportRomaneioXLSX(lotId) {
  const lot = lotId ? STATE.lots.find(l => l.id === lotId) : (CURRENT_ROMANEIO_LOT_ID ? STATE.lots.find(l => l.id === CURRENT_ROMANEIO_LOT_ID) : getCurrentLot());
  if (!lot) return;

  const exp = lot.expeditionData || {};
  const yearSuffix = new Date().getFullYear().toString().slice(-2);
  const loteIdent = exp.loteIdent || `${lot.number}_${yearSuffix}`;
  const pad = n => String(n).padStart(2, '0');
  const numGroups = (lot.groups || []).length;
  const padNum = pad(numGroups);
  let volumeStr = exp.volume ? String(exp.volume).trim() : '';
  if (!volumeStr || volumeStr.includes('___') || volumeStr.endsWith('/ PALLETS') || volumeStr.endsWith('/ _PALLETS') || volumeStr === `${padNum} / PALLETS`) {
    volumeStr = `${padNum} ${numGroups === 1 ? 'PALLET' : 'PALLETS'}`;
  }

  const aoa = [
    ['CTDI', '', '', '', ''],
    ['RESPONSÁVEL EXPEDIÇÃO:', exp.responsavel || '', '', '', ''],
    ['DATA E HORA:', exp.dataHora || '', '', '', ''],
    ['CLIENTE:', exp.cliente || 'TIM', '', '', ''],
    ['DESTINO:', exp.destino || lot.dest || '', '', '', ''],
    ['NF:', exp.nf || '', '', '', ''],
    ['', '', '', '', ''],
    ['NATUREZA OPERAÇÃO:', exp.natureza || 'RETORNO DE CONSERTO', '', '', ''],
    ['', '', '', '', ''],
    ['VOLUME:', volumeStr, '', '', ''],
    ['TRANSPORTADORA:', exp.transportadora || '', '', '', ''],
    ['MOTORISTA:', exp.motorista || '', '', '', ''],
    ['RG/CPF:', exp.rgCpf || '', '', '', ''],
    ['PLACA VEÍCULO:', exp.placa || '', '', '', ''],
    ['AJUDANTE:', exp.ajudante || '', '', '', ''],
    ['ASSINATURA:', '', '', '', ''],
    ['', '', '', '', ''],
    ['PLT', 'PALLETS LOTE ' + loteIdent, 'MODELO', 'CAIXAS', 'QTD']
  ];

  let totalUnits = 0;
  let totalBoxes = 0;
  const modelMap = {};

  lot.groups.forEach((g, idx) => {
    const summary = getGroupSummary(g.palletIds, g);
    const units = summary.totalUnits || g.totalUnits || 0;
    const boxes = summary.totalBoxes || g.totalBoxes || 0;
    totalUnits += units;
    totalBoxes += boxes;

    const stdPalletIds = (g.palletIds || []).map(standardizePalletId);
    const palletName = stdPalletIds.join('/');
    const mName = (summary.model && summary.model !== '—') ? summary.model : (g.model && g.model !== '—' ? g.model : 'MODELO NÃO ESPECIFICADO');
    aoa.push([pad(g.number || idx + 1), palletName, mName, boxes, units]);

    if (!modelMap[mName]) {
      modelMap[mName] = { pallets: 0, boxes: 0, units: 0 };
    }
    modelMap[mName].pallets += 1;
    modelMap[mName].boxes += boxes;
    modelMap[mName].units += units;
  });

  aoa.push(['TOTAL GERAL', `${pad(lot.groups.length)} VOLUMES`, '', totalBoxes, totalUnits]);
  aoa.push(['', '', '', '', '']);
  aoa.push(['RESUMO CONSOLIDADO POR MODELO (AUDITORIA / NOTA FISCAL)', '', '', '', '']);
  aoa.push(['MODELO / EQUIPAMENTO', '', 'PALLETS', 'CAIXAS', 'TOTAL PEÇAS']);

  Object.entries(modelMap).forEach(([mName, mData]) => {
    aoa.push([mName, '', mData.pallets, mData.boxes, mData.units]);
  });
  aoa.push(['TOTAL GERAL DO LOTE', '', pad(lot.groups.length), totalBoxes, totalUnits]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 10 }, { wch: 38 }, { wch: 28 }, { wch: 12 }, { wch: 14 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Romaneio');
  XLSX.writeFile(wb, `Romaneio_Lote_${loteIdent}.xlsx`);
  showToast('Romaneio Excel baixado com sucesso!', 'success');
}

// ============================================================
// RENDER DETALHE DO LOTE
// ============================================================
function renderLotDetail() {
  const lot = getCurrentLot();
  if (!lot) return;

  const titleEl = document.getElementById('lot-detail-title');
  const subEl = document.getElementById('lot-detail-subtitle');
  if (titleEl) titleEl.textContent = `Lote #${lot.number} — ${lot.dest}`;
  const origInfo = lot.importacaoArquivo ? ` · 📄 Origem: ${lot.importacaoArquivo}` : '';
  if (subEl) subEl.textContent = `Criado em ${lot.createdAt}${lot.obs ? ' · ' + lot.obs : ''}${origInfo}`;

  const isAberto = lot.status === 'aberto';
  const isFinalized = lot.status === 'finalizado';
  const isExpedido = lot.status === 'expedido';

  const actionsEl = document.getElementById('lot-detail-actions');
  if (actionsEl) {
    if (isAberto) {
      actionsEl.innerHTML = `<button class="btn btn-danger btn-sm" onclick="finalizeLot()" id="btn-finalize">✅ Finalizar Lote</button>`;
    } else if (isFinalized) {
      actionsEl.innerHTML = `
        <button class="btn btn-ghost btn-sm" onclick="reopenLot('${lot.id}')" title="Reabrir lote para adicionar mais pallets">↩️ Reabrir Lote</button>
        <button class="btn btn-primary btn-sm" onclick="openExpedirModal('${lot.id}')" style="background:#10b981;border-color:#10b981;font-weight:700;">🚀 Expedir Lote</button>
      `;
    } else if (isExpedido) {
      actionsEl.innerHTML = `
        <button class="btn btn-ghost btn-sm" onclick="revertExpedicao('${lot.id}')" title="Desfazer expedição e voltar para finalizado">↩️ Estornar</button>
        <button class="btn btn-ghost btn-sm" onclick="openExpedirModal('${lot.id}')" title="Editar dados da expedição">✏️ Editar Dados</button>
        <button class="btn btn-primary btn-sm" onclick="openRomaneioModal('${lot.id}')">📄 Ver Romaneio</button>
        <button class="btn btn-primary btn-sm" onclick="printRomaneio('${lot.id}')" style="background:#059669;border-color:#059669;">🖨️ Imprimir</button>
      `;
    }
  }

  const scanBox = document.getElementById('scan-box-area');
  if (scanBox) {
    scanBox.style.display = isAberto ? 'block' : 'none';
  }

  const allPalletIds = lot.groups.flatMap(g => g.palletIds);
  const lotSummary = getLotConsolidatedSummary(lot);

  let statusLabel = '🟡 Em Aberto';
  let statusColor = '#fcd34d';
  let statusBorder = 'rgba(245,158,11,.3)';

  if (isFinalized) {
    statusLabel = '🔒 Finalizado (Pronto p/ Expedir)';
    statusColor = '#93c5fd';
    statusBorder = 'rgba(59,130,246,.3)';
  } else if (isExpedido) {
    const dataHoraStr = lot.expeditionData && lot.expeditionData.dataHora ? ` · ${lot.expeditionData.dataHora}` : '';
    statusLabel = `🚀 Expedido${dataHoraStr}`;
    statusColor = '#6ee7b7';
    statusBorder = 'rgba(16,185,129,.3)';
  }

  const sumGrid = document.getElementById('lot-summary-grid');
  if (sumGrid) {
    sumGrid.innerHTML = `
      <div class="summary-card accent-blue"><div class="s-val">${lot.groups.length}</div><div class="s-label">Grupos / Pallets Físicos</div></div>
      <div class="summary-card accent-purple"><div class="s-val">${allPalletIds.length}</div><div class="s-label">Pallet IDs Bipados</div></div>
      <div class="summary-card accent-green"><div class="s-val">${lotSummary.totalUnits || '0'}</div><div class="s-label">Total de Peças (Unidades)</div></div>
      <div class="summary-card accent-yellow"><div class="s-val">${lotSummary.totalBoxes || '0'}</div><div class="s-label">Total de Caixas</div></div>
      <div class="summary-card" style="border-color:${statusBorder}">
        <div class="s-val" style="color:${statusColor};font-size:13px;">${statusLabel}</div>
        <div class="s-label">Status do Lote</div>
      </div>`;
  }

  renderPendingGroup();

  const container = document.getElementById('lot-groups-container');
  if (container) {
    if (!lot.groups.length) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📦</div><h3>Nenhum pallet adicionado</h3><p>Bipe os pallets acima para compor o lote.</p></div>`;
      return;
    }

    container.innerHTML = lot.groups.map(group => {
      const grpSummary = getGroupSummary(group.palletIds, group);

      return `
        <div class="card mb-4" data-group-id="${group.id}">
          <div class="card-header">
            <div>
              <span class="card-title">📦 Grupo ${group.number} (Pallet Físico) &nbsp;·&nbsp;</span>
              <span class="badge badge-blue">${group.palletIds.length} Pallet ID(s)</span>
              <span class="badge badge-purple" style="margin-left:4px;">${grpSummary.model}</span>
            </div>
            <div class="flex gap-2 items-center">
              <span class="text-sm text-muted">${group.createdAt}</span>
              ${isAberto ? `
                <button class="btn btn-ghost btn-sm" onclick="ungroup('${group.id}')" title="Desagrupar para poder agrupar com outros pallets">🔓 Desagrupar</button>
                <button class="btn btn-danger btn-sm btn-icon" onclick="removeGroup('${group.id}')" title="Remover grupo do lote">🗑️</button>
              ` : ''}
            </div>
          </div>
          <div class="card-body">
            <div style="display:flex;gap:24px;margin-bottom:14px;flex-wrap:wrap;background:rgba(255,255,255,0.02);padding:10px 16px;border-radius:var(--exp-radius-md);border:1px solid var(--exp-border);">
              <div><span class="text-sm text-muted">Peças / Unidades: </span><strong style="color:#6ee7b7;font-size:15px;">${grpSummary.totalUnits}</strong></div>
              <div><span class="text-sm text-muted">Caixas Consolidadas: </span><strong style="color:#fcd34d;font-size:15px;">${grpSummary.totalBoxes}</strong></div>
              <div><span class="text-sm text-muted">Modelo(s): </span><strong>${grpSummary.model}</strong></div>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr>
                  <th>Pallet ID Bipado</th>
                  <th>Modelo</th>
                  <th>Qtd. Peças</th>
                  <th>Qtd. Caixas</th>
                  <th>Destino</th>
                  <th>Status</th>
                </tr></thead>
                <tbody>
                  ${group.palletIds.map(id => {
                    const p = getPalletSummary(id);
                    const pDetail = Array.isArray(group.palletDetails) ? group.palletDetails.find(pd => standardizePalletId(pd.palletId || pd.rawId) === standardizePalletId(id)) : null;
                    const pModel = p ? p.model : (pDetail ? pDetail.model : (group.model || '—'));
                    const pUnits = p ? p.totalUnits : (pDetail ? pDetail.totalUnits : (group.totalUnits || '—'));
                    const pBoxes = p ? p.totalBoxes : (pDetail ? pDetail.totalBoxes : (group.totalBoxes || '—'));
                    const pDest = p ? p.dest : (pDetail ? pDetail.dest : (group.dest || '—'));
                    const isFound = p || (pUnits !== '—' && pUnits > 0);
                    return `
                    <tr>
                      <td><span class="badge badge-blue font-mono">${id}</span></td>
                      <td>${pModel}</td>
                      <td>${isFound ? `<strong style="color:#6ee7b7">${pUnits}</strong>` : '<span class="text-muted">—</span>'}</td>
                      <td>${isFound ? `<strong style="color:#fcd34d">${pBoxes}</strong>` : '<span class="text-muted">—</span>'}</td>
                      <td>${pDest}</td>
                      <td>${isFound ? '<span class="badge badge-green">✔ Localizado</span>' : '<span class="badge badge-red">⚠ Não encontrado</span>'}</td>
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>`;
    }).join('');
  }

  if (isAberto && !document.querySelector('.modal-overlay.open')) {
    setTimeout(() => {
      const inp = document.getElementById('scan-input');
      const lookupInp = document.getElementById('lot-unit-search-input');
      if (inp && document.activeElement !== inp && document.activeElement !== lookupInp && !document.querySelector('.modal-overlay.open')) {
        inp.focus();
      }
    }, 60);
  }
}

// ============================================================
// CONSULTA DE UNIDADE DENTRO DO LOTE + HISTÓRICO COMPLETO
// ============================================================
function handleLotUnitSearchKey(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    consultarUnidadeNoLote();
  }
}

function limparConsultaUnidadeLote() {
  const inp = document.getElementById('lot-unit-search-input');
  const resEl = document.getElementById('lot-unit-search-result');
  const clrBtn = document.getElementById('btn-lot-unit-clear');
  if (inp) inp.value = '';
  if (resEl) {
    resEl.innerHTML = '';
    resEl.style.display = 'none';
  }
  if (clrBtn) clrBtn.style.display = 'none';
  document.querySelectorAll('#lot-groups-container .group-card-highlight').forEach(el => {
    el.classList.remove('group-card-highlight');
  });
}

function destacarGrupoNoLote(groupId) {
  if (!groupId) return;
  document.querySelectorAll('#lot-groups-container .group-card-highlight').forEach(el => {
    el.classList.remove('group-card-highlight');
  });
  const card = document.querySelector(`#lot-groups-container [data-group-id="${CSS.escape(groupId)}"]`);
  if (card) {
    card.classList.add('group-card-highlight');
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => card.classList.remove('group-card-highlight'), 5000);
  }
}

function formatLookupTimestamp(val) {
  if (!val) return '—';
  const s = String(val).trim();
  if (/^\d{2}\/\d{2}\/\d{4}/.test(s)) return s;
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  return d.toLocaleString('pt-BR');
}

async function consultarUnidadeNoLote() {
  const lot = getCurrentLot();
  if (!lot) return;

  const inp = document.getElementById('lot-unit-search-input');
  const resEl = document.getElementById('lot-unit-search-result');
  const clrBtn = document.getElementById('btn-lot-unit-clear');
  const btn = document.getElementById('btn-lot-unit-search');
  if (!inp || !resEl) return;

  const q = inp.value.trim();
  if (!q) {
    showToast('Digite ou bipe o Serial, GPON, MAC ou Caixa para consultar.', 'warning');
    inp.focus();
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Buscando...';
  }
  resEl.style.display = 'block';
  resEl.innerHTML = `<div style="padding:12px;font-size:12.5px;color:var(--exp-text-muted);">🔎 Consultando <strong>${escapeHtml(q)}</strong> nos pallets do Lote #${lot.number} e no histórico completo do sistema...</div>`;
  if (clrBtn) clrBtn.style.display = 'inline-flex';

  try {
    const resp = await fetch(`/api/expedicao-tim/lote/${encodeURIComponent(lot.id)}/consultar-unidade?q=${encodeURIComponent(q)}`, {
      cache: 'no-store'
    });
    const data = await resp.json();

    if (!resp.ok || !data.success) {
      playBeep('error');
      resEl.innerHTML = `<div class="lot-lookup-banner is-error"><div><strong style="color:#fca5a5;">❌ ${escapeHtml(data.error || 'Falha ao consultar unidade.')}</strong></div></div>`;
      return;
    }

    const stMap = { aberto: 'Em Aberto', finalizado: 'Finalizado', expedido: 'Expedido' };
    let bannerClass = 'is-error';
    let bannerTitle = '';
    let bannerSub = '';
    let bannerAction = '';

    if (data.verdict === 'IN_CURRENT_LOT' && data.currentLotMatch) {
      const m = data.currentLotMatch;
      playBeep('success');
      bannerClass = 'is-ok';
      const localTxt = m.type === 'pending'
        ? 'Área de Agrupamento (Pendente)'
        : `Grupo #${m.groupNumber} (Pallet Físico)`;
      bannerTitle = `✅ UNIDADE LOCALIZADA NESTE LOTE (#${lot.number})`;
      bannerSub = `Está no <strong>${localTxt}</strong> · Pallet <span class="badge badge-blue font-mono">${escapeHtml(m.palletId)}</span>${m.boxId ? ` · Caixa <strong>${escapeHtml(m.boxId)}</strong>` : ''} · Modelo <strong>${escapeHtml(m.model)}</strong>${m.nomeArquivo ? ` · Planilha: <em>${escapeHtml(m.nomeArquivo)}</em>` : ''}`;
      if (m.groupId) {
        bannerAction = `<button class="btn btn-primary btn-sm" style="background:#10b981;border-color:#10b981;" onclick="destacarGrupoNoLote('${escapeHtml(m.groupId)}')">📍 Ver Grupo #${m.groupNumber}</button>`;
        setTimeout(() => destacarGrupoNoLote(m.groupId), 120);
      }
    } else if (data.verdict === 'IN_OTHER_LOT' && Array.isArray(data.otherLotMatches) && data.otherLotMatches.length > 0) {
      const m = data.otherLotMatches[0];
      playBeep('error');
      bannerClass = 'is-warn';
      const stTxt = stMap[m.lotStatus] || m.lotStatus;
      const localTxt = m.type === 'pending' ? 'Área de Agrupamento' : `Grupo #${m.groupNumber}`;
      bannerTitle = `⚠️ NÃO ESTÁ NESTE LOTE — ENCONTRADA NO LOTE #${m.lotNumber} (${stTxt})`;
      bannerSub = `${localTxt} · Pallet <span class="badge badge-blue font-mono">${escapeHtml(m.palletId)}</span>${m.boxId ? ` · Caixa <strong>${escapeHtml(m.boxId)}</strong>` : ''} · Destino: <strong>${escapeHtml(m.lotDest || '—')}</strong>`;
      bannerAction = `<button class="btn btn-primary btn-sm" onclick="openLotDetail('${escapeHtml(m.lotId)}')">📂 Abrir Lote #${m.lotNumber}</button>`;
    } else if (data.verdict === 'IN_REPORT_ONLY' && data.latestReportMatch) {
      const m = data.latestReportMatch;
      playBeep('error');
      bannerClass = 'is-info';
      bannerTitle = `📦 NÃO ESTÁ NESTE LOTE — CONSTA NA PLANILHA (SEM LOTE)`;
      bannerSub = `Encontrada na planilha <strong>${escapeHtml(m.nomeArquivo)}</strong> · Pallet <span class="badge badge-blue font-mono">${escapeHtml(m.palletId)}</span>${m.boxId ? ` · Caixa <strong>${escapeHtml(m.boxId)}</strong>` : ''} · Este pallet ainda não foi bipado em nenhum lote.`;
    } else if (data.verdict === 'NOT_IN_LOT') {
      playBeep('error');
      bannerClass = 'is-error';
      bannerTitle = `❌ UNIDADE NÃO ESTÁ EM NENHUM PALLET DESTE LOTE (#${lot.number})`;
      bannerSub = `A unidade existe no sistema (veja o histórico completo abaixo), mas não consta em nenhuma planilha/pallet deste lote.`;
    } else {
      playBeep('error');
      bannerClass = 'is-error';
      bannerTitle = `❌ UNIDADE NÃO ENCONTRADA NO LOTE NEM NO SISTEMA`;
      bannerSub = `Nenhum registro localizado para <strong>${escapeHtml(q)}</strong> em recebimentos, pré-alertas, pintura ou planilhas da Expedição TIM.`;
    }

    const u = data.unitInfo || {};
    const showMeta = data.verdict !== 'NOT_FOUND';
    const metaHtml = showMeta ? `
      <div class="lot-lookup-meta-grid">
        <div class="lot-lookup-meta-item">
          <span class="lot-lookup-meta-label">Serial</span>
          <span class="lot-lookup-meta-val font-mono">${escapeHtml(u.serial || '—')}</span>
        </div>
        <div class="lot-lookup-meta-item">
          <span class="lot-lookup-meta-label">GPON ID</span>
          <span class="lot-lookup-meta-val font-mono">${escapeHtml(u.gpon || '—')}</span>
        </div>
        <div class="lot-lookup-meta-item">
          <span class="lot-lookup-meta-label">MAC</span>
          <span class="lot-lookup-meta-val font-mono">${escapeHtml(u.mac || '—')}</span>
        </div>
        <div class="lot-lookup-meta-item">
          <span class="lot-lookup-meta-label">Modelo</span>
          <span class="lot-lookup-meta-val">${escapeHtml(u.modelo || '—')}</span>
        </div>
        <div class="lot-lookup-meta-item">
          <span class="lot-lookup-meta-label">Status Atual</span>
          <span class="lot-lookup-meta-val" style="color:#6ee7b7;">${escapeHtml(u.statusAtual || '—')}</span>
        </div>
      </div>
    ` : '';

    const tl = Array.isArray(data.timeline) ? data.timeline : [];
    const timelineHtml = tl.length > 0 ? `
      <div class="lot-lookup-timeline">
        <div style="font-size:12px;font-weight:800;color:var(--exp-text-secondary);margin-bottom:8px;">
          📜 Histórico Completo da Unidade (${tl.length} evento${tl.length === 1 ? '' : 's'})
        </div>
        <div class="lot-lookup-timeline-list">
          ${tl.map(ev => `
            <div class="lot-lookup-timeline-item ${ev.destaque ? 'is-highlight' : ''}" style="border-left-color:${escapeHtml(ev.cor || '#60a5fa')};">
              <div style="font-size:16px;line-height:1.2;">${ev.icone || '•'}</div>
              <div style="flex:1;min-width:0;">
                <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center;">
                  <strong style="font-size:12.5px;color:var(--exp-text-primary);">${escapeHtml(ev.titulo)}</strong>
                  <span style="font-size:11px;color:var(--exp-text-muted);">${escapeHtml(formatLookupTimestamp(ev.data))}${ev.usuario ? ` · 👤 ${escapeHtml(ev.usuario)}` : ''}</span>
                </div>
                <div style="font-size:11.5px;color:var(--exp-text-secondary);margin-top:3px;">${escapeHtml(ev.descricao)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    ` : '';

    resEl.innerHTML = `
      <div class="lot-lookup-banner ${bannerClass}">
        <div style="flex:1;min-width:240px;">
          <div style="font-size:13.5px;font-weight:800;color:var(--exp-text-primary);">${bannerTitle}</div>
          <div style="font-size:12px;color:var(--exp-text-secondary);margin-top:4px;line-height:1.5;">${bannerSub}</div>
        </div>
        ${bannerAction ? `<div style="display:flex;gap:8px;align-items:center;">${bannerAction}</div>` : ''}
      </div>
      ${metaHtml}
      ${timelineHtml}
    `;

    inp.select();
  } catch (err) {
    console.error('Erro ao consultar unidade no lote:', err);
    playBeep('error');
    resEl.innerHTML = `<div class="lot-lookup-banner is-error"><div><strong style="color:#fca5a5;">❌ Erro de conexão ao consultar o servidor.</strong></div></div>`;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🔍 Consultar';
    }
  }
}

function renderPendingGroup() {
  const wrap = document.getElementById('pending-group-wrap');
  const list = document.getElementById('pending-group-list');
  const counter = document.getElementById('pending-group-counter');
  const lot = getCurrentLot();
  const sel = (lot && Array.isArray(lot.pendingPallets)) ? lot.pendingPallets : (STATE.selectedForGroup || []);
  STATE.selectedForGroup = [...sel];

  if (!wrap || !list) return;

  if (!sel.length) { wrap.style.display = 'none'; return; }
  wrap.style.display = 'block';

  const sum = getGroupSummary(sel);
  if (counter) {
    const is30 = sum.totalBoxes === 30;
    const over30 = sum.totalBoxes > 30;
    const color = over30 ? '#ef4444' : (is30 ? '#10b981' : '#fcd34d');
    counter.innerHTML = `Total selecionado: <strong style="color:${color};font-size:13px;">${sum.totalBoxes} / 30 caixas</strong> (${sum.totalUnits} peças)${is30 ? ' · 🎯 Pallet completo!' : ''}${over30 ? ' · ⚠️ Excede 30 caixas!' : ''}`;
  }

  list.innerHTML = sel.map(id => {
    const p = getPalletSummary(id);
    return `
      <div class="pallet-scan-item selected" onclick="toggleGroupSelection('${id}')">
        <span class="check-icon">✅</span>
        <div style="flex:1">
          <div class="pallet-id">${id}</div>
          <div class="pallet-meta">${p ? `Modelo: ${p.model} · <strong style="color:#6ee7b7">${p.totalUnits} peças</strong> · <strong style="color:#fcd34d">${p.totalBoxes} caixas</strong> · Destino: ${p.dest}` : '<span style="color:#fca5a5">⚠ Pallet não encontrado no relatório</span>'}</div>
        </div>
        <span style="font-size:11px;color:var(--exp-text-muted)">Clique para remover</span>
      </div>`;
  }).join('');
}

// ============================================================
// RENDER LISTA DE LOTES
// ============================================================
function renderLotsList() {
  const container = document.getElementById('lots-list');
  if (!container) return;
  if (!STATE.lots.length) {
    container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🚚</div><h3>Nenhum lote criado</h3><p>Clique em "Novo Lote" para começar.</p></div>`;
    return;
  }

  container.innerHTML = STATE.lots.map(lot => {
    const allPalletIds = lot.groups.flatMap(g => g.palletIds);
    const pendingCount = Array.isArray(lot.pendingPallets) ? lot.pendingPallets.length : 0;
    const lotSummary = getLotConsolidatedSummary(lot);

    let badgeClass = 'badge-yellow';
    let badgeText = '🟡 Em Aberto';
    let quickAction = '';

    if (lot.status === 'finalizado') {
      badgeClass = 'badge-finalizado';
      badgeText = '🔒 Finalizado';
      quickAction = `<button class="btn btn-primary btn-sm" style="font-size:11px;padding:4px 8px;background:#10b981;border-color:#10b981;" onclick="event.stopPropagation();openExpedirModal('${lot.id}')">🚀 Expedir</button>`;
    } else if (lot.status === 'expedido') {
      badgeClass = 'badge-expedido';
      badgeText = '🚀 Expedido';
      quickAction = `<button class="btn btn-primary btn-sm" style="font-size:11px;padding:4px 8px;" onclick="event.stopPropagation();openRomaneioModal('${lot.id}')">📄 Romaneio</button>`;
    }

    return `
      <div class="lot-card mb-4" onclick="openLotDetail('${lot.id}')">
        <div>
          <div class="lot-num">Lote #${lot.number} — ${lot.dest}</div>
          <div class="lot-date">
            📅 ${lot.createdAt}${lot.expeditionData && lot.expeditionData.dataHora ? ' · Expedido em ' + lot.expeditionData.dataHora : ''}
            ${lot.importacaoArquivo ? ` · <span style="color:#60a5fa;font-weight:600;">📄 ${escapeHtml(lot.importacaoArquivo)}</span>` : ''}
          </div>
          <div class="lot-stats">
            ${lot.groups.length} grupo(s) / pallet(s) físico(s) · ${allPalletIds.length} pallet ID(s) · <strong style="color:#6ee7b7">${lotSummary.totalUnits} peças</strong> · <strong style="color:#fcd34d">${lotSummary.totalBoxes} caixas</strong>
            ${pendingCount > 0 ? ` · <span style="color:#f59e0b;font-weight:700;">⏳ ${pendingCount} pendente(s) p/ agrupar</span>` : ''}
            ${lotSummary.model ? '· ' + lotSummary.model : ''}
          </div>
        </div>
        <div class="flex flex-col items-center gap-2">
          <span class="badge ${badgeClass}">${badgeText}</span>
          ${quickAction}
        </div>
      </div>`;
  }).join('');
}

// ============================================================
// DASHBOARD
// ============================================================
function renderDashboard() {
  try {
    if (!STATE.palletIndex) buildPalletIndex();
    const lots = Array.isArray(STATE.lots) ? STATE.lots : [];
    const totalLots = lots.length;
    const openLots = lots.filter(l => l && l.status === 'aberto').length;
    const finLots = lots.filter(l => l && l.status === 'finalizado').length;
    const expLots = lots.filter(l => l && l.status === 'expedido').length;

    let expUnitsTotal = 0;
    lots.filter(l => l && l.status === 'expedido').forEach(el => {
      const elSum = getLotConsolidatedSummary(el);
      expUnitsTotal += (elSum.totalUnits || 0);
    });

    const statsGrid = document.getElementById('stats-grid');
    if (statsGrid) {
      statsGrid.innerHTML = `
        <div class="stat-card blue"><div class="stat-card-icon">🚚</div><div class="stat-card-value">${totalLots}</div><div class="stat-card-label">Lotes Criados</div></div>
        <div class="stat-card yellow"><div class="stat-card-icon">🟡</div><div class="stat-card-value">${openLots}</div><div class="stat-card-label">Lotes em Aberto</div></div>
        <div class="stat-card blue"><div class="stat-card-icon">🔒</div><div class="stat-card-value">${finLots}</div><div class="stat-card-label">Lotes Finalizados</div></div>
        <div class="stat-card green"><div class="stat-card-icon">🚀</div><div class="stat-card-value">${expLots}</div><div class="stat-card-label">Lotes Expedidos (${expUnitsTotal} peças)</div></div>`;
    }

    const dashLots = document.getElementById('dash-lots');
    if (dashLots) {
      const recent = lots.slice(0, 5);
      if (!recent.length) {
        dashLots.innerHTML = `<div class="empty-state" style="padding:30px"><div class="empty-state-icon">🚚</div><h3>Nenhum lote</h3><p>Crie o primeiro lote de expedição.</p></div>`;
      } else {
        dashLots.innerHTML = `<div style="padding:12px;display:flex;flex-direction:column;gap:8px;">${recent.map(lot => {
          const ids = (lot && Array.isArray(lot.groups) ? lot.groups : []).flatMap(g => (g && Array.isArray(g.palletIds) ? g.palletIds : []));
          const sum = getLotConsolidatedSummary(lot);
          let badgeClass = 'badge-yellow';
          let badgeText = '🟡';
          if (lot.status === 'finalizado') {
            badgeClass = 'badge-finalizado';
            badgeText = '🔒';
          } else if (lot.status === 'expedido') {
            badgeClass = 'badge-expedido';
            badgeText = '🚀';
          }
          return `<div class="lot-card" onclick="openLotDetail('${lot.id}')">
            <div>
              <div class="lot-num">Lote #${lot.number || 1} — ${lot.dest || 'Sem destino'}</div>
              <div class="lot-date">${lot.createdAt || ''}${lot.expeditionData && lot.expeditionData.dataHora ? ' · ' + lot.expeditionData.dataHora : ''}</div>
              <div class="lot-stats">${(lot.groups||[]).length} grupo(s) · ${ids.length} pallet(s) · ${sum.totalUnits} peças · ${sum.totalBoxes} caixas</div>
            </div>
            <span class="badge ${badgeClass}">${badgeText}</span>
          </div>`;
        }).join('')}</div>`;
      }
    }

    const repSum = document.getElementById('dash-report-summary');
    if (repSum) {
      if (!STATE.reportData || !STATE.reportData.length) {
        repSum.innerHTML = `
          <div class="empty-state" style="padding:20px"><div class="empty-state-icon">📋</div><h3>Nenhum dado ativo</h3><p>Importe o relatório de embalagem ou reative do histórico.</p></div>
          <div style="margin-top:10px;text-align:center;"><a href="javascript:void(0)" onclick="showPage('import-history')" style="color:#60a5fa;font-size:12px;font-weight:600;text-decoration:underline;">📜 Histórico de Importações (${(STATE.importHistory||[]).length}) →</a></div>`;
      } else {
        const pallets = Object.values(STATE.palletIndex || {});
        const totalBoxesInReport = pallets.reduce((acc, p) => acc + (p && p.boxes ? p.boxes.size : 0), 0);
        const models = [...new Set(pallets.flatMap(p => (p && p.models ? [...p.models] : [])))];
        const activeFileStr = STATE.currentImportFilename ? `<div style="font-size:12px;color:#93c5fd;margin-bottom:8px;">📄 Planilha Ativa: <strong>${escapeHtml(STATE.currentImportFilename)}</strong></div>` : '';

        repSum.innerHTML = `
          ${activeFileStr}
          <div class="summary-grid" style="grid-template-columns:1fr 1fr;margin-bottom:14px;">
            <div class="summary-card accent-blue"><div class="s-val">${pallets.length}</div><div class="s-label">Pallets Únicos</div></div>
            <div class="summary-card accent-green"><div class="s-val">${STATE.reportData.length}</div><div class="s-label">Peças (Seriais)</div></div>
            <div class="summary-card accent-yellow"><div class="s-val">${totalBoxesInReport}</div><div class="s-label">Caixas Únicas</div></div>
            <div class="summary-card accent-purple"><div class="s-val">${models.length}</div><div class="s-label">Modelos</div></div>
          </div>
          <div class="text-sm text-muted">Modelos: ${models.slice(0,5).join(', ')}${models.length>5?'...':''}</div>
          <div style="margin-top:10px;"><a href="javascript:void(0)" onclick="showPage('import-history')" style="color:#60a5fa;font-size:12px;font-weight:600;text-decoration:underline;">📜 Ver Histórico Completo (${(STATE.importHistory||[]).length} importações) →</a></div>`;
      }
    }
  } catch(err) {
    console.error('Erro na renderização do Dashboard:', err);
  }
}

// ============================================================
// AUXILIARES & ESCAPE HTML
// ============================================================
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================================
// HISTÓRICO PERMANENTE DE IMPORTAÇÕES & LOTES
// ============================================================

let CURRENT_DETAIL_IMPORT_ID = null;

async function loadImportHistory(showFeedback = false) {
  try {
    const res = await fetch('/api/expedicao-tim/importacoes');
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && Array.isArray(data.importacoes)) {
        STATE.importHistory = data.importacoes;
        renderImportHistory();
        if (showFeedback) showToast('Histórico de importações atualizado com sucesso!', 'success');
        return;
      }
    }
  } catch (err) {
    console.warn('Erro ao carregar histórico de importações do servidor:', err);
  }
  if (showFeedback) showToast('Exibindo histórico salvo localmente.', 'info');
  renderImportHistory();
}

function renderImportHistory() {
  const wrap = document.getElementById('import-history-table-wrap');
  const metricsWrap = document.getElementById('import-history-metrics');
  if (!wrap) return;

  const search = (document.getElementById('import-history-search')?.value || '').toLowerCase().trim();
  const historyList = Array.isArray(STATE.importHistory) ? STATE.importHistory : [];

  // 1. Render Metrics Cards
  const totalImports = historyList.length;
  const totalPieces = historyList.reduce((acc, h) => acc + (h.total_linhas || h.totalLinhas || 0), 0);
  const totalPallets = historyList.reduce((acc, h) => acc + (h.total_pallets || h.totalPallets || 0), 0);
  
  // Total unique lots linked across all imports
  const allLinkedLots = new Set();
  historyList.forEach(h => {
    (h.lotes || []).forEach(l => { if (l && l.id) allLinkedLots.add(l.id); });
  });
  (STATE.lots || []).forEach(l => {
    if (l && l.importacaoId) allLinkedLots.add(l.id);
  });

  if (metricsWrap) {
    metricsWrap.innerHTML = `
      <div class="summary-card accent-blue">
        <div class="s-val">${totalImports}</div>
        <div class="s-label">Importações Realizadas</div>
      </div>
      <div class="summary-card accent-green">
        <div class="s-val">${totalPieces.toLocaleString('pt-BR')}</div>
        <div class="s-label">Total de Peças Importadas</div>
      </div>
      <div class="summary-card accent-yellow">
        <div class="s-val">${totalPallets.toLocaleString('pt-BR')}</div>
        <div class="s-label">Total de Pallets Consolidados</div>
      </div>
      <div class="summary-card accent-purple">
        <div class="s-val">${allLinkedLots.size}</div>
        <div class="s-label">Lotes Gerados Vinculados</div>
      </div>
    `;
  }

  // 2. Filter list
  const filtered = search
    ? historyList.filter(h => {
        const file = (h.nome_arquivo || h.nomeArquivo || '').toLowerCase();
        const user = (h.usuario || '').toLowerCase();
        const id = (h.id || '').toLowerCase();
        const lotMatch = (h.lotes || []).some(l => String(l.number).includes(search) || (l.dest || '').toLowerCase().includes(search));
        return file.includes(search) || user.includes(search) || id.includes(search) || lotMatch;
      })
    : historyList;

  if (!filtered.length) {
    wrap.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">📜</div>
        <h3>${search ? 'Nenhuma importação encontrada para a busca' : 'Nenhuma importação registrada ainda'}</h3>
        <p>${search ? 'Tente buscar por outro termo ou limpe a caixa de pesquisa.' : 'Importe sua primeira planilha de embalagem para iniciar o histórico permanente.'}</p>
        ${!search ? '<button class="btn btn-primary mt-3" onclick="showPage(\'import\')">📥 Importar Primeira Planilha</button>' : ''}
      </div>`;
    return;
  }

  // 3. Render Table
  wrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>📅 Data / Hora</th>
          <th>📄 Arquivo Importado</th>
          <th>🔢 Qtd. Peças</th>
          <th>📦 Pallets</th>
          <th>👤 Usuário</th>
          <th>🚚 Lotes Vinculados</th>
          <th style="text-align:right;">Ações</th>
        </tr>
      </thead>
      <tbody>
        ${filtered.map(imp => {
          const impId = imp.id;
          const fileName = imp.nome_arquivo || imp.nomeArquivo || 'relatorio.xlsx';
          const lines = imp.total_linhas || imp.totalLinhas || 0;
          const pallets = imp.total_pallets || imp.totalPallets || 0;
          const user = imp.usuario || 'ADMIN';
          const dtStr = imp.created_at || imp.createdAt
            ? new Date(imp.created_at || imp.createdAt).toLocaleString('pt-BR')
            : '—';

          const isActive = STATE.currentImportId && STATE.currentImportId === impId;

          // Merge lots from imp.lotes and STATE.lots that reference this impId
          const linkedLotMap = new Map();
          (imp.lotes || []).forEach(l => { if (l && l.id) linkedLotMap.set(l.id, l); });
          (STATE.lots || []).forEach(l => {
            if (l && (l.importacaoId === impId || (l.importacaoArquivo && l.importacaoArquivo === fileName))) {
              linkedLotMap.set(l.id, {
                id: l.id,
                number: l.number,
                dest: l.dest,
                status: l.status,
                createdAt: l.createdAt
              });
            }
          });
          const lotsArray = Array.from(linkedLotMap.values());

          let lotBadges = '';
          if (lotsArray.length > 0) {
            lotBadges = lotsArray.map(l => {
              let bClass = 'badge-yellow';
              if (l.status === 'finalizado') bClass = 'badge-finalizado';
              else if (l.status === 'expedido') bClass = 'badge-expedido';
              return `<span class="badge ${bClass} font-mono" style="cursor:pointer;margin:2px;" onclick="openLotDetail('${l.id}')" title="Clique para abrir Lote #${l.number} (${l.dest || ''})">Lote #${l.number}</span>`;
            }).join(' ');
          } else {
            lotBadges = `<span style="font-size:11px;color:var(--exp-text-muted);">Nenhum lote criado</span>`;
          }

          return `
            <tr ${isActive ? 'style="background:rgba(59,130,246,0.08);border-left:3px solid #3b82f6;"' : ''}>
              <td style="white-space:nowrap;font-size:12px;">
                <div style="font-weight:600;">${dtStr}</div>
                <div style="font-size:10px;color:var(--exp-text-muted);">${impId}</div>
              </td>
              <td>
                <div style="display:flex;align-items:center;gap:6px;">
                  <strong style="color:var(--exp-text-primary);font-size:13px;">${escapeHtml(fileName)}</strong>
                  ${isActive ? '<span class="badge badge-green" style="font-size:10px;">⭐ Ativa no Momento</span>' : ''}
                </div>
              </td>
              <td><strong style="color:#6ee7b7;">${lines.toLocaleString('pt-BR')}</strong></td>
              <td><strong style="color:#fcd34d;">${pallets.toLocaleString('pt-BR')}</strong></td>
              <td><span class="badge badge-blue" style="font-size:11px;">${escapeHtml(user)}</span></td>
              <td><div style="display:flex;flex-wrap:wrap;align-items:center;">${lotBadges}</div></td>
              <td style="text-align:right;white-space:nowrap;">
                <div class="flex gap-1 justify-end">
                  <button class="btn btn-ghost btn-sm" onclick="abrirDetalheImportacao('${impId}')" title="Ver detalhes completos e pallets desta importação">👁️ Ver Detalhes</button>
                  ${!isActive ? `<button class="btn btn-primary btn-sm" onclick="reativarImportacao('${impId}')" style="background:#3b82f6;border-color:#3b82f6;" title="Carregar esta planilha de volta como o relatório ativo atual">📥 Reativar</button>` : ''}
                  <button class="btn btn-ghost btn-sm" onclick="exportarImportacaoHistorica('${impId}')" title="Baixar planilha original em Excel">⬇️ Excel</button>
                </div>
              </td>
            </tr>`;
        }).join('')}
      </tbody>
    </table>`;
}

async function abrirDetalheImportacao(impId) {
  CURRENT_DETAIL_IMPORT_ID = impId;
  const modal = document.getElementById('modal-import-detail');
  if (!modal) return;

  // Carregar dados completos do servidor ou da memória
  let imp = (STATE.importHistory || []).find(h => h.id === impId);
  try {
    const res = await fetch(`/api/expedicao-tim/importacoes/${impId}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.importacao) {
        imp = data.importacao;
      }
    }
  } catch (err) {
    console.warn('Erro ao buscar detalhes da importação:', err);
  }

  if (!imp) {
    showToast('Importação não encontrada.', 'error');
    return;
  }

  const fileName = imp.nome_arquivo || imp.nomeArquivo || 'relatorio.xlsx';
  const totalLinhas = imp.total_linhas || imp.totalLinhas || 0;
  const totalPallets = imp.total_pallets || imp.totalPallets || 0;
  const dtStr = imp.created_at || imp.createdAt ? new Date(imp.created_at || imp.createdAt).toLocaleString('pt-BR') : '';

  const titleEl = document.getElementById('modal-import-title');
  const subEl = document.getElementById('modal-import-subtitle');
  if (titleEl) titleEl.textContent = `📜 Importação: ${fileName}`;
  if (subEl) subEl.textContent = `ID: ${imp.id} · Importado em ${dtStr} por ${imp.usuario || 'ADMIN'}`;

  // Métricas
  const metEl = document.getElementById('modal-import-metrics');
  if (metEl) {
    metEl.innerHTML = `
      <div class="summary-card accent-blue"><div class="s-val">${totalPallets}</div><div class="s-label">Pallets Consolidados</div></div>
      <div class="summary-card accent-green"><div class="s-val">${totalLinhas}</div><div class="s-label">Peças (Seriais)</div></div>
      <div class="summary-card accent-purple"><div class="s-val">${(imp.lotes || []).length}</div><div class="s-label">Lotes Criados</div></div>
    `;
  }

  // Lotes list
  const lotsListEl = document.getElementById('modal-import-lots-list');
  if (lotsListEl) {
    const lots = imp.lotes || [];
    if (!lots.length) {
      lotsListEl.innerHTML = `
        <span style="font-size:12px;color:var(--exp-text-muted);margin-right:12px;">Nenhum lote foi criado a partir desta importação ainda.</span>
        <button class="btn btn-primary btn-sm" onclick="criarLoteDestaImportacao('${imp.id}')">➕ Criar Lote a partir desta Planilha</button>
      `;
    } else {
      lotsListEl.innerHTML = lots.map(l => {
        let bClass = 'badge-yellow';
        if (l.status === 'finalizado') bClass = 'badge-finalizado';
        else if (l.status === 'expedido') bClass = 'badge-expedido';
        return `
          <div style="background:rgba(255,255,255,0.05);border:1px solid var(--exp-border);border-radius:6px;padding:6px 12px;display:flex;align-items:center;gap:8px;">
            <span class="badge ${bClass} font-mono">Lote #${l.number}</span>
            <span style="font-size:12px;font-weight:600;">${escapeHtml(l.dest || 'Sem destino')}</span>
            <span style="font-size:11px;color:var(--exp-text-muted);">(${l.createdAt || ''})</span>
            <button class="btn btn-ghost btn-sm" style="padding:2px 6px;font-size:11px;" onclick="closeModal('modal-import-detail');openLotDetail('${l.id}')">Abrir</button>
          </div>
        `;
      }).join('');
    }
  }

  // Tabela de amostra de pallets
  const tableWrap = document.getElementById('modal-import-table-wrap');
  if (tableWrap) {
    const reportData = imp.report_data || imp.reportData || [];
    if (!reportData.length) {
      tableWrap.innerHTML = `<div class="empty-state" style="padding:16px;">Dados detalhados não sincronizados para visualização inline.</div>`;
    } else {
      // Agrupar por palletId
      const pMap = {};
      reportData.forEach(r => {
        const pid = standardizePalletId(r.palletId);
        if (!pid) return;
        if (!pMap[pid]) pMap[pid] = { palletId: pid, models: new Set(), units: 0, boxes: new Set(), dest: r.dest || '' };
        if (r.model) pMap[pid].models.add(r.model);
        if (r.boxId) pMap[pid].boxes.add(r.boxId);
        pMap[pid].units++;
      });
      const palList = Object.values(pMap).slice(0, 50);

      tableWrap.innerHTML = `
        <table>
          <thead>
            <tr>
              <th>🔖 Pallet ID</th>
              <th>🏷️ Modelo</th>
              <th>🔢 Peças</th>
              <th>📦 Caixas</th>
              <th>📍 Destino</th>
            </tr>
          </thead>
          <tbody>
            ${palList.map(p => `
              <tr>
                <td><span class="badge badge-blue font-mono">${p.palletId}</span></td>
                <td>${[...p.models].join(', ') || '—'}</td>
                <td><strong style="color:#6ee7b7">${p.units}</strong></td>
                <td><strong style="color:#fcd34d">${p.boxes.size}</strong></td>
                <td>${p.dest || '—'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        ${Object.keys(pMap).length > 50 ? `<div style="font-size:11px;color:var(--exp-text-muted);padding:8px 12px;text-align:center;">Mostrando os primeiros 50 de ${Object.keys(pMap).length} pallets.</div>` : ''}
      `;
    }
  }

  openModal('modal-import-detail');
}

async function reativarImportacao(impId) {
  if (!confirm('Deseja definir esta planilha histórica como a planilha ativa para novas bipagens e consultas?')) return;

  try {
    const res = await fetch(`/api/expedicao-tim/importacoes/${impId}/reativar`, { method: 'POST' });
    const data = await res.json();
    if (data && data.success) {
      STATE.reportData = data.reportData || [];
      STATE.rawData = data.rawData || [];
      STATE.rawHeaders = data.rawHeaders || [];
      STATE.columnMap = data.columnMap || {};
      STATE.currentImportId = data.importId || impId;
      STATE.currentImportFilename = data.nomeArquivo || '';

      buildPalletIndex();
      saveState();
      renderDashboard();
      renderReportTable();
      renderImportHistory();
      showToast(`Planilha "${STATE.currentImportFilename}" agora está ativa!`, 'success');
      showPage('report');
      return;
    }
  } catch (err) {
    console.warn('Erro ao reativar no backend, tentando carregar localmente:', err);
  }

  // Fallback local
  const localImp = (STATE.importHistory || []).find(h => h.id === impId);
  if (localImp && localImp.report_data) {
    STATE.reportData = localImp.report_data || [];
    STATE.rawData = localImp.raw_data || localImp.rawData || [];
    STATE.rawHeaders = localImp.raw_headers || localImp.rawHeaders || [];
    STATE.columnMap = localImp.column_map || localImp.columnMap || {};
    STATE.currentImportId = localImp.id;
    STATE.currentImportFilename = localImp.nome_arquivo || localImp.nomeArquivo || '';
    buildPalletIndex();
    saveState();
    renderDashboard();
    renderReportTable();
    renderImportHistory();
    showToast(`Planilha "${STATE.currentImportFilename}" reativada localmente!`, 'success');
    showPage('report');
  } else {
    showToast('Não foi possível carregar os dados desta importação.', 'error');
  }
}

function ativarImportacaoModal() {
  if (CURRENT_DETAIL_IMPORT_ID) {
    closeModal('modal-import-detail');
    reativarImportacao(CURRENT_DETAIL_IMPORT_ID);
  }
}

async function exportarImportacaoHistorica(impId) {
  let imp = (STATE.importHistory || []).find(h => h.id === impId);
  if (!imp || !imp.report_data || imp.report_data.length === 0) {
    try {
      const res = await fetch(`/api/expedicao-tim/importacoes/${impId}`);
      if (res.ok) {
        const data = await res.json();
        if (data && data.success && data.importacao) imp = data.importacao;
      }
    } catch(e) {}
  }

  const rows = (imp && (imp.report_data || imp.reportData)) ? (imp.report_data || imp.reportData) : [];
  if (!rows.length) {
    showToast('Nenhum dado encontrado para exportar.', 'warning');
    return;
  }

  const exportData = rows.map(r => ({
    PALLET: r.palletId || '',
    CAIXA: r.boxId || '',
    MODELO: r.model || '',
    SERIAL: r.serial || '',
    DESTINO: r.dest || ''
  }));

  const ws = XLSX.utils.json_to_sheet(exportData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Dados Importados');
  const safeName = (imp.nome_arquivo || imp.nomeArquivo || 'importacao').replace(/\.xlsx$/i, '');
  XLSX.writeFile(wb, `${safeName}_Historico.xlsx`);
  showToast('Planilha Excel baixada com sucesso!', 'success');
}

function exportarImportacaoModal() {
  if (CURRENT_DETAIL_IMPORT_ID) {
    exportarImportacaoHistorica(CURRENT_DETAIL_IMPORT_ID);
  }
}

function criarLoteDestaImportacao(impId) {
  closeModal('modal-import-detail');
  openNewLotModal();
  const sel = document.getElementById('lot-import-select');
  if (sel) sel.value = impId;
}

// ============================================================
// INIT EXPEDIÇÃO TIM
// ============================================================
function initExpedicaoTim() {
  UPLOAD_ZONE = document.getElementById('upload-zone');
  if (UPLOAD_ZONE) {
    UPLOAD_ZONE.addEventListener('dragover', e => { e.preventDefault(); UPLOAD_ZONE.classList.add('drag-over'); });
    UPLOAD_ZONE.addEventListener('dragleave', () => UPLOAD_ZONE.classList.remove('drag-over'));
    UPLOAD_ZONE.addEventListener('drop', e => {
      e.preventDefault(); UPLOAD_ZONE.classList.remove('drag-over');
      const file = e.dataTransfer.files[0];
      if (file) processFile(file);
    });
  }

  // Ao retornar para esta aba/janela, PUXA os dados atualizados do servidor (nunca sobrescreve!)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      refreshLotsFromServer(true);
    }
  });
  window.addEventListener('focus', () => {
    const timSection = document.getElementById('expedicao-tim');
    if (timSection && timSection.classList.contains('active')) {
      refreshLotsFromServer(true);
    }
  });

  loadState();
  initRealtimeSync();
  updateStorageBar();
  updateSaveIndicator();
  renderDashboard();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initExpedicaoTim);
} else {
  initExpedicaoTim();
}
