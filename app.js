const CURRENT_APP_VERSION = 'v1.6.3';

function startVersionPolling() {
    setInterval(async () => {
        try {
            const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/version`);
            if (res.ok) {
                const data = await res.json();
                if (data && data.version && data.version !== CURRENT_APP_VERSION) {
                    const openModals = document.querySelectorAll('.modal-overlay:not(.hidden)');
                    if (openModals.length === 0) {
                        console.log(`Nova versão detectada (${data.version}). Atualizando navegador...`);
                        window.location.reload(true);
                    }
                }
            }
        } catch (err) {
            // Silently ignore network errors
        }
    }, 120000);
}

// Initialize LocalForage Instances
const dbPreAlerta = localforage.createInstance({ name: "PreAlertaApp", storeName: "preAlerta" });
const dbRecebidos = localforage.createInstance({ name: "PreAlertaApp", storeName: "recebidos" });
const dbModelos = localforage.createInstance({ name: "PreAlertaApp", storeName: "modelos" });
const dbUsuarios = localforage.createInstance({ name: "PreAlertaApp", storeName: "usuarios" });

// Default Models
const defaultModels = [
    { name: "BCSKV630", fields: 2, rules: { serial: "BCSK" } },
    { name: "FAST 5655 V2", fields: 3, rules: { serial: "N7", pon: "SMBS" } },
    { name: "FAST 5657", fields: 3, rules: { serial: "N7", pon: "SMBS", mac: "C03C04" } },
    { name: "FAST 5670 V2", fields: 3, rules: { serial: "N7, OC", pon: "SMBS", mac: "E4C0E2, 7C1689" } },
    { name: "FGA2232", fields: 3, rules: { serial: "CP", pon: "TMBB", mac: "A0B53C, D4925E" } },
    { name: "PG2447", fields: 3, rules: { serial: "GPO", pon: "KAON", mac: "1834AF" } },
    { name: "NP5454T", fields: 3, rules: { serial: "T25", pon: "TLCT", mac: "104121" } },
    { name: "ZXHN F680", fields: 3, rules: { serial: "ZTEEQ", pon: "ZTEGC" } },
    { name: "ZXHN F6600P", fields: 3, rules: { serial: "ZTE3, ZTEGD", pon: "ZTE3, ZTEGD" } },
    { name: "BC-UM221E", fields: 2, rules: { serial: "FTTH" } },
    { name: "HG8145X6-10", fields: 3, rules: { serial: "2102315", pon: "HWTC, 48575443" } },
    { name: "NP7287", fields: 3, rules: { serial: "T25", pon: "TLCTA, TLCT" } }
];

// App State
let preAlertaCache = new Map();
let currentPendingUnit = null;
let currentUser = null; // { username, level: 'admin' | 'operator' }
let isProcessingRecebimento = false;
// Backend server (presign + DB) - change if deployed elsewhere
const SERVER_URL = localStorage.getItem('server_url') || (window.location.protocol === 'file:' ? 'http://localhost:4000' : window.location.origin);

async function uploadFileToMinio(file) {
    try {
        const q = `${SERVER_URL.replace(/\/$/, '')}/api/presign?filename=${encodeURIComponent(file.name)}`;
        const res = await fetch(q);
        if (!res.ok) throw new Error('presign failed');
        const json = await res.json();
        const url = json.url;
        const put = await fetch(url, { method: 'PUT', body: file });
        if (!put.ok) throw new Error('upload failed');
        console.log('Uploaded to MinIO:', json.objectName);
        return json;
    } catch (err) {
        console.error('uploadFileToMinio error', err);
        return null;
    }
}

// ============================================================
// AUTH / LOGIN
// ============================================================
const DEFAULT_ADMIN = {
    username: "RODRIGO.BARRETO",
    password: "admin",
    level: "admin",
    criadoEm: new Date().toISOString()
};

function validateUsernameFormat(username) {
    // Must be NOME.SOBRENOME: letters only separated by a single dot
    return /^[A-Z]+\.[A-Z]+$/.test(username.trim().toUpperCase());
}

async function initUsuarios() {
    // No-op since backend auto-creates default admin in Postgres
}

async function doLogin(username, password) {
    const uname = username.trim().toUpperCase();
    try {
        const q = `${SERVER_URL.replace(/\/$/, '')}/api/usuarios/login`;
        const res = await fetch(q, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: uname, password })
        });
        if (res.ok) {
            return await res.json();
        }
    } catch (err) {
        console.error('Login request failed:', err);
    }
    return null;
}

let currentSessionDay = new Date().toLocaleDateString();

function performLogout() {
    currentUser = null;
    sessionStorage.removeItem('preAlertaLoggedUser');
    localStorage.removeItem('preAlertaLoggedUser');
    // Navigate back to first tab
    const navLinks = document.querySelectorAll('.nav-links li');
    const tabs = document.querySelectorAll('.tab-content');
    navLinks.forEach(l => l.classList.remove('active'));
    tabs.forEach(t => t.classList.remove('active'));
    if (navLinks.length > 0) navLinks[0].classList.add('active');
    const recebimentoTab = document.getElementById('recebimento');
    if (recebimentoTab) recebimentoTab.classList.add('active');
    showLoginOverlay();
}

function applyAccessLevel(user) {
    currentUser = user;
    currentSessionDay = new Date().toLocaleDateString();
    document.getElementById('display-user-name').textContent = user.username;
    const navAdmin = document.getElementById('nav-admin');
    const navExpedicaoTim = document.getElementById('nav-expedicao-tim');
    const navPreAlerta = document.querySelector('li[data-tab="pre-alerta"]');
    const navRelatorios = document.querySelector('li[data-tab="relatorios"]');
    const navConsulta = document.querySelector('li[data-tab="consulta"]');
    const btnEditModelo = document.getElementById('btn-edit-modelo');
    const btnNovoModelo = document.getElementById('btn-novo-modelo');
    const cardAdminMarcarExpedida = document.getElementById('card-admin-marcar-expedida');
    
    if (navConsulta) navConsulta.style.display = '';

    if (user.level === 'admin') {
        if (navAdmin) navAdmin.style.display = '';
        if (navExpedicaoTim) navExpedicaoTim.style.display = '';
        if (navPreAlerta) navPreAlerta.style.display = '';
        if (navRelatorios) navRelatorios.style.display = '';
        if (btnEditModelo) btnEditModelo.style.display = '';
        if (btnNovoModelo) btnNovoModelo.style.display = '';
        if (cardAdminMarcarExpedida) cardAdminMarcarExpedida.style.display = '';
    } else {
        if (navAdmin) navAdmin.style.display = 'none';
        if (navExpedicaoTim) navExpedicaoTim.style.display = 'none';
        if (navPreAlerta) navPreAlerta.style.display = 'none';
        if (navRelatorios) navRelatorios.style.display = 'none';
        if (btnEditModelo) btnEditModelo.style.display = 'none';
        if (btnNovoModelo) btnNovoModelo.style.display = 'none';
        if (cardAdminMarcarExpedida) cardAdminMarcarExpedida.style.display = 'none';
    }

    const activeTab = document.querySelector('.tab-content.active');
    if (activeTab && activeTab.id === 'retorno-pintura') {
        loadRetornoPinturaData();
    }
}

function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function showLoginOverlay() {
    const toast = document.getElementById('special-char-toast');
    if (toast) toast.classList.remove('show');
    document.getElementById('login-overlay').classList.remove('hidden');
    document.getElementById('login-username').value = '';
    document.getElementById('login-password').value = '';
    document.getElementById('login-error').classList.add('hidden');
    const capsWarning = document.getElementById('login-caps-warning');
    if (capsWarning) capsWarning.style.display = 'none';
    setTimeout(() => document.getElementById('login-username').focus(), 100);
}

function hideLoginOverlay() {
    document.getElementById('login-overlay').classList.add('hidden');
    const capsWarning = document.getElementById('login-caps-warning');
    if (capsWarning) capsWarning.style.display = 'none';
}

function startMidnightLogoutCheck() {
    setInterval(() => {
        if (currentUser && currentUser.level === 'operator') {
            const today = new Date().toLocaleDateString();
            if (today !== currentSessionDay) {
                currentSessionDay = today;
                console.log("Midnight day change detected. Logging out operator profile...");
                performLogout();
            }
        }
    }, 10000); // Check every 10 seconds
}

// ============================================================
// Initialize App
// ============================================================
document.addEventListener('DOMContentLoaded', async () => {
    await initUsuarios();
    setupNavigation();
    await loadModels();
    await loadPreAlertaCache();
    await updateCounters();
    await loadRecentRecebimentos();
    setupEventListeners();
    setupAuthListeners();
    setupAdminListeners();
    setupReportListeners();
    setupExpedicaoListeners();
    setupExpedicaoGarantiaListeners();
    setupRetornoPinturaListeners();
    setupConsultaListeners();
    setupEditarSeriesModal();
    setupRomaneioLivreListeners();
    setupDataFieldLocks();
    startMidnightLogoutCheck();
    // Clear legacy localStorage session if present
    localStorage.removeItem('preAlertaLoggedUser');
    // Check persisted login session on F5/refresh within current tab/window session
    const savedUserStr = sessionStorage.getItem('preAlertaLoggedUser');
    let restoredSession = false;
    if (savedUserStr) {
        try {
            const savedUser = JSON.parse(savedUserStr);
            if (savedUser && savedUser.username) {
                applyAccessLevel(savedUser);
                hideLoginOverlay();
                restoredSession = true;
            }
        } catch (err) {
            console.warn('Invalid persisted session:', err);
        }
    }
    if (!restoredSession) {
        showLoginOverlay();
    }
    startVersionPolling();
});

// ============================================================
// Navigation Logic
// ============================================================
function setupNavigation() {
    const navLinks = document.querySelectorAll('.nav-links li[data-tab]');
    const tabs = document.querySelectorAll('.tab-content');
    const dropdownPintura = document.getElementById('nav-dropdown-pintura');
    const headerPintura = document.getElementById('nav-expedicao-pintura-header');

    if (headerPintura && dropdownPintura) {
        headerPintura.addEventListener('click', (e) => {
            e.stopPropagation();
            dropdownPintura.classList.toggle('open');
            const hasActiveSub = dropdownPintura.querySelector('.nav-sub-item.active');
            if (dropdownPintura.classList.contains('open') && !hasActiveSub) {
                const firstSub = dropdownPintura.querySelector('.nav-sub-item[data-tab="expedicao-pintura"]');
                if (firstSub) firstSub.click();
            }
        });
    }

    navLinks.forEach(link => {
        link.addEventListener('click', () => {
            const target = link.dataset.tab;
            if (!target) return;

            navLinks.forEach(l => l.classList.remove('active'));
            link.classList.add('active');

            if (dropdownPintura) {
                if (link.closest('#nav-dropdown-pintura')) {
                    dropdownPintura.classList.add('open');
                    dropdownPintura.classList.add('active-parent');
                } else {
                    dropdownPintura.classList.remove('active-parent');
                }
            }

            tabs.forEach(tab => {
                if (tab.id === target) {
                    tab.classList.add('active');
                    if (target === 'admin') {
                        renderUsersList();
                    }
                    if (target === 'relatorios' || target === 'admin') {
                        loadAdminProductionDashboard();
                    }
                    if (target === 'expedicao-pintura') {
                        loadActivePallet();
                    }
                    if (target === 'expedicao-garantia') {
                        loadActivePalletGarantia();
                    }
                    if (target === 'retorno-pintura') {
                        loadRetornoPinturaData();
                    }
                    if (target === 'consulta') {
                        const inputConsulta = document.getElementById('consulta-input-termo');
                        if (inputConsulta) {
                            setTimeout(() => {
                                inputConsulta.focus();
                                inputConsulta.select();
                            }, 50);
                        }
                    }
                    if (target === 'expedicao-tim') {
                        if (typeof renderDashboard === 'function') {
                            renderDashboard();
                        }
                        if (typeof refreshLotsFromServer === 'function') {
                            refreshLotsFromServer(true);
                        }
                    }
                    if (target === 'romaneio-livre') {
                        if (typeof initRomaneioLivreTab === 'function') {
                            initRomaneioLivreTab();
                        }
                    }
                }
                else tab.classList.remove('active');
            });
        });
    });
}

// ============================================================
// Auth Event Listeners
// ============================================================
function setupAuthListeners() {
    let capsLockActive = false;
    const updateCapsDisplay = (active) => {
        capsLockActive = active;
        const capsWarning = document.getElementById('login-caps-warning');
        if (!capsWarning) return;
        if (active) {
            capsWarning.style.display = 'flex';
        } else {
            capsWarning.style.display = 'none';
        }
    };

    const checkCapsLockState = (e) => {
        if (e && e.getModifierState && typeof e.getModifierState === 'function') {
            const state = e.getModifierState('CapsLock');
            updateCapsDisplay(state);
        }
    };

    const checkCapsLockChar = (e) => {
        if (e && e.key && e.key.length === 1) {
            const char = e.key;
            if (char.toLowerCase() !== char.toUpperCase()) {
                const isShift = !!e.shiftKey;
                const isUpper = char === char.toUpperCase();
                const isLower = char === char.toLowerCase();
                const capsOn = (isUpper && !isShift) || (isLower && isShift);
                updateCapsDisplay(capsOn);
            }
        }
    };

    const formLogin = document.getElementById('form-login');
    if (formLogin) {
        ['keyup', 'keydown', 'keypress', 'click', 'focusin', 'mousedown'].forEach(evt => {
            formLogin.addEventListener(evt, checkCapsLockState);
        });
        formLogin.addEventListener('keypress', checkCapsLockChar);
    }
    window.addEventListener('keydown', checkCapsLockState);
    window.addEventListener('keyup', checkCapsLockState);
    window.addEventListener('click', checkCapsLockState);

    formLogin.addEventListener('submit', async (e) => {
        e.preventDefault();
        const username = document.getElementById('login-username').value;
        const password = document.getElementById('login-password').value;
        const user = await doLogin(username, password);
        if (user) {
            applyAccessLevel(user);
            hideLoginOverlay();
            sessionStorage.setItem('preAlertaLoggedUser', JSON.stringify(user));
        } else {
            document.getElementById('login-error').classList.remove('hidden');
        }
    });

    document.getElementById('btn-logout').addEventListener('click', () => {
        performLogout();
    });
}

// ============================================================
// Models Logic
// ============================================================
async function syncModelsToServer(modelsList) {
    try {
        await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/modelos`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ models: modelsList })
        });
    } catch (err) {
        console.warn('Falha ao sincronizar modelos com o servidor:', err);
    }
}

async function loadModels() {
    let savedModels = null;
    try {
        const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/modelos`);
        if (res.ok) {
            const serverModels = await res.json();
            if (Array.isArray(serverModels) && serverModels.length > 0) {
                savedModels = serverModels;
                await dbModelos.setItem('lista', savedModels);
            }
        }
    } catch (err) {
        console.warn('Servidor de modelos offline, utilizando cache local:', err);
    }
    if (!savedModels || !Array.isArray(savedModels) || savedModels.length === 0) {
        savedModels = await dbModelos.getItem('lista');
    }
    if (!savedModels) {
        savedModels = [...defaultModels];
        await dbModelos.setItem('lista', savedModels);
    }

    window.modelFieldsConfig = {};
    window.modelRulesConfig = {};
    const select = document.getElementById('modelo');
    if (select) select.innerHTML = '';
    const reportSelect = document.getElementById('report-modelo');
    if (reportSelect) {
        reportSelect.innerHTML = '<option value="" style="color: black;">Todos</option>';
    }

    savedModels.forEach(model => {
        let name = model;
        let fields = 3;
        let rules = {};

        if (typeof model === 'object') {
            name = model.name;
            fields = model.fields;
            rules = model.rules || {};
        } else {
            if (name === 'BCSKV630' || name === 'BC-UM221E') fields = 2;
            const def = defaultModels.find(m => m.name === name);
            if (def) rules = def.rules;
        }

        window.modelFieldsConfig[name] = fields;
        window.modelRulesConfig[name] = rules;

        if (select) {
            const option = document.createElement('option');
            option.value = name;
            option.textContent = name;
            select.appendChild(option);
        }

        if (reportSelect) {
            const optReport = document.createElement('option');
            optReport.value = name;
            optReport.textContent = name;
            optReport.style.color = 'black';
            reportSelect.appendChild(optReport);
        }
    });
    if (typeof updateFormFields === 'function') updateFormFields();
}

document.getElementById('btn-novo-modelo').addEventListener('click', () => {
    document.getElementById('modal-modelo-title').textContent = 'Adicionar Novo Modelo';
    document.getElementById('input-modelo-original').value = '';
    document.getElementById('input-novo-modelo').value = '';
    document.getElementById('select-modelo-campos').value = "3";
    document.getElementById('rule-serial').value = '';
    document.getElementById('rule-pon').value = '';
    document.getElementById('rule-mac').value = '';
    document.getElementById('group-rule-pon').style.display = 'block';
    document.getElementById('modal-novo-modelo').classList.remove('hidden');
    document.getElementById('input-novo-modelo').focus();
});

document.getElementById('select-modelo-campos').addEventListener('change', (e) => {
    document.getElementById('group-rule-pon').style.display = e.target.value === "2" ? 'none' : 'block';
});

document.getElementById('btn-edit-modelo').addEventListener('click', () => {
    const selected = document.getElementById('modelo').value;
    if (!selected) return;

    document.getElementById('modal-modelo-title').textContent = 'Editar Regras do Modelo';
    document.getElementById('input-modelo-original').value = selected;
    document.getElementById('input-novo-modelo').value = selected;

    const fields = window.modelFieldsConfig[selected] || 3;
    document.getElementById('select-modelo-campos').value = fields.toString();
    document.getElementById('group-rule-pon').style.display = fields === 2 ? 'none' : 'block';

    const rules = window.modelRulesConfig[selected] || {};
    document.getElementById('rule-serial').value = rules.serial || '';
    document.getElementById('rule-pon').value = rules.pon || '';
    document.getElementById('rule-mac').value = rules.mac || '';

    document.getElementById('modal-novo-modelo').classList.remove('hidden');
    document.getElementById('input-novo-modelo').focus();
});

document.getElementById('btn-cancel-modelo').addEventListener('click', () => {
    document.getElementById('modal-novo-modelo').classList.add('hidden');
});

document.getElementById('btn-save-modelo').addEventListener('click', async () => {
    const originalModel = document.getElementById('input-modelo-original').value;
    const newModel = document.getElementById('input-novo-modelo').value.trim().toUpperCase();
    const camposSelect = document.getElementById('select-modelo-campos');
    const campos = camposSelect ? parseInt(camposSelect.value, 10) : 3;

    const rSerial = document.getElementById('rule-serial').value.trim().toUpperCase();
    const rPon = document.getElementById('rule-pon').value.trim().toUpperCase();
    const rMac = document.getElementById('rule-mac').value.trim().toUpperCase();

    const rules = {};
    if (rSerial) rules.serial = rSerial;
    if (campos === 3 && rPon) rules.pon = rPon;
    if (rMac) rules.mac = rMac;
    if (!newModel) {
        alert("Informe o nome do modelo.");
        return;
    }

    if (/[^A-Z0-9\s-]/.test(newModel)) {
        alert("O nome do modelo contém caracteres especiais inválidos. Use apenas letras, números, espaços e hífen.");
        return;
    }

    if (rSerial && /[^A-Z0-9,\s]/.test(rSerial)) {
        alert("Prefixos do SERIAL contêm caracteres especiais inválidos.");
        return;
    }

    if (rPon && /[^A-Z0-9,\s]/.test(rPon)) {
        alert("Prefixos do PON ID contêm caracteres especiais inválidos.");
        return;
    }

    if (rMac && /[^A-Z0-9,\s]/.test(rMac)) {
        alert("Prefixos do MAC contêm caracteres especiais inválidos.");
        return;
    }

    if (newModel) {
        let savedModels = await dbModelos.getItem('lista') || [...defaultModels];
        if (originalModel) {
            savedModels = savedModels.filter(m => (typeof m === 'object' ? m.name : m) !== originalModel);
        }
        savedModels = savedModels.filter(m => (typeof m === 'object' ? m.name : m) !== newModel);
        savedModels.push({ name: newModel, fields: campos, rules: rules });
        await dbModelos.setItem('lista', savedModels);
        await syncModelsToServer(savedModels);
        await loadModels();
        document.getElementById('modelo').value = newModel;
        if (typeof updateFormFields === 'function') updateFormFields();
    }
    document.getElementById('modal-novo-modelo').classList.add('hidden');
});

// ============================================================
// Admin — Users Management
// ============================================================
async function renderUsersList() {
    const listEl = document.getElementById('users-list-table');
    if (!listEl) return;
    listEl.innerHTML = '';
    
    try {
        const q = `${SERVER_URL.replace(/\/$/, '')}/api/usuarios`;
        const res = await fetch(q);
        if (!res.ok) throw new Error('Failed to fetch users list');
        const users = await res.json();
        
        for (const u of users) {
            const tr = document.createElement('tr');
            tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';
            
            const tdName = document.createElement('td');
            tdName.style.padding = '12px 10px';
            tdName.textContent = u.username;
            
            const tdLevel = document.createElement('td');
            tdLevel.style.padding = '12px 10px';
            tdLevel.textContent = u.level === 'admin' ? 'Administrador' : 'Operador';
            
            const tdActions = document.createElement('td');
            tdActions.style.padding = '12px 10px';
            tdActions.style.textAlign = 'right';
            
            // Reset password button
            const btnReset = document.createElement('button');
            btnReset.className = 'btn btn-secondary';
            btnReset.style.padding = '4px 8px';
            btnReset.style.fontSize = '0.8rem';
            btnReset.style.marginRight = '5px';
            btnReset.style.background = 'rgba(255, 255, 255, 0.1)';
            btnReset.style.color = 'white';
            btnReset.textContent = 'Resetar Senha';
            btnReset.addEventListener('click', async () => {
                const newPassword = prompt(`Digite a nova senha para o usuario ${u.username}:`);
                if (newPassword === null) return; // user cancelled
                if (!newPassword.trim()) {
                    alert('A senha nao pode ser vazia!');
                    return;
                }
                
                try {
                    const postUrl = `${SERVER_URL.replace(/\/$/, '')}/api/usuarios`;
                    const postRes = await fetch(postUrl, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ username: u.username, password: newPassword.trim(), level: u.level })
                    });
                    if (!postRes.ok) throw new Error('Password reset failed');
                    alert(`Senha de ${u.username} resetada com sucesso!`);
                    await renderUsersList();
                } catch (err) {
                    console.error(err);
                    alert('Erro ao resetar senha no banco de dados.');
                }
            });
            
            // Delete button
            const btnDelete = document.createElement('button');
            btnDelete.className = 'btn btn-danger';
            btnDelete.style.padding = '4px 8px';
            btnDelete.style.fontSize = '0.8rem';
            btnDelete.textContent = 'Excluir';
            btnDelete.addEventListener('click', async () => {
                if (u.username === 'RODRIGO.BARRETO') {
                    alert('O administrador padrao nao pode ser excluido!');
                    return;
                }
                if (confirm(`Tem certeza que deseja excluir o usuario ${u.username}?`)) {
                    try {
                        const delUrl = `${SERVER_URL.replace(/\/$/, '')}/api/usuarios/${encodeURIComponent(u.username)}`;
                        const delRes = await fetch(delUrl, { method: 'DELETE' });
                        if (!delRes.ok) throw new Error('User deletion failed');
                        alert(`Usuario ${u.username} excluido.`);
                        await renderUsersList();
                    } catch (err) {
                        console.error(err);
                        alert('Erro ao excluir usuario no banco de dados.');
                    }
                }
            });
            
            tdActions.appendChild(btnReset);
            tdActions.appendChild(btnDelete);
            
            tr.appendChild(tdName);
            tr.appendChild(tdLevel);
            tr.appendChild(tdActions);
            listEl.appendChild(tr);
        }
    } catch (err) {
        console.error('Failed to render users list:', err);
    }
}

async function loadAdminProductionDashboard() {
    const tbody = document.getElementById('admin-operator-stats-table');
    const updatedSpan = document.getElementById('admin-dashboard-updated');
    if (!tbody) return;

    try {
        if (updatedSpan) updatedSpan.textContent = 'Atualizando...';
        
        const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/recebimentos/stats/operadores`);
        if (!res.ok) throw new Error('Falha ao buscar dados de produção');
        const stats = await res.json();

        const userKeys = await dbUsuarios.keys();
        const allUsers = [];
        for (const k of userKeys) {
            const u = await dbUsuarios.getItem(k);
            if (u && u.username) allUsers.push(u.username);
        }

        const statsMap = {};
        stats.forEach(s => {
            statsMap[s.usuario] = {
                total_hoje: parseInt(s.total_hoje) || 0,
                total_ultima_hora: parseInt(s.total_ultima_hora) || 0,
                pre_alerta_hoje: parseInt(s.pre_alerta_hoje) || 0,
                fora_pre_alerta_hoje: parseInt(s.fora_pre_alerta_hoje) || 0,
                ultima_bipagem: s.ultima_bipagem ? new Date(s.ultima_bipagem).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '-'
            };
        });

        allUsers.forEach(username => {
            if (!statsMap[username]) {
                statsMap[username] = {
                    total_hoje: 0,
                    total_ultima_hora: 0,
                    pre_alerta_hoje: 0,
                    fora_pre_alerta_hoje: 0,
                    ultima_bipagem: '-'
                };
            }
        });

        const combinedList = Object.keys(statsMap).map(user => ({
            usuario: user,
            ...statsMap[user]
        })).sort((a, b) => b.total_hoje - a.total_hoje);

        if (combinedList.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="padding: 20px; text-align: center; color: var(--text-secondary);">Nenhum operador registrado no sistema.</td></tr>';
        } else {
            let sumHoje = 0;
            let sumUltimaHora = 0;
            let sumPreAlerta = 0;
            let sumFora = 0;

            const rowsHtml = combinedList.map(item => {
                sumHoje += item.total_hoje;
                sumUltimaHora += item.total_ultima_hora;
                sumPreAlerta += item.pre_alerta_hoje;
                sumFora += item.fora_pre_alerta_hoje;

                return `
                <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                    <td style="padding: 10px; font-weight: 600;">
                        ${item.usuario}
                    </td>
                    <td style="padding: 10px; text-align: center;">
                        <span class="badge badge-primary" style="font-size: 0.9rem; padding: 4px 10px;">${item.total_hoje}</span>
                    </td>
                    <td style="padding: 10px; text-align: center;">
                        <span class="badge" style="background: rgba(59, 130, 246, 0.2); color: #60a5fa; font-size: 0.9rem; padding: 4px 10px; font-weight: 600;">${item.total_ultima_hora}</span>
                    </td>
                    <td style="padding: 10px; text-align: center; color: #10b981; font-weight: 600;">
                        ${item.pre_alerta_hoje}
                    </td>
                    <td style="padding: 10px; text-align: center; color: #f43f5e; font-weight: 600;">
                        ${item.fora_pre_alerta_hoje}
                    </td>
                    <td style="padding: 10px; text-align: right; color: var(--text-secondary);">
                        ${item.ultima_bipagem}
                    </td>
                </tr>
                `;
            }).join('');

            const totalHtml = `
                <tr style="border-top: 2px solid rgba(255,255,255,0.2); background: rgba(255, 255, 255, 0.05); font-weight: 700;">
                    <td style="padding: 14px 10px; color: #fff; text-transform: uppercase; font-size: 0.95rem;">
                        TOTAL GERAL
                    </td>
                    <td style="padding: 14px 10px; text-align: center;">
                        <span class="badge badge-primary" style="font-size: 0.95rem; padding: 5px 12px; background: #3b82f6; color: #fff;">${sumHoje}</span>
                    </td>
                    <td style="padding: 14px 10px; text-align: center;">
                        <span class="badge" style="background: rgba(59, 130, 246, 0.3); color: #93c5fd; font-size: 0.95rem; padding: 5px 12px; font-weight: 700;">${sumUltimaHora}</span>
                    </td>
                    <td style="padding: 14px 10px; text-align: center; color: #10b981; font-size: 1rem;">
                        ${sumPreAlerta}
                    </td>
                    <td style="padding: 14px 10px; text-align: center; color: #f43f5e; font-size: 1rem;">
                        ${sumFora}
                    </td>
                    <td style="padding: 14px 10px; text-align: right; color: var(--text-secondary);">
                        -
                    </td>
                </tr>
            `;

            tbody.innerHTML = rowsHtml + totalHtml;
        }

        if (updatedSpan) {
            const nowTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            updatedSpan.textContent = `Última atualização às ${nowTime}`;
        }
    } catch (err) {
        console.error('Erro ao carregar dashboard de produção:', err);
        if (tbody) {
            tbody.innerHTML = '<tr><td colspan="6" style="padding: 20px; text-align: center; color: #f43f5e;">Erro ao carregar dados do servidor.</td></tr>';
        }
        if (updatedSpan) updatedSpan.textContent = 'Erro na atualização';
    }
}

