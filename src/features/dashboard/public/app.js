function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}
let dashboardUpdating = false;
// ─── Estado del Panel y Pestañas ──────────────────────────────────────────────
let viewMode = localStorage.getItem('viewMode') || 'grid'; // 'grid' | 'list'
let showStats = localStorage.getItem('showStats') !== 'false'; // default true
let isRefreshing = false;
let activeTab = 'tab-monitoreo';

// Configuración cargada del servidor
let configImpresoras = null; // Estructura de printers.json
let configOperarios = null;  // Estructura de users.json

// Elementos del DOM - Monitoreo
const toggleStatsBtn = document.getElementById('toggle-stats-btn');
const statsBtnText = document.getElementById('stats-btn-text');
const statsPanel = document.getElementById('stats-panel');
const toggleViewBtn = document.getElementById('toggle-view-btn');
const viewBtnText = document.getElementById('view-btn-text');
const viewIcon = document.getElementById('view-icon');
const refreshBtn = document.getElementById('refresh-btn');
const printersContainer = document.getElementById('printers-container');
const lastUpdateSpan = document.getElementById('last-update');

// Elementos del DOM - Pestañas
const tabButtons = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');

// Elementos del DOM - Modales y Formularios
const printerModal = document.getElementById('printer-modal');
const addPrinterBtn = document.getElementById('add-printer-btn');
const closePrinterModal = document.getElementById('close-printer-modal');
const cancelPrinterBtn = document.getElementById('cancel-printer-btn');
const printerForm = document.getElementById('printer-form');

const operatorModal = document.getElementById('operator-modal');
const addOperatorBtn = document.getElementById('add-operator-btn');
const closeOperatorModal = document.getElementById('close-operator-modal');
const cancelOperatorBtn = document.getElementById('cancel-operator-btn');
const operatorForm = document.getElementById('operator-form');

// SVGs auxiliares
const copySvgHTML = document.getElementById('svg-copy').outerHTML;
const checkSvgHTML = document.getElementById('svg-check').outerHTML;
const dropletSvgHTML = document.getElementById('svg-droplet').outerHTML;
const paperSvgHTML = document.getElementById('svg-paper').outerHTML;
const alertSvgHTML = document.getElementById('svg-alert').outerHTML;

// Icono para botón cambiar vista
const gridIconSVG = `<rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect>`;
const listIconSVG = `<line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line>`;

// ─── Inicialización y Navegación entre Pestañas ─────────────────────────────

function initLayout() {
    // Stats Panel
    if (showStats) {
        statsPanel.classList.remove('collapsed');
        statsBtnText.textContent = "Ocultar Resumen";
    } else {
        statsPanel.classList.add('collapsed');
        statsBtnText.textContent = "Ver Resumen";
    }

    // View Mode
    updateViewToggleElements();
    
    // Configurar Navegación de Tabs
    tabButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetTab = btn.getAttribute('data-tab');
            tabButtons.forEach(b => b.classList.remove('active'));
            tabContents.forEach(c => c.classList.remove('active-content'));
            
            btn.classList.add('active');
            document.getElementById(targetTab).classList.add('active-content');
            activeTab = targetTab;
            
            if (targetTab === 'tab-impresoras') {
                cargarConfigImpresoras();
            } else if (targetTab === 'tab-operarios') {
                cargarConfigOperarios();
            } else if (targetTab === 'tab-tv') {
                cargarConfigTv();
            } else if (targetTab === 'tab-monitoreo') {
                updateDashboard();
            }
        });
    });

    // Configurar Modales
    setupModalEvents();
}

function updateViewToggleElements() {
    if (viewMode === 'grid') {
        viewIcon.innerHTML = listIconSVG;
        viewBtnText.textContent = "Vista: Lista";
    } else {
        viewIcon.innerHTML = gridIconSVG;
        viewBtnText.textContent = "Vista: Tarjetas";
    }
}

// ─── Eventos del Dashboard de Monitoreo ─────────────────────────────────────

toggleStatsBtn.addEventListener('click', () => {
    showStats = !showStats;
    localStorage.setItem('showStats', showStats);
    
    if (showStats) {
        statsPanel.classList.remove('collapsed');
        statsBtnText.textContent = "Ocultar Resumen";
    } else {
        statsPanel.classList.add('collapsed');
        statsBtnText.textContent = "Ver Resumen";
    }
});

