(() => {
    const desktop = window.dashussDesktop;
    if (!desktop) return;
    document.body.classList.add('desktop-window');
    const element = id => document.getElementById(id);
    element('desktop-tab').hidden = false;
    let current;
    let busy = false;
    let actionError = null;
    let qrTimer;
    let pairingShown = false;
    const labels = {
        connecting: ['Conectando', 'Preparando la conexión…', 'El código QR aparecerá aquí si hace falta vincular el número.'],
        qr: ['Vinculación pendiente', 'Escanea el código QR', 'Usa el teléfono del número que enviará las alertas.'],
        connected: ['Conectado', 'WhatsApp está listo', 'Las alertas y los comandos están disponibles.'],
        reconnecting: ['Reconectando', 'Recuperando la conexión…', 'DashUSS volverá a conectarse automáticamente.'],
        shift_ended: ['Fin de turno', 'WhatsApp detenido por fin de turno', 'El turno terminó a las 22:00. El siguiente operario puede iniciarlo al llegar.'],
        stopped: ['Detenido', 'WhatsApp está detenido', 'Inicia WhatsApp para conectar el bot de alertas.'],
        auth_failure: ['Vinculación necesaria', 'Vuelve a vincular el número', 'Genera un nuevo QR para restablecer la sesión.'],
        error: ['Requiere atención', 'No se pudo conectar WhatsApp', 'Revisa el mensaje y vuelve a intentar.'],
    };
    const serviceLabels = { starting: 'Iniciando…', running: 'Activo · consulta cada 10 minutos',
        stopped: 'Detenido', error: 'No se pudo iniciar', restarting: 'Reiniciando…', unavailable: 'Python no disponible' };

    function render(state) {
        current = state;
        const activity = element('desktop-activity');
        activity.replaceChildren();
        for (const entry of [...(state.activity || [])].reverse()) {
            const item = document.createElement('li');
            item.textContent = `${new Date(entry.at).toLocaleTimeString('es-CL')} · ${entry.service}: ${entry.text}`;
            activity.appendChild(item);
        }
        const wa = state.whatsapp;
        const [badge, title, detail] = labels[wa.status] || labels.error;
        element('whatsapp-badge').textContent = badge;
        element('whatsapp-badge').dataset.status = wa.status;
        element('whatsapp-status').textContent = title;
        element('whatsapp-detail').textContent = detail;
        element('desktop-connection-dot').dataset.status = wa.status;
        const qr = element('whatsapp-qr');
        clearTimeout(qrTimer);
        const validQr = wa.status === 'qr' && wa.qr && wa.expiresAt > Date.now();
        qr.hidden = !validQr;
        if (validQr) {
            qr.src = wa.qr;
            qrTimer = setTimeout(() => {
                qr.hidden = true;
                qr.removeAttribute('src');
                element('whatsapp-placeholder').hidden = false;
                element('qr-placeholder-text').textContent = 'Renovando el código QR…';
            }, wa.expiresAt - Date.now());
        } else qr.removeAttribute('src');
        element('whatsapp-placeholder').hidden = Boolean(validQr);
        element('qr-validity').hidden = !validQr;
        element('qr-placeholder-text').textContent = wa.status === 'connected' ? 'Conexión lista' : badge;
        element('whatsapp-error').hidden = !(wa.error || actionError);
        element('whatsapp-error').textContent = wa.error || actionError || '';
        const botActive = ['starting', 'running', 'restarting'].includes(state.services.bot);
        element('desktop-start-bot').disabled = busy || botActive;
        element('desktop-stop-bot').disabled = busy || !botActive;
        element('desktop-relink').disabled = busy;
        element('desktop-monitor-status').textContent = serviceLabels[state.services.monitor] || 'Requiere atención';
        element('desktop-python-hint').hidden = state.pythonAvailable;
        const monitorActive = ['starting', 'running', 'restarting'].includes(state.services.monitor);
        element('desktop-start-monitor').disabled = busy || monitorActive || !state.pythonAvailable;
        element('desktop-stop-monitor').disabled = busy || !monitorActive;
        if (wa.status === 'qr' && !pairingShown) {
            pairingShown = true;
            element('desktop-tab').click();
        }
    }
    async function action(operation) {
        if (busy) return;
        busy = true;
        actionError = null;
        if (current) render(current);
        try {
            const result = await operation();
            if (result) current = result;
        } catch (error) {
            actionError = error.message;
            element('whatsapp-error').hidden = false;
            element('whatsapp-error').textContent = error.message;
        } finally {
            busy = false;
            if (current) render(current);
        }
    }
    element('desktop-start-bot').addEventListener('click', () => action(() => desktop.start('bot')));
    element('desktop-stop-bot').addEventListener('click', () => action(() => desktop.stop('bot')));
    element('desktop-relink').addEventListener('click', () => action(() => desktop.relink()));
    element('desktop-start-monitor').addEventListener('click', () => action(() => desktop.start('monitor')));
    element('desktop-stop-monitor').addEventListener('click', () => action(() => desktop.stop('monitor')));
    element('desktop-open-tv').addEventListener('click', () => desktop.openTv().catch(error => showToast(error.message)));
    let historyLoading = false;
    async function loadHistory() {
        if (historyLoading) return;
        historyLoading = true;
        try {
            const response = await apiFetch('/api/alertas', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
            if (!response.ok) throw new Error('No se pudo cargar el historial');
            const deliveries = await response.json();
            const episodesResponse = await apiFetch('/api/episodios', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
            if (!episodesResponse.ok) throw new Error('No se pudieron cargar los avisos pendientes');
            const episodes = Object.values(await episodesResponse.json());
            const activeIds = new Set(episodes.map(episode => episode.id));
            for (const episode of episodes) {
                if (!deliveries[episode.id]) deliveries[episode.id] = { ...episode, delivered: [] };
            }
            const entries = Object.entries(deliveries).sort((a, b) => b[1].createdAt.localeCompare(a[1].createdAt));
            const list = element('desktop-alert-history');
            list.replaceChildren();
            for (const [id, entry] of entries.slice(0, 100)) {
                const item = document.createElement('li');
                item.textContent = `${new Date(entry.createdAt).toLocaleString('es-CL')} · ${entry.completedAt ? 'Entrega aceptada' : activeIds.has(id) ? 'Pendiente' : 'Cerrada · ya no activa'} · ${(entry.delivered || []).length} destinatarios · ${entry.message}`;
                list.appendChild(item);
            }
            if (!entries.length) list.textContent = 'Todavía no hay alertas registradas.';
        } catch (error) { element('desktop-alert-history').textContent = error.message; }
        finally { historyLoading = false; setTimeout(loadHistory, 10000); }
    }
    loadHistory();
    desktop.onState(render);
    desktop.getState().then(render).catch(error => showToast(error.message));
})();