function setupAdminListeners() {
    const btnRefreshDash = document.getElementById('btn-refresh-dashboard');
    if (btnRefreshDash) {
        btnRefreshDash.addEventListener('click', () => {
            loadAdminProductionDashboard();
        });
    }

    // Auto-update operator production dashboard every 1 minute (60000ms) when admin tab is open
    setInterval(() => {
        const adminTab = document.getElementById('admin');
        if (adminTab && adminTab.classList.contains('active')) {
            loadAdminProductionDashboard();
        }
    }, 60000);

    const setupSyncButton = (btnId, statusId, endpoint, modelName) => {
        const btn = document.getElementById(btnId);
        if (!btn) return;
        btn.addEventListener('click', async () => {
            const confirmed = confirm(
                `Deseja iniciar a sincronização e validação de senhas das unidades ${modelName}?\n\n` +
                'Esta operação irá:\n' +
                '1. Buscar o GPON no banco de etiquetas e preencher Serial e MAC pendentes no banco principal.\n' +
                '2. Definir o status Super_User ("Sim" para encontradas no banco de etiquetas / "Não" para não encontradas).\n\n' +
                'Pressione OK para continuar.'
            );
            if (!confirmed) return;

            btn.disabled = true;
            const originalHtml = btn.innerHTML;
            btn.innerHTML = '<span>Sincronizando... Aguarde</span>';

            const statusEl = document.getElementById(statusId);
            if (statusEl) {
                statusEl.style.display = 'block';
                statusEl.style.color = '#93c5fd';
                statusEl.textContent = '⏳ Iniciando sincronização em lote...';
            }

            let lastId = 0;
            let totalProcessedAll = 0;
            let simCountAll = 0;
            let naoCountAll = 0;
            let completedSerialsAll = 0;
            let completedMacsAll = 0;
            let totalUpdatedSecondDbAll = 0;
            const batchSize = 1000;

            try {
                while (true) {
                    if (statusEl) {
                        statusEl.textContent = `⏳ Sincronizando... (${totalProcessedAll} unidades já processadas)`;
                    }

                    const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}${endpoint}?limit=${batchSize}&last_id=${lastId}`);
                    const data = await res.json();

                    if (!res.ok || !data.success) {
                        throw new Error(data.error || 'Erro ao executar lote de sincronização.');
                    }

                    if (!data.totalProcessed || data.totalProcessed === 0) {
                        break;
                    }

                    lastId = data.lastId;
                    totalProcessedAll += data.totalProcessed;
                    simCountAll += data.simCount;
                    naoCountAll += data.naoCount;
                    completedSerialsAll += data.completedSerialsCount;
                    completedMacsAll += data.completedMacsCount;
                    totalUpdatedSecondDbAll += (data.totalUpdatedSecondDb || 0);

                    if (data.totalProcessed < batchSize) {
                        break;
                    }
                }

                const msg = `✅ Sincronização Concluída!\n\n` +
                    `• Total de unidades ${modelName} processadas: ${totalProcessedAll}\n` +
                    `• Com Senha (Super_User Sim): ${simCountAll}\n` +
                    `• Sem Senha (Super_User Não): ${naoCountAll}\n` +
                    `• Unidades com SN/MAC sincronizados no 2º banco: ${totalUpdatedSecondDbAll}`;

                if (statusEl) {
                    statusEl.style.color = '#34d399';
                    statusEl.innerHTML = `<strong>Concluído!</strong> Processadas: ${totalProcessedAll} | Sim: ${simCountAll} | Não: ${naoCountAll}`;
                }
                alert(msg);
            } catch (err) {
                console.error(`Falha ao acionar ${endpoint}:`, err);
                if (statusEl) {
                    statusEl.style.color = '#f87171';
                    statusEl.textContent = `❌ Falha: ${err.message}`;
                }
                alert(`Erro na sincronização: ${err.message}`);
            } finally {
                btn.disabled = false;
                btn.innerHTML = originalHtml;
            }
        });
    };

    setupSyncButton('btn-sync-f6600p', 'sync-f6600p-status', '/api/admin/sync-f6600p', 'ZXHN F6600P');
    setupSyncButton('btn-sync-np7287', 'sync-np7287-status', '/api/admin/sync-np7287', 'NP7287');
    setupSyncButton('btn-sync-hg8145', 'sync-hg8145-status', '/api/admin/sync-hg8145', 'HG8145X6-10');

    // Diagnóstico de Senhas (2º Banco / TIM - somente leitura, Admin)
    const diagInput = document.getElementById('admin-diag-senhas-input');
    const btnDiagRun = document.getElementById('btn-admin-diag-senhas');
    const btnDiagCopy = document.getElementById('btn-admin-diag-copiar');
    const btnDiagClear = document.getElementById('btn-admin-diag-limpar');
    const diagResultEl = document.getElementById('admin-diag-senhas-resultado');
    let lastDiagPlainText = '';

    if (btnDiagClear) {
        btnDiagClear.addEventListener('click', () => {
            if (diagInput) diagInput.value = '';
            if (diagResultEl) {
                diagResultEl.innerHTML = '';
                diagResultEl.classList.add('hidden');
            }
            if (btnDiagCopy) btnDiagCopy.classList.add('hidden');
            lastDiagPlainText = '';
        });
    }

    if (btnDiagCopy) {
        btnDiagCopy.addEventListener('click', async () => {
            if (!lastDiagPlainText) return;
            try {
                await navigator.clipboard.writeText(lastDiagPlainText);
                const orig = btnDiagCopy.textContent;
                btnDiagCopy.textContent = '✅ Copiado!';
                setTimeout(() => { btnDiagCopy.textContent = orig; }, 2000);
            } catch (e) {
                alert('Não foi possível copiar automaticamente. Selecione o texto manualmente.');
            }
        });
    }

    if (btnDiagRun) {
        btnDiagRun.addEventListener('click', async () => {
            if (!currentUser || currentUser.level !== 'admin') {
                alert('Acesso negado: apenas Administradores.');
                return;
            }
            const texto = diagInput ? diagInput.value.trim() : '';
            if (!texto) {
                alert('Cole ao menos uma linha com GPON, Serial ou MAC.');
                if (diagInput) diagInput.focus();
                return;
            }

            btnDiagRun.disabled = true;
            const origHtml = btnDiagRun.innerHTML;
            btnDiagRun.innerHTML = '⏳ Diagnosticando...';
            if (diagResultEl) {
                diagResultEl.classList.remove('hidden');
                diagResultEl.innerHTML = '<span style="color: #93c5fd;">⏳ Consultando recebimentos e etiquetas_scan_onu...</span>';
            }

            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/admin/diagnostico-senhas`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ texto, usuario: currentUser.username })
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.success) {
                    throw new Error(data.error || 'Erro ao executar diagnóstico.');
                }

                const s = data.summary || {};
                const rows = Array.isArray(data.resultados) ? data.resultados : [];

                const plainLines = [
                    `RESUMO: Total=${s.totalAnalisado || 0} | OK=${s.okComSenha || 0} | FaltaSync=${s.senhaNo2BancoFaltaSync || 0} | SoWebOuWifi=${s.soWebOuWifiKey || 0} | ExisteSemSenha=${s.existeSemSenha || 0} | NaoExiste2Banco=${s.naoExisteNo2Banco || 0}`,
                    '---'
                ];

                const badgeStyleMap = {
                    OK_COM_SENHA: 'background: rgba(16,185,129,0.2); color: #34d399; border: 1px solid rgba(16,185,129,0.45);',
                    SENHA_NO_2_BANCO_FALTA_SYNC: 'background: rgba(59,130,246,0.2); color: #93c5fd; border: 1px solid rgba(59,130,246,0.45);',
                    SENHA_NO_2_BANCO_BLOQUEADA_POR_REGRA: 'background: rgba(168,85,247,0.2); color: #d8b4fe; border: 1px solid rgba(168,85,247,0.45);',
                    SO_WEB_OU_WIFI_KEY: 'background: rgba(245,158,11,0.2); color: #fbbf24; border: 1px solid rgba(245,158,11,0.45);',
                    EXISTE_SEM_SENHA: 'background: rgba(249,115,22,0.2); color: #fb923c; border: 1px solid rgba(249,115,22,0.45);',
                    NAO_EXISTE_NO_2_BANCO: 'background: rgba(244,63,94,0.2); color: #f87171; border: 1px solid rgba(244,63,94,0.45);'
                };

                let tableRowsHtml = '';
                for (const r of rows) {
                    const recTxt = r.recebimento
                        ? `${r.recebimento.modelo || ''} | SN:${r.recebimento.serial || '-'} | GPON:${r.recebimento.gpon || '-'} | MAC:${r.recebimento.mac || '-'} | Super_User:${r.recebimento.super_user}`
                        : 'Não recebida';
                    const secTxt = r.linhasSegundoBanco.length === 0
                        ? 'NENHUMA LINHA ENCONTRADA'
                        : r.linhasSegundoBanco.map(e =>
                            `gpon=${e.gpon_sn || 'NULL'}, cpe=${e.cpe_sn || 'NULL'}, mac=${e.mac || 'NULL'}, pwd_router=${e.password_router}, web_key=${e.web_key}, wifi_key=${e.wifi_key}, mod=${e.modelo || '-'}, dt=${e.data_leitura ? String(e.data_leitura).slice(0, 10) : '-'}${e.temCaracteresInvisiveis ? ' [SUJEIRA/CRLF]' : ''}`
                        ).join(' || ');

                    plainLines.push(`${r.gpon} | ${r.mac} | ${r.diagnostico} | REC: ${recTxt} | 2BANCO: ${secTxt}`);

                    const bStyle = badgeStyleMap[r.diagnostico] || 'background: rgba(148,163,184,0.2); color: #cbd5e1;';
                    tableRowsHtml += `
                        <tr style="border-bottom: 1px solid rgba(148,163,184,0.15);">
                            <td style="padding: 8px; font-family: monospace; white-space: nowrap;">
                                <strong>${escapeHtml(r.gpon)}</strong><br>
                                <span style="color: var(--text-secondary); font-size: 0.78rem;">${escapeHtml(r.mac)}</span>
                            </td>
                            <td style="padding: 8px;">
                                <span style="display:inline-block; padding: 3px 8px; border-radius: 6px; font-size: 0.75rem; font-weight: 700; ${bStyle}">${escapeHtml(r.diagnostico)}</span>
                                <div style="font-size: 0.78rem; color: var(--text-secondary); margin-top: 4px;">${escapeHtml(r.motivo)}</div>
                            </td>
                            <td style="padding: 8px; font-size: 0.78rem; font-family: monospace;">${escapeHtml(recTxt)}</td>
                            <td style="padding: 8px; font-size: 0.78rem; font-family: monospace;">${escapeHtml(secTxt)}</td>
                        </tr>
                    `;
                }

                lastDiagPlainText = plainLines.join('\n');
                if (btnDiagCopy) btnDiagCopy.classList.remove('hidden');

                if (diagResultEl) {
                    diagResultEl.innerHTML = `
                        <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px;">
                            <span style="padding: 4px 10px; border-radius: 8px; background: rgba(16,185,129,0.18); color: #34d399; font-weight: 600;">✅ OK com senha: ${s.okComSenha || 0}</span>
                            <span style="padding: 4px 10px; border-radius: 8px; background: rgba(59,130,246,0.18); color: #93c5fd; font-weight: 600;">🔄 Falta Sync / Regra: ${s.senhaNo2BancoFaltaSync || 0}</span>
                            <span style="padding: 4px 10px; border-radius: 8px; background: rgba(245,158,11,0.18); color: #fbbf24; font-weight: 600;">🔑 Só web/wifi_key: ${s.soWebOuWifiKey || 0}</span>
                            <span style="padding: 4px 10px; border-radius: 8px; background: rgba(249,115,22,0.18); color: #fb923c; font-weight: 600;">⚠️ Existe sem senha: ${s.existeSemSenha || 0}</span>
                            <span style="padding: 4px 10px; border-radius: 8px; background: rgba(244,63,94,0.18); color: #f87171; font-weight: 600;">❌ Não existe no 2º banco: ${s.naoExisteNo2Banco || 0}</span>
                        </div>
                        <div style="overflow-x: auto; max-height: 360px; overflow-y: auto;">
                            <table style="width: 100%; border-collapse: collapse; text-align: left;">
                                <thead>
                                    <tr style="border-bottom: 1px solid rgba(148,163,184,0.3); color: var(--text-secondary); font-size: 0.78rem;">
                                        <th style="padding: 6px 8px;">Unidade</th>
                                        <th style="padding: 6px 8px;">Diagnóstico</th>
                                        <th style="padding: 6px 8px;">Recebimentos</th>
                                        <th style="padding: 6px 8px;">2º Banco (etiquetas_scan_onu)</th>
                                    </tr>
                                </thead>
                                <tbody>${tableRowsHtml}</tbody>
                            </table>
                        </div>
                    `;
                }
            } catch (err) {
                console.error('Erro no diagnóstico de senhas:', err);
                if (diagResultEl) {
                    diagResultEl.innerHTML = `<span style="color: #f87171;">❌ Erro: ${escapeHtml(err.message)}</span>`;
                }
            } finally {
                btnDiagRun.disabled = false;
                btnDiagRun.innerHTML = origHtml;
            }
        });
    }

    const btnRepairPreAlerta = document.getElementById('btn-repair-prealerta-minio');
    if (btnRepairPreAlerta) {
        btnRepairPreAlerta.addEventListener('click', async () => {
            const confirmed = confirm(
                'Deseja reprocessar automaticamente todas as planilhas de Pré-Alerta salvas no MinIO?\n\n' +
                'Esta operação irá:\n' +
                '1. Ler todas as planilhas do MinIO corrigindo colunas como TM, DENOMINAÇÃO e Fabricante.\n' +
                '2. Completar a base de Pré-Alerta sem apagar nenhum dado já preenchido.\n' +
                '3. Preencher automaticamente Código, Descrição e Fabricante vazios nos recebimentos e relatórios já registrados.\n\n' +
                'Clique em OK para iniciar.'
            );
            if (!confirmed) return;

            btnRepairPreAlerta.disabled = true;
            const originalHtml = btnRepairPreAlerta.innerHTML;
            btnRepairPreAlerta.innerHTML = '<span>Reparando... Aguarde</span>';

            const statusEl = document.getElementById('repair-prealerta-status');
            if (statusEl) {
                statusEl.style.display = 'block';
                statusEl.style.color = '#c4b5fd';
                statusEl.textContent = '⏳ Listando planilhas de Pré-Alerta no MinIO...';
            }

            try {
                const baseUrl = SERVER_URL.replace(/\/$/, '');
                const listRes = await fetch(`${baseUrl}/api/admin/pre-alerta/minio-files`);
                const listData = await listRes.json();
                if (!listRes.ok || !listData.success) {
                    throw new Error(listData.error || 'Falha ao listar arquivos no MinIO.');
                }

                const files = listData.files || [];
                if (files.length === 0) {
                    if (statusEl) {
                        statusEl.style.color = '#fbbf24';
                        statusEl.textContent = '⚠️ Nenhuma planilha de Pré-Alerta encontrada no MinIO.';
                    }
                    alert('Nenhuma planilha encontrada no MinIO.');
                    return;
                }

                let processedFiles = 0;
                let totalSeriais = 0;
                const failedFiles = [];

                for (let i = 0; i < files.length; i++) {
                    const f = files[i];
                    const shortName = f.name.replace(/^\d+__/, '');
                    if (statusEl) {
                        statusEl.textContent = `⏳ Reprocessando arquivo ${i + 1} de ${files.length}: ${shortName}...`;
                    }

                    const procRes = await fetch(`${baseUrl}/api/admin/pre-alerta/reprocess-minio-file`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            objectName: f.name,
                            usuario: currentUser ? currentUser.username : 'ADMIN'
                        })
                    });
                    const procData = await procRes.json().catch(() => ({}));
                    if (!procRes.ok || !procData.success) {
                        failedFiles.push(`${shortName} (${procData.error || 'erro'})`);
                    } else {
                        processedFiles++;
                        totalSeriais += (procData.totalRows || 0);
                    }
                }

                if (statusEl) {
                    statusEl.textContent = '⏳ Atualizando relatórios e recebimentos antigos com os dados completos...';
                }

                const backfillRes = await fetch(`${baseUrl}/api/admin/pre-alerta/backfill-recebimentos`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ usuario: currentUser ? currentUser.username : 'ADMIN' })
                });
                const backfillData = await backfillRes.json();
                if (!backfillRes.ok || !backfillData.success) {
                    throw new Error(backfillData.error || 'Falha ao atualizar recebimentos antigos.');
                }

                await loadPreAlertaCache();

                const stats = backfillData.preAlertaStats || {};
                const recAtualizados = backfillData.recebimentosAtualizados || 0;
                const pinAtualizados = (backfillData.pinturaAtualizados || 0) + (backfillData.retornoAtualizados || 0);

                if (statusEl) {
                    statusEl.style.color = '#34d399';
                    statusEl.innerHTML =
                        `<strong>✅ Reparo Concluído!</strong> ${processedFiles}/${files.length} planilhas reprocessadas | ` +
                        `Recebimentos completados: <strong>${recAtualizados}</strong>` +
                        (pinAtualizados > 0 ? ` | Pintura/Retorno: ${pinAtualizados}` : '') +
                        `<br><span style="color: var(--text-secondary);">Base Pré-Alerta atual: ${stats.total || 0} seriais (sem código: ${stats.sem_codigo || 0}, sem descrição: ${stats.sem_descricao || 0}, sem fabricante: ${stats.sem_fabricante || 0})</span>`;
                }

                let summary =
                    `✅ Reparo concluído com sucesso!\n\n` +
                    `• Planilhas reprocessadas do MinIO: ${processedFiles} de ${files.length}\n` +
                    `• Linhas lidas: ${totalSeriais}\n` +
                    `• Recebimentos/Relatórios completados: ${recAtualizados}\n` +
                    `• Base Pré-Alerta atual: ${stats.total || 0} seriais\n` +
                    `  - Sem Código: ${stats.sem_codigo || 0}\n` +
                    `  - Sem Descrição: ${stats.sem_descricao || 0}\n` +
                    `  - Sem Fabricante: ${stats.sem_fabricante || 0}`;

                if (failedFiles.length > 0) {
                    summary += `\n\n⚠️ Arquivos com falha (${failedFiles.length}):\n• ` + failedFiles.join('\n• ');
                }
                alert(summary);
            } catch (err) {
                console.error('Erro ao reparar pré-alerta via MinIO:', err);
                if (statusEl) {
                    statusEl.style.color = '#f87171';
                    statusEl.textContent = `❌ Falha: ${err.message}`;
                }
                alert(`Erro no reparo do Pré-Alerta: ${err.message}`);
            } finally {
                btnRepairPreAlerta.disabled = false;
                btnRepairPreAlerta.innerHTML = originalHtml;
            }
        });
    }

    // Alterar Status de Unidades para Expedida (Somente Admin)
    const textareaAdminExpedir = document.getElementById('admin-expedir-codigos');
    const contadorAdminExpedir = document.getElementById('admin-expedir-contador');
    const inputAdminExpedirLote = document.getElementById('admin-expedir-lote');
    const btnAdminMarcarExpedida = document.getElementById('btn-admin-marcar-expedida');
    const btnAdminExpedirLimpar = document.getElementById('btn-admin-expedir-limpar');
    const resultadoAdminExpedir = document.getElementById('admin-expedir-resultado');

    const parseAdminExpedirCodes = (text) => {
        if (!text) return [];
        const tokens = String(text)
            .split(/[\r\n,;\t\s]+/)
            .map(s => s.trim().toUpperCase())
            .filter(Boolean);
        const seen = new Set();
        const unique = [];
        for (const t of tokens) {
            const clean = t.replace(/[^A-Z0-9]/g, '');
            if (!clean || seen.has(clean)) continue;
            seen.add(clean);
            unique.push(t);
        }
        return unique;
    };

    const updateAdminExpedirCounter = () => {
        if (!textareaAdminExpedir || !contadorAdminExpedir) return;
        const count = parseAdminExpedirCodes(textareaAdminExpedir.value).length;
        contadorAdminExpedir.textContent = `${count} código${count === 1 ? '' : 's'}`;
    };

    if (textareaAdminExpedir) {
        textareaAdminExpedir.addEventListener('input', updateAdminExpedirCounter);
    }

    if (btnAdminExpedirLimpar) {
        btnAdminExpedirLimpar.addEventListener('click', () => {
            if (textareaAdminExpedir) textareaAdminExpedir.value = '';
            if (inputAdminExpedirLote) inputAdminExpedirLote.value = '';
            if (resultadoAdminExpedir) {
                resultadoAdminExpedir.innerHTML = '';
                resultadoAdminExpedir.classList.add('hidden');
            }
            updateAdminExpedirCounter();
            if (textareaAdminExpedir) textareaAdminExpedir.focus();
        });
    }

    if (btnAdminMarcarExpedida) {
        btnAdminMarcarExpedida.addEventListener('click', async () => {
            if (!currentUser || currentUser.level !== 'admin') {
                alert('Acesso negado: esta ação é permitida apenas para Administradores.');
                return;
            }

            const codigos = parseAdminExpedirCodes(textareaAdminExpedir ? textareaAdminExpedir.value : '');
            if (codigos.length === 0) {
                alert('Informe ao menos um código (Serial, GPON ID ou MAC) na caixa de texto.');
                if (textareaAdminExpedir) textareaAdminExpedir.focus();
                return;
            }

            const checkboxes = Array.from(document.querySelectorAll('.chk-admin-expedir-status:checked'));
            const allowedStatuses = checkboxes.map(cb => cb.value);
            const allowedLabels = checkboxes.map(cb => cb.parentElement ? cb.parentElement.textContent.trim() : cb.value);

            if (allowedStatuses.length === 0) {
                alert('Selecione ao menos um status de origem nas caixas de seleção.');
                return;
            }

            const loteVal = inputAdminExpedirLote ? inputAdminExpedirLote.value.trim() : '';
            const lotePreview = loteVal || `Alteração Manual (${currentUser.username})`;

            const confirmMsg =
                `Confirma a alteração de status para EXPEDIDA?\n\n` +
                `• Códigos informados: ${codigos.length}\n` +
                `• Status de origem permitidos: ${allowedLabels.join(', ')}\n` +
                `• Lote / Observação: ${lotePreview}\n\n` +
                `Unidades com outros status serão ignoradas.`;

            if (!confirm(confirmMsg)) return;

            btnAdminMarcarExpedida.disabled = true;
            const originalHtml = btnAdminMarcarExpedida.innerHTML;
            btnAdminMarcarExpedida.innerHTML = '<span>Processando...</span>';

            if (resultadoAdminExpedir) {
                resultadoAdminExpedir.classList.remove('hidden');
                resultadoAdminExpedir.innerHTML = '<span style="color: #93c5fd;">⏳ Atualizando status das unidades no servidor...</span>';
            }

            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/admin/recebimentos/marcar-expedida`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        codigos,
                        usuario: currentUser.username,
                        allowedStatuses,
                        lote_expedicao: loteVal
                    })
                });
                const data = await res.json().catch(() => ({}));

                if (!res.ok || !data.success) {
                    throw new Error(data.error || 'Erro ao atualizar status das unidades.');
                }

                if (resultadoAdminExpedir) {
                    let html = `
                        <div style="display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 10px;">
                            <span style="padding: 4px 10px; border-radius: 8px; background: rgba(16, 185, 129, 0.18); border: 1px solid rgba(16, 185, 129, 0.45); color: #34d399; font-weight: 600;">
                                ✅ Alteradas para Expedida: ${data.updatedCount || 0}
                            </span>
                            <span style="padding: 4px 10px; border-radius: 8px; background: rgba(59, 130, 246, 0.16); border: 1px solid rgba(59, 130, 246, 0.4); color: #93c5fd; font-weight: 600;">
                                ℹ️ Já estavam Expedidas: ${data.alreadyExpedidaCount || 0}
                            </span>
                            <span style="padding: 4px 10px; border-radius: 8px; background: rgba(245, 158, 11, 0.16); border: 1px solid rgba(245, 158, 11, 0.45); color: #fbbf24; font-weight: 600;">
                                ⚠️ Ignoradas (outro status): ${data.skippedByStatusCount || 0}
                            </span>
                            <span style="padding: 4px 10px; border-radius: 8px; background: rgba(244, 63, 94, 0.16); border: 1px solid rgba(244, 63, 94, 0.45); color: #f87171; font-weight: 600;">
                                ❌ Não encontradas: ${data.notFoundCount || 0}
                            </span>
                        </div>
                        <div style="font-size: 0.82rem; color: var(--text-secondary); margin-bottom: 6px;">
                            Registro aplicado em Lote/Origem: <strong style="color: var(--text-primary);">${escapeHtml(data.loteExpedicao || '')}</strong>
                        </div>
                    `;

                    if (Array.isArray(data.skippedByStatus) && data.skippedByStatus.length > 0) {
                        const list = data.skippedByStatus
                            .map(i => `${escapeHtml(i.codigo)} (status atual: <strong>${escapeHtml(i.statusAtual)}</strong>)`)
                            .join(', ');
                        html += `<div style="margin-top: 8px; color: #fbbf24; font-size: 0.84rem; max-height: 120px; overflow-y: auto;"><strong>Ignoradas por status:</strong> ${list}</div>`;
                    }

                    if (Array.isArray(data.alreadyExpedida) && data.alreadyExpedida.length > 0) {
                        const list = data.alreadyExpedida
                            .map(i => `${escapeHtml(i.codigo)}${i.lote ? ' (' + escapeHtml(i.lote) + ')' : ''}`)
                            .join(', ');
                        html += `<div style="margin-top: 8px; color: #93c5fd; font-size: 0.84rem; max-height: 100px; overflow-y: auto;"><strong>Já Expedidas:</strong> ${list}</div>`;
                    }

                    if (Array.isArray(data.notFound) && data.notFound.length > 0) {
                        const list = data.notFound.map(c => escapeHtml(c)).join(', ');
                        html += `<div style="margin-top: 8px; color: #f87171; font-size: 0.84rem; max-height: 120px; overflow-y: auto;"><strong>Não encontradas na base de Recebimentos:</strong> ${list}</div>`;
                    }

                    resultadoAdminExpedir.innerHTML = html;
                    resultadoAdminExpedir.classList.remove('hidden');
                }

                if (data.updatedCount > 0 && data.skippedByStatusCount === 0 && data.notFoundCount === 0 && data.alreadyExpedidaCount === 0) {
                    if (textareaAdminExpedir) textareaAdminExpedir.value = '';
                    updateAdminExpedirCounter();
                }
            } catch (err) {
                console.error('Erro ao marcar unidades como Expedida:', err);
                if (resultadoAdminExpedir) {
                    resultadoAdminExpedir.classList.remove('hidden');
                    resultadoAdminExpedir.innerHTML = `<span style="color: #f87171;">❌ Falha: ${escapeHtml(err.message)}</span>`;
                }
                alert(`Erro ao alterar status: ${err.message}`);
            } finally {
                btnAdminMarcarExpedida.disabled = false;
                btnAdminMarcarExpedida.innerHTML = originalHtml;
            }
        });
    }

    document.getElementById('btn-novo-usuario').addEventListener('click', () => {
        document.getElementById('modal-usuario-title').textContent = 'Cadastrar Usuario';
        document.getElementById('input-usuario-username').value = '';
        document.getElementById('input-usuario-password').value = '';
        document.getElementById('select-usuario-level').value = 'operator';
        document.getElementById('usuario-username-error').style.display = 'none';
        document.getElementById('modal-novo-usuario').classList.remove('hidden');
        document.getElementById('input-usuario-username').focus();
    });

    document.getElementById('btn-cancel-usuario').addEventListener('click', () => {
        document.getElementById('modal-novo-usuario').classList.add('hidden');
    });

    document.getElementById('btn-save-usuario').addEventListener('click', async () => {
        const username = document.getElementById('input-usuario-username').value.trim().toUpperCase();
        const password = document.getElementById('input-usuario-password').value.trim();
        const level = document.getElementById('select-usuario-level').value;
        const errEl = document.getElementById('usuario-username-error');

        if (!validateUsernameFormat(username)) {
            errEl.style.display = 'block';
            return;
        }
        errEl.style.display = 'none';

        if (!password) {
            alert('Informe uma senha para o usuario.');
            return;
        }

        try {
            const q = `${SERVER_URL.replace(/\/$/, '')}/api/usuarios`;
            const res = await fetch(q, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password, level })
            });
            if (!res.ok) throw new Error('Failed to save user');
            document.getElementById('modal-novo-usuario').classList.add('hidden');
            alert('Usuario ' + username + ' salvo com sucesso!');
            await renderUsersList();
        } catch (err) {
            console.error(err);
            alert('Erro ao cadastrar usuario no banco de dados.');
        }
    });
}

// ============================================================
// Pre-Alerta Upload Logic
// ============================================================
async function loadPreAlertaCache() {
    try {
        const q = `${SERVER_URL.replace(/\/$/, '')}/api/pre-alerta/count`;
        const res = await fetch(q);
        if (res.ok) {
            const json = await res.json();
            document.getElementById('base-count').textContent = json.count;
        }
    } catch (err) {
        console.error('Failed to load pre-alerta count:', err);
    }
}

const uploadZone = document.getElementById('upload-zone');
const fileUpload = document.getElementById('file-upload');

uploadZone.addEventListener('click', () => fileUpload.click());

const DEFAULT_UPLOAD_ZONE_HTML = `
    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
    <p>Arraste o arquivo aqui ou <strong>clique para selecionar</strong></p>
`;

fileUpload.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';

    uploadZone.innerHTML = '<p>Processando <strong>' + file.name + '</strong>...</p>';

    if (file.name.toLowerCase().endsWith('.csv')) {
        Papa.parse(file, {
            header: true,
            skipEmptyLines: true,
            complete: async (results) => { await savePreAlertaData(results.data, file); }
        });
    } else if (file.name.toLowerCase().endsWith('.xlsx') || file.name.toLowerCase().endsWith('.xls')) {
        const reader = new FileReader();
        reader.onload = async (ev) => {
            const data = new Uint8Array(ev.target.result);
            const workbook = XLSX.read(data, { type: 'array' });
            const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
            const jsonData = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });
            await savePreAlertaData(jsonData, file);
        };
        reader.readAsArrayBuffer(file);
    }
});

function detectPreAlertaColumns(rows) {
    const cleanKey = (k) => String(k || '').trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
    const headerSet = new Set();
    for (const row of rows.slice(0, 50)) {
        Object.keys(row || {}).forEach(k => headerSet.add(k));
    }
    const headers = Array.from(headerSet);

    const findByPriority = (matchers) => {
        for (const fn of matchers) {
            const found = headers.find(k => fn(cleanKey(k)));
            if (found) return found;
        }
        return null;
    };

    const serialKey = findByPriority([
        ck => ck === 'SERIAL',
        ck => ck === 'SERIAL NUMBER' || ck === 'SERIAL_NUMBER' || ck === 'NUMERO DE SERIE' || ck === 'N SERIE' || ck === 'SERIE' || ck === 'SN'
    ]);

    const codKey = findByPriority([
        ck => ck === 'CODIGO',
        ck => ck === 'TM',
        ck => ck === 'COD',
        ck => ck.startsWith('CODIGO') || ck.startsWith('COD_') || ck.startsWith('COD ') || ck.startsWith('COD.'),
        ck => ck === 'SKU' || ck === 'SAP' || ck === 'MATERIAL'
    ]);

    const descKey = findByPriority([
        ck => ck.includes('DESCRI'),
        ck => ck.includes('DENOMINA'),
        ck => ck === 'DESC' || ck.startsWith('DESC ') || ck.startsWith('DESC.') || ck.startsWith('DESC_'),
        ck => ck === 'PRODUTO' || ck === 'EQUIPAMENTO'
    ]);

    const fabKey = findByPriority([
        ck => ck.includes('FABRI'),
        ck => ck === 'MARCA' || ck === 'FORNECEDOR' || ck === 'VENDOR' || ck === 'MANUFACTURER'
    ]);

    return { headers, serialKey, codKey, descKey, fabKey };
}

async function savePreAlertaData(data, originalFile = null) {
    if (!Array.isArray(data) || data.length === 0) {
        uploadZone.innerHTML = `<p style="color: orange;">A planilha está vazia.</p>`;
        return;
    }

    const { headers, serialKey, codKey, descKey, fabKey } = detectPreAlertaColumns(data);

    if (!serialKey) {
        uploadZone.innerHTML = `
            <p style="color: orange;">Coluna <strong>SERIAL</strong> não encontrada na planilha.</p>
            <p style="font-size: 0.8rem; margin-top: 6px; color: var(--text-secondary);">Cabeçalhos detectados: ${headers.join(', ') || '(nenhum)'}</p>
        `;
        return;
    }

    const missingCols = [];
    if (!codKey) missingCols.push('CÓDIGO (ex.: CODIGO ou TM)');
    if (!descKey) missingCols.push('DESCRIÇÃO (ex.: DESCRIÇÃO ou DENOMINAÇÃO)');
    if (!fabKey) missingCols.push('FABRICANTE');

    if (missingCols.length > 0) {
        const proceed = confirm(
            `⚠️ ATENÇÃO: Coluna(s) não reconhecida(s) na planilha!\n\n` +
            `Colunas ausentes:\n• ${missingCols.join('\n• ')}\n\n` +
            `Cabeçalhos encontrados no arquivo:\n${headers.join(' | ')}\n\n` +
            `Mapeamento detectado:\n` +
            `• SERIAL: ${serialKey}\n` +
            `• CÓDIGO: ${codKey || 'NÃO ENCONTRADA (ficará em branco)'}\n` +
            `• DESCRIÇÃO: ${descKey || 'NÃO ENCONTRADA (ficará em branco)'}\n` +
            `• FABRICANTE: ${fabKey || 'NÃO ENCONTRADA (ficará em branco)'}\n\n` +
            `Recomendação: clique em CANCELAR, ajuste o nome da coluna na planilha e importe novamente.\n` +
            `Deseja importar mesmo assim?`
        );
        if (!proceed) {
            uploadZone.innerHTML = DEFAULT_UPLOAD_ZONE_HTML;
            return;
        }
    }

    // Upload original file to MinIO in background only after confirmation
    if (originalFile) {
        uploadFileToMinio(originalFile).then(info => {
            if (info) {
                console.log('File stored in MinIO as', info.objectName);
            }
        }).catch(err => console.warn('MinIO upload failed', err));
    }

    let itemsToImport = [];
    let withCod = 0;
    let withDesc = 0;
    let withFab = 0;

    for (const row of data) {
        if (row[serialKey] !== undefined && row[serialKey] !== null && String(row[serialKey]).trim() !== '') {
            const rawSerial = String(row[serialKey]).trim().toUpperCase();
            const cleanSerial = rawSerial.replace(/[^A-Z0-9]/g, '');
            if (cleanSerial) {
                const codigo = codKey && row[codKey] !== undefined && row[codKey] !== null
                    ? String(row[codKey]).trim().replace(/[^A-Za-z0-9\s-]/g, '').toUpperCase()
                    : '';
                const descricao = descKey && row[descKey] !== undefined && row[descKey] !== null
                    ? String(row[descKey]).trim()
                    : '';
                const fabricante = fabKey && row[fabKey] !== undefined && row[fabKey] !== null
                    ? String(row[fabKey]).trim()
                    : '';

                if (codigo) withCod++;
                if (descricao) withDesc++;
                if (fabricante) withFab++;

                itemsToImport.push({
                    serial: cleanSerial,
                    codigo,
                    descricao,
                    fabricante
                });
            }
        }
    }

    if (itemsToImport.length > 0) {
        try {
            const q = `${SERVER_URL.replace(/\/$/, '')}/api/pre-alerta/import`;
            const chunkSize = 1000;
            const totalItems = itemsToImport.length;
            let importedCount = 0;
            let totalRecebimentosBackfilled = 0;

            for (let i = 0; i < totalItems; i += chunkSize) {
                const chunk = itemsToImport.slice(i, i + chunkSize);
                const response = await fetch(q, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ items: chunk })
                });
                if (!response.ok) throw new Error('Chunk import failed');
                const resJson = await response.json().catch(() => ({}));
                if (resJson && typeof resJson.recebimentosAtualizados === 'number') {
                    totalRecebimentosBackfilled += resJson.recebimentosAtualizados;
                }
                
                importedCount += chunk.length;
                const percent = Math.round((importedCount / totalItems) * 100);
                
                uploadZone.innerHTML = `
                    <p>Processando importacao...</p>
                    <div style="width: 80%; max-width: 500px; background: rgba(255,255,255,0.1); height: 10px; border-radius: 5px; margin: 15px auto; overflow: hidden;">
                        <div style="width: ${percent}%; background: var(--primary-color); height: 100%; transition: width 0.2s ease;"></div>
                    </div>
                    <p><strong>${percent}%</strong> (${importedCount} de ${totalItems} registros)</p>
                `;
            }
            
            await loadPreAlertaCache();
            const backfillNote = totalRecebimentosBackfilled > 0
                ? `<p style="font-size: 0.85rem; color: #34d399; margin-top: 6px;">${totalRecebimentosBackfilled} recebimento(s) anterior(es) com campos vazios foram completados automaticamente.</p>`
                : '';
            uploadZone.innerHTML = `
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="1.5"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
                <p><strong>${totalItems}</strong> registros importados com sucesso!</p>
                <p style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 6px;">Preenchidos — Código: ${withCod} | Descrição: ${withDesc} | Fabricante: ${withFab}</p>
                ${backfillNote}
                <p style="font-size: 0.8rem; margin-top: 8px;">Clique para carregar mais.</p>
            `;
        } catch (err) {
            console.error(err);
            uploadZone.innerHTML = `
                <p style="color: red;">Erro ao salvar os dados no banco de dados.</p>
            `;
        }
    } else {
        uploadZone.innerHTML = `
            <p style="color: orange;">Nenhum registro válido encontrado (verifique se a coluna SERIAL existe).</p>
        `;
    }
}

document.getElementById('btn-clear-base').addEventListener('click', async () => {
    if (confirm("Tem certeza que deseja apagar toda a base de Pre-Alerta?")) {
        try {
            const q = `${SERVER_URL.replace(/\/$/, '')}/api/pre-alerta/clear`;
            const response = await fetch(q, { method: 'DELETE' });
            if (!response.ok) throw new Error('Failed to clear on server');
            await loadPreAlertaCache();
            uploadZone.innerHTML = `
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                <p>Arraste o arquivo aqui ou <strong>clique para selecionar</strong></p>
            `;
        } catch (err) {
            console.error(err);
            alert('Erro ao apagar base de pré-alerta no servidor.');
        }
    }
});


// ============================================================
// Receive Logic
// ============================================================
const RECEBIMENTO_FIELD_IDS = ['serial', 'pon', 'mac'];
const RECEBIMENTO_FIELD_LABELS = {
    serial: 'Serial',
    pon: 'PON ID / GPON',
    mac: 'MAC'
};

function createEmptyManualFieldState() {
    return {
        timestamps: [],
        lastKeydownTime: 0,
        hadEditKey: false,
        awaitingConfirm: false,
        pendingOriginalValue: '',
        confirmed: false,
        confirmedValue: ''
    };
}

const manualConfirmState = {
    serial: createEmptyManualFieldState(),
    pon: createEmptyManualFieldState(),
    mac: createEmptyManualFieldState()
};

function isRecebimentoFieldActive(id) {
    if (id !== 'pon') return true;
    const modeloEl = document.getElementById('modelo');
    const modelo = modeloEl ? modeloEl.value : '';
    return !(window.modelFieldsConfig && window.modelFieldsConfig[modelo] === 2);
}

function getRecebimentoFieldValue(id) {
    const state = manualConfirmState[id];
    if (state && state.awaitingConfirm) {
        return state.pendingOriginalValue;
    }
    const el = document.getElementById(id);
    return el ? el.value.trim().toUpperCase() : '';
}

function isFieldManuallyTyped(id) {
    const state = manualConfirmState[id];
    if (!state) return false;
    const val = getRecebimentoFieldValue(id);
    if (!val) return false;
    if (state.hadEditKey) return true;

    const ts = state.timestamps;
    // Sem rajada de teclas (ex.: preenchimento automático ou 1 único caractere)
    if (ts.length < 2) return true;

    const intervals = [];
    for (let i = 1; i < ts.length; i++) {
        intervals.push(ts[i] - ts[i - 1]);
    }
    const totalTime = ts[ts.length - 1] - ts[0];
    const avg = totalTime / intervals.length;
    const sorted = [...intervals].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const maxInterval = sorted[sorted.length - 1];
    const slowCount = intervals.filter(d => d >= 80).length;

    // Leitor de código de barras envia rajada rápida (~5-45ms entre caracteres).
    // Digitação manual (ou leitura + complemento manual) gera intervalos maiores.
    if (median >= 65) return true;
    if (avg >= 75) return true;
    if (slowCount >= 2 && totalTime >= 600) return true;
    if (maxInterval >= 350) return true;

    return false;
}

function needsManualConfirmation(id) {
    if (!isRecebimentoFieldActive(id)) return false;
    const state = manualConfirmState[id];
    if (!state) return false;
    const val = getRecebimentoFieldValue(id);
    if (!val) return false;
    if (state.awaitingConfirm) return true;
    if (state.confirmed && state.confirmedValue === val) return false;
    return isFieldManuallyTyped(id);
}

function setManualConfirmError(id, message) {
    const errEl = document.getElementById(`confirm-error-${id}`);
    if (!errEl) return;
    if (message) {
        errEl.textContent = message;
        errEl.classList.remove('hidden');
    } else {
        errEl.textContent = '';
        errEl.classList.add('hidden');
    }
}

function openManualConfirmation(id, { focusConfirm = true } = {}) {
    const state = manualConfirmState[id];
    const origEl = document.getElementById(id);
    const boxEl = document.getElementById(`confirm-box-${id}`);
    const confirmEl = document.getElementById(`${id}-confirm`);
    const badgeEl = document.getElementById(`badge-confirmed-${id}`);
    if (!state || !origEl || !boxEl || !confirmEl) return;

    if (!state.awaitingConfirm) {
        const rawVal = origEl.value.trim().toUpperCase();
        if (!rawVal) return;

        state.pendingOriginalValue = rawVal;
        state.awaitingConfirm = true;
        state.confirmed = false;
        state.confirmedValue = '';

        // Oculta o valor original na tela sem usar type="password" (evita pop-up de salvar senha)
        origEl.value = '•'.repeat(rawVal.length);
        origEl.readOnly = true;
        origEl.classList.add('input-masked-original');
        origEl.classList.remove('input-manual-confirmed');

        if (badgeEl) badgeEl.classList.add('hidden');
        confirmEl.value = '';
        setManualConfirmError(id, '');
        boxEl.classList.remove('hidden');
    }

    if (focusConfirm) {
        setTimeout(() => {
            if (confirmEl) confirmEl.focus();
        }, 25);
    }
}

function cancelManualConfirmation(id) {
    const state = manualConfirmState[id];
    const origEl = document.getElementById(id);
    const boxEl = document.getElementById(`confirm-box-${id}`);
    const confirmEl = document.getElementById(`${id}-confirm`);
    const badgeEl = document.getElementById(`badge-confirmed-${id}`);
    if (!state || !origEl) return;

    if (state.awaitingConfirm) {
        origEl.value = state.pendingOriginalValue;
    }
    origEl.readOnly = false;
    origEl.classList.remove('input-masked-original', 'input-manual-confirmed');

    state.awaitingConfirm = false;
    state.pendingOriginalValue = '';
    state.confirmed = false;
    state.confirmedValue = '';
    state.hadEditKey = true; // Após corrigir, continuará exigindo confirmação

    if (boxEl) boxEl.classList.add('hidden');
    if (confirmEl) confirmEl.value = '';
    if (badgeEl) badgeEl.classList.add('hidden');
    setManualConfirmError(id, '');

    origEl.focus();
    origEl.select();
}

function resetManualFieldState(id, { clearValue = false } = {}) {
    manualConfirmState[id] = createEmptyManualFieldState();
    const origEl = document.getElementById(id);
    const boxEl = document.getElementById(`confirm-box-${id}`);
    const confirmEl = document.getElementById(`${id}-confirm`);
    const badgeEl = document.getElementById(`badge-confirmed-${id}`);

    if (origEl) {
        origEl.readOnly = false;
        origEl.classList.remove('input-masked-original', 'input-manual-confirmed');
        if (clearValue) origEl.value = '';
    }
    if (boxEl) boxEl.classList.add('hidden');
    if (confirmEl) confirmEl.value = '';
    if (badgeEl) badgeEl.classList.add('hidden');
    setManualConfirmError(id, '');
}

function resetAllManualConfirmStates({ clearValues = false } = {}) {
    RECEBIMENTO_FIELD_IDS.forEach((id) => resetManualFieldState(id, { clearValue: clearValues }));
}

function advanceAfterRecebimentoField(id) {
    const modelo = document.getElementById('modelo').value;
    const isException = (window.modelFieldsConfig[modelo] === 2);

    if (id === 'serial') {
        if (isException) document.getElementById('mac').focus();
        else document.getElementById('pon').focus();
    } else if (id === 'pon') {
        document.getElementById('mac').focus();
    } else if (id === 'mac') {
        processRecebimento();
    }
}

function validateManualConfirmation(id, { advanceOnSuccess = true } = {}) {
    const state = manualConfirmState[id];
    const origEl = document.getElementById(id);
    const boxEl = document.getElementById(`confirm-box-${id}`);
    const confirmEl = document.getElementById(`${id}-confirm`);
    const badgeEl = document.getElementById(`badge-confirmed-${id}`);
    const label = RECEBIMENTO_FIELD_LABELS[id] || id.toUpperCase();

    if (!state || !state.awaitingConfirm || !origEl || !confirmEl) return true;

    const confirmVal = confirmEl.value.trim().toUpperCase();
    const originalVal = state.pendingOriginalValue;

    if (!confirmVal) {
        playErrorBeep();
        confirmEl.classList.remove('input-error-shake');
        void confirmEl.offsetWidth;
        confirmEl.classList.add('input-error-shake');
        setTimeout(() => confirmEl.classList.remove('input-error-shake'), 600);
        setManualConfirmError(id, `Digite o ${label} novamente para confirmar.`);
        confirmEl.focus();
        return false;
    }

    if (confirmVal !== originalVal) {
        playErrorBeep();
        confirmEl.classList.remove('input-error-shake');
        void confirmEl.offsetWidth;
        confirmEl.classList.add('input-error-shake');
        setTimeout(() => confirmEl.classList.remove('input-error-shake'), 600);
        setManualConfirmError(id, `Os valores não conferem! Redigite pela etiqueta ou clique em "Corrigir".`);
        showMessage(`🚫 ERRO: A confirmação de ${label} não confere com o valor digitado anteriormente.`, 'error');
        confirmEl.value = '';
        confirmEl.focus();
        return false;
    }

    // Confirmado com sucesso!
    origEl.value = originalVal;
    origEl.readOnly = false;
    origEl.classList.remove('input-masked-original');
    origEl.classList.add('input-manual-confirmed');

    state.awaitingConfirm = false;
    state.pendingOriginalValue = '';
    state.confirmed = true;
    state.confirmedValue = originalVal;

    if (boxEl) boxEl.classList.add('hidden');
    confirmEl.value = '';
    setManualConfirmError(id, '');
    if (badgeEl) badgeEl.classList.remove('hidden');
    hideMessage();

    if (advanceOnSuccess) {
        setTimeout(() => advanceAfterRecebimentoField(id), 50);
    }
    return true;
}

function setupEventListeners() {
    const form = document.getElementById('form-recebimento');

    if (form) {
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            processRecebimento();
        });
    }

    RECEBIMENTO_FIELD_IDS.forEach((id) => {
        const el = document.getElementById(id);
        const confirmEl = document.getElementById(`${id}-confirm`);
        const btnOk = document.querySelector(`[data-confirm-ok="${id}"]`);
        const btnCancel = document.querySelector(`[data-confirm-cancel="${id}"]`);

        if (el) {
            el.addEventListener('keydown', (e) => {
                const state = manualConfirmState[id];

                // Se já está aguardando confirmação, redireciona Enter/Tab para o campo de confirmação
                if (state.awaitingConfirm) {
                    if (e.key === 'Enter' || e.keyCode === 13 || e.key === 'Tab' || e.keyCode === 9) {
                        e.preventDefault();
                        if (confirmEl) confirmEl.focus();
                    }
                    return;
                }

                if (e.key === 'Enter' || e.keyCode === 13 || e.key === 'Tab' || e.keyCode === 9) {
                    e.preventDefault();
                    if (needsManualConfirmation(id)) {
                        openManualConfirmation(id, { focusConfirm: true });
                        return;
                    }
                    setTimeout(() => advanceAfterRecebimentoField(id), 50);
                    return;
                }

                if (e.key === 'Backspace' || e.key === 'Delete') {
                    state.hadEditKey = true;
                    return;
                }

                if (e.key && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && /^[a-zA-Z0-9]$/.test(e.key)) {
                    const now = performance.now();
                    state.timestamps.push(now);
                    state.lastKeydownTime = now;
                }
            });

            el.addEventListener('input', () => {
                const state = manualConfirmState[id];
                if (state.awaitingConfirm) return;

                const currentVal = el.value.trim().toUpperCase();
                if (!currentVal) {
                    resetManualFieldState(id);
                    return;
                }

                // Se o operador alterou um campo que já havia sido confirmado, invalida a confirmação
                if (state.confirmed && currentVal !== state.confirmedValue) {
                    state.confirmed = false;
                    state.confirmedValue = '';
                    state.hadEditKey = true;
                    el.classList.remove('input-manual-confirmed');
                    const badgeEl = document.getElementById(`badge-confirmed-${id}`);
                    if (badgeEl) badgeEl.classList.add('hidden');
                }

                // Fallback para teclados virtuais/IME onde keydown pode não registrar tecla imprimível
                const now = performance.now();
                if (now - state.lastKeydownTime > 35 && currentVal.length > state.timestamps.length) {
                    state.timestamps.push(now);
                }
            });

            // Ao sair do campo com mouse/clique após digitar manualmente, abre a confirmação na hora
            el.addEventListener('blur', () => {
                setTimeout(() => {
                    const activeTab = document.querySelector('.tab-content.active');
                    if (!activeTab || activeTab.id !== 'recebimento') return;

                    const active = document.activeElement;
                    if (active && (
                        active.id === 'btn-limpar' ||
                        active.id === 'modelo' ||
                        active.id === `${id}-confirm` ||
                        active.hasAttribute('data-confirm-cancel')
                    )) {
                        return;
                    }

                    const state = manualConfirmState[id];
                    if (!state.awaitingConfirm && needsManualConfirmation(id)) {
                        const movedInsideForm = active && (
                            active.id === 'serial' ||
                            active.id === 'pon' ||
                            active.id === 'mac' ||
                            active.id === 'btn-receber'
                        );
                        openManualConfirmation(id, { focusConfirm: Boolean(movedInsideForm) });
                    }
                }, 60);
            });

            // Impede copiar/recortar o valor original enquanto estiver oculto para confirmação
            ['copy', 'cut'].forEach((evt) => {
                el.addEventListener(evt, (e) => {
                    if (manualConfirmState[id].awaitingConfirm) {
                        e.preventDefault();
                    }
                });
            });
        }

        if (confirmEl) {
            confirmEl.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.keyCode === 13 || e.key === 'Tab' || e.keyCode === 9) {
                    e.preventDefault();
                    validateManualConfirmation(id, { advanceOnSuccess: true });
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelManualConfirmation(id);
                }
            });

            confirmEl.addEventListener('input', () => {
                setManualConfirmError(id, '');
            });
        }

        if (btnOk) {
            btnOk.addEventListener('click', () => {
                validateManualConfirmation(id, { advanceOnSuccess: true });
            });
        }

        if (btnCancel) {
            btnCancel.addEventListener('click', () => {
                cancelManualConfirmation(id);
            });
        }
    });

    document.getElementById('btn-modal-ok').addEventListener('click', confirmSegregar);
    document.getElementById('modelo').addEventListener('change', updateFormFields);

    const btnLimpar = document.getElementById('btn-limpar');
    if (btnLimpar) {
        btnLimpar.addEventListener('click', () => {
            resetAllManualConfirmStates({ clearValues: true });
            hideMessage();
            document.getElementById('serial').focus();
        });
    }
}

// ============================================================
// TRAVA E AVISO NA TELA DE CARACTERES ESPECIAIS EM CAMPOS DE DADOS
// ============================================================
let specialCharToastTimeout = null;

function playErrorBeep() {
    try {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;
        const ctx = new AudioContext();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(280, ctx.currentTime);
        osc.frequency.setValueAtTime(180, ctx.currentTime + 0.1);
        gain.gain.setValueAtTime(0.25, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.01, ctx.currentTime + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.25);
    } catch (e) {
        // Ignora silenciosamente se o navegador restringir áudio antes do primeiro clique
    }
}

function notifySpecialCharError(inputElement, charInfo = '') {
    // Este aviso visual (toast), aviso sonoro (bip) e destaque são para o Recebimento de Unidades
    const activeTab = document.querySelector('.tab-content.active');
    const isRecebimentoTab = activeTab && activeTab.id === 'recebimento';
    const isRecebimentoInput = inputElement && (
        inputElement.id === 'serial' ||
        inputElement.id === 'pon' ||
        inputElement.id === 'mac' ||
        inputElement.id === 'serial-confirm' ||
        inputElement.id === 'pon-confirm' ||
        inputElement.id === 'mac-confirm'
    );

    if (!isRecebimentoTab || !isRecebimentoInput) {
        return;
    }

    // 1. Toca bip sonoro de alerta de erro
    playErrorBeep();

    // 2. Destaca visualmente o campo com tremor e borda vermelha
    if (inputElement) {
        inputElement.classList.remove('input-error-shake');
        void inputElement.offsetWidth; // Força reflow para reiniciar animação
        inputElement.classList.add('input-error-shake');
        setTimeout(() => {
            if (inputElement) inputElement.classList.remove('input-error-shake');
        }, 600);
    }

    // 3. Exibe aviso flutuante destacado no topo da tela (Toast Notification)
    let toast = document.getElementById('special-char-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'special-char-toast';
        document.body.appendChild(toast);
    }

    let msgDetalhe = 'Caracteres especiais não são permitidos!';
    if (charInfo && typeof charInfo === 'string' && charInfo.length === 1) {
        msgDetalhe = `O caractere "${escapeHtml(charInfo)}" é proibido!`;
    }

    toast.innerHTML = `
        <div style="display: flex; align-items: center; gap: 14px;">
            <span style="font-size: 1.6rem; line-height: 1;">🚫</span>
            <div>
                <strong style="display: block; font-size: 1rem; color: #fff; letter-spacing: 0.5px;">CARACTERE ESPECIAL BLOQUEADO</strong>
                <span style="font-size: 0.85rem; color: #fecdd3; font-weight: 500;">${msgDetalhe} Digite ou bipe apenas letras e números.</span>
            </div>
        </div>
    `;

    toast.className = 'toast-notification show';

    if (specialCharToastTimeout) clearTimeout(specialCharToastTimeout);
    specialCharToastTimeout = setTimeout(() => {
        toast.classList.remove('show');
    }, 3500);

    // 4. Também atualiza a área de mensagens da aba Recebimento
    showMessage('🚫 ERRO: Caractere especial não permitido! Apenas letras e números são aceitos.', 'error');
}

function notifyPasteBlockedError(inputElement) {
    const activeTab = document.querySelector('.tab-content.active');
    const isRecebimentoTab = activeTab && activeTab.id === 'recebimento';
    if (!isRecebimentoTab) return;

    playErrorBeep();

    if (inputElement) {
        inputElement.classList.remove('input-error-shake');
        void inputElement.offsetWidth;
        inputElement.classList.add('input-error-shake');
        setTimeout(() => {
            if (inputElement) inputElement.classList.remove('input-error-shake');
        }, 600);
    }

    let toast = document.getElementById('special-char-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'special-char-toast';
        document.body.appendChild(toast);
    }

    toast.innerHTML = `
        <div style="display: flex; align-items: center; gap: 14px;">
            <span style="font-size: 1.6rem; line-height: 1;">🚫</span>
            <div>
                <strong style="display: block; font-size: 1rem; color: #fff; letter-spacing: 0.5px;">COLAR (CTRL+V) BLOQUEADO</strong>
                <span style="font-size: 0.85rem; color: #fecdd3; font-weight: 500;">Não é permitido colar no Recebimento. Bipe com o leitor ou digite pela etiqueta.</span>
            </div>
        </div>
    `;

    toast.className = 'toast-notification show';

    if (specialCharToastTimeout) clearTimeout(specialCharToastTimeout);
    specialCharToastTimeout = setTimeout(() => {
        toast.classList.remove('show');
    }, 3500);

    showMessage('🚫 ERRO: Colar (Ctrl+V) não é permitido no Recebimento. Bipe ou digite o código.', 'error');
}

function applyDataFieldLock(inputElement, allowedType = 'alphanumeric', options = {}) {
    if (!inputElement) return;
    const blockPaste = Boolean(options && options.blockPaste);

    const sanitize = (val) => {
        if (!val) return '';
        if (allowedType === 'alphanumeric') {
            return val.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
        } else if (allowedType === 'model-name') {
            return val.replace(/[^a-zA-Z0-9\s-]/g, '').toUpperCase();
        } else if (allowedType === 'rule-prefix') {
            return val.replace(/[^a-zA-Z0-9,\s]/g, '').toUpperCase();
        } else if (allowedType === 'username') {
            return val.replace(/[^a-zA-Z.]/g, '').toUpperCase();
        }
        return val;
    };

    // Intercepta beforeinput quando suportado (bloqueia antes da inserção)
    inputElement.addEventListener('beforeinput', (e) => {
        if (blockPaste && (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop')) {
            e.preventDefault();
            notifyPasteBlockedError(inputElement);
            return;
        }
        if (!e.data) return;
        let hasInvalid = false;
        if (allowedType === 'alphanumeric') {
            hasInvalid = /[^a-zA-Z0-9]/.test(e.data);
        } else if (allowedType === 'model-name') {
            hasInvalid = /[^a-zA-Z0-9\s-]/.test(e.data);
        } else if (allowedType === 'rule-prefix') {
            hasInvalid = /[^a-zA-Z0-9,\s]/.test(e.data);
        } else if (allowedType === 'username') {
            hasInvalid = /[^a-zA-Z.]/.test(e.data);
        }
        if (hasInvalid) {
            e.preventDefault();
            notifySpecialCharError(inputElement, e.data);
        }
    });

    // Bloqueia teclas com caracteres especiais diretamente ao digitar
    inputElement.addEventListener('keypress', (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey || e.key.length > 1) return;
        
        let isValid = false;
        if (allowedType === 'alphanumeric') {
            isValid = /^[a-zA-Z0-9]$/.test(e.key);
        } else if (allowedType === 'model-name') {
            isValid = /^[a-zA-Z0-9\s-]$/.test(e.key);
        } else if (allowedType === 'rule-prefix') {
            isValid = /^[a-zA-Z0-9,\s]$/.test(e.key);
        } else if (allowedType === 'username') {
            isValid = /^[a-zA-Z.]$/.test(e.key);
        }

        if (!isValid) {
            e.preventDefault();
            notifySpecialCharError(inputElement, e.key);
        }
    });

    // Sanitiza em tempo real e notifica se houve caractere especial (barcode scanners, autocompletes, teclados virtuais)
    inputElement.addEventListener('input', () => {
        if (inputElement.readOnly && inputElement.classList.contains('input-masked-original')) {
            return;
        }
        const cleaned = sanitize(inputElement.value);
        if (inputElement.value !== cleaned) {
            const start = inputElement.selectionStart;
            inputElement.value = cleaned;
            if (start !== null) inputElement.setSelectionRange(start, start);
            notifySpecialCharError(inputElement);
        }
    });

    // Sanitiza ou bloqueia colagens (paste) e arrastar/soltar (drop)
    inputElement.addEventListener('paste', (e) => {
        e.preventDefault();
        if (blockPaste) {
            notifyPasteBlockedError(inputElement);
            return;
        }
        const text = (e.clipboardData || window.clipboardData).getData('text');
        const cleaned = sanitize(text);
        if (text !== cleaned) {
            notifySpecialCharError(inputElement);
        }
        const start = inputElement.selectionStart || 0;
        const end = inputElement.selectionEnd || 0;
        const currentVal = inputElement.value;
        inputElement.value = currentVal.substring(0, start) + cleaned + currentVal.substring(end);
        inputElement.setSelectionRange(start + cleaned.length, start + cleaned.length);
        inputElement.dispatchEvent(new Event('input', { bubbles: true }));
    });

    if (blockPaste) {
        inputElement.addEventListener('drop', (e) => {
            e.preventDefault();
            notifyPasteBlockedError(inputElement);
        });
    }
}

function setupDataFieldLocks() {
    // 1. Recebimento de Unidades (campos principais e de confirmação — Ctrl+V/paste bloqueado)
    applyDataFieldLock(document.getElementById('serial'), 'alphanumeric', { blockPaste: true });
    applyDataFieldLock(document.getElementById('pon'), 'alphanumeric', { blockPaste: true });
    applyDataFieldLock(document.getElementById('mac'), 'alphanumeric', { blockPaste: true });
    applyDataFieldLock(document.getElementById('serial-confirm'), 'alphanumeric', { blockPaste: true });
    applyDataFieldLock(document.getElementById('pon-confirm'), 'alphanumeric', { blockPaste: true });
    applyDataFieldLock(document.getElementById('mac-confirm'), 'alphanumeric', { blockPaste: true });

    // 2. Expedição Pintura
    applyDataFieldLock(document.getElementById('exp-scan-input'), 'alphanumeric');
    applyDataFieldLock(document.getElementById('gar-scan-input'), 'alphanumeric');

    // 3. Retorno de Pintura
    applyDataFieldLock(document.getElementById('retorno-scan-input'), 'alphanumeric');

    // 4. Consulta de Unidades
    applyDataFieldLock(document.getElementById('consulta-input-termo'), 'alphanumeric');

    // 5. Edição de Séries da Unidade
    applyDataFieldLock(document.getElementById('edit-unit-serial'), 'alphanumeric');
    applyDataFieldLock(document.getElementById('edit-unit-gpon'), 'alphanumeric');
    applyDataFieldLock(document.getElementById('edit-unit-mac'), 'alphanumeric');
}

function updateFormFields() {
    const modelo = document.getElementById('modelo').value;
    const isException = (window.modelFieldsConfig[modelo] === 2);
    const groupPon = document.getElementById('group-pon');
    if (groupPon) {
        if (isException) {
            groupPon.style.display = 'none';
            resetManualFieldState('pon', { clearValue: true });
        } else {
            groupPon.style.display = 'block';
        }
    }
}

function showMessage(text, type) {
    const msgEl = document.getElementById('status-message');
    msgEl.textContent = text;
    msgEl.className = 'status-message status-' + type;
    msgEl.classList.remove('hidden');
}

function hideMessage() {
    document.getElementById('status-message').classList.add('hidden');
}

function validateModelFields(modelo, serial, pon, mac) {
    const isException = (window.modelFieldsConfig[modelo] === 2);
    const rules = window.modelRulesConfig[modelo] || {};

    const checkPrefix = (value, prefixStr) => {
        if (!prefixStr) return true;
        const prefixes = prefixStr.split(',').map(p => p.trim()).filter(Boolean);
        if (prefixes.length === 0) return true;
        return prefixes.some(p => value.startsWith(p));
    };

    if (!checkPrefix(serial, rules.serial))
        return { valid: false, error: 'SERIAL deve iniciar com: ' + rules.serial };
    if (!isException && !checkPrefix(pon, rules.pon))
        return { valid: false, error: 'PON ID deve iniciar com: ' + rules.pon };
    if (!checkPrefix(mac, rules.mac))
        return { valid: false, error: 'MAC deve iniciar com: ' + rules.mac };

    if (modelo === "BC-UM221E") {
        if (serial.length >= 6) {
            const last6Serial = serial.slice(-6);
            if (!mac.endsWith(last6Serial))
                return { valid: false, error: "Para BC-UM221E, os ultimos 6 caracteres do MAC devem ser iguais aos ultimos 6 do SERIAL." };
        }
    } else if (modelo === "BCSKV630") {
        if (serial.length >= 6) {
            const last6Serial = serial.slice(-6);
            const prefixes = rules.mac ? rules.mac.split(',').map(p => p.trim()).filter(Boolean) : ["149448"];
            const matchesAnyPrefix = prefixes.some(p => mac.startsWith(p + last6Serial));
            if (!matchesAnyPrefix)
                return { valid: false, error: `Para BCSKV630, o MAC deve ser (${prefixes.join(' ou ')}) seguido dos ultimos 6 caracteres do SERIAL.` };
        }
    } else if (modelo === "NP7287") {
        if (pon.length >= 6) {
            const last6Pon = pon.slice(-6);
            if (!mac.endsWith(last6Pon))
                return { valid: false, error: "Para NP7287, o MAC deve terminar com os mesmos ultimos caracteres do PON ID." };
        }
    } else if (modelo === "ZXHN F6600P") {
        const sIs3 = serial.startsWith("ZTE3");
        const sIsGD = serial.startsWith("ZTEGD");
        const pIs3 = pon.startsWith("ZTE3");
        const pIsGD = pon.startsWith("ZTEGD");
        if (sIs3 && pIs3) return { valid: false, error: "SERIAL e PON ID nao podem comecar ambos com ZTE3." };
        if (sIsGD && pIsGD) return { valid: false, error: "SERIAL e PON ID nao podem comecar ambos com ZTEGD." };
    }

    if (mac.length !== 12)
        return { valid: false, error: "O MAC bipado deve ter exatamente 12 caracteres (apenas letras e numeros)." };

    return { valid: true };
}

async function checkDuplicity(s, p, m) {
    // 1. Check local browser cache
    const keys = await dbRecebidos.keys();
    for (const key of keys) {
        const item = await dbRecebidos.getItem(key);
        const vals = [item.serial, item.pon, item.mac].filter(Boolean);
        if ([s, p, m].some(v => v && vals.includes(v))) {
            return item;
        }
    }
    // 2. Check PostgreSQL backend
    try {
        const q = `${SERVER_URL.replace(/\/$/, '')}/api/recebimentos/check?serial=${encodeURIComponent(s || '')}&pon=${encodeURIComponent(p || '')}&mac=${encodeURIComponent(m || '')}`;
        const res = await fetch(q);
        if (res.ok) {
            const json = await res.json();
            if (json.duplicate) {
                return {
                    serial: json.data.serial,
                    pon: json.data.pon,
                    mac: json.data.mac,
                    dataHora: json.data.datahora
                };
            }
        }
    } catch (err) {
        console.error('Backend duplicity check failed:', err);
    }
    return null;
}

async function checkPreAlertaOnServer(value) {
    if (!value) return null;
    try {
        const q = `${SERVER_URL.replace(/\/$/, '')}/api/pre-alerta/check?value=${encodeURIComponent(value)}`;
        const res = await fetch(q);
        if (res.ok) {
            const json = await res.json();
            if (json.found) return json.data;
        }
    } catch (err) {
        console.error('Failed to check pre-alerta on server:', err);
    }
    return null;
}

async function processRecebimento() {
    if (isProcessingRecebimento) return;
    isProcessingRecebimento = true;

    const btnReceber = document.getElementById('btn-receber');
    if (btnReceber) btnReceber.disabled = true;

    try {
        hideMessage();
        const modelo = document.getElementById('modelo').value;
        const isException = (window.modelFieldsConfig[modelo] === 2);

        // Garantia final: nenhum campo digitado manualmente pode ser recebido sem confirmação dupla
        const activeFieldIds = isException ? ['serial', 'mac'] : ['serial', 'pon', 'mac'];
        for (const fieldId of activeFieldIds) {
            const state = manualConfirmState[fieldId];
            const label = RECEBIMENTO_FIELD_LABELS[fieldId] || fieldId.toUpperCase();
            if (state.awaitingConfirm) {
                const confirmEl = document.getElementById(`${fieldId}-confirm`);
                if (confirmEl && confirmEl.value.trim()) {
                    const ok = validateManualConfirmation(fieldId, { advanceOnSuccess: false });
                    if (!ok) {
                        isProcessingRecebimento = false;
                        if (btnReceber) btnReceber.disabled = false;
                        return;
                    }
                } else {
                    showMessage(`⌨️ Confirme o campo ${label} digitado manualmente antes de receber a unidade.`, 'warning');
                    if (confirmEl) confirmEl.focus();
                    isProcessingRecebimento = false;
                    if (btnReceber) btnReceber.disabled = false;
                    return;
                }
            } else if (needsManualConfirmation(fieldId)) {
                openManualConfirmation(fieldId, { focusConfirm: true });
                showMessage(`⌨️ Digitação manual detectada em ${label}. Redigite o valor pela etiqueta para confirmar.`, 'warning');
                isProcessingRecebimento = false;
                if (btnReceber) btnReceber.disabled = false;
                return;
            }
        }

        let serial = document.getElementById('serial').value.trim().toUpperCase();
        let pon = isException ? '' : document.getElementById('pon').value.trim().toUpperCase();
        let mac = document.getElementById('mac').value.trim().toUpperCase();

        if (serial === 'N/A') serial = '';
        if (mac === 'N/A') mac = '';
        if (pon === 'N/A') pon = '';

        if (!serial || (!isException && !pon) || !mac) {
            showMessage('Preencha todos os campos necessários para receber a unidade.', 'error');
            isProcessingRecebimento = false;
            if (btnReceber) btnReceber.disabled = false;
            if (!serial) document.getElementById('serial').focus();
            else if (!pon && !isException) document.getElementById('pon').focus();
            else if (!mac) document.getElementById('mac').focus();
            return;
        }

        if (/[^A-Z0-9]/.test(serial)) {
            const el = document.getElementById('serial');
            notifySpecialCharError(el);
            showMessage('🚫 ERRO: O SERIAL contém caracteres especiais. Apenas letras e números são permitidos.', 'error');
            isProcessingRecebimento = false;
            if (btnReceber) btnReceber.disabled = false;
            return;
        }
        if (!isException && /[^A-Z0-9]/.test(pon)) {
            const el = document.getElementById('pon');
            notifySpecialCharError(el);
            showMessage('🚫 ERRO: O PON ID contém caracteres especiais. Apenas letras e números são permitidos.', 'error');
            isProcessingRecebimento = false;
            if (btnReceber) btnReceber.disabled = false;
            return;
        }
        if (/[^A-Z0-9]/.test(mac)) {
            const el = document.getElementById('mac');
            notifySpecialCharError(el);
            showMessage('🚫 ERRO: O MAC contém caracteres especiais. Apenas letras e números são permitidos.', 'error');
            isProcessingRecebimento = false;
            if (btnReceber) btnReceber.disabled = false;
            return;
        }

        if (serial === mac) {
            showMessage('ERRO: O SERIAL e o MAC nao podem ser iguais. Limpe o campo e bipe novamente.', 'error');
            isProcessingRecebimento = false;
            if (btnReceber) btnReceber.disabled = false;
            return;
        }
        if (!isException && (serial === pon || pon === mac)) {
            showMessage('ERRO: SERIAL, PON e MAC devem ser valores diferentes. Verifique a bipagem.', 'error');
            isProcessingRecebimento = false;
            if (btnReceber) btnReceber.disabled = false;
            return;
        }

        const validacao = validateModelFields(modelo, serial, pon, mac);
        if (!validacao.valid) {
            showMessage('ERRO: ' + validacao.error, 'error');
            isProcessingRecebimento = false;
            if (btnReceber) btnReceber.disabled = false;
            return;
        }

        // Validate duplicate status and pre-alerta match in a single HTTP request!
        const validateUrl = `${SERVER_URL.replace(/\/$/, '')}/api/recebimentos/validate?serial=${encodeURIComponent(serial)}&pon=${encodeURIComponent(pon)}&mac=${encodeURIComponent(mac)}`;
        const valRes = await fetch(validateUrl);
        if (!valRes.ok) throw new Error('Validation failed');
        const validation = await valRes.json();

        // 1. Check duplicate
        if (validation.duplicate) {
            const dup = validation.duplicateData;
            const dateStr = new Date(dup.data_hora).toLocaleString('pt-BR');
            const isSucataUnit = validation.isSucata || String(dup.status || '').trim().toUpperCase() === 'SUCATA';
            playErrorBeep();
            if (isSucataUnit) {
                showMessage('🚫 BLOQUEADO: UNIDADE RECEBIDA COMO SUCATA (' + dateStr + ') — Não pode ser recebida no Recebimento Normal!', 'error');
            } else {
                showMessage('UNIDADE JA RECEBIDA (' + dateStr + ')', 'error');
            }
            resetAllManualConfirmStates({ clearValues: true });
            document.getElementById('serial').focus();
            isProcessingRecebimento = false;
            if (btnReceber) btnReceber.disabled = false;
            return;
        }

        // 2. Setup unit data
        const unitData = {
            id: Date.now().toString(),
            modelo,
            serial,
            pon,
            mac,
            dataHora: new Date().toISOString(),
            usuario: currentUser ? currentUser.username : 'DESCONHECIDO'
        };

        // 3. Check pre-alerta match
        if (validation.preAlertaMatch) {
            const preAlertaMatch = validation.preAlertaMatch;
            unitData.noPreAlerta = true;
            unitData.matchedValue = validation.matchedValue;
            unitData.codigo = preAlertaMatch.codigo;
            unitData.descricao = preAlertaMatch.descricao;
            unitData.fabricante = preAlertaMatch.fabricante;
            const saveRes = await saveRecebimento(unitData);
            if (saveRes && saveRes.destinoMsg) {
                const statusClass = saveRes.destinoTipo || 'laboratorio';
                showMessage(saveRes.destinoMsg, statusClass);
                setTimeout(hideMessage, 5000);
            } else if (validation.reentry) {
                showMessage('RECEBIDO (REENTRADA)', 'success');
                setTimeout(hideMessage, 3000);
            } else {
                showMessage('RECEBIDO', 'success');
                setTimeout(hideMessage, 2000);
            }
            isProcessingRecebimento = false;
            if (btnReceber) btnReceber.disabled = false;
        } else {
            unitData.noPreAlerta = false;
            currentPendingUnit = unitData;
            document.getElementById('modal-segregar').classList.remove('hidden');
        }
    } catch (err) {
        console.error(err);
        isProcessingRecebimento = false;
        if (btnReceber) btnReceber.disabled = false;
    }
}

async function confirmSegregar() {
    const unit = currentPendingUnit;
    if (unit) {
        currentPendingUnit = null; // Clear immediately to prevent race conditions
        const btnOk = document.getElementById('btn-modal-ok');
        if (btnOk) btnOk.disabled = true; // Disable button immediately to prevent double clicks
        
        try {
            await saveRecebimento(unit);
        } finally {
            if (btnOk) btnOk.disabled = false;
        }
    }
    document.getElementById('modal-segregar').classList.add('hidden');
    isProcessingRecebimento = false;
    const btnReceber = document.getElementById('btn-receber');
    if (btnReceber) btnReceber.disabled = false;
}

async function saveRecebimento(unitData) {
    resetAllManualConfirmStates({ clearValues: true });
    document.getElementById('serial').focus();

    // send to backend to persist in Postgres
    let serverResponse = null;
    try {
        const resp = await fetch((SERVER_URL.replace(/\/$/, '') + '/api/recebimentos'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(unitData)
        });
        if (resp.ok) {
            serverResponse = await resp.json();
            if (serverResponse && serverResponse.super_user) {
                unitData.super_user = serverResponse.super_user;
                unitData.Super_User = serverResponse.super_user;
            }
        }
    } catch (err) {
        console.warn('Failed to send recebimento to server:', err);
    }

    await dbRecebidos.setItem(unitData.id, unitData);
    await updateCounters();
    await loadRecentRecebimentos();

    return serverResponse;
}

async function updateCounters() {
    let countPreAlerta = 0;
    let countFora = 0;
    const todayStr = new Date().toDateString();
    const keys = await dbRecebidos.keys();
    for (const key of keys) {
        const item = await dbRecebidos.getItem(key);
        const isSucata = item && String(item.status || '').trim().toUpperCase() === 'SUCATA';
        if (item && !isSucata && item.dataHora && new Date(item.dataHora).toDateString() === todayStr) {
            if (item.noPreAlerta) countPreAlerta++;
            else countFora++;
        }
    }
    document.getElementById('count-pre-alerta').textContent = countPreAlerta;
    document.getElementById('count-fora').textContent = countFora;
}

async function loadRecentRecebimentos() {
    const keys = await dbRecebidos.keys();
    let all = [];
    for (const key of keys) {
        const item = await dbRecebidos.getItem(key);
        if (item && String(item.status || '').trim().toUpperCase() !== 'SUCATA') {
            all.push(item);
        }
    }

    all.sort((a, b) => new Date(b.dataHora) - new Date(a.dataHora));
    const recent = all.slice(0, 5);
    const listEl = document.getElementById('recent-list');
    listEl.innerHTML = '';

    recent.forEach(item => {
        const li = document.createElement('li');
        li.className = 'recent-item ' + (item.noPreAlerta ? 'pre-alerta' : 'segregado');
        const dateStr = new Date(item.dataHora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        const superUserVal = item.super_user || item.Super_User;
        let superUserBadge = '';
        if (superUserVal === 'Sim') {
            superUserBadge = `<span class="badge" style="background: rgba(245, 158, 11, 0.2); color: #fbbf24; border: 1px solid #f59e0b;">LABORATÓRIO</span>`;
        } else if (superUserVal === 'Não') {
            superUserBadge = `<span class="badge" style="background: rgba(59, 130, 246, 0.2); color: #60a5fa; border: 1px solid #3b82f6;">ENGENHARIA</span>`;
        }

        li.innerHTML = `
            <div class="recent-item-info">
                <strong>${item.serial}</strong>
                <span>${item.modelo}</span>
                <span style="color: var(--text-secondary)">${dateStr}</span>
                <span style="color: var(--primary-color); font-size: 0.8rem;">${item.usuario || ''}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
                ${superUserBadge}
                <span class="badge ${item.noPreAlerta ? 'badge-success' : 'badge-danger'}">
                    ${item.noPreAlerta ? 'PRE-ALERTA' : 'SEGREGADO'}
                </span>
                <button type="button" class="btn btn-secondary btn-icon" onclick="handleEditarRecentRecebimento('${escapeHtml(item.serial)}')" title="Editar Séries" style="padding: 4px 8px; font-size: 0.8rem; background: rgba(59, 130, 246, 0.2); border-color: rgba(59, 130, 246, 0.4); color: #93c5fd;">
                    ✏️
                </button>
            </div>
        `;
        listEl.appendChild(li);
    });
}

// ============================================================
// Reports Export
// ============================================================
function getReportDateRange() {
    const startVal = document.getElementById('report-date-start').value;
    const endVal = document.getElementById('report-date-end').value;
    return {
        start: startVal ? new Date(startVal + 'T00:00:00') : null,
        end: endVal ? new Date(endVal + 'T23:59:59') : null
    };
}

function isWithinRange(dateStr, start, end) {
    const d = new Date(dateStr);
    if (start && d < start) return false;
    if (end && d > end) return false;
    return true;
}

function setupReportListeners() {
    document.getElementById('btn-export-prealerta').addEventListener('click', async () => {
        const startVal = document.getElementById('report-date-start').value;
        const endVal = document.getElementById('report-date-end').value;
        const modeloVal = document.getElementById('report-modelo').value;
        
        let url = `${SERVER_URL.replace(/\/$/, '')}/api/recebimentos/report?noPreAlerta=true`;
        if (startVal) url += `&start=${startVal}`;
        if (endVal) url += `&end=${endVal}`;
        if (modeloVal) url += `&modelo=${encodeURIComponent(modeloVal)}`;

        try {
            const res = await fetch(url);
            if (!res.ok) throw new Error('Failed to fetch report');
            const rows = await res.json();
            
            if (rows.length === 0) { alert("Nenhum dado encontrado para exportar nesse periodo."); return; }
            
            const data = rows.map((item, index) => ({
                ID: index + 1,
                Fabricante: item.fabricante || '',
                Modelo: item.modelo || '',
                "Serial Number": item.serial_number || '',
                "GPON ID": item.gpon_id || '',
                MAC: item.mac || '',
                "Serial_Pre_Alerta": item.matched_value || '',
                "Super_User": item.super_user || '',
                "Usuário": item.usuario || '',
                Data_Hora: new Date(item.data_hora).toLocaleString('pt-BR'),
                "Código": item.codigo || '',
                "Descrição": item.descricao || '',
                Status: item.status || 'Recebida'
            }));

            const worksheet = XLSX.utils.json_to_sheet(data);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, "Recebidos Pre-Alerta");
            XLSX.writeFile(workbook, "relatorio_pre_alerta.xlsx");
        } catch (err) {
            console.error(err);
            alert('Erro ao carregar dados do relatorio.');
        }
    });

    document.getElementById('btn-export-fora').addEventListener('click', async () => {
        const startVal = document.getElementById('report-date-start').value;
        const endVal = document.getElementById('report-date-end').value;
        const modeloVal = document.getElementById('report-modelo').value;
        
        let url = `${SERVER_URL.replace(/\/$/, '')}/api/recebimentos/report?noPreAlerta=false`;
        if (startVal) url += `&start=${startVal}`;
        if (endVal) url += `&end=${endVal}`;
        if (modeloVal) url += `&modelo=${encodeURIComponent(modeloVal)}`;

        try {
            const res = await fetch(url);
            if (!res.ok) throw new Error('Failed to fetch report');
            const rows = await res.json();
            
            if (rows.length === 0) { alert("Nenhum dado encontrado para exportar nesse periodo."); return; }
            
            const data = rows.map((item, index) => ({
                ID: index + 1,
                Fabricante: item.fabricante || '',
                Modelo: item.modelo || '',
                "Serial Number": item.serial_number || '',
                "GPON ID": item.gpon_id || '',
                MAC: item.mac || '',
                "Serial_Pre_Alerta": item.matched_value || '',
                "Super_User": item.super_user || '',
                "Usuário": item.usuario || '',
                Data_Hora: new Date(item.data_hora).toLocaleString('pt-BR'),
                Status: item.status || 'Recebida'
            }));

            const worksheet = XLSX.utils.json_to_sheet(data);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, "Recebidos Fora Pre-Alerta");
            XLSX.writeFile(workbook, "relatorio_fora_pre_alerta.xlsx");
        } catch (err) {
            console.error(err);
            alert('Erro ao carregar dados do relatorio.');
        }
    });

    document.getElementById('btn-export-exp-pintura').addEventListener('click', async () => {
        const startVal = document.getElementById('report-date-start').value;
        const endVal = document.getElementById('report-date-end').value;
        const modeloVal = document.getElementById('report-modelo').value;
        
        let url = `${SERVER_URL.replace(/\/$/, '')}/api/expedicao-pintura/report?`;
        if (startVal) url += `&start=${startVal}`;
        if (endVal) url += `&end=${endVal}`;
        if (modeloVal) url += `&modelo=${encodeURIComponent(modeloVal)}`;

        try {
            const res = await fetch(url);
            if (!res.ok) throw new Error('Failed to fetch report');
            const rows = await res.json();
            
            if (rows.length === 0) { alert("Nenhum dado encontrado para exportar nesse periodo."); return; }
            
            const data = rows.map((item, index) => ({
                ID: index + 1,
                "Código Pallet": item.codigo_pallet || '',
                "Status Pallet": item.pallet_status || '',
                "Data Criação Pallet": item.data_criacao ? new Date(item.data_criacao).toLocaleString('pt-BR') : '',
                "Data Fechamento Pallet": (item.pallet_status === 'FECHADO' && item.data_fechamento) ? new Date(item.data_fechamento).toLocaleString('pt-BR') : '',
                Fabricante: item.fabricante || '',
                Modelo: item.modelo || '',
                "Serial Number": item.serial_number || '',
                "GPON ID": item.gpon_id || '',
                MAC: item.mac || '',
                "Usuário Bipagem": item.usuario || '',
                "Data Bipagem": item.data_bipagem ? new Date(item.data_bipagem).toLocaleString('pt-BR') : '',
                "Status Item": item.status || ''
            }));

            const worksheet = XLSX.utils.json_to_sheet(data);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, "Itens Expedição Pintura");
            XLSX.writeFile(workbook, "relatorio_expedicao_pintura.xlsx");
        } catch (err) {
            console.error(err);
            alert('Erro ao carregar dados do relatorio.');
        }
    });

    const btnExpGarantia = document.getElementById('btn-export-exp-garantia');
    if (btnExpGarantia) {
        btnExpGarantia.addEventListener('click', async () => {
            const startVal = document.getElementById('report-date-start').value;
            const endVal = document.getElementById('report-date-end').value;
            const modeloVal = document.getElementById('report-modelo').value;
            
            let url = `${SERVER_URL.replace(/\/$/, '')}/api/expedicao-garantia/report?`;
            if (startVal) url += `&start=${startVal}`;
            if (endVal) url += `&end=${endVal}`;
            if (modeloVal) url += `&modelo=${encodeURIComponent(modeloVal)}`;

            try {
                const res = await fetch(url);
                if (!res.ok) throw new Error('Failed to fetch report');
                const rows = await res.json();
                
                if (rows.length === 0) { alert("Nenhum dado encontrado para exportar nesse período."); return; }
                
                const data = rows.map((item, index) => ({
                    ID: index + 1,
                    "Código Pallet": item.codigo_pallet || '',
                    "Status Pallet": item.pallet_status || '',
                    "Data Criação Pallet": item.data_criacao ? new Date(item.data_criacao).toLocaleString('pt-BR') : '',
                    "Data Fechamento Pallet": (item.pallet_status === 'FECHADO' && item.data_fechamento) ? new Date(item.data_fechamento).toLocaleString('pt-BR') : '',
                    Fabricante: item.fabricante || '',
                    Modelo: item.modelo || '',
                    "Serial Number": item.serial_number || '',
                    "GPON ID": item.gpon_id || '',
                    MAC: item.mac || '',
                    "Usuário Bipagem": item.usuario || '',
                    "Data Bipagem": item.data_bipagem ? new Date(item.data_bipagem).toLocaleString('pt-BR') : '',
                    "Status Item": item.status || 'Em Pallet (Garantia)'
                }));

                const worksheet = XLSX.utils.json_to_sheet(data);
                const workbook = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(workbook, worksheet, "Itens Expedição Garantia");
                XLSX.writeFile(workbook, "relatorio_expedicao_garantia.xlsx");
            } catch (err) {
                console.error(err);
                alert('Erro ao carregar dados do relatório de garantia.');
            }
        });
    }

    const btnExpRetornoPintura = document.getElementById('btn-export-retorno-pintura');
    if (btnExpRetornoPintura) {
        btnExpRetornoPintura.addEventListener('click', async () => {
            const startVal = document.getElementById('report-date-start').value;
            const endVal = document.getElementById('report-date-end').value;
            const modeloVal = document.getElementById('report-modelo').value;
            
            let url = `${SERVER_URL.replace(/\/$/, '')}/api/retorno-pintura/report?`;
            if (startVal) url += `&start=${startVal}`;
            if (endVal) url += `&end=${endVal}`;
            if (modeloVal) url += `&modelo=${encodeURIComponent(modeloVal)}`;

            try {
                const res = await fetch(url);
                if (!res.ok) throw new Error('Failed to fetch report');
                const rows = await res.json();
                
                if (rows.length === 0) { alert("Nenhum dado encontrado para exportar nesse período."); return; }
                
                const data = rows.map((item, index) => ({
                    ID: index + 1,
                    Fabricante: item.fabricante || '',
                    Modelo: item.modelo || '',
                    "Serial Number": item.serial_number || '',
                    "GPON ID": item.gpon_id || '',
                    MAC: item.mac || '',
                    "Usuário Retorno": item.usuario || '',
                    "Data Retorno": item.data_retorno ? new Date(item.data_retorno).toLocaleString('pt-BR') : '',
                    "Status": item.status || 'Retorno de Pintura'
                }));

                const worksheet = XLSX.utils.json_to_sheet(data);
                const workbook = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(workbook, worksheet, "Retorno Pintura");
                XLSX.writeFile(workbook, "relatorio_retorno_pintura.xlsx");
            } catch (err) {
                console.error(err);
                alert('Erro ao carregar dados do relatório de retorno de pintura.');
            }
        });
    }

    const btnExpSucata = document.getElementById('btn-export-sucata');
    if (btnExpSucata) {
        btnExpSucata.addEventListener('click', async () => {
            const startVal = document.getElementById('report-date-start').value;
            const endVal = document.getElementById('report-date-end').value;
            const modeloVal = document.getElementById('report-modelo').value;

            let url = `${SERVER_URL.replace(/\/$/, '')}/api/retorno-pintura/report?apenasSucata=true`;
            if (startVal) url += `&start=${startVal}`;
            if (endVal) url += `&end=${endVal}`;
            if (modeloVal) url += `&modelo=${encodeURIComponent(modeloVal)}`;

            try {
                const res = await fetch(url);
                if (!res.ok) throw new Error('Failed to fetch sucata report');
                const rows = await res.json();

                if (rows.length === 0) {
                    alert("Nenhuma unidade de Sucata de Retorno encontrada para exportar nesse período.");
                    return;
                }

                const data = rows.map((item, index) => ({
                    ID: index + 1,
                    Fabricante: item.fabricante || '',
                    Modelo: item.modelo || '',
                    "Serial Number": item.serial_number || '',
                    "GPON ID": item.gpon_id || '',
                    MAC: item.mac || '',
                    "Pallet Origem": item.codigo_pallet || '',
                    "Usuário Retorno": item.usuario || '',
                    "Data Retorno": item.data_retorno ? new Date(item.data_retorno).toLocaleString('pt-BR') : '',
                    Status: item.status || 'Sucata de Retorno de Pintura'
                }));

                const worksheet = XLSX.utils.json_to_sheet(data);
                const workbook = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(workbook, worksheet, "Sucata Retorno Pintura");
                XLSX.writeFile(workbook, "relatorio_sucata_retorno_pintura.xlsx");
            } catch (err) {
                console.error(err);
                alert('Erro ao carregar dados do relatório de sucata de retorno de pintura.');
            }
        });
    }

    document.getElementById('btn-clear-recebidos').addEventListener('click', async () => {
        if (confirm("Tem certeza que deseja apagar TODO o historico de recebimentos? Faca os relatorios antes!")) {
            try {
                const q = `${SERVER_URL.replace(/\/$/, '')}/api/recebimentos/clear`;
                const response = await fetch(q, { method: 'DELETE' });
                if (!response.ok) throw new Error('Failed to clear recebimentos on server');
                await dbRecebidos.clear();
                await updateCounters();
                await loadRecentRecebimentos();
                alert("Historico apagado com sucesso no servidor e localmente.");
            } catch (err) {
                console.error(err);
                alert("Erro ao apagar historico de recebimentos no servidor.");
            }
        }
    });

    // Admin: Export Usuarios
    document.getElementById('btn-export-usuarios').addEventListener('click', async () => {
        const keys = await dbUsuarios.keys();
        const data = [];
        for (const key of keys) {
            const u = await dbUsuarios.getItem(key);
            data.push({
                USUARIO: u.username,
                NIVEL: u.level === 'admin' ? 'Administrador' : 'Operador',
                CADASTRADO_EM: u.criadoEm ? new Date(u.criadoEm).toLocaleString('pt-BR') : ''
            });
        }
        if (data.length === 0) { alert("Nenhum usuario cadastrado."); return; }
        const worksheet = XLSX.utils.json_to_sheet(data);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Usuarios");
        XLSX.writeFile(workbook, "relatorio_usuarios.xlsx");
    });

    // Admin: Export Modelos
    document.getElementById('btn-export-modelos').addEventListener('click', async () => {
        let savedModels = await dbModelos.getItem('lista') || [...defaultModels];
        const data = savedModels.map(m => {
            const name = typeof m === 'object' ? m.name : m;
            const fields = typeof m === 'object' ? m.fields : (name === 'BCSKV630' || name === 'BC-UM221E' ? 2 : 3);
            const rules = typeof m === 'object' ? (m.rules || {}) : {};
            const def = defaultModels.find(d => d.name === name);
            const finalRules = Object.keys(rules).length > 0 ? rules : (def ? def.rules || {} : {});
            return {
                MODELO: name,
                CAMPOS: fields === 2 ? '2 Campos (SERIAL, MAC)' : '3 Campos (SERIAL, PON ID, MAC)',
                PREFIXO_SERIAL: finalRules.serial || '(qualquer)',
                PREFIXO_PON: fields === 3 ? (finalRules.pon || '(qualquer)') : 'N/A',
                PREFIXO_MAC: finalRules.mac || '(qualquer)',
                REGRAS_ESPECIAIS: getRulesDescription(name)
            };
        });
        if (data.length === 0) { alert("Nenhum modelo cadastrado."); return; }
        const worksheet = XLSX.utils.json_to_sheet(data);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Modelos");
        XLSX.writeFile(workbook, "relatorio_modelos.xlsx");
    });
}

function getRulesDescription(modelo) {
    if (modelo === "BC-UM221E") return "Ultimos 6 do MAC = Ultimos 6 do SERIAL";
    if (modelo === "BCSKV630") {
        const rules = window.modelRulesConfig && window.modelRulesConfig[modelo];
        const pref = (rules && rules.mac) ? rules.mac.replace(/,/g, ' ou ') : '149448';
        return `MAC = (${pref}) + Ultimos 6 do SERIAL`;
    }
    if (modelo === "NP7287") return "MAC deve terminar com os ultimos caracteres do PON ID";
    if (modelo === "ZXHN F6600P") return "SERIAL e PON ID nao podem ter mesmo prefixo (ZTE3 ou ZTEGD)";
    return "";
}

// ============================================================
// EXPEDIÇÃO PINTURA MODULE
// ============================================================
let currentExpedicaoPallet = null;

let currentExpedicaoItems = [];

async function loadActivePallet() {
    try {
        const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-pintura/active`);
        if (res.ok) {
            const data = await res.json();
            currentExpedicaoPallet = data.pallet;
            currentExpedicaoItems = data.items || [];
            renderPalletData(data.pallet, data.items || []);
            const inputScan = document.getElementById('exp-scan-input');
            if (inputScan) setTimeout(() => inputScan.focus(), 100);
        } else {
            console.error('Falha ao carregar pallet ativo:', res.statusText);
        }
    } catch (err) {
        console.error('Erro de conexão ao carregar pallet ativo:', err);
    }
}

