let sessionRequest;
async function apiFetch(url, options = {}) {
    const headers = new Headers(options.headers);
    if (options.method && !['GET', 'HEAD'].includes(options.method.toUpperCase())) {
        sessionRequest ||= fetch('/api/session', { cache: 'no-store', signal: AbortSignal.timeout(8000) })
            .then(async response => {
                if (!response.ok) throw new Error('No se pudo iniciar la sesión del panel');
                return (await response.json()).token;
            }).catch(error => { sessionRequest = null; throw error; });
        headers.set('X-DashUSS-Token', await sessionRequest);
        headers.set('Content-Type', 'application/json');
    }
    return fetch(url, { ...options, headers, signal: options.signal || AbortSignal.timeout(8000) });
}
