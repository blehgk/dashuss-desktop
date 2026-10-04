let paperThreshold = 20;
const hasPercentage = value => typeof value === 'number' && Number.isFinite(value);

function levelText(status, value) {
    if (hasPercentage(value)) return `${value}%${status === 'partial' ? ' · parcial' : ''}`;
    return ({ some: 'Queda suministro · cantidad desconocida', unsupported: 'Dato no compatible',
        error: 'Error de lectura', no_response: 'Sin respuesta', disabled: 'Desactivado' })[status] || 'Nivel desconocido';
}

function printerHealth(info) {
    const paper = info.monitorear_papel !== false;
    const toner = info.monitorear_toner !== false;
    if (!paper && !toner) return { offline: false, attention: false, label: 'Desactivada', css: 'offline' };
    const responded = info.connected === true || hasPercentage(info.promedio) || hasPercentage(info.toner)
        || ['SOME', 'OK'].includes(info.toner) || info.paper_status === 'some';
    const offline = info.connected === false;
    const partial = (paper && (!hasPercentage(info.promedio) || info.paper_status === 'partial'))
        || (toner && !hasPercentage(info.toner));
    const low = (paper && hasPercentage(info.promedio) && info.promedio < paperThreshold)
        || (toner && hasPercentage(info.toner) && info.toner < 20);
    return { offline, attention: offline || partial || low,
        label: offline ? 'Sin respuesta' : !responded ? 'Sin lectura confirmada' : partial ? 'Datos parciales' : 'Conectada',
        css: offline ? 'offline' : partial || low ? 'attention' : 'online' };
}