function renderPalletData(pallet, items) {
    if (!pallet) return;
    currentExpedicaoPallet = pallet;
    currentExpedicaoItems = items || [];
    
    // Inputs & Badges
    const inputCodigo = document.getElementById('exp-codigo-pallet');
    const statPallet = document.getElementById('exp-stat-pallet');
    const resumoCodigo = document.getElementById('exp-resumo-codigo');
    const resumoStatus = document.getElementById('exp-resumo-status');
    const statTotal = document.getElementById('exp-stat-total');
    const resumoTotal = document.getElementById('exp-resumo-total');
    const tabelaCount = document.getElementById('exp-tabela-count');
    const tbody = document.getElementById('exp-itens-tbody');

    const totalUnidades = (items && items.length !== undefined) ? items.length : (pallet.total_unidades || 0);

    if (inputCodigo) inputCodigo.value = pallet.codigo_pallet;
    if (statPallet) statPallet.textContent = pallet.codigo_pallet;
    if (resumoCodigo) resumoCodigo.textContent = pallet.codigo_pallet;
    
    if (resumoStatus) {
        resumoStatus.textContent = pallet.status || 'ABERTO';
        resumoStatus.className = pallet.status === 'ABERTO' ? 'badge badge-success' : 'badge badge-danger';
    }

    // Toggle Reabrir vs Fechar buttons
    const btnFechar = document.getElementById('btn-exp-fechar-pallet');
    const btnReabrir = document.getElementById('btn-exp-reabrir-pallet');
    if (pallet.status === 'FECHADO') {
        if (btnFechar) btnFechar.style.display = 'none';
        if (btnReabrir) btnReabrir.style.display = '';
    } else {
        if (btnFechar) btnFechar.style.display = '';
        if (btnReabrir) btnReabrir.style.display = 'none';
    }

    if (statTotal) statTotal.textContent = totalUnidades;
    if (resumoTotal) resumoTotal.textContent = `${totalUnidades} Unidades`;
    if (tabelaCount) tabelaCount.textContent = `${totalUnidades} itens`;

    // Render table
    if (tbody) {
        if (!items || items.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="5" style="padding: 20px; text-align: center; color: var(--text-secondary);">
                        Nenhuma unidade bipada ainda neste pallet.
                    </td>
                </tr>
            `;
        } else {
            tbody.innerHTML = items.map((item, idx) => {
                const num = items.length - idx;
                const hora = item.data_bipagem ? new Date(item.data_bipagem).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
                return `
                    <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                        <td style="padding: 8px 10px; color: var(--text-secondary);">${num}</td>
                        <td style="padding: 8px 10px; font-weight: 600; color: var(--text-primary); font-family: monospace;">${item.serial_number || '---'}</td>
                        <td style="padding: 8px 10px; color: var(--primary-color);">${item.modelo || '---'}</td>
                        <td style="padding: 8px 10px; color: var(--text-secondary); font-size: 0.8rem;">${hora}</td>
                        <td style="padding: 8px 10px; text-align: right; white-space: nowrap;">
                            <button onclick="handleEditarItemPallet('${escapeHtml(item.serial_number)}', '${escapeHtml(item.gpon_id || '')}', '${escapeHtml(item.mac || '')}', '${escapeHtml(item.modelo || '')}')" class="btn btn-secondary" style="padding: 2px 8px; font-size: 0.75rem; background: rgba(59, 130, 246, 0.2); color: #93c5fd; border: 1px solid rgba(59, 130, 246, 0.4); margin-right: 4px;" title="Editar Séries">
                                ✏️
                            </button>
                            <button onclick="handleRemoverItemPallet(${item.id})" class="btn btn-secondary" style="padding: 2px 8px; font-size: 0.75rem; background: rgba(244, 63, 94, 0.2); color: #f43f5e; border: 1px solid rgba(244, 63, 94, 0.4);" title="Remover unidade do pallet">
                                &times;
                            </button>
                        </td>
                    </tr>
                `;
            }).join('');
        }
    }
}

async function handleRemoverItemPallet(itemId) {
    if (!confirm("Deseja realmente remover esta unidade do pallet? O status dela no sistema retornará para 'Recebida'.")) return;
    try {
        const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-pintura/item/${itemId}`, {
            method: 'DELETE'
        });
        if (res.ok) {
            const data = await res.json();
            showExpedicaoStatus(`Unidade <strong>${data.serial || ''}</strong> removida do pallet e seu status retornou para 'Recebida'.`, false);
            if (currentExpedicaoPallet) {
                await selecionarPalletAberto(currentExpedicaoPallet.codigo_pallet);
            } else {
                await loadActivePallet();
            }
        } else {
            alert("Erro ao remover item do pallet.");
        }
    } catch (err) {
        console.error("Erro ao remover item:", err);
    }
}