toggleViewBtn.addEventListener('click', () => {
    viewMode = (viewMode === 'grid') ? 'list' : 'grid';
    localStorage.setItem('viewMode', viewMode);
    updateViewToggleElements();
    updateDashboard();
});

refreshBtn.title = 'Consultar las impresoras ahora';
refreshBtn.addEventListener('click', async () => {
    if (isRefreshing) return;
    isRefreshing = true;
    refreshBtn.disabled = true;
    refreshBtn.classList.add('spin');
    try {
        const response = await apiFetch('/api/consultar', { method: 'POST', signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error('No se pudo solicitar la consulta');
        const { id } = await response.json();
        const deadline = Date.now() + 30000;
        let completed = false;
        while (Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            const read = await apiFetch('/api/datos', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
            if (!read.ok) throw new Error('No se pudo leer la consulta');
            if ((await read.json()).refresh_request === id) { completed = true; break; }
        }
        if (!completed) throw new Error('El monitor no respondió. Revisa que esté activo.');
        await updateDashboard();
        showToast('Consulta de impresoras terminada');
    } catch (error) { showToast(error.message, 'error'); }
    finally {
        isRefreshing = false;
        refreshBtn.disabled = false;
        refreshBtn.classList.remove('spin');
    }
});

// ─── Lógica de Utilidades y Render ──────────────────────────────────────────

function getColorClass(pct, threshold = paperThreshold) {
    if (pct === null || pct === undefined || isNaN(pct)) return 'offline';
    if (pct >= Math.max(50, threshold)) return 'good';
    if (pct >= threshold) return 'warning';
    return 'critical';
}

function copiarIP(ip, button) {
    navigator.clipboard.writeText(ip).then(() => {
        button.innerHTML = checkSvgHTML;
        button.classList.add('success');
        button.setAttribute('title', '¡Copiado!');
        
        setTimeout(() => {
            button.innerHTML = copySvgHTML;
            button.classList.remove('success');
            button.setAttribute('title', 'Copiar Dirección IP');
        }, 1500);
    }).catch(err => {
        console.error('Error al copiar IP: ', err);
    });
}

function parseToner(tonerVal, status) {
    const known = hasPercentage(tonerVal);
    return { pct: known ? Math.max(0, Math.min(100, tonerVal)) : 0,
        text: levelText(status || (['SOME', 'OK'].includes(tonerVal) ? 'some' : 'unknown'), tonerVal),
        cls: known ? getColorClass(tonerVal, 20) : 'offline' };
}

// ─── Generación de Componentes HTML ──────────────────────────────────────────

function buildCard(ip, info) {
    const card = document.createElement('div');
    card.className = 'card';
    
    const monitorPapel = info.monitorear_papel !== false;
    const monitorToner = info.monitorear_toner !== false;
    
    const health = printerHealth(info);
    const isOffline = health.offline;

    if (isOffline) {
        card.classList.add('offline-card');
    }

    const statusCls = health.css;

    let html = `
        <div class="card-header">
            <div class="card-title-group">
                <span class="card-title">${escapeHtml(info.nombre)}</span>
                <div class="ip-group">
                    <span class="ip-badge">${ip}</span>
                    <button class="copy-ip-btn" data-action="copy-ip" data-ip="${ip}" title="Copiar Dirección IP">
                        ${copySvgHTML}
                    </button>
                </div>
            </div>
            <span class="status-badge ${statusCls}">
                ${health.label}
            </span>
        </div>
    `;

    if (isOffline) {
        html += `
            <div class="offline-msg">
                <svg class="offline-icon" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="10"></circle>
                    <line x1="12" y1="8" x2="12" y2="12"></line>
                    <line x1="12" y1="16" x2="12.01" y2="16"></line>
                </svg>
                <span>La impresora no respondió a las consultas</span>
            </div>
        `;
    } else {
        if (monitorPapel) {
            const promedioClass = getColorClass(info.promedio);
            html += `
                <div class="stat-group">
                    <div class="stat-header">
                        <span class="stat-label">
                            ${paperSvgHTML}
                            Promedio Papel
                        </span>
                        <span class="stat-value ${promedioClass}">${levelText(info.paper_status, info.promedio)}</span>
                    </div>
                    <div class="bar-container">
                        <div class="bar-fill ${promedioClass}" style="width:${info.promedio !== null ? info.promedio : 0}%"></div>
                    </div>
                </div>
            `;
            
            if (info.detalle && info.detalle.length > 0) {
                html += `<ul class="detalle-list">`;
                info.detalle.forEach(bandeja => {
                    const cls = getColorClass(bandeja.pct);
                    html += `
                        <li class="detalle-item" title="${escapeHtml(bandeja.bandeja)}: ${levelText(bandeja.status, bandeja.pct)}">
                            <span class="tray-name">${escapeHtml(bandeja.bandeja)}</span>
                            <span class="tray-pct ${cls}">${levelText(bandeja.status, bandeja.pct)}</span>
                        </li>
                    `;
                });
                html += `</ul>`;
            }
        } else {
            html += `
                <div class="stat-group">
                    <div class="stat-header">
                        <span class="stat-label">
                            ${paperSvgHTML}
                            Nivel Papel
                        </span>
                        <span class="stat-value text-muted" style="background:none;">Desactivado</span>
                    </div>
                </div>
            `;
        }

        if (monitorToner) {
            const tonerData = parseToner(info.toner, info.toner_status);
            html += `
                <div class="stat-group" style="margin-top: ${monitorPapel ? '18px' : '0'};">
                    <div class="stat-header">
                        <span class="stat-label">
                            ${dropletSvgHTML}
                            Tóner
                        </span>
                        <span class="stat-value ${tonerData.cls}">${tonerData.text}</span>
                    </div>
                    <div class="bar-container">
                        <div class="bar-fill ${tonerData.cls}" style="width:${tonerData.pct}%"></div>
                    </div>
                </div>
            `;
        } else {
            html += `
                <div class="stat-group" style="margin-top: ${monitorPapel ? '18px' : '0'};">
                    <div class="stat-header">
                        <span class="stat-label">
                            ${dropletSvgHTML}
                            Tóner
                        </span>
                        <span class="stat-value text-muted" style="background:none;">Desactivado</span>
                    </div>
                </div>
            `;
        }
    }

    card.innerHTML = html;
    return card;
}

function buildRow(ip, info) {
    const row = document.createElement('div');
    row.className = 'table-row';
    
    const monitorPapel = info.monitorear_papel !== false;
    const monitorToner = info.monitorear_toner !== false;
    
    const health = printerHealth(info);
    const isOffline = health.offline;

    if (isOffline) {
        row.classList.add('offline-row');
    }

    let cellName = `<div class="table-cell printer-name" data-label="Impresora">${escapeHtml(info.nombre)}</div>`;
    
    let cellIp = `
        <div class="table-cell" data-label="IP">
            <div class="ip-group">
                <span class="ip-badge">${ip}</span>
                <button class="copy-ip-btn" data-action="copy-ip" data-ip="${ip}" title="Copiar Dirección IP">
                    ${copySvgHTML}
                </button>
            </div>
        </div>
    `;

    const statusCls = health.css;

    let cellStatus = `
        <div class="table-cell" data-label="Estado">
            <span class="status-badge ${statusCls}">
                ${health.label}
            </span>
        </div>
    `;

    let cellToner = `<div class="table-cell" data-label="Tóner"><span class="text-muted">—</span></div>`;
    let cellPaper = `<div class="table-cell" data-label="Papel"><span class="text-muted">—</span></div>`;
    let cellTrays = `<div class="table-cell table-cell-trays" data-label="Bandejas"><span class="text-muted" style="font-size:0.75rem;">—</span></div>`;

    if (!isOffline) {
        if (monitorToner) {
            const tonerData = parseToner(info.toner, info.toner_status);
            cellToner = `
                <div class="table-cell" data-label="Tóner">
                    <div class="bar-container">
                        <div class="bar-fill ${tonerData.cls}" style="width:${tonerData.pct}%"></div>
                    </div>
                    <span class="stat-value ${tonerData.cls}">${tonerData.text}</span>
                </div>
            `;
        } else {
            cellToner = `<div class="table-cell" data-label="Tóner"><span class="text-muted" style="font-size:0.75rem;">Desactivado</span></div>`;
        }

        if (monitorPapel) {
            const promedioClass = getColorClass(info.promedio);
            cellPaper = `
                <div class="table-cell" data-label="Papel">
                    <div class="bar-container">
                        <div class="bar-fill ${promedioClass}" style="width:${info.promedio !== null ? info.promedio : 0}%"></div>
                    </div>
                    <span class="stat-value ${promedioClass}">${levelText(info.paper_status, info.promedio)}</span>
                </div>
            `;

            if (info.detalle && info.detalle.length > 0) {
                let trayBadges = '';
                info.detalle.forEach(bandeja => {
                    const cls = getColorClass(bandeja.pct);
                    const shortName = bandeja.bandeja.replace(/Depósito\s*/i, 'D');
                    trayBadges += `<span class="table-tray-badge ${cls}" title="${escapeHtml(bandeja.bandeja)}: ${levelText(bandeja.status, bandeja.pct)}">${escapeHtml(shortName)}:${levelText(bandeja.status, bandeja.pct)}</span>`;
                });
                cellTrays = `
                    <div class="table-cell table-cell-trays" data-label="Bandejas">
                        <div class="table-trays-summary">
                            ${trayBadges}
                        </div>
                    </div>
                `;
            }
        } else {
            cellPaper = `<div class="table-cell" data-label="Papel"><span class="text-muted" style="font-size:0.75rem;">Desactivado</span></div>`;
            cellTrays = `<div class="table-cell table-cell-trays" data-label="Bandejas"><span class="text-muted" style="font-size:0.75rem;">Desactivado</span></div>`;
        }
    } else {
        cellTrays = `
            <div class="table-cell table-cell-trays" data-label="Bandejas">
                <span class="text-muted" style="font-size:0.75rem;">Equipo desconectado</span>
            </div>
        `;
    }

    row.innerHTML = cellName + cellIp + cellStatus + cellToner + cellPaper + cellTrays;
    return row;
}

// ─── Actualización en Tiempo Real del Dashboard ─────────────────────────────

async function updateDashboard() {
    if (dashboardUpdating) return;
    dashboardUpdating = true;
    try {
        const response = await apiFetch('/api/datos', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error('No se pudo obtener el estado');
        const data = await response.json();
        paperThreshold = Number.isFinite(data.alerts_threshold_paper) ? data.alerts_threshold_paper : 20;

        const stamp = data.updated_at ? new Date(data.updated_at) : null;
        const age = stamp ? Math.max(0, Math.floor((Date.now() - stamp.getTime()) / 60000)) : null;
        const stale = age === null || age > 12;
        lastUpdateSpan.classList.toggle('error-state', stale);
        lastUpdateSpan.textContent = stamp
            ? `Última lectura: ${stamp.toLocaleString('es-CL')} · hace ${age} min${stale ? ' · Datos atrasados' : ''}`
            : 'Sin lectura reciente · esperando al monitor';
        if (activeTab !== 'tab-monitoreo') return;

        let total = 0;
        let online = 0;
        let offline = 0;
        let attention = 0;

        const printers = Object.entries(data.impresoras).sort((a, b) => {
            return a[1].nombre.localeCompare(b[1].nombre, 'es', { sensitivity: 'base' });
        });
        
        printers.forEach(([ip, info]) => {
            total++;
            const monitorPapel = info.monitorear_papel !== false;
            const monitorToner = info.monitorear_toner !== false;
            
            const health = printerHealth(info);
            if (health.offline) offline++;
            else if (info.connected === true || hasPercentage(info.promedio) || hasPercentage(info.toner)) online++;
            if (health.attention) attention++;
        });

        document.getElementById('stat-online').textContent = online;
        document.getElementById('stat-offline').textContent = offline;
        document.getElementById('stat-attention').textContent = attention;

        printersContainer.innerHTML = '';

        if (viewMode === 'list') {
            printersContainer.className = 'view-list animate-view';
            
            const headerRow = document.createElement('div');
            headerRow.className = 'table-header';
            headerRow.innerHTML = `
                <div>Impresora</div>
                <div>Dirección IP</div>
                <div>Estado</div>
                <div>Nivel Tóner</div>
                <div>Promedio Papel</div>
                <div class="table-cell-trays">Bandejas de Papel</div>
            `;
            printersContainer.appendChild(headerRow);

            printers.forEach(([ip, info]) => {
                printersContainer.appendChild(buildRow(ip, info));
            });
        } else {
            printersContainer.className = 'view-grid animate-view';
            printers.forEach(([ip, info]) => {
                printersContainer.appendChild(buildCard(ip, info));
            });
        }

    } catch (err) {
        console.error("Error al actualizar panel:", err);
        lastUpdateSpan.classList.add('error-state');
        lastUpdateSpan.innerHTML = `
            <span>Error de conexión</span>
        `;
    } finally {
        dashboardUpdating = false;
    }
}

// ─── Pestaña: Gestión de Impresoras (CRUD) ─────────────────────────────────

async function cargarConfigImpresoras() {
    try {
        const response = await apiFetch('/api/impresoras');
        configImpresoras = await response.json();
        renderConfigImpresoras();
    } catch (err) {
        console.error("Error al cargar configuración de impresoras:", err);
    }
}

function renderConfigImpresoras() {
    document.getElementById('paper-threshold').value = configImpresoras?.alerts_threshold_paper ?? 20;
    const listBody = document.getElementById('printers-config-list');
    listBody.innerHTML = '';
    
    if (!configImpresoras || !configImpresoras.devices) return;
    
    Object.entries(configImpresoras.devices).sort((a, b) => {
        return a[1].nombre.localeCompare(b[1].nombre, 'es', { sensitivity: 'base' });
    }).forEach(([ip, dev]) => {
        const tr = document.createElement('tr');
        
        const monitorPapel = dev.monitorear_papel !== false;
        const monitorToner = dev.monitorear_toner !== false;
        const monitorLabel = [];
        if (monitorPapel) monitorLabel.push('<span class="status-badge online" style="margin-bottom:0;">Papel</span>');
        if (monitorToner) monitorLabel.push('<span class="status-badge online" style="margin-bottom:0; background-color:rgba(56, 189, 248, 0.08); color:#38bdf8; border-color:rgba(56, 189, 248, 0.2);">Tóner</span>');
        if (monitorLabel.length === 0) monitorLabel.push('<span class="status-badge offline" style="margin-bottom:0;">Ninguno</span>');

        tr.innerHTML = `
            <td style="font-weight: 600;">${escapeHtml(dev.nombre)}</td>
            <td style="font-family: var(--font-mono); font-size: 0.85rem;">${ip}</td>
            <td>${escapeHtml(dev.aliases ? dev.aliases.join(', ') : 'Ninguno')}</td>
            <td>
                <div style="display:flex; gap:6px;">${monitorLabel.join('')}</div>
            </td>
            <td style="text-align: right;">
                <button class="btn-action edit" data-action="edit-printer" data-ip="${ip}" title="Editar Impresora">
                    <svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z"></path></svg>
                </button>
                <button class="btn-action delete" data-action="delete-printer" data-ip="${ip}" title="Eliminar Impresora">
                    <svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                </button>
            </td>
        `;
        listBody.appendChild(tr);
    });
}

window.editarImpresora = function(ip) {
    if (!configImpresoras || !configImpresoras.devices[ip]) return;
    const dev = configImpresoras.devices[ip];
    
    document.getElementById('printer-original-ip').value = ip;
    document.getElementById('printer-ip').value = ip;
    document.getElementById('printer-name').value = dev.nombre;
    document.getElementById('printer-aliases').value = dev.aliases ? dev.aliases.join(', ') : '';
    document.getElementById('printer-monitor-paper').checked = dev.monitorear_papel !== false;
    document.getElementById('printer-monitor-toner').checked = dev.monitorear_toner !== false;
    
    document.getElementById('printer-modal-title').textContent = "Editar Impresora";
    abrirModal(printerModal);
};

window.eliminarImpresora = async function(ip) {
    if (!confirm(`¿Estás seguro de que deseas eliminar la impresora "${configImpresoras.devices[ip].nombre}" (${ip})?`)) return;
    
    const next = structuredClone(configImpresoras);
    delete next.devices[ip];
    await guardarConfigImpresoras(next);
};

async function guardarConfigImpresoras(next = configImpresoras) {
    try {
        const response = await apiFetch('/api/impresoras', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(next)
        });
        
        if (response.ok) {
            configImpresoras = next;
            renderConfigImpresoras();
            showToast('Cambios guardados');
            return true;
        } else {
            showToast('Error al guardar la configuración', 'error');
        }
    } catch (err) {
        showToast('No se pudieron guardar los cambios. Intenta de nuevo.', 'error');
        return false;
    }
}

// ─── Pestaña: Gestión de Operarios y Turno (CRUD) ──────────────────────────

async function cargarConfigOperarios() {
    try {
        const response = await apiFetch('/api/operarios');
        configOperarios = await response.json();
        renderConfigOperarios();
        renderOperatorsSidebar();
    } catch (err) {
        console.error("Error al cargar configuración de operarios:", err);
    }
}

function renderConfigOperarios() {
    const listBody = document.getElementById('operators-config-list');
    if (!listBody) return;
    listBody.innerHTML = '';
    
    if (!configOperarios || !Array.isArray(configOperarios)) return;
    
    configOperarios.forEach((op, index) => {
        const tr = document.createElement('tr');
        
        tr.innerHTML = `
            <td style="font-weight: 600;">${escapeHtml(op.nombre)}</td>
            <td style="font-family: var(--font-mono); font-size: 0.85rem;">${escapeHtml(op.numero)}</td>
            <td>
                <label class="switch">
                    <input type="checkbox" ${op.de_turno ? 'checked' : ''} data-action="toggle-operator" data-index="${index}">
                    <span class="slider"></span>
                </label>
            </td>
            <td style="text-align: right;">
                <button class="btn-action edit" data-action="edit-operator" data-index="${index}" title="Editar Operario">
                    <svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z"></path></svg>
                </button>
                <button class="btn-action delete" data-action="delete-operator" data-index="${index}" title="Eliminar Operario">
                    <svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                </button>
            </td>
        `;
        listBody.appendChild(tr);
    });
}

function renderOperatorsSidebar() {
    const sidebarList = document.getElementById('operators-sidebar-list');
    const activeCountSpan = document.getElementById('active-operators-count');
    
    if (!sidebarList) return;
    sidebarList.innerHTML = '';
    
    if (!configOperarios || !Array.isArray(configOperarios)) {
        if (activeCountSpan) activeCountSpan.textContent = '0';
        return;
    }
    
    // Generar lista ordenada alfabéticamente conservando el índice original
    const sortedOps = configOperarios
        .map((op, index) => ({ ...op, index }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
        
    let activeCount = 0;
    
    sortedOps.forEach(op => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('aria-pressed', String(Boolean(op.de_turno)));
        btn.className = 'op-toggle-btn';
        if (op.de_turno) {
            btn.classList.add('active');
            activeCount++;
        }
        
        btn.innerHTML = `
            <span>${escapeHtml(op.nombre)}</span>
            <span class="op-status-dot"></span>
        `;
        
        btn.addEventListener('click', () => {
            const newStatus = !op.de_turno;
            toggleTurnoOperario(op.index, newStatus);
        });
        
        sidebarList.appendChild(btn);
    });
    
    if (activeCountSpan) {
        activeCountSpan.textContent = activeCount;
    }
}

window.toggleTurnoOperario = async function(index, checked) {
    if (!configOperarios || !configOperarios[index]) return;
    const next = structuredClone(configOperarios);
    next[index].de_turno = checked;
    if (!await guardarConfigOperarios(next)) renderConfigOperarios();
};

window.editarOperario = function(index) {
    if (!configOperarios || !configOperarios[index]) return;
    const op = configOperarios[index];
    
    document.getElementById('operator-original-name').value = op.nombre;
    document.getElementById('operator-index').value = index;
    document.getElementById('operator-name').value = op.nombre;
    document.getElementById('operator-number').value = op.numero;
    
    document.getElementById('operator-modal-title').textContent = "Editar Operario";
    abrirModal(operatorModal);
};

window.eliminarOperario = async function(index) {
    if (!configOperarios || !configOperarios[index]) return;
    if (!confirm(`¿Estás seguro de que deseas eliminar al operario "${configOperarios[index].nombre}"?`)) return;
    
    const next = structuredClone(configOperarios);
    next.splice(index, 1);
    await guardarConfigOperarios(next);
};

async function guardarConfigOperarios(next = configOperarios) {
    try {
        const response = await apiFetch('/api/operarios', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(next)
        });
        
        if (response.ok) {
            configOperarios = next;
            renderConfigOperarios();
            renderOperatorsSidebar();
            showToast('Cambios guardados');
            return true;
        } else {
            showToast('Error al guardar la configuración', 'error');
        }
    } catch (err) {
        showToast('No se pudieron guardar los cambios. Intenta de nuevo.', 'error');
        return false;
    }
}

async function cargarConfigTv() {
    try {
        const response = await apiFetch('/api/tv-config', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
        const config = await response.json();
        
        document.getElementById('tv-theme').value = config.theme || 'default';
        document.getElementById('tv-columns').value = config.columns || '3';
        document.getElementById('tv-zoom').value = config.zoom || 'normal';
        document.getElementById('tv-show-stats').checked = config.show_stats !== false;
    } catch (err) {
        console.error("Error al cargar configuración de TV:", err);
    }
}

// ─── Control de Modales (Eventos y Lógica) ──────────────────────────────────

let modalReturnFocus;
function abrirModal(modal) {
    modalReturnFocus = document.activeElement;
    modal.classList.add('active-modal');
    (modal.querySelector('input:not([type="hidden"])') || modal.querySelector('button')).focus();
}

function cerrarModal(modal) {
    modal.classList.remove('active-modal');
    modalReturnFocus?.focus();
}

document.addEventListener('keydown', event => {
    const modal = document.querySelector('.active-modal');
    if (!modal) return;
    if (event.key === 'Escape') { event.preventDefault(); cerrarModal(modal); }
    if (event.key === 'Tab') {
        const controls = [...modal.querySelectorAll('button, input, select, textarea, [tabindex="0"]')]
            .filter(control => !control.disabled && control.getClientRects().length);
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
});

function setupModalEvents() {
    // Abrir Modal Impresoras (Agregar)
    addPrinterBtn.addEventListener('click', () => {
        printerForm.reset();
        document.getElementById('printer-form-error').hidden = true;
        document.getElementById('printer-original-ip').value = '';
        document.getElementById('printer-modal-title').textContent = "Agregar Impresora";
        abrirModal(printerModal);
    });

    // Cerrar Modal Impresoras
    closePrinterModal.addEventListener('click', () => cerrarModal(printerModal));
    cancelPrinterBtn.addEventListener('click', () => cerrarModal(printerModal));

    // Guardar Formulario Impresora
    printerForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        document.getElementById('printer-form-error').hidden = true;
        const originalIp = document.getElementById('printer-original-ip').value;
        const newIp = document.getElementById('printer-ip').value.trim();
        const name = document.getElementById('printer-name').value.trim();
        const aliasesRaw = document.getElementById('printer-aliases').value;
        const monitorPaper = document.getElementById('printer-monitor-paper').checked;
        const monitorToner = document.getElementById('printer-monitor-toner').checked;
        
        const aliases = aliasesRaw 
            ? aliasesRaw.split(',').map(a => a.trim().toLowerCase()).filter(Boolean)
            : [];

        if (!configImpresoras) configImpresoras = { community: "public", alerts_threshold_paper: 20, bot_api_url: "http://127.0.0.1:3001/alerta", trays: { "2": "Depósito 1", "3": "Depósito 2", "4": "Depósito 3", "5": "Depósito 4" }, devices: {} };
        
        if (!newIp.split('.').length || !/^(\d{1,3}\.){3}\d{1,3}$/.test(newIp)
            || newIp.split('.').some(part => Number(part) > 255)) {
            formError('printer', 'Ingresa una dirección IP válida'); return;
        }
        if (!name) { formError('printer', 'Ingresa un nombre'); return; }
        if (newIp !== originalIp && configImpresoras.devices[newIp]) {
            formError('printer', 'Ya existe una impresora con esa IP'); return;
        }
        const next = structuredClone(configImpresoras);
        if (originalIp && originalIp !== newIp) delete next.devices[originalIp];
        next.devices[newIp] = {
            nombre: name,
            aliases: aliases,
            monitorear_papel: monitorPaper,
            monitorear_toner: monitorToner
        };

        if (await guardarConfigImpresoras(next)) cerrarModal(printerModal);
        else formError('printer', 'No se guardó el cambio. Corrige los datos o vuelve a intentar.');
    });

    // Abrir Modal Operarios (Agregar)
    addOperatorBtn.addEventListener('click', () => {
        operatorForm.reset();
        document.getElementById('operator-form-error').hidden = true;
        document.getElementById('operator-index').value = '';
        document.getElementById('operator-original-name').value = '';
        document.getElementById('operator-modal-title').textContent = "Agregar Operario";
        abrirModal(operatorModal);
    });

    // Cerrar Modal Operarios
    closeOperatorModal.addEventListener('click', () => cerrarModal(operatorModal));
    cancelOperatorBtn.addEventListener('click', () => cerrarModal(operatorModal));

    // Guardar Formulario Operario
    operatorForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        document.getElementById('operator-form-error').hidden = true;
        const idx = document.getElementById('operator-index').value;
        const name = document.getElementById('operator-name').value.trim();
        const number = document.getElementById('operator-number').value.trim();

        if (!name || !/^\d{7,15}$/.test(number)) {
            formError('operator', 'Ingresa nombre y teléfono con código de país, solo números'); return;
        }
        const next = structuredClone(configOperarios || []);
        if (next.some((op, index) => String(index) !== idx && String(op.numero) === number)) {
            formError('operator', 'Ese teléfono ya está registrado'); return;
        }
        if (idx !== '') {
            // Edición
            const i = parseInt(idx, 10);
            next[i].nombre = name;
            next[i].numero = number;
        } else {
            // Creación
            next.push({
                nombre: name,
                numero: number,
                de_turno: false
            });
        }

        if (await guardarConfigOperarios(next)) cerrarModal(operatorModal);
        else formError('operator', 'No se guardó el cambio. Corrige los datos o vuelve a intentar.');
    });

    // Cerrar al hacer clic fuera del modal
    window.addEventListener('click', (e) => {
        if (e.target === printerModal) cerrarModal(printerModal);
        if (e.target === operatorModal) cerrarModal(operatorModal);
    });

    // Guardar Formulario Configuración TV
    const tvForm = document.getElementById('tv-config-form');
    if (tvForm) {
        tvForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const config = {
                theme: document.getElementById('tv-theme').value,
                columns: parseInt(document.getElementById('tv-columns').value, 10),
                zoom: document.getElementById('tv-zoom').value,
                show_stats: document.getElementById('tv-show-stats').checked
            };
            
            try {
                const response = await apiFetch('/api/tv-config', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(config)
                });
                
                if (response.ok) {
                    showToast('Cambios realizados');
                } else {
                    showToast('Error al guardar la configuración', 'error');
                }
            } catch (err) {
                console.error("Error al guardar configuración de TV:", err);
                showToast('Error al guardar la configuración', 'error');
            }
        });
    }
}

