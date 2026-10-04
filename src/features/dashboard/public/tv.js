function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}
let dashboardUpdating = false;
const lastUpdateSpan = document.getElementById('last-update');
const printersContainer = document.getElementById('printers-container');
const paperSvgHTML = document.getElementById('svg-paper').outerHTML;
const dropletSvgHTML = document.getElementById('svg-droplet').outerHTML;

function getColorClass(pct, threshold = paperThreshold) {
    if (pct === null || pct === undefined || isNaN(pct)) return 'offline';
    if (pct >= Math.max(50, threshold)) return 'good';
    if (pct >= threshold) return 'warning';
    return 'critical';
}

function parseToner(tonerVal, status) {
    const known = hasPercentage(tonerVal);
    return { pct: known ? Math.max(0, Math.min(100, tonerVal)) : 0,
        text: levelText(status || (['SOME', 'OK'].includes(tonerVal) ? 'some' : 'unknown'), tonerVal),
        cls: known ? getColorClass(tonerVal, 20) : 'offline' };
}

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
            <span class="card-title">${escapeHtml(info.nombre)}</span>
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
                  <div class="stat-group" style="margin-top: ${monitorPapel ? '20px' : '0'};">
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
                  <div class="stat-group" style="margin-top: ${monitorPapel ? '20px' : '0'};">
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

function applyTvConfig(tvConfig) {
    if (!tvConfig) return;
    document.body.setAttribute('data-theme', tvConfig.theme || 'default');
    document.body.setAttribute('data-zoom', tvConfig.zoom || 'normal');
    
    const cols = tvConfig.columns || 3;
    printersContainer.className = `view-grid cols-${cols}`;

    const statsPanel = document.querySelector('.stats-panel');
    if (statsPanel) {
        if (tvConfig.show_stats !== false) {
            statsPanel.style.display = 'block';
        } else {
            statsPanel.style.display = 'none';
        }
    }
}

async function updateDashboard() {
    if (dashboardUpdating) return;
    dashboardUpdating = true;
    try {
        const [datosRes, configRes] = await Promise.all([
            apiFetch('/api/datos', { cache: 'no-store', signal: AbortSignal.timeout(8000) }),
            apiFetch('/api/tv-config', { cache: 'no-store', signal: AbortSignal.timeout(8000) })
        ]);
        if (!datosRes.ok || !configRes.ok) throw new Error('No se pudo actualizar la TV');
        const data = await datosRes.json();
        paperThreshold = Number.isFinite(data.alerts_threshold_paper) ? data.alerts_threshold_paper : 20;
        const tvConfig = await configRes.json();

        applyTvConfig(tvConfig);

        const stamp = data.updated_at ? new Date(data.updated_at) : null;
        const age = stamp ? Math.max(0, Math.floor((Date.now() - stamp.getTime()) / 60000)) : null;
        const stale = age === null || age > 12;
        lastUpdateSpan.classList.toggle('error-state', stale);
        lastUpdateSpan.textContent = stamp
            ? `Última lectura: ${stamp.toLocaleString('es-CL')} · hace ${age} min${stale ? ' · Datos atrasados' : ''}`
            : 'Sin lectura reciente · esperando al monitor';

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
        printers.forEach(([ip, info]) => {
            printersContainer.appendChild(buildCard(ip, info));
        });

    } catch (err) {
        console.error("Error al actualizar panel TV:", err);
        lastUpdateSpan.classList.add('error-state');
        lastUpdateSpan.innerHTML = `<span>Error de conexión</span>`;
    } finally {
        dashboardUpdating = false;
    }
}

// Carga inicial e intervalo cada 5 segundos
updateDashboard();
async function refreshLoop() {
    await updateDashboard();
    setTimeout(refreshLoop, 5000);
}
setTimeout(refreshLoop, 5000);