function showExpedicaoStatus(message, isError = false) {
    const statusMsg = document.getElementById('exp-status-message');
    if (!statusMsg) return;
    statusMsg.className = `status-message ${isError ? 'status-error' : 'status-success'}`;
    statusMsg.innerHTML = message;
    statusMsg.classList.remove('hidden');
    if (!isError) {
        setTimeout(() => {
            statusMsg.classList.add('hidden');
        }, 5000);
    }
}

function showUnidadeNaoRecebidaModal(msg) {
    const modal = document.getElementById('modal-unidade-nao-recebida');
    const text = document.getElementById('modal-unidade-nao-recebida-text');
    if (text && msg) {
        text.textContent = msg;
    }
    if (modal) {
        modal.classList.remove('hidden');
    }
}

/* ==========================================================================
   GERADOR VETORIAL SVG DE CÓDIGO DE BARRAS CODE 128 (100% OFFLINE / NATIVO)
   ========================================================================== */
function generateCode128SvgHtml(text, height = 70, scale = 3.2) {
  const patterns = [
    '11011001100','11001101100','11001100110','10010011000','10010001100','10001001100','10011001000','10011000100','10001100100','11001001000',
    '11001000100','11000100100','10110011100','10011011100','10011001110','10111001100','10011101100','10011100110','11001110010','11001011100',
    '11001001110','11011100100','11001110100','11101101110','11101001100','11100101100','11100100110','11101100100','11100110100','11100110010',
    '11011011000','11011000110','11000110110','10100011000','10001011000','10001000110','10110001000','10001101000','10001100010','11010001000',
    '11000101000','11000100010','10110111000','10110001110','10001101110','10111011000','10111000110','10001110110','11101110110','11010001110',
    '11000101110','11011101000','11011100010','11011101110','11101011000','11101000110','11100010110','11101101000','11101100010','11100011010',
    '11101111010','11001000010','11110001010','10100110000','10100001100','10010110000','10010000110','10000101100','10000100110','10110010000',
    '10110000100','10011010000','10011000010','10000110100','10000110010','11000010010','11001010000','11110111010','11000010100','10001111010',
    '10100111100','10010111100','10010011110','10111100100','10011110100','10011110010','11110100100','11110010100','11110010010','11011011110',
    '11011110110','11110110110','10101111000','10100011110','10001011110','10111101000','10111100010','11110101000','11110100010','10111011110',
    '10111101110','11101011110','11110101110','11010000100','11010010000','11010011100','1100011101011'
  ];

  const START_B = 104;
  const STOP = 106;
  const str = String(text || '').trim();

  let checksum = START_B;
  let bitString = patterns[START_B];

  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i) - 32;
    if (code >= 0 && code < patterns.length) {
      checksum += code * (i + 1);
      bitString += patterns[code];
    }
  }

  const checkCode = checksum % 103;
  bitString += patterns[checkCode];
  bitString += patterns[STOP];

  const width = bitString.length * scale;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`;
  svg += `<rect width="100%" height="100%" fill="#fff"/>`;

  let posX = 0;
  for (let i = 0; i < bitString.length; i++) {
    if (bitString[i] === '1') {
      svg += `<rect x="${posX}" y="0" width="${scale}" height="${height}" fill="#000"/>`;
    }
    posX += scale;
  }
  svg += `</svg>`;
  return svg;
}

/* ==========================================================================
   FUNÇÃO PRINCIPAL DE IMPRESSÃO DA FOLHA A4 DO PALLET (COM QR CODE)
   ========================================================================== */
function imprimirFolhaA4PalletGenerica(dados) {
  const {
    palletId = 'PP00000001',
    modelo = 'HG6145F3',
    dataHora = new Date().toLocaleString('pt-BR'),
    totalUnidades = 0,
    listaUnidades = [],
    logoUrl = 'logo.png',
    tituloPallet = 'PALLET #'
  } = dados;

  const barcodeSvgHtml = generateCode128SvgHtml(palletId, 68, 3.2);
  const qrContent = (listaUnidades && listaUnidades.length > 0) ? listaUnidades.join(';') : palletId;

  const printWindow = window.open('', '_blank', 'width=1100,height=850');
  if (!printWindow) {
    alert("Por favor, permita pop-ups no navegador para abrir a folha de impressão!");
    return;
  }

  const printHtml = `
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Identificação do Pallet - ${palletId}</title>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
  <style>
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      font-family: 'Arial', 'Helvetica', sans-serif;
    }
    body {
      background-color: #fff;
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 0;
      margin: 0;
    }
    .no-print {
      padding: 12px;
      text-align: center;
      background: #0f172a;
      width: 100%;
    }
    .btn-print {
      background-color: #0284c7;
      color: #fff;
      border: none;
      padding: 10px 26px;
      font-size: 16px;
      font-weight: bold;
      border-radius: 6px;
      cursor: pointer;
    }
    .btn-print:hover {
      background-color: #0369a1;
    }
    .page-a4 {
      width: 297mm;
      height: 200mm;
      background: white;
      padding: 8mm 14mm;
      position: relative;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      overflow: hidden;
    }
    .header-logo {
      position: absolute;
      top: 8mm;
      right: 14mm;
    }
    .header-logo img {
      height: 48px;
      width: auto;
    }
    .pallet-header {
      text-align: center;
      margin-top: 1mm;
      margin-bottom: 5mm;
    }
    .pallet-title {
      font-size: 34pt;
      font-weight: 900;
      letter-spacing: 2px;
      color: #000;
      line-height: 1;
    }
    .pallet-code {
      font-size: 52pt;
      font-weight: 900;
      letter-spacing: 3px;
      color: #000;
      margin: 2px 0 4px 0;
      line-height: 1;
    }
    .barcode-container {
      display: flex;
      justify-content: center;
      align-items: center;
      margin-top: 4px;
    }
    .barcode-container svg {
      max-width: 520px;
      height: 68px;
    }
    
    .content-grid {
      display: flex;
      gap: 12mm;
      margin-top: 2mm;
      flex: 1;
    }
    
    .card-lote {
      flex: 1.1;
      border: 2.5px solid #000;
      border-radius: 10px;
      padding: 18px 22px;
      display: flex;
      flex-direction: column;
      justify-content: space-around;
      background: #fdfdfd;
    }
    .data-group {
      margin-bottom: 12px;
    }
    .data-group:last-child {
      margin-bottom: 0;
    }
    .data-label {
      font-size: 11pt;
      font-weight: 800;
      color: #555;
      text-transform: uppercase;
      margin-bottom: 4px;
      letter-spacing: 1px;
    }
    .data-value-model {
      font-size: 24pt;
      font-weight: 900;
      color: #000;
      line-height: 1.1;
    }
    .data-value-date {
      font-size: 18pt;
      font-weight: 800;
      color: #000;
      line-height: 1.2;
    }
    .data-value-units {
      font-size: 26pt;
      font-weight: 900;
      color: #000;
      letter-spacing: 1px;
    }
    
    .card-qrcode {
      flex: 1.2;
      border: 2.5px solid #000;
      border-radius: 10px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      background: #fdfdfd;
    }
    .qrcode-header {
      font-size: 15pt;
      font-weight: 900;
      color: #000;
      text-align: center;
      margin-bottom: 8px;
      padding-bottom: 4px;
      border-bottom: 2px solid #000;
      text-transform: uppercase;
      letter-spacing: 1px;
      width: 100%;
    }
    #qrcode-target {
      display: flex;
      justify-content: center;
      align-items: center;
      margin: auto;
      padding: 6px;
      background: #fff;
    }
    #qrcode-target canvas, #qrcode-target img {
      max-width: 220px;
      max-height: 220px;
    }
    .qrcode-footer {
      font-size: 10pt;
      font-weight: 800;
      color: #333;
      text-align: center;
      margin-top: 6px;
      letter-spacing: 0.5px;
    }
    
    @media print {
      @page {
        size: A4 landscape;
        margin: 0;
      }
      body {
        background: none;
        padding: 0;
      }
      .no-print {
        display: none !important;
      }
      .page-a4 {
        width: 100vw;
        height: 100vh;
        box-shadow: none;
        padding: 8mm 14mm;
        page-break-after: avoid;
      }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <button class="btn-print" onclick="window.print()">
      🖨️ Imprimir Folha A4 do Pallet (${palletId})
    </button>
  </div>

  <div class="page-a4">
    <div class="header-logo">
      <img src="${logoUrl}" alt="CTDI" onerror="this.style.display='none'">
    </div>

    <div class="pallet-header">
      <div class="pallet-title">${tituloPallet}</div>
      <div class="pallet-code">${palletId}</div>
      <div class="barcode-container">
        ${barcodeSvgHtml}
      </div>
    </div>

    <div class="content-grid">
      <div class="card-lote">
        <div class="data-group">
          <div class="data-label">Modelo do Equipamento:</div>
          <div class="data-value-model">${modelo}</div>
        </div>
        <div class="data-group">
          <div class="data-label">Data e Hora:</div>
          <div class="data-value-date">${dataHora}</div>
        </div>
        <div class="data-group">
          <div class="data-label">Total de Unidades:</div>
          <div class="data-value-units">${totalUnidades} UNIDADES</div>
        </div>
      </div>

      <div class="card-qrcode">
        <div class="qrcode-header">Relação de Unidades (${totalUnidades})</div>
        <div id="qrcode-target"></div>
        <div class="qrcode-footer">${totalUnidades} UNIDADES CODIFICADAS</div>
      </div>
    </div>
  </div>

  <script>
    window.addEventListener('load', () => {
      try {
        new QRCode(document.getElementById("qrcode-target"), {
          text: ${JSON.stringify(qrContent)},
          width: 210,
          height: 210,
          correctLevel: QRCode.CorrectLevel.M
        });
      } catch (err) {
        console.error("Erro ao gerar QRCode:", err);
      }
      setTimeout(() => {
        window.print();
      }, 500);
    });
  <\/script>
</body>
</html>
  `;

  printWindow.document.open();
  printWindow.document.write(printHtml);
  printWindow.document.close();
}

function setupExpedicaoListeners() {
    // Form Bipar Unidade
    const formBipar = document.getElementById('form-expedicao-bipar');
    const inputScan = document.getElementById('exp-scan-input');
    const btnLimpar = document.getElementById('btn-exp-limpar');
    const btnNovoPallet = document.getElementById('btn-exp-novo-pallet');
    const btnAbertos = document.getElementById('btn-exp-abertos');
    const btnRefresh = document.getElementById('btn-exp-refresh');
    const btnImprimir = document.getElementById('btn-exp-imprimir');
    const btnFecharPallet = document.getElementById('btn-exp-fechar-pallet');
    const btnModalUnidadeOk = document.getElementById('btn-modal-unidade-ok');
    const btnFecharModalPallets = document.getElementById('btn-fechar-modal-pallets');

    // Limpar campo
    const limparCampos = () => {
        if (inputScan) {
            inputScan.value = '';
            inputScan.focus();
        }
    };

    if (btnLimpar) {
        btnLimpar.addEventListener('click', limparCampos);
    }

    // Modal Unidade Não Recebida OK
    if (btnModalUnidadeOk) {
        btnModalUnidadeOk.addEventListener('click', () => {
            document.getElementById('modal-unidade-nao-recebida').classList.add('hidden');
            limparCampos();
        });
    }

    // Modal Pallets Abertos Fechar
    if (btnFecharModalPallets) {
        btnFecharModalPallets.addEventListener('click', () => {
            document.getElementById('modal-pallets-abertos').classList.add('hidden');
            if (inputScan) inputScan.focus();
        });
    }

    // Novo Pallet
    if (btnNovoPallet) {
        btnNovoPallet.addEventListener('click', async () => {
            if (!confirm("Deseja criar um novo Pallet? A numeração sequencial será gerada automaticamente.")) return;
            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-pintura/novo-pallet`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ usuario: currentUser?.username || 'OPERADOR' })
                });
                if (res.ok) {
                    const data = await res.json();
                    currentExpedicaoPallet = data.pallet;
                    currentExpedicaoItems = data.items || [];
                    renderPalletData(data.pallet, data.items || []);
                    showExpedicaoStatus(`Novo pallet <strong>${data.pallet.codigo_pallet}</strong> criado com sucesso!`, false);
                    limparCampos();
                } else {
                    alert("Erro ao criar novo pallet.");
                }
            } catch (err) {
                console.error("Erro ao criar novo pallet:", err);
            }
        });
    }

    // Listar Histórico de Pallets (Abertos e Fechados)
    let allPalletsCache = [];
    const renderPalletsModalTable = (list) => {
        const tbody = document.getElementById('pallets-abertos-tbody');
        if (!tbody) return;
        if (!list || list.length === 0) {
            tbody.innerHTML = `<tr><td colspan="4" style="padding: 16px; text-align: center; color: var(--text-secondary);">Nenhum pallet encontrado.</td></tr>`;
            return;
        }
        tbody.innerHTML = list.map(p => `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                <td style="padding: 10px; font-weight: 700; color: var(--primary-color);">${p.codigo_pallet}</td>
                <td style="padding: 10px; text-align: center;">
                    <span class="badge ${p.status === 'ABERTO' ? 'badge-success' : 'badge-danger'}" style="font-size: 0.75rem;">
                        ${p.status || 'ABERTO'}
                    </span>
                </td>
                <td style="padding: 10px; text-align: center; color: #fbbf24; font-weight: 600;">${p.total_unidades || 0}</td>
                <td style="padding: 10px; text-align: right;">
                    <button onclick="selecionarPalletAberto('${p.codigo_pallet}')" class="btn btn-primary" style="padding: 4px 10px; font-size: 0.8rem;">
                        Selecionar
                    </button>
                </td>
            </tr>
        `).join('');
    };

    const inputBuscaPallets = document.getElementById('input-busca-pallets');
    if (inputBuscaPallets) {
        inputBuscaPallets.addEventListener('input', (e) => {
            const termo = e.target.value.trim().toUpperCase();
            if (!termo) {
                renderPalletsModalTable(allPalletsCache);
            } else {
                const filtrados = allPalletsCache.filter(p => p.codigo_pallet.toUpperCase().includes(termo));
                renderPalletsModalTable(filtrados);
            }
        });
    }

    if (btnAbertos) {
        btnAbertos.addEventListener('click', async () => {
            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-pintura/pallets-todos`);
                if (res.ok) {
                    allPalletsCache = await res.json();
                    if (inputBuscaPallets) inputBuscaPallets.value = '';
                    renderPalletsModalTable(allPalletsCache);
                    document.getElementById('modal-pallets-abertos').classList.remove('hidden');
                }
            } catch (err) {
                console.error("Erro ao buscar pallets:", err);
            }
        });
    }

    // Reabrir Pallet
    const btnReabrirPallet = document.getElementById('btn-exp-reabrir-pallet');
    if (btnReabrirPallet) {
        btnReabrirPallet.addEventListener('click', async () => {
            if (!currentExpedicaoPallet) return;
            const cod = currentExpedicaoPallet.codigo_pallet;
            if (!confirm(`Deseja realmente reabrir o Pallet ${cod} para continuar adicionando ou ajustando unidades?`)) return;

            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-pintura/reabrir-pallet`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ codigo_pallet: cod })
                });
                if (res.ok) {
                    showExpedicaoStatus(`Pallet <strong>${cod}</strong> reaberto com sucesso!`, false);
                    await selecionarPalletAberto(cod);
                } else {
                    alert("Erro ao reabrir o pallet.");
                }
            } catch (err) {
                console.error("Erro ao reabrir pallet:", err);
            }
        });
    }

    // Refresh Pallet
    if (btnRefresh) {
        btnRefresh.addEventListener('click', loadActivePallet);
    }

    // Imprimir Folha Atual Manualmente
    if (btnImprimir) {
        btnImprimir.addEventListener('click', () => {
            if (!currentExpedicaoPallet) {
                alert("Nenhum pallet selecionado.");
                return;
            }
            const items = currentExpedicaoItems || [];
            const modelosUnicos = [...new Set(items.map(i => i.modelo).filter(Boolean))];
            const modeloTexto = modelosUnicos.length === 1 ? modelosUnicos[0] : (modelosUnicos.length > 1 ? modelosUnicos.join(', ') : 'QUALQUER MODELO');
            const listaSeriais = items.map(i => i.serial_number || i.gpon_id || i.mac).filter(Boolean);

            imprimirFolhaA4PalletGenerica({
                palletId: currentExpedicaoPallet.codigo_pallet,
                modelo: modeloTexto,
                dataHora: new Date().toLocaleString('pt-BR'),
                totalUnidades: items.length,
                listaUnidades: listaSeriais,
                logoUrl: 'logo.png'
            });
        });
    }

    // Fechar Pallet & Imprimir Automaticamente
    if (btnFecharPallet) {
        btnFecharPallet.addEventListener('click', async () => {
            if (!currentExpedicaoPallet) return;
            const cod = currentExpedicaoPallet.codigo_pallet;
            const itemsToPrint = [...(currentExpedicaoItems || [])];
            const total = itemsToPrint.length;
            
            if (!confirm(`Deseja realmente fechar o Pallet ${cod} com ${total} unidades?`)) return;

            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-pintura/fechar-pallet`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ codigo_pallet: cod, usuario: currentUser?.username })
                });
                if (res.ok) {
                    showExpedicaoStatus(`Pallet <strong>${cod}</strong> fechado com sucesso! Abrindo folha de impressão...`, false);
                    
                    // Dispara impressão da folha A4 com QR Code
                    const modelosUnicos = [...new Set(itemsToPrint.map(i => i.modelo).filter(Boolean))];
                    const modeloTexto = modelosUnicos.length === 1 ? modelosUnicos[0] : (modelosUnicos.length > 1 ? modelosUnicos.join(', ') : 'DIVERSOS');
                    const listaSeriais = itemsToPrint.map(i => i.serial_number || i.gpon_id || i.mac).filter(Boolean);

                    imprimirFolhaA4PalletGenerica({
                        palletId: cod,
                        modelo: modeloTexto,
                        dataHora: new Date().toLocaleString('pt-BR'),
                        totalUnidades: total,
                        listaUnidades: listaSeriais,
                        logoUrl: 'logo.png'
                    });

                    // Automaticamente carrega ou cria o próximo pallet
                    await loadActivePallet();
                } else {
                    alert("Erro ao fechar o pallet.");
                }
            } catch (err) {
                console.error("Erro ao fechar pallet:", err);
            }
        });
    }

    // Bipagem Submit
    if (formBipar) {
        formBipar.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!currentExpedicaoPallet) {
                alert("Nenhum pallet ativo selecionado.");
                return;
            }

            const valorScan = inputScan?.value.trim().toUpperCase() || '';

            if (!valorScan) {
                showExpedicaoStatus("Bipe o Serial, GPON ou MAC da unidade.", true);
                if (inputScan) inputScan.focus();
                return;
            }

            if (/[^A-Z0-9]/.test(valorScan)) {
                notifySpecialCharError(inputScan);
                showExpedicaoStatus("🚫 <strong>ERRO</strong>: Caracteres especiais não são permitidos no código da unidade.", true);
                if (inputScan) {
                    inputScan.select();
                    inputScan.focus();
                }
                return;
            }

            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-pintura/bipar`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        codigo_pallet: currentExpedicaoPallet.codigo_pallet,
                        scan: valorScan,
                        serial: valorScan,
                        usuario: currentUser?.username || 'OPERADOR'
                    })
                });

                const data = await res.json();

                if (!res.ok || !data.success) {
                    const errorMsg = data.error || 'Erro na bipagem.';
                    if (data.code === 'UNIDADE_NAO_RECEBIDA' || errorMsg.toLowerCase().includes('não recebida')) {
                        showExpedicaoStatus(`⚠️ <strong>UNIDADE NÃO RECEBIDA</strong>: Esta unidade não consta na base de recebimento.`, true);
                        showUnidadeNaoRecebidaModal(`A unidade "${valorScan}" não foi recebida no sistema.`);
                    } else {
                        showExpedicaoStatus(`❌ ${errorMsg}`, true);
                    }
                    if (inputScan) {
                        inputScan.select();
                        inputScan.focus();
                    }
                    return;
                }

                // Sucesso
                currentExpedicaoItems = data.items || [];
                renderPalletData(currentExpedicaoPallet, data.items);
                showExpedicaoStatus(`✅ Unidade <strong>${data.item.serial_number}</strong> (${data.item.modelo}) adicionada ao Pallet ${currentExpedicaoPallet.codigo_pallet}!`, false);
                limparCampos();
            } catch (err) {
                console.error("Erro ao bipar unidade para o pallet:", err);
                showExpedicaoStatus("Erro de comunicação com o servidor.", true);
            }
        });
    }
}