function showToast(mensaje, tipo = 'success') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${tipo}`;
    toast.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
    toast.textContent = mensaje;
    document.body.appendChild(toast);
    
    // Forzar reflujo para disparar animación
    toast.offsetHeight;
    toast.classList.add('visible');
    
    setTimeout(() => {
        toast.classList.remove('visible');
        toast.addEventListener('transitionend', () => {
            toast.remove();
        });
    }, 3000);
}

// ─── Inicio de Aplicación ──────────────────────────────────────────────────
initLayout();
cargarConfigOperarios(); // Cargar la barra lateral en el arranque
updateDashboard();

// Intervalo de actualización del dashboard cada 5 segundos
async function refreshLoop() {
    await updateDashboard();
    setTimeout(refreshLoop, 5000);
}
setTimeout(refreshLoop, 5000);

document.addEventListener('click', event => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const actions = {
        'copy-ip': () => copiarIP(target.dataset.ip, target),
        'edit-printer': () => editarImpresora(target.dataset.ip),
        'delete-printer': () => eliminarImpresora(target.dataset.ip),
        'edit-operator': () => editarOperario(Number(target.dataset.index)),
        'delete-operator': () => eliminarOperario(Number(target.dataset.index)),
    };
    actions[target.dataset.action]?.();
});
document.addEventListener('change', event => {
    if (event.target.dataset.action === 'toggle-operator')
        toggleTurnoOperario(Number(event.target.dataset.index), event.target.checked);
});

document.getElementById('paper-threshold-form').addEventListener('submit', async event => {
    event.preventDefault();
    const value = Number(document.getElementById('paper-threshold').value);
    if (!configImpresoras || !Number.isFinite(value) || value < 0 || value > 100) {
        showToast('El umbral debe estar entre 0 y 100', 'error'); return;
    }
    const next = structuredClone(configImpresoras);
    next.alerts_threshold_paper = value;
    if (await guardarConfigImpresoras(next)) {
        paperThreshold = value;
        try { await apiFetch('/api/consultar', { method: 'POST' }); }
        catch { showToast('Umbral guardado; la lectura se actualizará en el próximo ciclo', 'error'); }
    }
});

function formError(kind, message) {
    const element = document.getElementById(`${kind}-form-error`);
    element.textContent = message;
    element.hidden = false;
}