window.selecionarPalletAberto = async function(codigo) {
    try {
        const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-pintura/pallet/${encodeURIComponent(codigo)}`);
        if (res.ok) {
            const data = await res.json();
            currentExpedicaoPallet = data.pallet;
            currentExpedicaoItems = data.items || [];
            renderPalletData(data.pallet, data.items || []);
            document.getElementById('modal-pallets-abertos').classList.add('hidden');
            showExpedicaoStatus(`Pallet ativo alterado para <strong>${codigo}</strong>.`, false);
            const inputScan = document.getElementById('exp-scan-input');
            if (inputScan) inputScan.focus();
        }
    } catch (err) {
        console.error("Erro ao selecionar pallet:", err);
    }
};

// ============================================================
// EXPEDIÇÃO PINTURA - GARANTIA MODULE
// ============================================================

let currentGarantiaPallet = null;
let currentGarantiaItems = [];
let allGarantiaPalletsCache = [];

function showGarantiaStatus(msg, isError = false) {
    const el = document.getElementById('gar-status-message');
    if (!el) return;
    el.innerHTML = msg;
    el.className = isError ? 'status-message error' : 'status-message success';
    el.classList.remove('hidden');
    if (!isError) {
        setTimeout(() => {
            el.classList.add('hidden');
        }, 5000);
    }
}

async function loadActivePalletGarantia() {
    try {
        const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-garantia/active`);
        if (res.ok) {
            const data = await res.json();
            currentGarantiaPallet = data.pallet;
            currentGarantiaItems = data.items || [];
            renderPalletGarantiaData(data.pallet, data.items || []);
            const inputScan = document.getElementById('gar-scan-input');
            if (inputScan) setTimeout(() => inputScan.focus(), 100);
        } else {
            console.error('Falha ao carregar pallet de garantia ativo:', res.statusText);
        }
    } catch (err) {
        console.error('Erro de conexão ao carregar pallet de garantia ativo:', err);
    }
}

function renderPalletGarantiaData(pallet, items) {
    if (!pallet) return;
    currentGarantiaPallet = pallet;
    currentGarantiaItems = items || [];

    const inputCodigo = document.getElementById('gar-codigo-pallet');
    const statPallet = document.getElementById('gar-stat-pallet');
    const resumoCodigo = document.getElementById('gar-resumo-codigo');
    const resumoStatus = document.getElementById('gar-resumo-status');
    const statTotal = document.getElementById('gar-stat-total');
    const resumoTotal = document.getElementById('gar-resumo-total');
    const tabelaCount = document.getElementById('gar-tabela-count');
    const tbody = document.getElementById('gar-itens-tbody');

    const totalUnidades = (items && items.length !== undefined) ? items.length : (pallet.total_unidades || 0);

    if (inputCodigo) inputCodigo.value = pallet.codigo_pallet;
    if (statPallet) statPallet.textContent = pallet.codigo_pallet;
    if (resumoCodigo) resumoCodigo.textContent = pallet.codigo_pallet;

    if (resumoStatus) {
        resumoStatus.textContent = pallet.status || 'ABERTO';
        resumoStatus.className = pallet.status === 'ABERTO' ? 'badge badge-success' : 'badge badge-danger';
    }

    // Toggle Reabrir vs Fechar buttons
    const btnFechar = document.getElementById('btn-gar-fechar-pallet');
    const btnReabrir = document.getElementById('btn-gar-reabrir-pallet');
    if (pallet.status === 'FECHADO') {
        if (btnFechar) btnFechar.style.display = 'none';
        if (btnReabrir) btnReabrir.style.display = '';
    } else {
        if (btnFechar) btnFechar.style.display = '';
        if (btnReabrir) btnReabrir.style.display = 'none';
    }

    if (statTotal) statTotal.textContent = totalUnidades;
    if (resumoTotal) resumoTotal.textContent = `${totalUnidades} Unidades`;
    if (tabelaCount) tabelaCount.textContent = `${totalUnidades} itens`;

    // Render table
    if (tbody) {
        if (!items || items.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="5" style="padding: 20px; text-align: center; color: var(--text-secondary);">
                        Nenhuma unidade de garantia bipada ainda neste pallet.
                    </td>
                </tr>
            `;
        } else {
            tbody.innerHTML = items.map((item, idx) => {
                const num = items.length - idx;
                const hora = item.data_bipagem ? new Date(item.data_bipagem).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
                return `
                    <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                        <td style="padding: 8px 10px; color: var(--text-secondary);">${num}</td>
                        <td style="padding: 8px 10px; font-weight: 600; color: var(--text-primary); font-family: monospace;">${item.serial_number || '---'}</td>
                        <td style="padding: 8px 10px; color: #fbbf24;">${item.modelo || '---'}</td>
                        <td style="padding: 8px 10px; color: var(--text-secondary); font-size: 0.8rem;">${hora}</td>
                        <td style="padding: 8px 10px; text-align: right; white-space: nowrap;">
                            <button onclick="handleEditarItemPallet('${escapeHtml(item.serial_number)}', '${escapeHtml(item.gpon_id || '')}', '${escapeHtml(item.mac || '')}', '${escapeHtml(item.modelo || '')}')" class="btn btn-secondary" style="padding: 2px 8px; font-size: 0.75rem; background: rgba(59, 130, 246, 0.2); color: #93c5fd; border: 1px solid rgba(59, 130, 246, 0.4); margin-right: 4px;" title="Editar Séries">
                                ✏️
                            </button>
                            <button onclick="handleRemoverItemGarantiaPallet(${item.id})" class="btn btn-secondary" style="padding: 2px 8px; font-size: 0.75rem; background: rgba(244, 63, 94, 0.2); color: #f43f5e; border: 1px solid rgba(244, 63, 94, 0.4);" title="Remover unidade do pallet de garantia">
                                &times;
                            </button>
                        </td>
                    </tr>
                `;
            }).join('');
        }
    }
}

async function handleRemoverItemGarantiaPallet(itemId) {
    if (!confirm("Deseja realmente remover esta unidade do pallet de garantia? O status dela no sistema retornará para 'Retorno de Pintura'.")) return;
    try {
        const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-garantia/item/${itemId}`, {
            method: 'DELETE'
        });
        if (res.ok) {
            const data = await res.json();
            showGarantiaStatus(`Unidade <strong>${data.serial}</strong> removida do Pallet de Garantia ${data.codigo_pallet}! Status revertido para 'Retorno de Pintura'.`, false);
            if (currentGarantiaPallet && currentGarantiaPallet.codigo_pallet) {
                await selecionarPalletGarantiaAberto(currentGarantiaPallet.codigo_pallet);
            } else {
                await loadActivePalletGarantia();
            }
        } else {
            const err = await res.json();
            alert(err.error || "Erro ao remover item do pallet de garantia.");
        }
    } catch (err) {
        console.error("Erro ao remover item do pallet de garantia:", err);
        alert("Erro de comunicação ao remover item.");
    }
}

function renderPalletsGarantiaModalTable(pallets) {
    const tbody = document.getElementById('pallets-garantia-tbody');
    if (!tbody) return;

    if (!pallets || pallets.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="4" style="text-align: center; padding: 20px; color: var(--text-secondary);">
                    Nenhum pallet de garantia encontrado.
                </td>
            </tr>
        `;
        return;
    }

    tbody.innerHTML = pallets.map(p => {
        const statusBadge = p.status === 'ABERTO' 
            ? `<span class="badge badge-success" style="font-size: 0.75rem;">ABERTO</span>` 
            : `<span class="badge badge-danger" style="font-size: 0.75rem;">FECHADO</span>`;
        return `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                <td style="padding: 10px; font-weight: 700; color: #fbbf24; font-family: monospace;">${p.codigo_pallet}</td>
                <td style="padding: 10px; text-align: center;">${statusBadge}</td>
                <td style="padding: 10px; text-align: center; font-weight: 600;">${p.total_unidades || 0}</td>
                <td style="padding: 10px; text-align: right;">
                    <button onclick="selecionarPalletGarantiaAberto('${p.codigo_pallet}')" class="btn btn-secondary" style="padding: 4px 10px; font-size: 0.8rem; background: rgba(217, 119, 6, 0.2); color: #fbbf24; border-color: rgba(217, 119, 6, 0.4);">
                        Selecionar
                    </button>
                </td>
            </tr>
        `;
    }).join('');
}

window.selecionarPalletGarantiaAberto = async function(codigo) {
    try {
        const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-garantia/pallet/${encodeURIComponent(codigo)}`);
        if (res.ok) {
            const data = await res.json();
            currentGarantiaPallet = data.pallet;
            currentGarantiaItems = data.items || [];
            renderPalletGarantiaData(data.pallet, data.items || []);
            const modal = document.getElementById('modal-pallets-garantia');
            if (modal) modal.classList.add('hidden');
            showGarantiaStatus(`Pallet de garantia ativo alterado para <strong>${codigo}</strong>.`, false);
            const inputScan = document.getElementById('gar-scan-input');
            if (inputScan) inputScan.focus();
        }
    } catch (err) {
        console.error("Erro ao selecionar pallet de garantia:", err);
    }
};

function setupExpedicaoGarantiaListeners() {
    const formBipar = document.getElementById('form-garantia-bipar');
    const inputScan = document.getElementById('gar-scan-input');
    const btnLimpar = document.getElementById('btn-gar-limpar');
    const btnNovoPallet = document.getElementById('btn-gar-novo-pallet');
    const btnAbertos = document.getElementById('btn-gar-abertos');
    const btnFecharModal = document.getElementById('btn-fechar-modal-garantia-pallets');
    const inputBuscaPallets = document.getElementById('input-busca-garantia-pallets');
    const btnFecharPallet = document.getElementById('btn-gar-fechar-pallet');
    const btnReabrirPallet = document.getElementById('btn-gar-reabrir-pallet');
    const btnRefresh = document.getElementById('btn-gar-refresh');
    const btnImprimir = document.getElementById('btn-gar-imprimir');

    function limparCampos() {
        if (inputScan) {
            inputScan.value = '';
            inputScan.focus();
        }
    }

    if (btnLimpar) {
        btnLimpar.addEventListener('click', limparCampos);
    }

    if (btnNovoPallet) {
        btnNovoPallet.addEventListener('click', async () => {
            if (!confirm("Deseja criar um novo Pallet de Garantia? A numeração PG será gerada automaticamente.")) return;
            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-garantia/novo-pallet`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ usuario: currentUser?.username || 'OPERADOR' })
                });
                if (res.ok) {
                    const data = await res.json();
                    currentGarantiaPallet = data.pallet;
                    currentGarantiaItems = [];
                    renderPalletGarantiaData(data.pallet, []);
                    showGarantiaStatus(`Novo Pallet de Garantia <strong>${data.pallet.codigo_pallet}</strong> criado com sucesso!`, false);
                    limparCampos();
                } else {
                    alert("Erro ao criar novo pallet de garantia.");
                }
            } catch (err) {
                console.error("Erro ao criar novo pallet de garantia:", err);
                alert("Erro de comunicação ao criar novo pallet de garantia.");
            }
        });
    }

    if (btnAbertos) {
        btnAbertos.addEventListener('click', async () => {
            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-garantia/pallets-todos`);
                if (res.ok) {
                    allGarantiaPalletsCache = await res.json();
                    if (inputBuscaPallets) inputBuscaPallets.value = '';
                    renderPalletsGarantiaModalTable(allGarantiaPalletsCache);
                    const modal = document.getElementById('modal-pallets-garantia');
                    if (modal) modal.classList.remove('hidden');
                }
            } catch (err) {
                console.error("Erro ao buscar pallets de garantia:", err);
            }
        });
    }

    if (btnFecharModal) {
        btnFecharModal.addEventListener('click', () => {
            const modal = document.getElementById('modal-pallets-garantia');
            if (modal) modal.classList.add('hidden');
        });
    }

    if (inputBuscaPallets) {
        inputBuscaPallets.addEventListener('input', (e) => {
            const termo = e.target.value.trim().toUpperCase();
            if (!termo) {
                renderPalletsGarantiaModalTable(allGarantiaPalletsCache);
            } else {
                const filtrados = allGarantiaPalletsCache.filter(p => p.codigo_pallet.toUpperCase().includes(termo));
                renderPalletsGarantiaModalTable(filtrados);
            }
        });
    }

    if (btnReabrirPallet) {
        btnReabrirPallet.addEventListener('click', async () => {
            if (!currentGarantiaPallet) return;
            const cod = currentGarantiaPallet.codigo_pallet;
            if (!confirm(`Deseja realmente reabrir o Pallet de Garantia ${cod}?`)) return;

            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-garantia/reabrir-pallet`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ codigo_pallet: cod })
                });
                if (res.ok) {
                    showGarantiaStatus(`Pallet de Garantia <strong>${cod}</strong> reaberto com sucesso!`, false);
                    await selecionarPalletGarantiaAberto(cod);
                } else {
                    alert("Erro ao reabrir o pallet de garantia.");
                }
            } catch (err) {
                console.error("Erro ao reabrir pallet de garantia:", err);
            }
        });
    }

    if (btnRefresh) {
        btnRefresh.addEventListener('click', loadActivePalletGarantia);
    }

    if (btnImprimir) {
        btnImprimir.addEventListener('click', () => {
            if (!currentGarantiaPallet) {
                alert("Nenhum pallet de garantia selecionado.");
                return;
            }
            const items = currentGarantiaItems || [];
            const modelosUnicos = [...new Set(items.map(i => i.modelo).filter(Boolean))];
            const modeloTexto = modelosUnicos.length === 1 ? modelosUnicos[0] : (modelosUnicos.length > 1 ? modelosUnicos.join(', ') : 'QUALQUER MODELO');
            const listaSeriais = items.map(i => i.serial_number || i.gpon_id || i.mac).filter(Boolean);

            imprimirFolhaA4PalletGenerica({
                palletId: currentGarantiaPallet.codigo_pallet,
                modelo: modeloTexto,
                dataHora: new Date().toLocaleString('pt-BR'),
                totalUnidades: items.length,
                listaUnidades: listaSeriais,
                logoUrl: 'logo.png',
                tituloPallet: 'PALLET GARANTIA #'
            });
        });
    }

    if (btnFecharPallet) {
        btnFecharPallet.addEventListener('click', async () => {
            if (!currentGarantiaPallet) return;
            const cod = currentGarantiaPallet.codigo_pallet;
            const total = currentGarantiaItems ? currentGarantiaItems.length : (currentGarantiaPallet.total_unidades || 0);

            if (total === 0) {
                if (!confirm(`O Pallet de Garantia ${cod} está vazio (0 unidades). Deseja realmente fechá-lo?`)) return;
            } else {
                if (!confirm(`Deseja realmente FECHAR o Pallet de Garantia ${cod} com ${total} unidades? O status das unidades será alterado para 'Aguardando retorno de pintura (Garantia)'.`)) return;
            }

            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-garantia/fechar-pallet`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ codigo_pallet: cod })
                });

                if (res.ok) {
                    showGarantiaStatus(`Pallet de Garantia <strong>${cod}</strong> fechado com sucesso!`, false);

                    const itemsToPrint = currentGarantiaItems || [];
                    const modelosUnicos = [...new Set(itemsToPrint.map(i => i.modelo).filter(Boolean))];
                    const modeloTexto = modelosUnicos.length === 1 ? modelosUnicos[0] : (modelosUnicos.length > 1 ? modelosUnicos.join(', ') : 'QUALQUER MODELO');
                    const listaSeriais = itemsToPrint.map(i => i.serial_number || i.gpon_id || i.mac).filter(Boolean);

                    imprimirFolhaA4PalletGenerica({
                        palletId: cod,
                        modelo: modeloTexto,
                        dataHora: new Date().toLocaleString('pt-BR'),
                        totalUnidades: total,
                        listaUnidades: listaSeriais,
                        logoUrl: 'logo.png',
                        tituloPallet: 'PALLET GARANTIA #'
                    });

                    await loadActivePalletGarantia();
                } else {
                    alert("Erro ao fechar o pallet de garantia.");
                }
            } catch (err) {
                console.error("Erro ao fechar pallet de garantia:", err);
            }
        });
    }

    if (formBipar) {
        formBipar.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!currentGarantiaPallet) {
                showGarantiaStatus("Nenhum pallet de garantia ativo selecionado.", true);
                return;
            }
            if (currentGarantiaPallet.status === 'FECHADO') {
                showGarantiaStatus(`🚫 O Pallet <strong>${currentGarantiaPallet.codigo_pallet}</strong> está FECHADO. Clique em 'Reabrir Pallet' ou '+ Novo Pallet' para bipar.`, true);
                return;
            }

            const valorScan = inputScan ? inputScan.value.trim().toUpperCase() : '';
            if (!valorScan) {
                showGarantiaStatus("Informe ou bipe o código da unidade (Serial, GPON ou MAC).", true);
                if (inputScan) inputScan.focus();
                return;
            }

            if (/[^A-Z0-9]/.test(valorScan)) {
                notifySpecialCharError(inputScan);
                showGarantiaStatus("🚫 <strong>ERRO</strong>: Caracteres especiais não são permitidos no código da unidade.", true);
                if (inputScan) {
                    inputScan.select();
                    inputScan.focus();
                }
                return;
            }

            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/expedicao-garantia/bipar`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        codigo_pallet: currentGarantiaPallet.codigo_pallet,
                        scan: valorScan,
                        serial: valorScan,
                        usuario: currentUser?.username || 'OPERADOR'
                    })
                });

                const data = await res.json();

                if (!res.ok || !data.success) {
                    const errorMsg = data.error || 'Erro na bipagem de garantia.';
                    if (data.code === 'UNIDADE_NAO_RECEBIDA') {
                        showGarantiaStatus(`⚠️ <strong>UNIDADE NÃO RECEBIDA</strong>: Esta unidade não consta na base de recebimento.`, true);
                        showUnidadeNaoRecebidaModal(`A unidade "${valorScan}" não foi recebida no sistema.`);
                    } else if (data.code === 'NAO_PASSOU_RETORNO') {
                        showGarantiaStatus(`⚠️ <strong>REPROVADO PARA GARANTIA</strong>: ${errorMsg}`, true);
                    } else {
                        showGarantiaStatus(`❌ ${errorMsg}`, true);
                    }
                    if (inputScan) {
                        inputScan.select();
                        inputScan.focus();
                    }
                    return;
                }

                // Sucesso
                currentGarantiaItems = data.items || [];
                renderPalletGarantiaData(currentGarantiaPallet, data.items);
                showGarantiaStatus(`✅ Unidade <strong>${data.item.serial_number}</strong> (${data.item.modelo}) adicionada ao Pallet de Garantia ${currentGarantiaPallet.codigo_pallet}!`, false);
                limparCampos();
            } catch (err) {
                console.error("Erro ao bipar unidade para o pallet de garantia:", err);
                showGarantiaStatus("Erro de comunicação com o servidor.", true);
            }
        });
    }
}

// ============================================================
// RETORNO PINTURA MODULE
// ============================================================

let retornoPinturaRecentes = [];

function playAudioFeedback(isError = false) {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        if (!isError) {
            osc.type = 'sine';
            osc.frequency.setValueAtTime(880, ctx.currentTime);
            osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.12);
            gain.gain.setValueAtTime(0.3, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.16);
        } else {
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(220, ctx.currentTime);
            gain.gain.setValueAtTime(0.4, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.32);
        }
    } catch (e) {
        // Ignora caso bloqueado pelo navegador
    }
}

async function loadRetornoPinturaData() {
    try {
        const userParam = currentUser?.username ? `?usuario=${encodeURIComponent(currentUser.username)}` : '';
        const [statsRes, recentesRes] = await Promise.all([
            fetch(`${SERVER_URL.replace(/\/$/, '')}/api/retorno-pintura/stats${userParam}`),
            fetch(`${SERVER_URL.replace(/\/$/, '')}/api/retorno-pintura/recentes${userParam}`)
        ]);

        if (statsRes.ok) {
            const stats = await statsRes.json();
            const statHoje = document.getElementById('retorno-stat-hoje');
            const statTotal = document.getElementById('retorno-stat-total');
            const statSucata = document.getElementById('retorno-stat-sucata');
            if (statHoje) statHoje.textContent = stats.total_hoje || 0;
            if (statTotal) statTotal.textContent = stats.total || 0;
            if (statSucata) statSucata.textContent = stats.sucata_hoje || 0;
        }

        if (recentesRes.ok) {
            retornoPinturaRecentes = await recentesRes.json();
            renderRetornoRecentes(retornoPinturaRecentes);
        }

        const inputScan = document.getElementById('retorno-scan-input');
        if (inputScan) setTimeout(() => inputScan.focus(), 100);
    } catch (err) {
        console.error('Erro ao carregar dados do Retorno de Pintura:', err);
    }
}

function renderRetornoRecentes(items) {
    const tbody = document.getElementById('retorno-recentes-tbody');
    const countEl = document.getElementById('retorno-recentes-count');
    if (!tbody) return;

    if (!items || items.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="9" style="text-align: center; padding: 25px; color: var(--text-secondary);">Nenhuma unidade bipada ainda no retorno.</td>
            </tr>
        `;
        if (countEl) countEl.textContent = '0 unidades na lista';
        return;
    }

    if (countEl) countEl.textContent = `${items.length} ${items.length === 1 ? 'unidade' : 'unidades'} na lista`;

    tbody.innerHTML = items.map((item, index) => {
        const dataHoraStr = item.data_retorno ? new Date(item.data_retorno).toLocaleString('pt-BR') : '---';
        const isSucata = (item.status || '').toUpperCase().includes('SUCATA');
        const badgeHtml = isSucata
            ? `<span class="badge" style="background: rgba(244, 63, 94, 0.2); color: #fda4af; border: 1px solid #f43f5e; padding: 3px 8px; border-radius: 6px; font-size: 0.75rem; font-weight: 700;">SUCATA DE RETORNO</span>`
            : `<span class="badge" style="background: rgba(16, 185, 129, 0.15); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.3); padding: 3px 8px; border-radius: 6px; font-size: 0.75rem; font-weight: 600;">Retorno de Pintura</span>`;

        return `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                <td style="padding: 10px 14px; color: var(--text-secondary); font-size: 0.8rem;">${index + 1}</td>
                <td style="padding: 10px 14px; font-weight: 700; color: #fff; font-family: monospace; letter-spacing: 0.5px;">${item.serial_number || '---'}</td>
                <td style="padding: 10px 14px; color: #94a3b8; font-family: monospace;">${item.gpon_id || '---'}</td>
                <td style="padding: 10px 14px; color: #94a3b8; font-family: monospace;">${item.mac || '---'}</td>
                <td style="padding: 10px 14px; color: #cbd5e1; font-weight: 500;">${item.modelo || '---'}</td>
                <td style="padding: 10px 14px; color: var(--text-secondary);">${item.fabricante || '---'}</td>
                <td style="padding: 10px 14px; color: var(--text-secondary); font-size: 0.85rem;">${dataHoraStr}</td>
                <td style="padding: 10px 14px; color: var(--text-secondary);">${item.usuario || 'OPERADOR'}</td>
                <td style="padding: 10px 14px; text-align: center;">
                    ${badgeHtml}
                </td>
            </tr>
        `;
    }).join('');
}

function showRetornoStatus(message, isError = false) {
    const el = document.getElementById('retorno-status-message');
    if (!el) return;

    el.innerHTML = message;
    el.className = `status-message ${isError ? 'status-error' : 'status-success'}`;
    el.classList.remove('hidden');

    playAudioFeedback(isError);
}

function setupRetornoPinturaListeners() {
    const form = document.getElementById('form-retorno-pintura');
    const inputScan = document.getElementById('retorno-scan-input');
    const btnLimpar = document.getElementById('btn-retorno-limpar');
    const checkSucata = document.getElementById('check-retorno-sucata');
    const badgeModo = document.getElementById('badge-retorno-modo');
    const btnBipar = document.getElementById('btn-retorno-bipar');
    const cardBox = document.getElementById('retorno-card-box');

    if (checkSucata) {
        checkSucata.addEventListener('change', () => {
            const isSucata = checkSucata.checked;
            if (isSucata) {
                if (badgeModo) {
                    badgeModo.textContent = 'Modo: Sucata de Retorno';
                    badgeModo.style.background = 'rgba(244, 63, 94, 0.2)';
                    badgeModo.style.color = '#fda4af';
                    badgeModo.style.borderColor = '#f43f5e';
                }
                if (btnBipar) {
                    btnBipar.textContent = 'Registrar Sucata';
                    btnBipar.style.background = '#e11d48';
                    btnBipar.style.borderColor = '#e11d48';
                }
                if (cardBox) {
                    cardBox.style.borderLeft = '4px solid #f43f5e';
                }
            } else {
                if (badgeModo) {
                    badgeModo.textContent = 'Modo: Retorno Normal';
                    badgeModo.style.background = 'rgba(16, 185, 129, 0.2)';
                    badgeModo.style.color = '#34d399';
                    badgeModo.style.borderColor = '#10b981';
                }
                if (btnBipar) {
                    btnBipar.textContent = 'Registrar Retorno';
                    btnBipar.style.background = '#10b981';
                    btnBipar.style.borderColor = '#10b981';
                }
                if (cardBox) {
                    cardBox.style.borderLeft = '4px solid #10b981';
                }
            }
            if (inputScan) inputScan.focus();
        });
    }

    if (btnLimpar && inputScan) {
        btnLimpar.addEventListener('click', () => {
            inputScan.value = '';
            const statusEl = document.getElementById('retorno-status-message');
            if (statusEl) statusEl.classList.add('hidden');
            inputScan.focus();
        });
    }

    if (form) {
        form.addEventListener('submit', async (e) => {
            e.preventDefault();

            const codigo = inputScan ? inputScan.value.trim().toUpperCase() : '';
            if (!codigo) {
                showRetornoStatus('⚠️ Por favor, bipe o Serial Number, MAC ou GPON ID da unidade.', true);
                if (inputScan) inputScan.focus();
                return;
            }

            if (/[^A-Z0-9]/.test(codigo)) {
                notifySpecialCharError(inputScan);
                showRetornoStatus('🚫 <strong>ERRO</strong>: Caracteres especiais não são permitidos no código da unidade.', true);
                if (inputScan) {
                    inputScan.select();
                    inputScan.focus();
                }
                return;
            }

            const isSucata = !!checkSucata?.checked;

            try {
                const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/retorno-pintura/bipar`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        codigo: codigo,
                        usuario: currentUser?.username || 'OPERADOR',
                        isSucata: isSucata
                    })
                });

                const data = await res.json();

                if (!res.ok || !data.success) {
                    const errorMsg = data.error || 'Erro ao registrar retorno de pintura.';
                    if (data.code === 'JA_BIPADO') {
                        showRetornoStatus(`⚠️ <strong>UNIDADE JÁ BIPADA</strong>: ${errorMsg}`, true);
                    } else if (data.code === 'NAO_ENVIADA_PINTURA') {
                        showRetornoStatus(`🚫 <strong>NÃO ENVIADA PARA PINTURA</strong>: ${errorMsg}`, true);
                    } else if (data.code === 'SUCATA_INVALIDA') {
                        showRetornoStatus(`🚫 <strong>SUCATA</strong>: ${errorMsg}`, true);
                    } else if (data.code === 'UNIDADE_NAO_ENCONTRADA') {
                        showRetornoStatus(`⚠️ <strong>NÃO ENCONTRADA</strong>: ${errorMsg}`, true);
                    } else {
                        showRetornoStatus(`❌ ${errorMsg}`, true);
                    }

                    if (inputScan) {
                        inputScan.select();
                        inputScan.focus();
                    }
                    return;
                }

                // Sucesso
                if (isSucata) {
                    showRetornoStatus(`⚠️ Unidade <strong>${data.item.serial_number}</strong> (${data.item.modelo}) registrada com sucesso como <strong>SUCATA DE RETORNO DE PINTURA</strong>!`, false);
                } else {
                    showRetornoStatus(`✅ Unidade <strong>${data.item.serial_number}</strong> (${data.item.modelo}) registrada com sucesso no <strong>Retorno de Pintura</strong>!`, false);
                }

                // Atualiza contadores e lista
                if (data.stats) {
                    const statHoje = document.getElementById('retorno-stat-hoje');
                    const statTotal = document.getElementById('retorno-stat-total');
                    const statSucata = document.getElementById('retorno-stat-sucata');
                    if (statHoje) statHoje.textContent = data.stats.total_hoje || 0;
                    if (statTotal) statTotal.textContent = data.stats.total || 0;
                    if (statSucata) statSucata.textContent = data.stats.sucata_hoje || 0;
                }

                if (data.recentItems) {
                    retornoPinturaRecentes = data.recentItems;
                    renderRetornoRecentes(retornoPinturaRecentes);
                }

                if (inputScan) {
                    inputScan.value = '';
                    inputScan.focus();
                }
            } catch (err) {
                console.error('Erro de comunicação ao registrar retorno de pintura:', err);
                showRetornoStatus('❌ Erro de comunicação com o servidor. Tente novamente.', true);
                if (inputScan) inputScan.focus();
            }
        });
    }
}

// ============================================================
// Consulta e Histórico de Unidades
// ============================================================
function setupConsultaListeners() {
    const inputTermo = document.getElementById('consulta-input-termo');
    const btnConsultar = document.getElementById('btn-consultar-unidade');
    const btnLimpar = document.getElementById('btn-limpar-consulta');

    if (btnConsultar) {
        btnConsultar.addEventListener('click', () => {
            executarConsultaUnidade();
        });
    }

    if (inputTermo) {
        inputTermo.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                executarConsultaUnidade();
            }
        });
    }

    if (btnLimpar) {
        btnLimpar.addEventListener('click', () => {
            limparConsulta();
        });
    }
}

function limparConsulta() {
    const inputTermo = document.getElementById('consulta-input-termo');
    const feedback = document.getElementById('consulta-feedback');
    const container = document.getElementById('consulta-resultado-container');

    if (inputTermo) {
        inputTermo.value = '';
        inputTermo.focus();
    }
    if (feedback) {
        feedback.classList.add('hidden');
        feedback.textContent = '';
    }
    if (container) {
        container.classList.add('hidden');
    }

    // Resetar destaques de match
    const cardSerial = document.getElementById('consulta-card-serial');
    const cardGpon = document.getElementById('consulta-card-gpon');
    const cardMac = document.getElementById('consulta-card-mac');
    const tagMatchSerial = document.getElementById('consulta-tag-match-serial');
    const tagMatchGpon = document.getElementById('consulta-tag-match-gpon');
    const tagMatchMac = document.getElementById('consulta-tag-match-mac');
    if (cardSerial) cardSerial.classList.remove('highlight-match');
    if (cardGpon) cardGpon.classList.remove('highlight-match');
    if (cardMac) cardMac.classList.remove('highlight-match');
    if (tagMatchSerial) tagMatchSerial.classList.add('hidden');
    if (tagMatchGpon) tagMatchGpon.classList.add('hidden');
    if (tagMatchMac) tagMatchMac.classList.add('hidden');

    // Resetar status da senha
    const badgeSenha = document.getElementById('consulta-badge-senha');
    const txtSenha = document.getElementById('consulta-txt-senha');
    const containerSenha = document.getElementById('consulta-container-senha');
    if (badgeSenha) {
        badgeSenha.className = 'consulta-badge hidden';
        badgeSenha.innerHTML = '---';
    }
    if (txtSenha) {
        txtSenha.textContent = '---';
        txtSenha.style.color = '';
    }
    if (containerSenha) {
        containerSenha.className = 'unit-detail-item hidden';
    }

    // Resetar aviso de aguardando recebimento
    const avisoAguardando = document.getElementById('consulta-aviso-aguardando');
    if (avisoAguardando) {
        avisoAguardando.classList.add('hidden');
    }
}

async function executarConsultaUnidade(termoOverride = null) {
    const inputTermo = document.getElementById('consulta-input-termo');
    const feedback = document.getElementById('consulta-feedback');
    const container = document.getElementById('consulta-resultado-container');
    const btnConsultar = document.getElementById('btn-consultar-unidade');

    if (!inputTermo) return;
    if (termoOverride) {
        inputTermo.value = termoOverride;
    }
    const query = inputTermo.value.trim();

    if (!query) {
        if (feedback) {
            feedback.className = 'status-message status-error';
            feedback.innerHTML = '⚠️ Por favor, digite ou bipe um <strong>Serial</strong>, <strong>GPON / PON ID</strong> ou <strong>MAC</strong>.';
            feedback.classList.remove('hidden');
        }
        if (container) container.classList.add('hidden');
        inputTermo.focus();
        return;
    }

    if (/[^A-Za-z0-9]/.test(query)) {
        notifySpecialCharError(inputTermo);
        if (feedback) {
            feedback.className = 'status-message status-error';
            feedback.innerHTML = '🚫 <strong>ERRO</strong>: Caracteres especiais não são permitidos na consulta. Use apenas letras e números.';
            feedback.classList.remove('hidden');
        }
        if (container) container.classList.add('hidden');
        inputTermo.select();
        return;
    }

    // Feedback de carregamento
    if (feedback) {
        feedback.className = 'status-message status-loading';
        feedback.innerHTML = '🔍 Buscando informações e histórico da unidade...';
        feedback.classList.remove('hidden');
    }
    if (container) container.classList.add('hidden');
    if (btnConsultar) btnConsultar.disabled = true;

    try {
        const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/consulta-unidade/${encodeURIComponent(query)}`);
        const data = await res.json();

        if (btnConsultar) btnConsultar.disabled = false;

        if (!res.ok || !data.found) {
            if (feedback) {
                feedback.className = 'status-message status-error';
                feedback.innerHTML = `❌ Nenhuma unidade encontrada para o termo: <strong>${escapeHtml(query)}</strong>. Verifique o código bipado/digitado.`;
                feedback.classList.remove('hidden');
            }
            if (container) container.classList.add('hidden');
            inputTermo.select();
            return;
        }

        // Unidade encontrada com sucesso
        if (feedback) {
            feedback.classList.add('hidden');
        }

        renderConsultaResultado(data);
        if (container) {
            container.classList.remove('hidden');
        }

    } catch (err) {
        console.error('Erro ao consultar unidade:', err);
        if (btnConsultar) btnConsultar.disabled = false;
        if (feedback) {
            feedback.className = 'status-message status-error';
            feedback.innerHTML = '❌ Ocorreu um erro de conexão ao consultar a unidade. Tente novamente.';
            feedback.classList.remove('hidden');
        }
        if (container) container.classList.add('hidden');
    }
}

function renderConsultaResultado(data) {
    const { unit, history } = data;

    // Guarda dados da unidade atual consultada para permitir edição de séries
    currentConsultedUnitData = {
        ...unit,
        recebimento_id: data.detalhes?.recebimento?.id || null,
        serial_number: unit.serial_number || '',
        gpon_id: unit.gpon_id || '',
        mac: unit.mac || '',
        modelo: unit.modelo || ''
    };

    // Elementos de Texto
    const txtModelo = document.getElementById('consulta-txt-modelo');
    const txtSerial = document.getElementById('consulta-txt-serial');
    const txtGpon = document.getElementById('consulta-txt-gpon');
    const txtMac = document.getElementById('consulta-txt-mac');
    const txtFabricante = document.getElementById('consulta-txt-fabricante');
    const txtCodigo = document.getElementById('consulta-txt-codigo');
    const txtDescricao = document.getElementById('consulta-txt-descricao');
    const badgeStatus = document.getElementById('consulta-badge-status');
    const badgePrealerta = document.getElementById('consulta-badge-prealerta');
    const txtTotalEventos = document.getElementById('consulta-total-eventos');
    const timelineEl = document.getElementById('consulta-timeline');

    if (txtModelo) txtModelo.textContent = unit.modelo || 'Não identificado';
    if (txtSerial) txtSerial.textContent = unit.serial_number || '---';
    if (txtGpon) txtGpon.textContent = unit.gpon_id || '---';
    if (txtMac) txtMac.textContent = unit.mac || '---';
    if (txtFabricante) txtFabricante.textContent = unit.fabricante || '---';
    if (txtCodigo) txtCodigo.textContent = unit.codigo || '---';
    if (txtDescricao) txtDescricao.textContent = unit.descricao || '---';

    // Status Atual Badge e Aviso de Aguardando Recebimento
    const avisoAguardando = document.getElementById('consulta-aviso-aguardando');
    const isAguardandoRecebimento = (unit.status_atual || '').toLowerCase().includes('aguardando recebimento') || (!data.detalhes?.recebimento && unit.no_pre_alerta);

    if (badgeStatus) {
        badgeStatus.className = 'consulta-badge';
        const st = (unit.status_atual || '').toLowerCase();
        if (st.includes('sucata')) {
            badgeStatus.innerHTML = '🗑️ Sucata';
            badgeStatus.classList.add('badge-danger-custom');
        } else if (st.includes('expedida')) {
            badgeStatus.innerHTML = `🚚 ${escapeHtml(unit.status_atual)}`;
            badgeStatus.classList.add('badge-success-custom');
        } else if (st.includes('retorno')) {
            badgeStatus.textContent = unit.status_atual;
            badgeStatus.classList.add('badge-success-custom');
        } else if (st.includes('pallet')) {
            badgeStatus.textContent = unit.status_atual;
            badgeStatus.classList.add('badge-warning-custom');
        } else if (st.includes('recebida')) {
            badgeStatus.textContent = unit.status_atual;
            badgeStatus.classList.add('badge-primary');
        } else if (isAguardandoRecebimento) {
            badgeStatus.innerHTML = '⏳ Aguardando Recebimento';
            badgeStatus.classList.add('badge-warning-custom');
        } else {
            badgeStatus.textContent = unit.status_atual || 'Desconhecido';
            badgeStatus.classList.add('badge-neutral');
        }
    }

    if (avisoAguardando) {
        if (isAguardandoRecebimento) {
            avisoAguardando.classList.remove('hidden');
        } else {
            avisoAguardando.classList.add('hidden');
        }
    }

    // Pré-Alerta Badge e Destaque do Identificador de Entrada
    const orig = unit.pre_alerta_origem;
    if (badgePrealerta) {
        badgePrealerta.className = 'consulta-badge';
        if (unit.no_pre_alerta) {
            const viaText = (orig && orig.sigla) ? ` (via ${escapeHtml(orig.sigla)})` : '';
            badgePrealerta.innerHTML = `✅ No Pré-Alerta${viaText}`;
            badgePrealerta.classList.add('badge-success-custom');
        } else {
            badgePrealerta.innerHTML = '⚠️ Fora do Pré-Alerta';
            badgePrealerta.classList.add('badge-danger-custom');
        }
    }

    // Campo de Entrada no Pré-Alerta no Grid de Detalhes
    const txtPrealertaOrigem = document.getElementById('consulta-txt-prealerta-origem');
    if (txtPrealertaOrigem) {
        if (unit.no_pre_alerta) {
            if (orig && orig.valor) {
                txtPrealertaOrigem.innerHTML = `<span style="color: #34d399; font-weight: 600;">${escapeHtml(orig.tipo)}</span>: <span class="font-mono" style="color: #60a5fa; font-weight: 600;">${escapeHtml(orig.valor)}</span>`;
            } else {
                txtPrealertaOrigem.innerHTML = `<span style="color: #34d399; font-weight: 600;">Consta na base de Pré-Alerta</span>`;
            }
        } else {
            txtPrealertaOrigem.innerHTML = `<span style="color: #f87171; font-weight: 500;">Não consta na base</span>`;
        }
    }

    // Destaque visual nos cards dos identificadores (Serial, GPON, MAC)
    const cardSerial = document.getElementById('consulta-card-serial');
    const cardGpon = document.getElementById('consulta-card-gpon');
    const cardMac = document.getElementById('consulta-card-mac');
    const tagMatchSerial = document.getElementById('consulta-tag-match-serial');
    const tagMatchGpon = document.getElementById('consulta-tag-match-gpon');
    const tagMatchMac = document.getElementById('consulta-tag-match-mac');

    if (cardSerial) cardSerial.classList.remove('highlight-match');
    if (cardGpon) cardGpon.classList.remove('highlight-match');
    if (cardMac) cardMac.classList.remove('highlight-match');

    if (tagMatchSerial) tagMatchSerial.classList.add('hidden');
    if (tagMatchGpon) tagMatchGpon.classList.add('hidden');
    if (tagMatchMac) tagMatchMac.classList.add('hidden');

    if (unit.no_pre_alerta && orig && orig.campo) {
        if (orig.campo === 'serial') {
            if (cardSerial) cardSerial.classList.add('highlight-match');
            if (tagMatchSerial) tagMatchSerial.classList.remove('hidden');
        } else if (orig.campo === 'gpon') {
            if (cardGpon) cardGpon.classList.add('highlight-match');
            if (tagMatchGpon) tagMatchGpon.classList.remove('hidden');
        } else if (orig.campo === 'mac') {
            if (cardMac) cardMac.classList.add('highlight-match');
            if (tagMatchMac) tagMatchMac.classList.remove('hidden');
        }
    }

    // Status da Senha (Super_User: Sim = "Com senha", Não = "Sem senha")
    const badgeSenha = document.getElementById('consulta-badge-senha');
    const txtSenha = document.getElementById('consulta-txt-senha');
    const containerSenha = document.getElementById('consulta-container-senha');

    const superUser = unit.super_user;

    if (superUser === 'Sim') {
        if (badgeSenha) {
            badgeSenha.innerHTML = '🔑 Com senha';
            badgeSenha.className = 'consulta-badge badge-senha-com';
            badgeSenha.classList.remove('hidden');
        }
        if (txtSenha) {
            txtSenha.textContent = 'Com senha';
            txtSenha.style.color = '#fbbf24';
        }
        if (containerSenha) containerSenha.classList.remove('hidden');
    } else if (superUser === 'Não') {
        if (badgeSenha) {
            badgeSenha.innerHTML = '🔓 Sem senha';
            badgeSenha.className = 'consulta-badge badge-senha-sem';
            badgeSenha.classList.remove('hidden');
        }
        if (txtSenha) {
            txtSenha.textContent = 'Sem senha';
            txtSenha.style.color = '#60a5fa';
        }
        if (containerSenha) containerSenha.classList.remove('hidden');
    } else {
        if (badgeSenha) {
            badgeSenha.className = 'consulta-badge hidden';
            badgeSenha.innerHTML = '---';
        }
        if (txtSenha) {
            txtSenha.textContent = '---';
            txtSenha.style.color = '';
        }
        if (containerSenha) {
            containerSenha.classList.add('hidden');
        }
    }

    // Contador de Eventos
    const totalEventos = Array.isArray(history) ? history.length : 0;
    if (txtTotalEventos) {
        txtTotalEventos.textContent = `${totalEventos} evento${totalEventos === 1 ? '' : 's'}`;
    }

    // Renderizar Timeline
    if (timelineEl) {
        if (!history || history.length === 0) {
            timelineEl.innerHTML = '<p style="color: var(--text-secondary); font-style: italic;">Nenhum evento registrado para esta unidade.</p>';
            return;
        }

        timelineEl.innerHTML = history.map(item => {
            const dataHoraFmt = item.data_hora ? formatarDataHoraConsulta(item.data_hora) : 'Data não informada';
            
            // Ícone correspondente à etapa
            let iconSvg = '';
            if (item.tipo === 'pre-alerta') {
                iconSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="5" rx="9" ry="3"></ellipse><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"></path><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"></path></svg>`;
            } else if (item.tipo === 'recebimento') {
                iconSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 7h-3a2 2 0 0 1-2-2V2"/><path d="M9 18a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h7l4 4v10a2 2 0 0 1-2 2z"/><path d="M3 15h6v6"/></svg>`;
            } else if (item.tipo === 'pallet') {
                iconSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>`;
            } else if (item.tipo === 'retorno') {
                iconSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path></svg>`;
            } else if (item.tipo === 'expedicao' || item.tipo === 'expedicao-tim') {
                iconSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>`;
            } else {
                iconSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>`;
            }

            return `
                <div class="timeline-step ${item.tipo || ''}">
                    <div class="timeline-step-icon">
                        ${iconSvg}
                    </div>
                    <div class="timeline-step-content">
                        <div class="timeline-step-header">
                            <span class="timeline-step-title">${escapeHtml(item.titulo || item.etapa)}</span>
                            <span class="timeline-step-date">
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
                                ${dataHoraFmt}
                            </span>
                        </div>
                        <div class="timeline-step-desc">
                            ${escapeHtml(item.descricao || '')}
                        </div>
                        <div class="timeline-step-meta">
                            <span>Operador: <strong>${escapeHtml(item.usuario || 'Sistema')}</strong></span>
                            <span>Status: <strong>${escapeHtml(item.status || 'Registrado')}</strong></span>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }
}

function formatarDataHoraConsulta(isoString) {
    if (!isoString) return '---';
    try {
        const d = new Date(isoString);
        if (isNaN(d.getTime())) return isoString;
        return d.toLocaleDateString('pt-BR') + ' às ' + d.toLocaleTimeString('pt-BR');
    } catch (e) {
        return isoString;
    }
}

// ============================================================
// Edição das Séries da Unidade (Serial, GPON, MAC)
// ============================================================
let currentConsultedUnitData = null;

function setupEditarSeriesModal() {
    const form = document.getElementById('form-editar-series');
    const btnClose = document.getElementById('btn-close-modal-edit-series');
    const btnCancel = document.getElementById('btn-cancel-edit-series');
    const btnConsultaEditar = document.getElementById('btn-consulta-editar-series');
    const selectModelo = document.getElementById('edit-unit-modelo');

    if (btnClose) {
        btnClose.addEventListener('click', fecharModalEditarSeries);
    }
    if (btnCancel) {
        btnCancel.addEventListener('click', fecharModalEditarSeries);
    }

    if (btnConsultaEditar) {
        btnConsultaEditar.addEventListener('click', () => {
            if (!currentConsultedUnitData) {
                alert('Nenhuma unidade consultada no momento.');
                return;
            }
            abrirModalEditarSeries(currentConsultedUnitData);
        });
    }

    if (selectModelo) {
        selectModelo.addEventListener('change', () => {
            atualizarCamposModalEditar(selectModelo.value);
        });
    }

    if (form) {
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            await salvarEdicaoSeries();
        });
    }
}

function atualizarCamposModalEditar(modelo) {
    const isException = (window.modelFieldsConfig && window.modelFieldsConfig[modelo] === 2);
    const labelOpt = document.getElementById('label-edit-gpon-opt');
    const inputGpon = document.getElementById('edit-unit-gpon');
    if (labelOpt && inputGpon) {
        if (isException) {
            labelOpt.textContent = 'Não aplicável para este modelo';
            inputGpon.placeholder = '(Não aplicável)';
        } else {
            labelOpt.textContent = 'Obrigatório';
            inputGpon.placeholder = 'Digite o GPON / PON ID';
        }
    }
}

function fecharModalEditarSeries() {
    const modal = document.getElementById('modal-editar-series');
    if (modal) modal.classList.add('hidden');
    const statusMsg = document.getElementById('edit-series-status');
    if (statusMsg) {
        statusMsg.classList.add('hidden');
        statusMsg.textContent = '';
    }
}

async function abrirModalEditarSeries(dados) {
    if (!dados) return;
    const modal = document.getElementById('modal-editar-series');
    if (!modal) return;

    // Popula select de modelos
    const selectModelo = document.getElementById('edit-unit-modelo');
    if (selectModelo) {
        selectModelo.innerHTML = '';
        let modelos = [];
        try {
            const keys = await dbModelos.keys();
            for (const k of keys) {
                const m = await dbModelos.getItem(k);
                if (m) modelos.push(m);
            }
        } catch (e) {}
        if (modelos.length === 0 && typeof defaultModels !== 'undefined') {
            modelos = defaultModels;
        }
        modelos.forEach(m => {
            const opt = document.createElement('option');
            opt.value = m.name;
            opt.textContent = m.name;
            opt.style.color = '#000';
            selectModelo.appendChild(opt);
        });

        // Se o modelo da unidade não estiver na lista, adiciona
        if (dados.modelo && !Array.from(selectModelo.options).some(o => o.value === dados.modelo)) {
            const opt = document.createElement('option');
            opt.value = dados.modelo;
            opt.textContent = dados.modelo;
            opt.style.color = '#000';
            selectModelo.appendChild(opt);
        }

        if (dados.modelo) {
            selectModelo.value = dados.modelo;
        }
    }

    // Popula campos hidden e inputs
    const inputId = document.getElementById('edit-unit-id');
    const inputOldSerial = document.getElementById('edit-unit-old-serial');
    const inputOldGpon = document.getElementById('edit-unit-old-gpon');
    const inputOldMac = document.getElementById('edit-unit-old-mac');

    const inputSerial = document.getElementById('edit-unit-serial');
    const inputGpon = document.getElementById('edit-unit-gpon');
    const inputMac = document.getElementById('edit-unit-mac');
    const inputMotivo = document.getElementById('edit-unit-motivo');

    const serialVal = dados.serial_number || dados.serial || '';
    const gponVal = dados.gpon_id || dados.pon || '';
    const macVal = dados.mac || '';

    if (inputId) inputId.value = dados.recebimento_id || dados.id || '';
    if (inputOldSerial) inputOldSerial.value = serialVal;
    if (inputOldGpon) inputOldGpon.value = gponVal;
    if (inputOldMac) inputOldMac.value = macVal;

    if (inputSerial) inputSerial.value = serialVal;
    if (inputGpon) inputGpon.value = gponVal;
    if (inputMac) inputMac.value = macVal;
    if (inputMotivo) inputMotivo.value = '';

    atualizarCamposModalEditar(selectModelo ? selectModelo.value : dados.modelo);

    const statusMsg = document.getElementById('edit-series-status');
    if (statusMsg) {
        statusMsg.classList.add('hidden');
        statusMsg.textContent = '';
    }

    modal.classList.remove('hidden');
    if (inputSerial) {
        setTimeout(() => {
            inputSerial.focus();
            inputSerial.select();
        }, 100);
    }
}

async function salvarEdicaoSeries() {
    const inputId = document.getElementById('edit-unit-id');
    const inputOldSerial = document.getElementById('edit-unit-old-serial');
    const inputOldGpon = document.getElementById('edit-unit-old-gpon');
    const inputOldMac = document.getElementById('edit-unit-old-mac');

    const selectModelo = document.getElementById('edit-unit-modelo');
    const inputSerial = document.getElementById('edit-unit-serial');
    const inputGpon = document.getElementById('edit-unit-gpon');
    const inputMac = document.getElementById('edit-unit-mac');
    const inputMotivo = document.getElementById('edit-unit-motivo');
    const statusMsg = document.getElementById('edit-series-status');
    const btnSave = document.getElementById('btn-save-edit-series');

    const showModalStatus = (msg, isError) => {
        if (!statusMsg) return;
        statusMsg.className = `status-message ${isError ? 'status-error' : 'status-success'}`;
        statusMsg.innerHTML = msg;
        statusMsg.classList.remove('hidden');
    };

    const newSerial = (inputSerial ? inputSerial.value : '').trim().toUpperCase();
    const newGpon = (inputGpon ? inputGpon.value : '').trim().toUpperCase();
    const newMac = (inputMac ? inputMac.value : '').trim().toUpperCase();
    const newModelo = selectModelo ? selectModelo.value : '';
    const motivo = inputMotivo ? inputMotivo.value.trim() : '';

    const oldSerial = inputOldSerial ? inputOldSerial.value : '';
    const oldGpon = inputOldGpon ? inputOldGpon.value : '';
    const oldMac = inputOldMac ? inputOldMac.value : '';
    const recId = inputId && inputId.value ? parseInt(inputId.value, 10) : null;

    if (!newSerial) {
        showModalStatus('⚠️ O Serial Number é obrigatório.', true);
        if (inputSerial) inputSerial.focus();
        return;
    }
    if (!newMac) {
        showModalStatus('⚠️ O Endereço MAC é obrigatório.', true);
        if (inputMac) inputMac.focus();
        return;
    }

    if (newMac.length !== 12) {
        showModalStatus('⚠️ O Endereço MAC deve conter exatamente 12 caracteres.', true);
        if (inputMac) inputMac.focus();
        return;
    }

    if (/[^A-Za-z0-9]/.test(newSerial) || (newGpon && /[^A-Za-z0-9]/.test(newGpon)) || /[^A-Za-z0-9]/.test(newMac)) {
        showModalStatus('🚫 Caracteres especiais não são permitidos nas séries!', true);
        return;
    }

    const isException = (window.modelFieldsConfig && window.modelFieldsConfig[newModelo] === 2);
    if (!isException && !newGpon) {
        showModalStatus(`⚠️ Para o modelo ${newModelo}, o GPON ID é obrigatório.`, true);
        if (inputGpon) inputGpon.focus();
        return;
    }

    if (btnSave) btnSave.disabled = true;
    showModalStatus('Salvando alterações no banco de dados...', false);

    try {
        const payload = {
            recebimento_id: isNaN(recId) ? null : recId,
            old_serial: oldSerial,
            old_gpon: oldGpon,
            old_mac: oldMac,
            new_serial: newSerial,
            new_gpon: isException ? '' : newGpon,
            new_mac: newMac,
            new_modelo: newModelo,
            motivo: motivo,
            usuario: currentUser ? currentUser.username : 'OPERADOR'
        };

        const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/unidades/editar-series`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await res.json();
        if (btnSave) btnSave.disabled = false;

        if (!res.ok || !data.success) {
            showModalStatus(`❌ ${data.error || 'Erro ao salvar alterações no servidor.'}`, true);
            return;
        }

        // Atualiza LocalForage dbRecebidos se presente
        try {
            const keys = await dbRecebidos.keys();
            for (const k of keys) {
                const item = await dbRecebidos.getItem(k);
                if (item && (item.serial === oldSerial || item.mac === oldMac || (oldGpon && item.pon === oldGpon))) {
                    item.serial = newSerial;
                    item.pon = isException ? '' : newGpon;
                    item.mac = newMac;
                    item.modelo = newModelo;
                    if (data.updated && typeof data.updated.no_pre_alerta !== 'undefined') {
                        item.noPreAlerta = data.updated.no_pre_alerta;
                    }
                    await dbRecebidos.setItem(k, item);
                    break;
                }
            }
        } catch (localErr) {
            console.warn('Erro ao atualizar cache local:', localErr);
        }

        showModalStatus('✅ Séries atualizadas com sucesso!', false);

        setTimeout(async () => {
            fecharModalEditarSeries();

            // Atualiza tela correspondente
            const activeTab = document.querySelector('.tab-content.active');
            if (activeTab && activeTab.id === 'consulta') {
                await executarConsultaUnidade(newSerial);
            } else if (activeTab && activeTab.id === 'recebimento') {
                await loadRecentRecebimentos();
                await updateCounters();
            } else if (activeTab && activeTab.id === 'expedicao-pintura') {
                if (typeof currentExpedicaoPallet !== 'undefined' && currentExpedicaoPallet) {
                    await selecionarPalletAberto(currentExpedicaoPallet.codigo_pallet);
                } else {
                    await loadActivePallet();
                }
            } else if (activeTab && activeTab.id === 'expedicao-garantia') {
                if (typeof currentGarantiaPallet !== 'undefined' && currentGarantiaPallet) {
                    await selecionarPalletGarantiaAberto(currentGarantiaPallet.codigo_pallet);
                } else {
                    await loadActivePalletGarantia();
                }
            } else if (activeTab && activeTab.id === 'retorno-pintura') {
                await loadRetornoPinturaData();
            }
        }, 700);

    } catch (err) {
        console.error('Erro de conexão ao salvar edição de séries:', err);
        if (btnSave) btnSave.disabled = false;
        showModalStatus('❌ Erro de conexão com o servidor. Tente novamente.', true);
    }
}

// Helpers globais chamados diretamente de botões nas tabelas
function handleEditarRecentRecebimento(serial) {
    dbRecebidos.iterate((item) => {
        if (item.serial === serial) {
            abrirModalEditarSeries({
                id: item.id,
                serial_number: item.serial,
                gpon_id: item.pon,
                mac: item.mac,
                modelo: item.modelo
            });
            return item;
        }
    }).catch(err => {
        console.error(err);
        // Fallback: consulta no servidor
        abrirModalEditarSeries({
            serial_number: serial
        });
    });
}

function handleEditarItemPallet(serial, gpon, mac, modelo) {
    abrirModalEditarSeries({
        serial_number: serial,
        gpon_id: gpon,
        mac: mac,
        modelo: modelo
    });
}

// ============================================================
// ROMANEIO LIVRE - CRIAÇÃO, ADIÇÃO LIVRE DE ITENS, IMPRESSÃO E EXCEL
// ============================================================
let romaneioLivreState = {
    id: null,
    number: 1,
    items: [], // Array de { id, palletId, model, boxes, units }
    history: []
};

function getRomaneioLivreDefaultDateTime() {
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}  ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function getRomaneioLivreHeaderFromInputs() {
    const getVal = id => {
        const el = document.getElementById(id);
        return el ? el.value.trim() : '';
    };
    const yearSuffix = new Date().getFullYear().toString().slice(-2);
    return {
        responsavel: getVal('roml-responsavel'),
        dataHora: getVal('roml-datahora') || getRomaneioLivreDefaultDateTime(),
        cliente: getVal('roml-cliente') || 'TIM',
        destino: getVal('roml-destino'),
        nf: getVal('roml-nf'),
        natureza: getVal('roml-natureza') || 'RETORNO DE CONSERTO',
        volume: getVal('roml-volume'),
        loteIdent: getVal('roml-lote-ident') || `LIVRE_${yearSuffix}`,
        transportadora: getVal('roml-transportadora'),
        motorista: getVal('roml-motorista'),
        rgCpf: getVal('roml-rgcpf'),
        placa: getVal('roml-placa'),
        ajudante: getVal('roml-ajudante')
    };
}

function setRomaneioLivreHeaderInputs(data = {}) {
    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val !== undefined && val !== null ? val : '';
    };
    const yearSuffix = new Date().getFullYear().toString().slice(-2);
    const lastResp = localStorage.getItem('last_exp_responsavel') || (currentUser ? currentUser.username : '');

    setVal('roml-responsavel', data.responsavel !== undefined ? data.responsavel : lastResp);
    setVal('roml-datahora', data.dataHora || getRomaneioLivreDefaultDateTime());
    setVal('roml-cliente', data.cliente !== undefined ? data.cliente : 'TIM');
    setVal('roml-destino', data.destino || '');
    setVal('roml-nf', data.nf || '');
    setVal('roml-natureza', data.natureza !== undefined ? data.natureza : 'RETORNO DE CONSERTO');
    setVal('roml-volume', data.volume || '');
    setVal('roml-lote-ident', data.loteIdent || `LIVRE_${yearSuffix}`);
    setVal('roml-transportadora', data.transportadora || '');
    setVal('roml-motorista', data.motorista || '');
    setVal('roml-rgcpf', data.rgCpf || '');
    setVal('roml-placa', data.placa || '');
    setVal('roml-ajudante', data.ajudante || '');
}

function saveRomaneioLivreDraftLocal() {
    try {
        const draft = {
            id: romaneioLivreState.id,
            number: romaneioLivreState.number,
            headerData: getRomaneioLivreHeaderFromInputs(),
            items: romaneioLivreState.items
        };
        localStorage.setItem('romaneio_livre_draft', JSON.stringify(draft));
    } catch (e) {}
}

function loadRomaneioLivreDraftLocal() {
    try {
        const raw = localStorage.getItem('romaneio_livre_draft');
        if (!raw) return false;
        const draft = JSON.parse(raw);
        if (draft && (Array.isArray(draft.items) && draft.items.length > 0 || (draft.headerData && draft.headerData.destino))) {
            romaneioLivreState.id = draft.id || null;
            romaneioLivreState.number = draft.number || 1;
            romaneioLivreState.items = Array.isArray(draft.items) ? draft.items : [];
            setRomaneioLivreHeaderInputs(draft.headerData || {});
            updateRomaneioLivreEditingBadge();
            return true;
        }
    } catch (e) {}
    return false;
}

function updateRomaneioLivreEditingBadge() {
    const badge = document.getElementById('roml-badge-editing');
    if (!badge) return;
    if (romaneioLivreState.id) {
        badge.textContent = `Editando Romaneio Salvo (#${romaneioLivreState.number || 1})`;
        badge.style.background = 'rgba(59, 130, 246, 0.2)';
        badge.style.color = '#60a5fa';
        badge.style.borderColor = 'rgba(59, 130, 246, 0.4)';
    } else {
        badge.textContent = 'Novo Romaneio Livre';
        badge.style.background = 'rgba(16, 185, 129, 0.15)';
        badge.style.color = '#34d399';
        badge.style.borderColor = 'rgba(16, 185, 129, 0.35)';
    }
}

function initRomaneioLivreTab() {
    const dtInput = document.getElementById('roml-datahora');
    if (dtInput && !dtInput.value.trim()) {
        if (!loadRomaneioLivreDraftLocal()) {
            setRomaneioLivreHeaderInputs({});
        }
    }
    renderRomaneioLivreItemsTable();
    renderRomaneioLivrePreview();
    loadRomaneioLivreHistory();
}

function setupRomaneioLivreListeners() {
    const headerInputIds = [
        'roml-responsavel', 'roml-datahora', 'roml-cliente', 'roml-destino',
        'roml-nf', 'roml-natureza', 'roml-volume', 'roml-lote-ident',
        'roml-transportadora', 'roml-motorista', 'roml-rgcpf', 'roml-placa', 'roml-ajudante'
    ];

    headerInputIds.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('input', () => {
                saveRomaneioLivreDraftLocal();
                renderRomaneioLivrePreview();
            });
        }
    });

    const formAddItem = document.getElementById('form-roml-add-item');
    if (formAddItem) {
        formAddItem.addEventListener('submit', (e) => {
            e.preventDefault();
            handleAddOrUpdateRomaneioLivreItem();
        });
    }

    const btnCancelEdit = document.getElementById('btn-roml-cancel-edit-item');
    if (btnCancelEdit) {
        btnCancelEdit.addEventListener('click', () => {
            resetRomaneioLivreItemForm();
        });
    }

    const btnLimparItens = document.getElementById('btn-roml-limpar-itens');
    if (btnLimparItens) {
        btnLimparItens.addEventListener('click', () => {
            if (romaneioLivreState.items.length === 0) return;
            if (!confirm('Deseja remover todos os itens deste romaneio?')) return;
            romaneioLivreState.items = [];
            resetRomaneioLivreItemForm();
            saveRomaneioLivreDraftLocal();
            renderRomaneioLivreItemsTable();
            renderRomaneioLivrePreview();
        });
    }

    const btnNovo = document.getElementById('btn-roml-novo');
    if (btnNovo) {
        btnNovo.addEventListener('click', () => {
            if (romaneioLivreState.items.length > 0 && !confirm('Deseja iniciar um novo romaneio livre em branco?')) {
                return;
            }
            romaneioLivreState.id = null;
            romaneioLivreState.number = (romaneioLivreState.history.length || 0) + 1;
            romaneioLivreState.items = [];
            setRomaneioLivreHeaderInputs({});
            resetRomaneioLivreItemForm();
            updateRomaneioLivreEditingBadge();
            localStorage.removeItem('romaneio_livre_draft');
            renderRomaneioLivreItemsTable();
            renderRomaneioLivrePreview();
            if (typeof showToast === 'function') showToast('Novo romaneio livre iniciado.', 'info');
        });
    }

    const btnSalvar = document.getElementById('btn-roml-salvar');
    if (btnSalvar) {
        btnSalvar.addEventListener('click', () => {
            salvarRomaneioLivreNoServidor();
        });
    }

    const btnExcel = document.getElementById('btn-roml-excel');
    if (btnExcel) {
        btnExcel.addEventListener('click', () => {
            exportRomaneioLivreXLSX();
        });
    }

    const btnImprimir = document.getElementById('btn-roml-imprimir');
    if (btnImprimir) {
        btnImprimir.addEventListener('click', () => {
            printRomaneioLivre();
        });
    }

    const btnRefreshHist = document.getElementById('btn-roml-refresh-history');
    if (btnRefreshHist) {
        btnRefreshHist.addEventListener('click', () => {
            loadRomaneioLivreHistory();
        });
    }
}

function handleAddOrUpdateRomaneioLivreItem() {
    const modeloEl = document.getElementById('roml-item-modelo');
    const qtdEl = document.getElementById('roml-item-qtd');
    const palletEl = document.getElementById('roml-item-pallet');
    const editIdxEl = document.getElementById('roml-edit-item-index');

    const model = modeloEl ? modeloEl.value.trim().toUpperCase() : '';
    const units = qtdEl && qtdEl.value !== '' ? Math.max(1, parseInt(qtdEl.value, 10) || 1) : 1;
    let rawPallet = palletEl ? palletEl.value.trim().toUpperCase() : '';

    if (!model) {
        if (typeof showToast === 'function') showToast('Informe a Descrição / Modelo do item.', 'warning');
        if (modeloEl) modeloEl.focus();
        return;
    }
    if (!units || units <= 0) {
        if (typeof showToast === 'function') showToast('Informe uma Quantidade válida (maior que 0).', 'warning');
        if (qtdEl) qtdEl.focus();
        return;
    }

    const editIndex = editIdxEl ? parseInt(editIdxEl.value, 10) : -1;
    const pad = n => String(n).padStart(2, '0');
    if (!rawPallet) {
        const num = editIndex >= 0 ? editIndex + 1 : (romaneioLivreState.items.length + 1);
        rawPallet = `PLT ${pad(num)}`;
    }

    if (editIndex >= 0 && editIndex < romaneioLivreState.items.length) {
        romaneioLivreState.items[editIndex] = {
            ...romaneioLivreState.items[editIndex],
            model,
            units,
            palletId: rawPallet
        };
        if (typeof showToast === 'function') showToast(`Item #${editIndex + 1} atualizado!`, 'success');
    } else {
        romaneioLivreState.items.push({
            id: 'ITEM-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4),
            model,
            units,
            palletId: rawPallet
        });
        if (typeof showToast === 'function') showToast(`Item "${model}" (${units} un) adicionado!`, 'success');
    }

    resetRomaneioLivreItemForm();
    saveRomaneioLivreDraftLocal();
    renderRomaneioLivreItemsTable();
    renderRomaneioLivrePreview();

    if (modeloEl) modeloEl.focus();
}

function resetRomaneioLivreItemForm() {
    const modeloEl = document.getElementById('roml-item-modelo');
    const qtdEl = document.getElementById('roml-item-qtd');
    const palletEl = document.getElementById('roml-item-pallet');
    const editIdxEl = document.getElementById('roml-edit-item-index');
    const btnSubmit = document.getElementById('btn-roml-submit-item');
    const btnCancel = document.getElementById('btn-roml-cancel-edit-item');

    if (modeloEl) modeloEl.value = '';
    if (qtdEl) qtdEl.value = '1';
    if (palletEl) palletEl.value = '';
    if (editIdxEl) editIdxEl.value = '-1';
    if (btnSubmit) {
        btnSubmit.innerHTML = '➕ Adicionar Item';
        btnSubmit.style.background = '#10b981';
        btnSubmit.style.borderColor = '#10b981';
    }
    if (btnCancel) btnCancel.classList.add('hidden');
}

function editarItemRomaneioLivre(index) {
    const item = romaneioLivreState.items[index];
    if (!item) return;

    const modeloEl = document.getElementById('roml-item-modelo');
    const qtdEl = document.getElementById('roml-item-qtd');
    const palletEl = document.getElementById('roml-item-pallet');
    const editIdxEl = document.getElementById('roml-edit-item-index');
    const btnSubmit = document.getElementById('btn-roml-submit-item');
    const btnCancel = document.getElementById('btn-roml-cancel-edit-item');

    if (modeloEl) modeloEl.value = item.model || '';
    if (qtdEl) qtdEl.value = item.units !== undefined ? item.units : 1;
    if (palletEl) palletEl.value = item.palletId || '';
    if (editIdxEl) editIdxEl.value = String(index);

    if (btnSubmit) {
        btnSubmit.innerHTML = `💾 Salvar Item #${index + 1}`;
        btnSubmit.style.background = '#3b82f6';
        btnSubmit.style.borderColor = '#3b82f6';
    }
    if (btnCancel) btnCancel.classList.remove('hidden');
    if (modeloEl) modeloEl.focus();
}

function removerItemRomaneioLivre(index) {
    if (index < 0 || index >= romaneioLivreState.items.length) return;
    romaneioLivreState.items.splice(index, 1);
    resetRomaneioLivreItemForm();
    saveRomaneioLivreDraftLocal();
    renderRomaneioLivreItemsTable();
    renderRomaneioLivrePreview();
}

function duplicarItemRomaneioLivre(index) {
    const item = romaneioLivreState.items[index];
    if (!item) return;
    romaneioLivreState.items.splice(index + 1, 0, {
        id: 'ITEM-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4),
        model: item.model,
        units: item.units,
        palletId: item.palletId
    });
    saveRomaneioLivreDraftLocal();
    renderRomaneioLivreItemsTable();
    renderRomaneioLivrePreview();
}

function renderRomaneioLivreItemsTable() {
    const tbody = document.getElementById('roml-items-tbody');
    const resumoBar = document.getElementById('roml-resumo-bar');
    if (!tbody) return;

    const items = romaneioLivreState.items || [];
    const totalUnits = items.reduce((acc, it) => acc + (Number(it.units) || 0), 0);

    if (resumoBar) {
        resumoBar.textContent = `${items.length} ${items.length === 1 ? 'item' : 'itens'} · ${totalUnits} ${totalUnits === 1 ? 'peça' : 'peças'}`;
    }

    if (items.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="5" style="padding: 22px; text-align: center; color: var(--text-secondary);">
                    Nenhum item adicionado ainda. Preencha os campos acima e clique em <strong>"Adicionar Item"</strong>.
                </td>
            </tr>
        `;
        return;
    }

    const pad = n => String(n).padStart(2, '0');
    tbody.innerHTML = items.map((item, idx) => `
        <tr style="border-bottom: 1px solid rgba(255,255,255,0.06);">
            <td style="padding: 8px 10px; font-weight: 700; color: var(--text-secondary);">${pad(idx + 1)}</td>
            <td style="padding: 8px 10px; font-weight: 600; color: #fff;">${escapeHtml(item.model)}</td>
            <td style="padding: 8px 10px; text-align: center; color: #6ee7b7; font-weight: 700; font-size: 0.95rem;">${item.units}</td>
            <td style="padding: 8px 10px; font-family: monospace; font-weight: 600; color: #60a5fa;">${escapeHtml(item.palletId || '—')}</td>
            <td style="padding: 8px 10px; text-align: right; white-space: nowrap;">
                <button type="button" onclick="editarItemRomaneioLivre(${idx})" class="btn btn-secondary" style="padding: 3px 8px; font-size: 0.75rem; margin-right: 4px;" title="Editar linha">✏️</button>
                <button type="button" onclick="duplicarItemRomaneioLivre(${idx})" class="btn btn-secondary" style="padding: 3px 8px; font-size: 0.75rem; margin-right: 4px;" title="Duplicar linha">📋</button>
                <button type="button" onclick="removerItemRomaneioLivre(${idx})" class="btn btn-danger" style="padding: 3px 8px; font-size: 0.75rem;" title="Remover linha">🗑️</button>
            </td>
        </tr>
    `).join('');
}

function buildRomaneioLivrePseudoLot() {
    const header = getRomaneioLivreHeaderFromInputs();
    const items = romaneioLivreState.items || [];
    const pad = n => String(n).padStart(2, '0');
    const autoVolume = `${pad(items.length)} ${items.length === 1 ? 'PALLET' : 'PALLETS'}`;

    return {
        id: romaneioLivreState.id || 'ROML-PREVIEW',
        number: romaneioLivreState.number || 1,
        dest: header.destino || '',
        status: 'expedido',
        expeditionData: {
            ...header,
            volume: header.volume || autoVolume
        },
        groups: items.map((it, idx) => ({
            id: it.id || (`GRP-${idx + 1}`),
            number: idx + 1,
            palletIds: [it.palletId || `VOL-${pad(idx + 1)}`],
            model: it.model || '—',
            totalBoxes: Number(it.boxes) || 0,
            totalUnits: Number(it.units) || 0,
            dest: header.destino || '—',
            palletDetails: [{
                palletId: it.palletId || `VOL-${pad(idx + 1)}`,
                rawId: it.palletId || `VOL-${pad(idx + 1)}`,
                model: it.model || '—',
                totalBoxes: Number(it.boxes) || 0,
                totalUnits: Number(it.units) || 0,
                dest: header.destino || '—'
            }]
        }))
    };
}

function buildRomaneioLivreHtml() {
    const header = getRomaneioLivreHeaderFromInputs();
    const items = romaneioLivreState.items || [];
    const pad = n => String(n).padStart(2, '0');
    const numItems = items.length;
    const volumeStr = header.volume ? header.volume : `${pad(numItems)} ${numItems === 1 ? 'VOLUME' : 'VOLUMES'}`;
    const loteIdent = header.loteIdent || `LIVRE_${new Date().getFullYear().toString().slice(-2)}`;

    let totalUnits = 0;
    const modelMap = {};

    const rowsHtml = items.length > 0 ? items.map((it, idx) => {
        const units = Number(it.units) || 0;
        totalUnits += units;

        const mName = (it.model || 'NÃO ESPECIFICADO').trim();
        if (!modelMap[mName]) {
            modelMap[mName] = { pallets: 0, units: 0 };
        }
        modelMap[mName].pallets += 1;
        modelMap[mName].units += units;

        const palletDisplay = it.palletId ? it.palletId : `PLT ${pad(idx + 1)}`;

        return `
            <tr>
                <td style="border:1px solid #000;padding:6px 6px;text-align:center;font-size:12px;font-weight:bold;color:#000;">${pad(idx + 1)}</td>
                <td style="border:1px solid #000;padding:6px 10px;text-align:left;font-size:12px;font-weight:600;color:#000;">${escapeHtml(mName)}</td>
                <td style="border:1px solid #000;padding:6px 8px;text-align:center;font-size:12px;font-weight:bold;color:#000;">${units}</td>
                <td class="pallet-code-cell" style="border:1px solid #000;padding:6px 8px;text-align:center;font-size:12px;font-family:monospace,Arial,sans-serif;font-weight:bold;color:#000;word-break:break-all;">${escapeHtml(palletDisplay)}</td>
            </tr>
        `;
    }).join('') : `
        <tr>
            <td colspan="4" style="border:1px solid #000;padding:16px;text-align:center;font-size:12px;color:#64748b;">Nenhum item adicionado ao romaneio ainda.</td>
        </tr>
    `;

    const modelEntries = Object.entries(modelMap);
    const modelRowsHtml = modelEntries.map(([mName, mData]) => `
        <tr>
            <td style="border:1px solid #000;padding:5px 8px;font-size:11.5px;font-weight:600;color:#000;">${escapeHtml(mName)}</td>
            <td style="border:1px solid #000;padding:5px 6px;text-align:center;font-size:11.5px;color:#000;">${mData.pallets}</td>
            <td style="border:1px solid #000;padding:5px 8px;text-align:center;font-size:11.5px;font-weight:bold;color:#000;">${mData.units}</td>
        </tr>
    `).join('');

    return `
        <div class="romaneio-paper" style="background:#ffffff;color:#000000;padding:28px 36px;font-family:Arial,Helvetica,sans-serif;border-radius:4px;max-width:640px;margin:0 auto;box-shadow:0 4px 20px rgba(0,0,0,0.35);text-align:left;">
            <div style="display:flex;justify-content:center;margin-bottom:18px;">
                <img src="logo.png" alt="CTDI" style="max-height:54px;max-width:260px;object-fit:contain;display:block;" />
            </div>

            <div style="font-size:12px;color:#000000;line-height:1.75;font-weight:bold;text-align:left;">
                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">RESPONSÁVEL EXPEDIÇÃO:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${escapeHtml(header.responsavel)}</span>
                </div>
                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">DATA E HORA:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${escapeHtml(header.dataHora)}</span>
                </div>
                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">CLIENTE:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${escapeHtml(header.cliente)}</span>
                </div>
                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">DESTINO:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${escapeHtml(header.destino)}</span>
                </div>
                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">NF:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${escapeHtml(header.nf)}</span>
                </div>

                <div style="height:8px;"></div>

                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">NATUREZA OPERAÇÃO:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${escapeHtml(header.natureza)}</span>
                </div>

                <div style="height:8px;"></div>

                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">VOLUME:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${escapeHtml(volumeStr)}</span>
                </div>
                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">TRANSPORTADORA:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${escapeHtml(header.transportadora)}</span>
                </div>
                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">MOTORISTA:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${escapeHtml(header.motorista)}</span>
                </div>
                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">RG/CPF:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${escapeHtml(header.rgCpf)}</span>
                </div>
                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">PLACA VEÍCULO:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${escapeHtml(header.placa)}</span>
                </div>
                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">AJUDANTE:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;">${escapeHtml(header.ajudante)}</span>
                </div>
                <div class="rom-field-row" style="margin-bottom:2px;display:flex;align-items:flex-end;text-align:left;">
                    <span class="rom-label" style="white-space:nowrap;margin-right:6px;text-align:left;">ASSINATURA:</span>
                    <span class="rom-val" style="flex:1;border-bottom:1px solid #000;padding-bottom:1px;min-height:16px;text-align:left;"></span>
                </div>
            </div>

            <!-- Cards Resumo -->
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:16px;margin-bottom:12px;">
                <div style="border:1px solid #000;padding:6px;text-align:center;background:#f8fafc;border-radius:3px;">
                    <div style="font-size:9.5px;font-weight:bold;text-transform:uppercase;color:#475569;">Total Volumes / Itens</div>
                    <div style="font-size:16px;font-weight:900;color:#1e3a8a;">${pad(numItems)}</div>
                </div>
                <div style="border:1px solid #000;padding:6px;text-align:center;background:#f8fafc;border-radius:3px;">
                    <div style="font-size:9.5px;font-weight:bold;text-transform:uppercase;color:#475569;">Total de Peças</div>
                    <div style="font-size:16px;font-weight:900;color:#065f46;">${totalUnits}</div>
                </div>
                <div style="border:1px solid #000;padding:6px;text-align:center;background:#f8fafc;border-radius:3px;">
                    <div style="font-size:9.5px;font-weight:bold;text-transform:uppercase;color:#475569;">Lote / Tabela</div>
                    <div style="font-size:14px;font-weight:900;color:#581c87;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(loteIdent)}</div>
                </div>
            </div>

            <!-- Tabela Principal -->
            <div style="margin-top:8px;">
                <table style="width:100%;border-collapse:collapse;border:1.5px solid #000;font-family:Arial,Helvetica,sans-serif;">
                    <thead>
                        <tr style="background:#D9E1F2;">
                            <th style="border:1px solid #000;padding:6px 6px;text-align:center;font-size:11.5px;font-weight:bold;color:#000;width:40px;">#</th>
                            <th style="border:1px solid #000;padding:6px 10px;text-align:left;font-size:11.5px;font-weight:bold;color:#000;">DESCRIÇÃO / MODELO</th>
                            <th style="border:1px solid #000;padding:6px 8px;text-align:center;font-size:11.5px;font-weight:bold;color:#000;width:95px;">QUANTIDADE</th>
                            <th style="border:1px solid #000;padding:6px 8px;text-align:center;font-size:11.5px;font-weight:bold;color:#000;width:150px;">PALLET / IDENT.</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rowsHtml}
                        <tr style="background:#ffffff;font-weight:bold;">
                            <td colspan="2" style="border:1.5px solid #000;padding:7px 10px;text-align:center;font-size:12px;color:#000;">TOTAL GERAL (${pad(numItems)} ${numItems === 1 ? 'VOLUME' : 'VOLUMES'})</td>
                            <td style="border:1.5px solid #000;padding:7px 8px;text-align:center;font-size:12.5px;color:#065f46;">${totalUnits}</td>
                            <td style="border:1.5px solid #000;padding:7px 8px;text-align:center;font-size:11px;color:#64748b;">—</td>
                        </tr>
                    </tbody>
                </table>
            </div>

            ${modelEntries.length > 0 ? `
            <div style="margin-top:14px;border:1.5px solid #000;border-radius:3px;overflow:hidden;">
                <div style="background:#E2E8F0;padding:5px 10px;font-size:11px;font-weight:bold;color:#000;border-bottom:1px solid #000;">
                    📋 RESUMO CONSOLIDADO POR DESCRIÇÃO / MODELO:
                </div>
                <table style="width:100%;border-collapse:collapse;font-size:11.5px;color:#000;font-family:Arial,Helvetica,sans-serif;">
                    <thead>
                        <tr style="background:#f8fafc;border-bottom:1px solid #000;">
                            <th style="border:1px solid #000;padding:5px 8px;text-align:left;font-weight:bold;color:#000;">DESCRIÇÃO / MODELO</th>
                            <th style="border:1px solid #000;padding:5px 6px;text-align:center;font-weight:bold;width:100px;color:#000;">VOLUMES</th>
                            <th style="border:1px solid #000;padding:5px 8px;text-align:center;font-weight:bold;width:110px;color:#000;">TOTAL PEÇAS</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${modelRowsHtml}
                        <tr style="font-weight:bold;background:#ffffff;border-top:1.5px solid #000;">
                            <td style="border:1px solid #000;padding:5px 8px;color:#000;">TOTAL GERAL</td>
                            <td style="border:1px solid #000;padding:5px 6px;text-align:center;color:#000;">${pad(numItems)}</td>
                            <td style="border:1px solid #000;padding:5px 8px;text-align:center;color:#065f46;">${totalUnits}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
            ` : ''}
        </div>
    `;
}

function renderRomaneioLivrePreview() {
    const previewEl = document.getElementById('roml-paper-preview');
    if (!previewEl) return;
    const html = buildRomaneioLivreHtml();
    previewEl.innerHTML = html;
    const printEl = document.getElementById('print-only-container');
    if (printEl) {
        printEl.innerHTML = html;
    }
}

function printRomaneioLivre() {
    if (romaneioLivreState.items.length === 0) {
        if (typeof showToast === 'function') showToast('Adicione pelo menos 1 item antes de imprimir o romaneio.', 'warning');
        return;
    }
    const html = buildRomaneioLivreHtml();
    const printEl = document.getElementById('print-only-container');
    if (printEl) {
        printEl.innerHTML = html;
    }
    window.print();
}

function exportRomaneioLivreXLSX() {
    if (romaneioLivreState.items.length === 0) {
        if (typeof showToast === 'function') showToast('Adicione pelo menos 1 item antes de exportar para Excel.', 'warning');
        return;
    }
    const header = getRomaneioLivreHeaderFromInputs();
    const items = romaneioLivreState.items || [];
    const pad = n => String(n).padStart(2, '0');
    const numItems = items.length;
    const volumeStr = header.volume ? header.volume : `${pad(numItems)} ${numItems === 1 ? 'VOLUME' : 'VOLUMES'}`;
    const loteIdent = header.loteIdent || `LIVRE_${new Date().getFullYear().toString().slice(-2)}`;

    const aoa = [
        ['CTDI', '', '', ''],
        ['RESPONSÁVEL EXPEDIÇÃO:', header.responsavel || '', '', ''],
        ['DATA E HORA:', header.dataHora || '', '', ''],
        ['CLIENTE:', header.cliente || 'TIM', '', ''],
        ['DESTINO:', header.destino || '', '', ''],
        ['NF:', header.nf || '', '', ''],
        ['', '', '', ''],
        ['NATUREZA OPERAÇÃO:', header.natureza || 'RETORNO DE CONSERTO', '', ''],
        ['', '', '', ''],
        ['VOLUME:', volumeStr, '', ''],
        ['TRANSPORTADORA:', header.transportadora || '', '', ''],
        ['MOTORISTA:', header.motorista || '', '', ''],
        ['RG/CPF:', header.rgCpf || '', '', ''],
        ['PLACA VEÍCULO:', header.placa || '', '', ''],
        ['AJUDANTE:', header.ajudante || '', '', ''],
        ['ASSINATURA:', '', '', ''],
        ['', '', '', ''],
        ['#', 'DESCRIÇÃO / MODELO', 'QUANTIDADE', 'PALLET / IDENTIFICAÇÃO']
    ];

    let totalUnits = 0;
    const modelMap = {};

    items.forEach((it, idx) => {
        const units = Number(it.units) || 0;
        totalUnits += units;
        const mName = (it.model || 'NÃO ESPECIFICADO').trim();
        const pId = it.palletId ? it.palletId : `PLT ${pad(idx + 1)}`;

        aoa.push([pad(idx + 1), mName, units, pId]);

        if (!modelMap[mName]) {
            modelMap[mName] = { pallets: 0, units: 0 };
        }
        modelMap[mName].pallets += 1;
        modelMap[mName].units += units;
    });

    aoa.push(['TOTAL GERAL', `${pad(numItems)} VOLUMES`, totalUnits, '']);
    aoa.push(['', '', '', '']);
    aoa.push(['RESUMO CONSOLIDADO POR DESCRIÇÃO / MODELO', '', '', '']);
    aoa.push(['DESCRIÇÃO / MODELO', 'VOLUMES', 'TOTAL PEÇAS', '']);

    Object.entries(modelMap).forEach(([mName, mData]) => {
        aoa.push([mName, mData.pallets, mData.units, '']);
    });
    aoa.push(['TOTAL GERAL', pad(numItems), totalUnits, '']);

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 8 }, { wch: 38 }, { wch: 16 }, { wch: 28 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Romaneio Livre');
    const cleanIdent = String(loteIdent).replace(/[^a-zA-Z0-9_-]/g, '_');
    XLSX.writeFile(wb, `Romaneio_Livre_${cleanIdent}.xlsx`);
    if (typeof showToast === 'function') showToast('Romaneio Livre exportado para Excel com sucesso!', 'success');
}

async function salvarRomaneioLivreNoServidor() {
    if (romaneioLivreState.items.length === 0) {
        if (typeof showToast === 'function') showToast('Adicione pelo menos 1 item antes de salvar o romaneio.', 'warning');
        return;
    }

    const headerData = getRomaneioLivreHeaderFromInputs();
    if (headerData.responsavel) {
        localStorage.setItem('last_exp_responsavel', headerData.responsavel);
    }

    const romId = romaneioLivreState.id || ('ROML-' + Date.now());
    const nextNumber = romaneioLivreState.id
        ? (romaneioLivreState.number || 1)
        : ((romaneioLivreState.history.length || 0) + 1);

    const payload = {
        id: romId,
        number: nextNumber,
        headerData,
        items: romaneioLivreState.items,
        usuario: currentUser ? currentUser.username : 'OPERADOR'
    };

    try {
        const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/romaneios-livres`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (res.ok && data.success) {
            romaneioLivreState.id = romId;
            romaneioLivreState.number = nextNumber;
            updateRomaneioLivreEditingBadge();
            saveRomaneioLivreDraftLocal();
            await loadRomaneioLivreHistory();
            if (typeof showToast === 'function') showToast('Romaneio Livre salvo com sucesso no histórico!', 'success');
        } else {
            if (typeof showToast === 'function') showToast('Erro ao salvar romaneio no servidor.', 'error');
        }
    } catch (err) {
        console.warn('Erro ao salvar romaneio livre no servidor:', err);
        if (typeof showToast === 'function') showToast('Erro de conexão ao salvar no servidor.', 'error');
    }
}

async function loadRomaneioLivreHistory() {
    const tbody = document.getElementById('roml-history-tbody');
    if (!tbody) return;

    try {
        const res = await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/romaneios-livres`);
        if (res.ok) {
            const data = await res.json();
            if (data && Array.isArray(data.romaneios)) {
                romaneioLivreState.history = data.romaneios;
            }
        }
    } catch (err) {
        console.warn('Erro ao carregar histórico de romaneios livres:', err);
    }

    const list = romaneioLivreState.history || [];
    if (list.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="5" style="padding: 18px; text-align: center; color: var(--text-secondary);">
                    Nenhum romaneio livre salvo ainda.
                </td>
            </tr>
        `;
        return;
    }

    tbody.innerHTML = list.map((rom) => {
        const h = rom.headerData || {};
        const items = Array.isArray(rom.items) ? rom.items : [];
        const totalUnits = items.reduce((acc, it) => acc + (Number(it.units) || 0), 0);
        const totalBoxes = items.reduce((acc, it) => acc + (Number(it.boxes) || 0), 0);
        const isCurrent = romaneioLivreState.id === rom.id;

        return `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.06); ${isCurrent ? 'background: rgba(59, 130, 246, 0.12);' : ''}">
                <td style="padding: 8px 10px;">
                    <strong style="color: #60a5fa;">${escapeHtml(h.loteIdent || `#${rom.number || 1}`)}</strong>
                    <div style="font-size: 0.73rem; color: var(--text-secondary);">${escapeHtml(h.dataHora || '')}</div>
                </td>
                <td style="padding: 8px 10px;">
                    <strong>${escapeHtml(h.cliente || 'TIM')}</strong>
                    <div style="font-size: 0.75rem; color: var(--text-secondary);">${escapeHtml(h.destino || 'Sem destino')}</div>
                </td>
                <td style="padding: 8px 10px; font-family: monospace;">${escapeHtml(h.nf || '—')}</td>
                <td style="padding: 8px 10px; text-align: center;">
                    <span style="color: #fcd34d; font-weight: 700;">${items.length} ${items.length === 1 ? 'item' : 'itens'}</span> ·
                    <span style="color: #6ee7b7; font-weight: 700;">${totalUnits} ${totalUnits === 1 ? 'peça' : 'peças'}</span>
                </td>
                <td style="padding: 8px 10px; text-align: right; white-space: nowrap;">
                    <button type="button" onclick="carregarRomaneioLivreSalvo('${escapeHtml(rom.id)}')" class="btn btn-primary" style="padding: 4px 10px; font-size: 0.75rem; background: #3b82f6; border-color: #3b82f6; margin-right: 4px;" title="Abrir para visualizar, editar ou imprimir">📂 Abrir</button>
                    <button type="button" onclick="excluirRomaneioLivreSalvo('${escapeHtml(rom.id)}')" class="btn btn-danger" style="padding: 4px 8px; font-size: 0.75rem;" title="Excluir do histórico">🗑️</button>
                </td>
            </tr>
        `;
    }).join('');
}

function carregarRomaneioLivreSalvo(id) {
    const found = (romaneioLivreState.history || []).find(r => r.id === id);
    if (!found) return;

    romaneioLivreState.id = found.id;
    romaneioLivreState.number = found.number || 1;
    romaneioLivreState.items = Array.isArray(found.items) ? JSON.parse(JSON.stringify(found.items)) : [];

    setRomaneioLivreHeaderInputs(found.headerData || {});
    resetRomaneioLivreItemForm();
    updateRomaneioLivreEditingBadge();
    saveRomaneioLivreDraftLocal();
    renderRomaneioLivreItemsTable();
    renderRomaneioLivrePreview();
    loadRomaneioLivreHistory();

    if (typeof showToast === 'function') showToast(`Romaneio "${(found.headerData && found.headerData.loteIdent) || found.id}" carregado!`, 'info');
}

async function excluirRomaneioLivreSalvo(id) {
    if (!confirm('Tem certeza que deseja excluir este romaneio livre do histórico?')) return;
    try {
        await fetch(`${SERVER_URL.replace(/\/$/, '')}/api/romaneios-livres/${encodeURIComponent(id)}`, {
            method: 'DELETE'
        });
        if (romaneioLivreState.id === id) {
            romaneioLivreState.id = null;
            updateRomaneioLivreEditingBadge();
        }
        await loadRomaneioLivreHistory();
        if (typeof showToast === 'function') showToast('Romaneio excluído do histórico.', 'warning');
    } catch (err) {
        console.warn('Erro ao excluir romaneio livre:', err);
    }
}

// ============================================================
// SINCRONIZAÇÃO EM TEMPO REAL MULTI-PC (PINTURA & GARANTIA)
// ============================================================
(function setupPinturaGarantiaRealtime() {
    let pinturaTimer = null;
    let garantiaTimer = null;

    function refreshPinturaIfActive() {
        const tab = document.getElementById('expedicao-pintura');
        if (!tab || !tab.classList.contains('active')) return;
        if (typeof currentExpedicaoPallet !== 'undefined' && currentExpedicaoPallet && currentExpedicaoPallet.codigo_pallet && typeof selecionarPalletAberto === 'function') {
            selecionarPalletAberto(currentExpedicaoPallet.codigo_pallet);
        } else if (typeof loadActivePallet === 'function') {
            loadActivePallet();
        }
    }

    function refreshGarantiaIfActive() {
        const tab = document.getElementById('expedicao-garantia');
        if (!tab || !tab.classList.contains('active')) return;
        if (typeof currentGarantiaPallet !== 'undefined' && currentGarantiaPallet && currentGarantiaPallet.codigo_pallet && typeof selecionarPalletGarantiaAberto === 'function') {
            selecionarPalletGarantiaAberto(currentGarantiaPallet.codigo_pallet);
        } else if (typeof loadActivePalletGarantia === 'function') {
            loadActivePalletGarantia();
        }
    }

    if (typeof EventSource !== 'undefined') {
        if (!window.__PRE_ALERTA_SSE_LISTENERS) {
            window.__PRE_ALERTA_SSE_LISTENERS = new Set();
        }
        window.__PRE_ALERTA_SSE_LISTENERS.add((evt) => {
            try {
                const data = JSON.parse(evt.data);
                if (data.channel === 'expedicao-pintura') {
                    if (pinturaTimer) clearTimeout(pinturaTimer);
                    pinturaTimer = setTimeout(refreshPinturaIfActive, 150);
                } else if (data.channel === 'expedicao-garantia') {
                    if (garantiaTimer) clearTimeout(garantiaTimer);
                    garantiaTimer = setTimeout(refreshGarantiaIfActive, 150);
                }
            } catch (_) {}
        });
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            refreshPinturaIfActive();
            refreshGarantiaIfActive();
        }
    });
})();


